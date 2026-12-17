// Replaces CloakGovernor on Elysium mainnet with the audit-fixed one (Phage audit H-01 and M-03, Dec 16). The token,
// burner, buyback and Gloam's post-quantum vault stay; the new governor takes the same rules as before (docs/GOVERNANCE.md,
// deployments/elysium-mainnet.json's governorRules) and the owner wallet as guardian. The record keeps the old one under
// `previousGovernors`, so the keeper still relays exits from it.
//
//   node e2e-gloam/deploy-governor-mainnet.mjs --check      # read only: what the live governor holds now
//   node e2e-gloam/deploy-governor-mainnet.mjs --rehearse   # the whole switch on a local copy of mainnet
//   CLOAK_MAINNET_GO=1 DEPLOYER_PK=... node e2e-gloam/deploy-governor-mainnet.mjs   # the real deploy
//
// The real run only deploys and writes the record. The owner wallet then lowers the old governor's cap to 0 itself
// (the run prints the call). MAINNET_RPC_URL overrides the node. Never prints the key.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeFunctionData, formatEther, http, parseEther } from "viem";
import { REPO, chainFor, clients, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const CHECK = process.argv.includes("--check");
const REHEARSE = process.argv.includes("--rehearse");
const CHAIN_ID = 99901;
const RECORD = join(REPO, "deployments/elysium-mainnet.json");
const rec = JSON.parse(readFileSync(RECORD, "utf8"));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
if (rec.chainId !== CHAIN_ID) throw new Error("the record isn't mainnet's");

const OLD = rec.CloakGovernor;
const R = rec.governorRules;
const PARAMS = {
  submissionDeposit: BigInt(R.submissionDeposit), decisionDeposit: BigInt(R.decisionDeposit), decideTimeout: Number(R.decideTimeout),
  votingPeriod: Number(R.votingPeriod), confirmPeriod: Number(R.confirmPeriod), enactDelay: Number(R.enactDelay), lockPeriod: Number(R.lockPeriod),
  maxDeciding: Number(R.maxDeciding), minApprovalBps: Number(R.minApprovalBps), minSupportBps: Number(R.minSupportBps),
};
const MAX_LOCKED = BigInt(R.maxLocked);

if (!CHECK) execFileSync("forge", ["build", "--offline", "--root", join(REPO, "contracts-gloam")], { stdio: "pipe", maxBuffer: 1 << 28 });
const ART = ourArtifact("CloakGovernor.sol", "CloakGovernor");

let rpcUrl = process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";
let anvil;
let dep;
let own;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8623, forkUrl: rpcUrl, chainId: CHAIN_ID });
  rpcUrl = anvil.rpcUrl;
  const as = async (a) => {
    await rpc(rpcUrl, "anvil_impersonateAccount", [a]);
    await rpc(rpcUrl, "anvil_setBalance", [a, "0x" + parseEther("100").toString(16)]);
    return createWalletClient({ chain: chainFor(rpcUrl, CHAIN_ID), account: a, transport: http(rpcUrl) });
  };
  dep = await as(rec.deployer);
  own = await as(rec.owner);
} else if (!CHECK) {
  if (process.env.CLOAK_MAINNET_GO !== "1") throw new Error("the mainnet deploy needs the go-ahead: CLOAK_MAINNET_GO=1, after a clean --rehearse");
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK (the mainnet deploy wallet, from the environment, never pasted)");
  dep = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN_ID).wallet;
}
const pub = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN_ID).pub;
const rd = (a, fn, args = []) => pub.readContract({ address: a, abi: ART.abi, functionName: fn, args });

/** What a governor holds now: the HYPE in it, what's counted for lockers, the $CLOAK locked, the cap, the proposals. */
async function state(g) {
  const [hype, counted, locked, cap, proposals, guardian] = await Promise.all([
    pub.getBalance({ address: g }), rd(g, "hypeCounted"), rd(g, "totalLocked"), rd(g, "maxLocked"), rd(g, "proposalCount"), rd(g, "guardian"),
  ]);
  return { hype, counted, idle: hype - counted, locked, cap, proposals, guardian };
}
const show = (label, s) => console.log(`${label}: ${formatEther(s.hype)} HYPE (${formatEther(s.idle)} not yet counted for lockers), ${formatEther(s.locked)} $CLOAK locked, cap ${formatEther(s.cap)}, ${s.proposals} proposals, guardian ${s.guardian}`);

try {
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error("the node isn't Elysium mainnet");
  const before = await state(OLD);
  show(`live governor ${OLD}`, before);
  // Audit fix review H-01: lowering the old governor's cap doesn't stop its _gather (it never checks the cap), so whoever
  // gathers first while nothing is locked there takes all HYPE not yet counted for lockers. That HYPE comes only from
  // $CLOAK the governor holds (Montra pays holders) or from someone sending it. The switch happens only while there
  // is none: with nothing locked the old governor holds no $CLOAK and earns nothing, so what an attacker can take
  // later is limited to rewards on their own gathered $CLOAK (their own share) and HYPE someone sends there by mistake.
  const cloakHeld = await pub.readContract({ address: rec.cloak, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }], functionName: "balanceOf", args: [OLD] });
  console.log(`  old governor holds ${formatEther(cloakHeld)} $CLOAK`);
  const exposed = before.idle > 0n && before.locked === 0n;
  if (exposed) console.log("  STOP: HYPE here is not counted for any locker, and anyone can take it once the switch is made (audit H-01).");
  if (CHECK) process.exit(exposed ? 1 : 0);
  if (exposed) throw new Error("the old governor holds HYPE nobody is counted for: the switch would leave it for whoever gathers first (audit H-01)");

  if (!same(dep.account.address, rec.deployer)) throw new Error(`the key is ${dep.account.address}, the record expects ${rec.deployer}`);
  const start = await pub.getBalance({ address: dep.account.address });
  const block = await pub.getBlockNumber();
  const r = await sendAndLog(pub, "deploy CloakGovernor (audit fixes)", dep.deployContract({ ...ART, args: [rec.cloak, rec.gloamVault, rec.CloakBurner, rec.owner, PARAMS, MAX_LOCKED], account: dep.account }));
  const governor = r.contractAddress;
  const p = await rd(governor, "params");
  const checks = {
    "$CLOAK": same(await rd(governor, "cloak"), rec.cloak),
    "Gloam's post-quantum vault": same(await rd(governor, "vault"), rec.gloamVault),
    "burner": same(await rd(governor, "burner"), rec.CloakBurner),
    "owner wallet as guardian": same(await rd(governor, "guardian"), rec.owner),
    "cap": (await rd(governor, "maxLocked")) === MAX_LOCKED,
    "rules": p[0] === PARAMS.submissionDeposit && p[1] === PARAMS.decisionDeposit && Number(p[2]) === PARAMS.decideTimeout && Number(p[3]) === PARAMS.votingPeriod
      && Number(p[4]) === PARAMS.confirmPeriod && Number(p[5]) === PARAMS.enactDelay && Number(p[6]) === PARAMS.lockPeriod && Number(p[7]) === PARAMS.maxDeciding
      && Number(p[8]) === PARAMS.minApprovalBps && Number(p[9]) === PARAMS.minSupportBps,
  };
  for (const [k, ok] of Object.entries(checks)) if (!ok) throw new Error(`the new governor's ${k} doesn't read back`);
  console.log(`new governor ${governor} (block ${r.blockNumber}), every setting reads back, cost ${formatEther(start - (await pub.getBalance({ address: dep.account.address })))} HYPE`);

  // the owner wallet's step: no new locks in the old governor. Exits and releases there keep working.
  const lower = { address: OLD, abi: ART.abi, functionName: "lowerMaxLocked", args: [0n] };
  if (REHEARSE) {
    await sendAndLog(pub, "owner: old governor cap to 0", own.writeContract({ ...lower, account: own.account }));
    if ((await rd(OLD, "maxLocked")) !== 0n) throw new Error("the old governor's cap didn't go to 0");
    const after = await state(OLD);
    if (after.idle > 0n && after.locked === 0n) throw new Error("rehearsal: HYPE in the old governor is left for whoever gathers first");
    console.log("rehearsal: the old governor now refuses new locks; nothing was sent to mainnet");
  } else {
    rec.previousGovernors = [...(rec.previousGovernors ?? []), { address: OLD, block: rec.CloakGovernorBlock, why: "Phage audit H-01 and M-03 (Dec 16)" }];
    rec.CloakGovernor = governor;
    rec.CloakGovernorBlock = Number(block);
    rec.ownerStillToAccept = [...(rec.ownerStillToAccept ?? []), { contract: OLD, call: "lowerMaxLocked(0)", what: "old CloakGovernor: no new locks" }];
    writeFileSync(RECORD, JSON.stringify(rec, null, 1) + "\n");
    console.log(`updated ${RECORD}`);
    console.log(`owner wallet ${rec.owner}, next: send to ${OLD} the data ${encodeFunctionData(lower)} (lowerMaxLocked(0))`);
  }
} finally {
  anvil?.stop();
}
