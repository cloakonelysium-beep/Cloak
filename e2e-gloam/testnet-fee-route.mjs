// D-27 on testnet: the testnet launch config's fees to CloakBuyback, through its 3-day public change, from the testnet
// main wallet (its owner). Run once to queue; run again after the 3 days to apply it.
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" NODE_USE_ENV_PROXY=1 node e2e-gloam/testnet-fee-route.mjs
import { deployments } from "@cloakely/sdk";
import { encodeFunctionData, parseAbi } from "viem";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients, sendAndLog } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const CONFIG = D.config;
const BUYBACK = D.token.buyback;
const C = parseAbi([
  "function owner() view returns (address)", "function feeRecipient() view returns (address)", "function launchFeeBps() view returns (uint16)", "function withdrawFeeBps() view returns (uint16)",
  "function setFees(uint16,uint16,address)", "function queueChange(bytes) returns (bytes32,uint256)", "function executeChange(bytes)", "function queued(bytes32) view returns (uint256)",
]);
const { pub, wallet } = clients(ELYSIUM_TESTNET_RPC, process.env.DEPLOYER_PK, ELYSIUM_TESTNET_ID);
const r = (f) => pub.readContract({ address: CONFIG, abi: C, functionName: f });
if ((await r("owner")).toLowerCase() !== wallet.account.address.toLowerCase()) throw new Error("this key doesn't own the testnet launch config");
const [wb, lb, now] = [await r("withdrawFeeBps"), await r("launchFeeBps"), await r("feeRecipient")];
if (now.toLowerCase() === BUYBACK.toLowerCase()) {
  console.log(`done: the testnet launch config's fees already go to the buyback ${BUYBACK}`);
  process.exit(0);
}
const call = encodeFunctionData({ abi: C, functionName: "setFees", args: [wb, lb, BUYBACK] });
const ready = await pub.simulateContract({ address: CONFIG, abi: C, functionName: "executeChange", args: [call], account: wallet.account }).then(() => true, () => false);
if (ready) {
  await sendAndLog(pub, "executeChange", wallet.writeContract({ address: CONFIG, abi: C, functionName: "executeChange", args: [call] }));
  console.log(`applied: fees now go to ${await r("feeRecipient")}`);
} else {
  const rc = await sendAndLog(pub, "queueChange", wallet.writeContract({ address: CONFIG, abi: C, functionName: "queueChange", args: [call] }));
  const at = Number((await pub.getBlock({ blockNumber: rc.blockNumber })).timestamp) + 3 * 86400;
  console.log(`queued (tx ${rc.transactionHash}): fees ${now} -> ${BUYBACK}, launch fee ${lb} bps kept. Runs from ${new Date(at * 1000).toISOString()}`);
}
process.exit(0);
