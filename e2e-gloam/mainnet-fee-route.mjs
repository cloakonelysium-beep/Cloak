// Launch step 8c, part 1 (D-27), on a fork of Elysium mainnet: the owner wallet moves today's CloakConfig's fees to the
// buyback through its 3-day public change. Queued, refused before the 3 days, run after, and the launch fee kept.
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-fee-route.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther } from "viem";
import { REPO, chainFor, rpc, startAnvil } from "./lib.mjs";

const V2 = JSON.parse(readFileSync(join(REPO, "deployments/elysium-mainnet-v2-factory.json"), "utf8"));
const TARGET = process.env.BUYBACK ?? "0x00000000000000000000000000000000b0bb4c00"; // the deployed CloakBuyback on the day
const C = parseAbi([
  "function owner() view returns (address)", "function feeRecipient() view returns (address)", "function launchFeeBps() view returns (uint16)", "function withdrawFeeBps() view returns (uint16)",
  "function CHANGE_DELAY() view returns (uint256)", "function setFees(uint16,uint16,address)", "function queueChange(bytes) returns (bytes32,uint256)", "function executeChange(bytes)",
]);
const anvil = await startAnvil({ port: 8631, forkUrl: process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz", chainId: 99901 });
let failed = 0;
const check = (what, ok) => (console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`), ok || failed++);
try {
  const pub = createPublicClient({ transport: http(anvil.rpcUrl) });
  const r = (f) => pub.readContract({ address: V2.config, abi: C, functionName: f });
  const owner = await r("owner");
  await rpc(anvil.rpcUrl, "anvil_impersonateAccount", [owner]);
  await rpc(anvil.rpcUrl, "anvil_setBalance", [owner, "0x" + parseEther("10").toString(16)]);
  const w = createWalletClient({ chain: chainFor(anvil.rpcUrl, 99901), account: owner, transport: http(anvil.rpcUrl) });
  const [wb, lb, before] = [await r("withdrawFeeBps"), await r("launchFeeBps"), await r("feeRecipient")];
  console.log(`today's CloakConfig ${V2.config}: owner ${owner}, launch fee ${lb} bps, fees to ${before}`);
  const call = encodeFunctionData({ abi: C, functionName: "setFees", args: [wb, lb, TARGET] });
  const send = async (fn, args) => pub.waitForTransactionReceipt({ hash: await w.writeContract({ address: V2.config, abi: C, functionName: fn, args }) });
  check("the owner wallet queues the change", (await send("queueChange", [call])).status === "success");
  let early = false;
  try { await pub.simulateContract({ address: V2.config, abi: C, functionName: "executeChange", args: [call], account: owner }); } catch { early = true; }
  check("it can't run before the 3 days", early);
  await rpc(anvil.rpcUrl, "evm_increaseTime", [Number(await r("CHANGE_DELAY")) + 60]);
  await rpc(anvil.rpcUrl, "evm_mine", []);
  check("after the 3 days it runs", (await send("executeChange", [call])).status === "success");
  check("fees now go to the buyback, the launch fee unchanged", (await r("feeRecipient")).toLowerCase() === TARGET.toLowerCase() && (await r("launchFeeBps")) === lb && (await r("withdrawFeeBps")) === wb);
} finally {
  anvil.stop();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
