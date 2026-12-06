// Battle-test of CloakGovernor on testnet, part A (D-08, docs/token/TESTNET.md section 4, "CloakGovernor"): the
// guardian's powers and the 3-day rule, which need no private balance. Each check either sends a real transaction
// from the right wallet (and checks the result on chain) or simulates the call from a stranger (and checks the
// governor refuses it with the error it should give).
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/battle-govern.mjs --record deployments/elysium-testnet-token.json
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/battle-govern.mjs --record deployments/elysium-testnet-token.json --apply
//
// The first run queues the governor's current rules again (the same numbers, so nothing changes for anyone) to start
// the 3-day clock, and checks applying early is refused. `--apply`, 3 days later, applies them. The guardian is
// handed to a fresh wallet and back. Key: DEPLOYER_PK (the testnet main wallet, the governor's guardian). The fresh
// wallet's key lives only in memory for the run. Spends about 0.01 test HYPE.
//
// Not here, because they need private tCLOAK and real proofs: proposing, deposits, votes, release and exit (part B),
// and lowering the cap (last, so it doesn't limit part B).
import { readFileSync, writeFileSync } from "node:fs";
import { BaseError, ContractFunctionRevertedError, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { clients, ourArtifact, sendAndLog } from "./lib.mjs";

const ri = process.argv.indexOf("--record");
const rec = JSON.parse(readFileSync(process.argv[ri + 1], "utf8"));
const APPLY = process.argv.includes("--apply");
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const RPC = "https://testnet-rpc.elysium.kinetiq.xyz";
const { pub, wallet, account } = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, 99801);
const STRANGER = "0x000000000000000000000000000000000000bEEF";
const GOV = ourArtifact("CloakGovernor.sol", "CloakGovernor").abi;
const g = rec.governor;
const rd = (functionName, args = []) => pub.readContract({ address: g, abi: GOV, functionName, args });
const send = async (label, w, acct, functionName, args = [], to = g, abi = GOV, value) =>
  (await sendAndLog(pub, label, w.writeContract({ address: to, abi, functionName, args, account: acct, value }))).transactionHash;

const log = [];
let failed = 0;
function result(check, ok, tx = "", note = "") {
  log.push({ check, ok, tx, note });
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${check}${tx ? ` ${tx}` : ""}${note ? ` (${note})` : ""}`);
}
async function refused(functionName, args, from, error) {
  try {
    await pub.simulateContract({ address: g, abi: GOV, functionName, args, account: from });
    return false;
  } catch (e) {
    const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    return r?.data?.errorName === error;
  }
}

if ((await pub.getChainId()) !== 99801) throw new Error("not testnet");
if ((await rd("guardian")).toLowerCase() !== account.address.toLowerCase()) throw new Error("DEPLOYER_PK isn't the governor's guardian");

const asParams = (p) => (Array.isArray(p) ? Object.fromEntries(GOV.find((x) => x.name === "queueParams").inputs[0].components.map((c, i) => [c.name, p[i]])) : p);
const params = asParams(await rd("params"));
const maxLocked = await rd("maxLocked");

if (APPLY) {
  const at = await rd("queuedParamsAt");
  if (at === 0n) throw new Error("nothing queued: run without --apply first");
  const tx = await send("apply the queued rules", wallet, account, "applyParams");
  const after = asParams(await rd("params"));
  result("governor: the queued rules apply after 3 days, and they're the same numbers", JSON.stringify(after, (k, v) => (typeof v === "bigint" ? v.toString() : v)) === JSON.stringify(params, (k, v) => (typeof v === "bigint" ? v.toString() : v)) && (await rd("queuedParamsAt")) === 0n, tx);
} else {
  // 1. a stranger has none of the guardian's powers
  for (const [fn, args] of [["cancel", [0n, "test"]], ["kill", [0n, "test"]], ["queueParams", [params, maxLocked]], ["lowerMaxLocked", [0n]], ["offerGuardian", [STRANGER]]])
    result(`governor: a stranger can't call ${fn}`, await refused(fn, args, STRANGER, "NotGuardian"), "simulated from a stranger");
  result("governor: a stranger can't accept the guardian's role", await refused("acceptGuardian", [], STRANGER, "NotGuardian"), "simulated from a stranger");

  // 2. the 3-day rule: queue today's rules again, applying them early is refused
  const tq = await send("queue the same rules", wallet, account, "queueParams", [params, maxLocked]);
  const at = await rd("queuedParamsAt");
  result("governor: the guardian queues rules (the same numbers, so nothing changes)", at > 0n, tq, `appliable after ${new Date(Number(at + 3n * 86400n) * 1000).toISOString()}`);
  result("governor: applying them before 3 days is refused", await refused("applyParams", [], STRANGER, "TooEarly"), "simulated from a stranger");

  // 3. guardian handover to a fresh wallet and back
  const k2 = generatePrivateKey();
  const c2 = clients(RPC, k2, 99801);
  const fund = (await sendAndLog(pub, "gas for the second wallet", wallet.sendTransaction({ account, to: c2.account.address, value: parseEther("0.005") }))).transactionHash;
  const t1 = await send("offer the role to the second wallet", wallet, account, "offerGuardian", [c2.account.address]);
  const t2 = await send("the second wallet accepts", c2.wallet, c2.account, "acceptGuardian");
  result("governor: the guardian hands the role to a second wallet", (await rd("guardian")).toLowerCase() === c2.account.address.toLowerCase(), t2, `offer ${t1}, gas ${fund}`);
  result("governor: the old guardian has no powers left", await refused("offerGuardian", [account.address], account.address, "NotGuardian"), "simulated from the old guardian");
  const t3 = await send("the second wallet offers it back", c2.wallet, c2.account, "offerGuardian", [account.address]);
  const t4 = await send("the main wallet accepts", wallet, account, "acceptGuardian");
  result("governor: and back to the main wallet", (await rd("guardian")).toLowerCase() === account.address.toLowerCase(), t4, `offer ${t3}`);
}

const out = { at: new Date().toISOString(), governor: g, part: APPLY ? "A, apply" : "A", log };
writeFileSync(new URL(`./battle-govern${APPLY ? "-apply" : ""}.last.json`, import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(failed ? `${failed} FAILED` : `all ${log.length} passed`);
process.exit(failed ? 1 : 0);
