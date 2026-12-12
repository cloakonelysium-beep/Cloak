// The post-quantum baseline's CloakGovernor on live Elysium testnet (lockers earn HYPE, D-17), every private action
// sent by the live keeper's relay. Two phases, because the proposal has to run its voting period (an hour on testnet):
//   PHASE=1  Alice (a fresh key, written down first) takes tCLOAK from the main wallet into the post-quantum vault,
//            proposes, fills the decision deposit and votes, each from its own one-time account; a little HYPE reaches
//            the governor and is counted: each action is owed its share by what it holds.
//   PHASE=2  after voting ends: finish (rejected, one vote is under the support line), the seed's counted part burned,
//            then the vote and the proposal released: their tCLOAK back as notes, their HYPE as a HYPE note.
//
//   PHASE=1 DEPLOYER_PK=… NODE_USE_ENV_PROXY=1 node e2e-gloam/live-govern.mjs
//   PHASE=2 DEPLOYER_PK=… NODE_USE_ENV_PROXY=1 node e2e-gloam/live-govern.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { formatEther, parseAbi, parseEther } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { GOV_MIN_HYPE_NOTE, GloamPrivate, GovChoice, deployments, gloamPqProvers, gloamRelaySubmitter, govDecide, govPropose, govRelease, govRewards, govVote, privateConfigFor } from "@cloakely/sdk";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, sendAndLog, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const G = D.gloam;
const GOVERNOR = D.token.governor;
const TCLOAK = D.cloak.token;
const ONE = 10n ** 18n;
const HYPE = "0x0000000000000000000000000000000000000000";
const GOV = parseAbi([
  "function proposalCount() view returns (uint256)",
  "function finish(uint256 id)",
  "function collectHolderRewards()",
  "function totalLocked() view returns (uint256)",
  "function positionOf(address) view returns ((uint8 kind, uint8 choice, uint8 conviction, bool removed, uint256 proposalId, uint256 amount, uint256 votedAmount))",
  "function proposal(uint256) view returns ((uint8 state, uint64 submittedAt, uint64 decidingAt, uint64 endsAt, uint64 confirmingSince, uint64 finishedAt, uint64 enactAt, address proposer, uint256 seeded, uint256 seeders, bytes32 content, uint256 ayes, uint256 nays, uint256 support, (uint128,uint128,uint32,uint32,uint32,uint32,uint32,uint16,uint16,uint16) p))",
  "function burnForfeited(address account)",
]);
const ERC20 = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);

const PHASE = process.env.PHASE === "2" ? 2 : 1;
const STATE = process.env.GOV_LIVE_STATE ?? "/tmp/cloak-live-govern.json";
const big2s = (_k, v) => (typeof v === "bigint" ? { __b: v.toString() } : v);
const s2big = (_k, v) => (v && typeof v === "object" && "__b" in v ? BigInt(v.__b) : v);
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8"), s2big) : {};
state.aliceKey ??= generatePrivateKey(); // written down before anything is funded
const save = () => writeFileSync(STATE, JSON.stringify(state, big2s), { mode: 0o600 });
save();

const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK (the main testnet wallet)");
const main = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const alice = clients(ELYSIUM_TESTNET_RPC, state.aliceKey, ELYSIUM_TESTNET_ID);
const pub = main.pub;
const rd = (functionName, args = []) => pub.readContract({ address: GOVERNOR, abi: GOV, functionName, args });
const t0 = performance.now();

const A = await GloamPrivate.unlock(alice.wallet, {
  ...privateConfigFor(D),
  publicClient: pub,
  chainId: ELYSIUM_TESTNET_ID,
  provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
  submit: gloamRelaySubmitter(D.relayerUrl),
  logChunk: 2_000_000n,
  records: { load: () => state.records ?? [], save: (x) => ((state.records = x), save()) },
}, { checkStable: false, search: false });
const core = A.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
const held = async (asset) => (await core.sync(), core.ownNotes(asset).reduce((a, n) => a + n.amount, 0n));
const notUs = [main.account.address, alice.account.address].map((x) => x.toLowerCase());

if (PHASE === 1) {
  console.log(`Live governor ${GOVERNOR}, phase 1, through ${D.relayerUrl}. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE. Alice ${alice.account.address}`);
  if ((await pub.getBalance({ address: alice.account.address })) < parseEther("0.008")) await sendAndLog(pub, "gas for Alice", main.wallet.sendTransaction({ to: alice.account.address, value: parseEther("0.01") }));
  const want = 2_523_000n * ONE;
  if ((await held(TCLOAK)) < want) {
    if ((await pub.readContract({ address: TCLOAK, abi: ERC20, functionName: "balanceOf", args: [alice.account.address] })) < want) await sendAndLog(pub, "tCLOAK to Alice", main.wallet.writeContract({ address: TCLOAK, abi: ERC20, functionName: "transfer", args: [alice.account.address, want] }));
    for (const amt of [20_000n * ONE, 503_000n * ONE, 2_000_000n * ONE]) await A.shieldToken(alice.wallet, TCLOAK, amt);
  }
  assert((await held(TCLOAK)) >= want, "Alice holds 2.523M tCLOAK privately in the post-quantum vault, in three notes");

  const base = { governor: GOVERNOR, fallbackTo: "0x0000000000000000000000000000000000000000", exitAfter: 0n };
  state.prop = await govPropose(core, { ...base, amount: 20_000n * ONE, text: "Live baseline: lockers earn HYPE", uri: "" });
  save();
  state.id = (await rd("proposalCount")) - 1n;
  state.seed = await govDecide(core, { ...base, amount: 503_000n * ONE, id: state.id });
  save();
  state.vote = await govVote(core, { ...base, amount: 2_000_000n * ONE, id: state.id, choice: GovChoice.Aye, conviction: 0 });
  save();
  assert(Number((await rd("proposal", [state.id])).state) === 3, `proposal ${state.id} is deciding once its decision deposit filled`);
  const tx = await pub.getTransaction({ hash: state.vote.txHash });
  assert(!notUs.includes(tx.from.toLowerCase()), `the vote was sent by the live keeper (${tx.from}): Alice's wallet appears nowhere`);

  // HYPE reaches the governor, as $CLOAK's holder rewards would: each action is owed its share by what it holds
  const H = parseEther("0.002");
  await sendAndLog(pub, "HYPE to the governor", main.wallet.sendTransaction({ to: GOVERNOR, value: H }));
  await sendAndLog(pub, "collectHolderRewards", main.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName: "collectHolderRewards" }));
  const acts = [state.prop, state.seed, state.vote];
  const heldBy = await Promise.all(acts.map(async (r) => (await rd("positionOf", [r.account])).amount));
  const total = await rd("totalLocked");
  const owed = await Promise.all(acts.map((r) => govRewards(pub, r)));
  console.log(`  held ${heldBy.map((x) => formatEther(x)).join(", ")} of ${formatEther(total)} locked; owed ${owed.map((x) => formatEther(x)).join(", ")} HYPE`);
  assert(owed.every((o) => o > 0n) && owed.reduce((a, b) => a + b, 0n) <= (await pub.getBalance({ address: GOVERNOR })), "each action is owed some of the HYPE, and the governor's HYPE covers all of it");
  state.owed = owed;
  state.heldBy = heldBy;
  save();
  const p = await rd("proposal", [state.id]);
  console.log(`\nPhase 1 passed in ${Math.round((performance.now() - t0) / 1000)} s. Voting ends ${new Date(Number(p.endsAt) * 1000).toISOString()}: run PHASE=2 after that.`);
} else {
  console.log(`Live governor ${GOVERNOR}, phase 2, proposal ${state.id}`);
  const p = await rd("proposal", [state.id]);
  const now = Number((await pub.getBlock()).timestamp);
  if (now <= Number(p.endsAt)) throw new Error(`voting ends ${new Date(Number(p.endsAt) * 1000).toISOString()}, not yet`);
  if (Number(p.state) === 3 || Number(p.state) === 4) await sendAndLog(pub, "finish", main.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName: "finish", args: [state.id] }));
  const st = Number((await rd("proposal", [state.id])).state);
  assert(st === 5, `the proposal finished rejected, under the support line (state ${st})`);
  const seedOwed0 = await govRewards(pub, state.seed);
  if (!(await rd("positionOf", [state.seed.account])).removed) await sendAndLog(pub, "burnForfeited", main.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName: "burnForfeited", args: [state.seed.account] })).catch((e) => console.log(`  burnForfeited: ${e.shortMessage ?? e.message}`));
  assert((await govRewards(pub, state.seed)) >= seedOwed0, `the seed keeps the ${formatEther(seedOwed0)} HYPE it earned`);

  const [cloak0, hype0, gov0] = [await held(TCLOAK), await held(HYPE), await pub.getBalance({ address: GOVERNOR })];
  const voteOwed = await govRewards(pub, state.vote);
  const voteHeld = (await rd("positionOf", [state.vote.account])).amount;
  if (voteHeld === 0n && voteOwed === 0n) console.log("  the vote was released in an earlier run");
  else {
  const r = await govRelease(core, state.vote);
  const [cloak1, hype1, gov1] = [await held(TCLOAK), await held(HYPE), await pub.getBalance({ address: GOVERNOR })];
  assert(cloak1 - cloak0 === voteHeld, `the vote's ${formatEther(voteHeld)} tCLOAK is back as private notes`);
  assert(hype1 - hype0 === voteOwed && voteOwed > 0n, `and its ${formatEther(voteOwed)} HYPE as a private HYPE note`);
  assert(gov0 - gov1 === voteOwed && (await govRewards(pub, state.vote)) === 0n, "the governor's HYPE fell by exactly that");
  const rel = await pub.getTransaction({ hash: r[0] });
  assert(!notUs.includes(rel.from.toLowerCase()), `the release was sent by the live keeper (${rel.from})`);
  }
  const propOwed = await govRewards(pub, state.prop);
  const propHeld = (await rd("positionOf", [state.prop.account])).amount;
  const [hype2, cloak2] = [await held(HYPE), await held(TCLOAK)];
  if (propHeld > 0n || propOwed >= GOV_MIN_HYPE_NOTE) await govRelease(core, state.prop);
  if (propOwed >= GOV_MIN_HYPE_NOTE) assert((await held(HYPE)) - hype2 === propOwed, `the proposer's ${formatEther(propOwed)} HYPE back too`);
  else assert((await govRewards(pub, state.prop)) === propOwed && (await rd("positionOf", [state.prop.account])).amount === 0n, `the proposer's tCLOAK is back; its ${formatEther(propOwed)} HYPE is under the smallest note (${formatEther(GOV_MIN_HYPE_NOTE)}), so it stays owed for a later release`);
  if (propHeld > 0n) assert((await held(TCLOAK)) - cloak2 === propHeld, `the proposer's ${formatEther(propHeld)} tCLOAK back as notes`);
  writeMeasurements("live-govern", { id: String(state.id), voteOwed: formatEther(voteOwed ?? 0n), propOwed: formatEther(propOwed), seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPhase 2 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
}
process.exit(0);
