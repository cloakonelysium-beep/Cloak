// Cloak OTC's fees from deal links and wanted posts. Those two contracts keep their fees until somebody calls
// collectFees() (anyone may, and the money only ever goes to the contract's fee recipient). Nobody has a reason to, so
// the keeper does it in the weekly buyback round (buyback.mjs), right before the round splits what arrived: the fees
// count towards that Saturday's budget. Token sales need nothing here, their fee is paid out when the keeper settles them.
//
// Collected only from a contract that pays the buyback, and only when its fees are worth `minTimesGas` times the gas.
import { parseAbi } from "viem";

export const OTC_FEES_ABI = parseAbi([
  "function feesOwed() view returns (uint256)",
  "function feeRecipient() view returns (address)",
  "function collectFees()",
]);

/**
 * @param o.publicClient viem public client
 * @param o.account the keeper's account
 * @param o.send (call) => tx hash: writes a contract call
 * @param o.buyback CloakBuyback's address
 * @param o.contracts the OTC contracts that keep their fees (deal links, wanted posts)
 * @param o.minTimesGas the least the fees must be worth, in times the gas of collecting them
 * @param o.log (message) => void
 */
export function createOtcFees({ publicClient, account, send, buyback, contracts, minTimesGas = 5n, log = () => {} }) {
  /** Collect what each contract owes. One contract's trouble never stops the other. Returns [["otc fees", hash], ...]. */
  return async function collect() {
    const did = [];
    for (const address of contracts) {
      const c = { address, abi: OTC_FEES_ABI };
      try {
        const owed = await publicClient.readContract({ ...c, functionName: "feesOwed" });
        if (owed === 0n) continue;
        const to = await publicClient.readContract({ ...c, functionName: "feeRecipient" });
        if (to.toLowerCase() !== buyback.toLowerCase()) continue;
        const [gas, price] = await Promise.all([publicClient.estimateContractGas({ ...c, functionName: "collectFees", account }), publicClient.getGasPrice()]);
        if (owed < gas * price * minTimesGas) continue;
        const hash = await send({ ...c, functionName: "collectFees", account });
        const r = await publicClient.waitForTransactionReceipt({ hash });
        if (r.status !== "success") throw new Error(`collectFees reverted (${hash})`);
        did.push(["otc fees", hash]);
        log(`buyback: collected ${owed} wei of OTC fees from ${address} (${hash})`);
      } catch (e) {
        log(`buyback: OTC fees from ${address}: ${e.shortMessage ?? e.message}`);
      }
    }
    return did;
  };
}
