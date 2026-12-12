// Battle-test of CloakGovernor on LIVE Elysium testnet, part C: the checks still unticked under "CloakGovernor" in
// docs/token/TESTNET.md after part B, each passed on a fork on Dec 6 (stressB-govern.mjs), now with real waiting:
//   - a fourth proposal queues while three are deciding (maxDeciding 3), and starts when one is cancelled;
//   - winning votes at convictions 2 to 6, each locked 2, 4, 8, 16 or 32 lock periods after the end (1 hour each on
//     testnet), release refused before, and brought back after;
//   - one proposal rejected, one cancelled, one killed: the seeds' counted part burned on reject and kill
//     (burnForfeited), the seeds and votes all back on cancel;
//   - a wrong key, an old nonce and another chain's signature refused on removeVote, release and exit; one real exit
//     in the clear to a fresh address;
//   - lowering the cap: an action above it refused, nothing held moves; the old cap queued back (applies after 3 days).
//
//   DEPLOYER_PK=… GOV_C_KEYS=<scratch>/gov-c-keys.json GOV_C_STATE=<scratch>/gov-c-state.json \
//     NODE_USE_ENV_PROXY=1 node e2e-gloam/battle-govern-c.mjs            # phase 1, about 2 hours
//   … PHASE=2 node e2e-gloam/battle-govern-c.mjs                           # any time after: releases what's free;
//                                                                          # once all is back, checks the books
//
// Seven throwaway people, keys in the scratch file GOV_C_KEYS (never committed). The guardian (the testnet main
// wallet, DEPLOYER_PK) cancels, kills and lowers the cap. Spends about 0.04 test HYPE.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { decodeErrorResult, encodeAbiParameters, encodeFunctionData, formatEther, keccak256, parseAbi, parseEther, toBytes, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CLOAK_GOVERNOR_ABI, GloamPrivate, GovChoice, govCalls, govDecide, govPosition, govPropose, govRelease, govRemoveVote, govRevote, govVote } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients, finalProver, sendAndLog } from "./lib.mjs";
import { D, G, V5, GOVERNOR, TCLOAK, OWNER, same } from "./stressB-common.mjs";

const RPC = ELYSIUM_TESTNET_RPC;
const EXTRA = parseAbi([
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function cancel(uint256 id, string reason)",
  "function kill(uint256 id, string reason)",
  "function lowerMaxLocked(uint256 to)",
  "function queueParams((uint128 submissionDeposit, uint128 decisionDeposit, uint32 decideTimeout, uint32 votingPeriod, uint32 confirmPeriod, uint32 enactDelay, uint32 lockPeriod, uint16 maxDeciding, uint16 minApprovalBps, uint16 minSupportBps) p, uint256 maxLocked_)",
  "function queuedParamsAt() view returns (uint256)",
  "function queued() view returns (uint256[])",
  "function deciding() view returns (uint256)",
  "event Burned(uint256 indexed id, address indexed account, uint256 amount)",
  "event Exited(address indexed account, address indexed to, uint256 amount)",
  "error Reentrancy()", "error BadKey()", "error BadAction()", "error BadState()", "error BadParams()", "error BadSignature()",
  "error NotGuardian()", "error TooEarly()", "error TooLate()", "error Short(uint256 have, uint256 want)", "error OverCap()",
  "error Locked(uint256 until)", "error NotSpent()",
]);
// testnet's governor from before D-17 (lockers' HYPE): release and finishDigest take the $CLOAK notes only
const BEFORE_REWARDS = parseAbi([
  "function release((bytes32 nullifier, uint256 amount, address ownerKey, address fallbackTo, uint256 exitAfter, bytes32 action) k, (bytes proof, bytes32 commitment, uint256 amount)[] ds, bytes sig)",
  "function finishDigest(address account, (bytes proof, bytes32 commitment, uint256 amount)[] ds) view returns (bytes32)",
]);
const GOV = [...CLOAK_GOVERNOR_ABI.filter((x) => !(x.type === "function" && (x.name === "release" || x.name === "finishDigest"))), ...BEFORE_REWARDS, ...EXTRA];
const STATES = ["None", "Submitted", "Queued", "Deciding", "Approved", "Rejected", "Expired", "Cancelled", "Killed"];
const fee = (x) => (x / 10_000n) * 50n + ((x % 10_000n) * 50n) / 10_000n;
const arrived = (x) => x - fee(x);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const main = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const pub = main.pub;
if (!same(main.account.address, OWNER)) throw new Error("DEPLOYER_PK isn't the testnet main wallet");
const rd = (functionName, args = []) => pub.readContract({ address: GOVERNOR, abi: GOV, functionName, args });
const supply = () => pub.readContract({ address: TCLOAK, abi: EXTRA, functionName: "totalSupply" });
const chainNow = async () => Number((await pub.getBlock()).timestamp);
const st = async (id) => STATES[(await rd("proposal", [id])).state];
const log = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  log.push({ name, ok: !!ok, detail, at: new Date().toISOString() });
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const waitUntil = async (t, what) => {
  for (;;) {
    const n = await chainNow();
    if (n >= t) return;
    console.log(`  … waiting ${Math.ceil((t - n) / 60)} min for ${what}`);
    await sleep(Math.min(300, t - n + 5));
  }
};
const guardian = async (what, functionName, args) =>
  sendAndLog(pub, what, main.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName, args, account: main.account }));
/** The governor's custom error a call would revert with, or null if it would go through. */
const wouldRevert = async (functionName, args) => {
  try {
    await pub.simulateContract({ address: GOVERNOR, abi: GOV, functionName, args, account: OWNER });
    return null;
  } catch (e) {
    const s = String(e?.message ?? e) + JSON.stringify(e?.cause?.data ?? "", (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    return s.match(/(BadSignature|OverCap|Locked|BadState|BadKey|Short|TooEarly|TooLate)/)?.[1] ?? s.slice(0, 120);
  }
};
const errorOf = (e) => {
  const s = String(e?.shortMessage ?? e?.message ?? e);
  for (const hex of s.match(/0x[0-9a-f]{8,}/gi) ?? []) {
    try { return decodeErrorResult({ abi: EXTRA, data: hex }).errorName; } catch {}
  }
  return s.match(/(OverCap|BadState|Short|Locked)/)?.[1] ?? s.slice(0, 160);
};

const relay = createGloamRelay({
  publicClient: pub,
  walletClient: main.wallet,
  vault: G.gloamVault,
  launchVault: G.launchVault,
  ecosystemVault: G.ecosystemVault,
  extraVaults: [V5.launchVault2, V5.ecosystemVault2],
  memoBoard: G.memoBoard,
  escrows: [G.launchSwapV4, G.router, G.batcherV4, G.bids, G.receive, G.fundsGate, GOVERNOR, V5.router],
  hourlySpendWei: parseEther("1"),
});
const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };

// the people: 0 proposes (and tries the cap), 1 to 3 seed, 4 and 5 vote on the proposal that passes, 6 votes on the
// rejected and the cancelled ones
const START = [parseEther("2540400"), parseEther("803000"), parseEther("600000"), parseEther("753000"), parseEther("5000000"), parseEther("3000000"), parseEther("2000000")];
const N = START.length;
const KEYS = process.env.GOV_C_KEYS ?? "/tmp/cloak-gov-c-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : Array.from({ length: N + 1 }, () => generatePrivateKey()); // the last one only receives the exit
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const people = keys.slice(0, N).map((k) => clients(RPC, k, ELYSIUM_TESTNET_ID));
const exitTo = privateKeyToAccount(keys[N]).address;
// PHASE=resume finishes phase 1 from where a crash left it (GOV_C_STATE.crash), from the lock checks on
const PHASE = process.env.PHASE === "2" ? 2 : process.env.PHASE === "resume" ? "resume" : 1;
const STATE = process.env.GOV_C_STATE ?? "/tmp/cloak-gov-c-state.json";
const big2s = (_k, v) => (typeof v === "bigint" ? { __b: v.toString() } : v);
const s2big = (_k, v) => (v && typeof v === "object" && "__b" in v ? BigInt(v.__b) : v);

async function appFor(w) {
  let saved = [];
  const A = await GloamPrivate.unlock(w, {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: G.gloamVault, poolBlock: G.block },
    payMemo: G.memoBoard,
    provers,
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: D.whype,
    logChunk: 2_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  }, { checkStable: false, search: false });
  A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
  return A;
}
const apps = [];
const core = (i) => apps[i].cores[0];
const priv = async (i) => (await core(i).sync(), core(i).ownNotes(TCLOAK).reduce((a, n) => a + n.amount, 0n));
const signerOf = (i, r) => privateKeyToAccount(core(i).exitKeyFor(r.key.nullifier));
const enc = (types, values) => keccak256(encodeAbiParameters(types.map((type) => ({ type })), values));
const domain = (s) => keccak256(toBytes(s));
const OTHER_CHAIN = 99901n; // mainnet

const saveOnCrash = {};
const t0 = Date.now();
try {
  console.log(`Governor part C phase ${PHASE} on live testnet, governor ${GOVERNOR}. Main wallet ${formatEther(await pub.getBalance({ address: OWNER }))} HYPE.`);
  const P = await rd("params");
  for (const p of people) apps.push(await appFor(p.wallet));
  if (PHASE === 2) await phaseTwo(P);
  else if (PHASE === "resume") await resumeOne(P);
  else await phaseOne(P);
} catch (e) {
  if (PHASE !== 2 && saveOnCrash.recs?.length) writeFileSync(`${STATE}.crash`, JSON.stringify(saveOnCrash, big2s), { mode: 0o600 });
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 400));
} finally {
  console.log(`\nGovernor part C live, phase ${PHASE}: ${log.length - failed} of ${log.length} passed in ${Math.round((Date.now() - t0) / 60000)} min`);
  const out = new URL(`./battle-govern-c${PHASE === 2 ? "2" : ""}.last.json`, import.meta.url);
  const prev = PHASE === 2 && existsSync(out) ? JSON.parse(readFileSync(out, "utf8")).runs ?? [] : [];
  writeFileSync(out, JSON.stringify(PHASE === 2 ? { governor: GOVERNOR, runs: [...prev, { at: new Date().toISOString(), log }] } : { at: new Date().toISOString(), governor: GOVERNOR, log }, null, 1));
  process.exit(failed ? 1 : 0);
}

async function phaseOne(P) {
  // 1. seven people, tCLOAK and a little gas each, shielded
  for (const [i, p] of people.entries()) {
    await sendAndLog(pub, `gas for person ${i}`, main.wallet.sendTransaction({ to: p.account.address, value: parseEther("0.004"), account: main.account }));
    await sendAndLog(pub, `tCLOAK for person ${i}`, main.wallet.writeContract({ address: TCLOAK, abi: EXTRA, functionName: "transfer", args: [p.account.address, START[i]], account: main.account }));
  }
  for (const [i, A] of apps.entries()) await A.shieldToken(people[i].wallet, TCLOAK, START[i]);
  check(`${N} people hold tCLOAK privately`, (await Promise.all(START.map((_, i) => priv(i)))).every((b, i) => b === START[i]));
  const fromBlock = await pub.getBlockNumber();
  const base = { governor: GOVERNOR, fallbackTo: zeroAddress, exitAfter: 0n };
  const recs = (saveOnCrash.recs = []);
  const keep = (i, r, amount, tag) => (recs.push({ i, r, amount, tag }), r);
  const startDeciding = await rd("deciding");
  check("nothing else is deciding on the governor", startDeciding === 0n, `${startDeciding}`);
  const s0 = await supply();

  // 2. three proposals from person 0's private balance
  const SUB = parseEther("10100");
  const idOf = async (r) => {
    const rc = await pub.getTransactionReceipt({ hash: r.txHash });
    return (await pub.getContractEvents({ address: GOVERNOR, abi: GOV, eventName: "Proposed", fromBlock: rc.blockNumber, toBlock: rc.blockNumber })).find((e) => same(e.args.account, r.account)).args.id;
  };
  const propose = async (name) => {
    const r = keep(0, await (await core(0).sync(), govPropose)(core(0), { ...base, amount: SUB, text: `Live part C: ${name}`, uri: "" }), SUB, `propose ${name}`);
    return idOf(r);
  };
  const P1 = await propose("passes");
  const P2 = await propose("rejected");
  const P3 = await propose("cancelled");
  console.log(`  proposals ${P1}, ${P2}, ${P3}`);

  // 3. P1 seeded and deciding; then, at once, the votes on P1 (people 4 and 5) and the seeds of P2, P3 and P4
  const DEC = parseEther("503000"); // arrives as 500,485: covers the 500,000 deposit
  const seed = async (i, id, amount, tag) => keep(i, await (await core(i).sync(), govDecide)(core(i), { ...base, amount, id }), amount, tag);
  await seed(1, P1, DEC, "seed P1");
  check("P1 deciding", (await st(P1)) === "Deciding");
  const V = parseEther("1200000");
  const vote = async (i, id, choice, conviction, amount, tag) => keep(i, await (await core(i).sync(), govVote)(core(i), { ...base, amount, id, choice, conviction }), amount, tag);
  let P4;
  const lanes = [
    (async () => { for (const c of [2, 3, 4]) await vote(4, P1, GovChoice.Aye, c, V, `P1 aye c${c}`); })(),
    (async () => { for (const c of [5, 6]) await vote(5, P1, GovChoice.Aye, c, V, `P1 aye c${c}`); await vote(5, P1, GovChoice.Nay, 0, parseEther("300000"), "P1 nay c0 (signatures)"); })(),
    (async () => {
      await seed(1, P2, parseEther("300000"), "seed P2 a");
      await seed(2, P2, parseEther("250000"), "seed P2 b");
      await seed(2, P3, parseEther("300000"), "seed P3 a");
      await seed(3, P3, parseEther("250000"), "seed P3 b");
      P4 = await propose("killed");
      const three = [await st(P1), await st(P2), await st(P3)].every((s) => s === "Deciding");
      await seed(3, P4, DEC, "seed P4");
      check("a fourth proposal queues while three are deciding (maxDeciding 3)", three && (await st(P4)) === "Queued" && (await rd("deciding")) === 3n && (await rd("queued")).includes(P4), `P4 = ${P4}`);
    })(),
  ];
  const settled = await Promise.allSettled(lanes);
  for (const s of settled) if (s.status === "rejected") throw s.reason;
  const v = (tag) => recs.find((x) => x.tag === tag).r;
  let p1 = await rd("proposal", [P1]);
  const wantAyes = arrived(V) * (2n + 3n + 4n + 5n + 6n);
  check("5 Aye votes at convictions 2 to 6 tallied at 2x to 6x", p1.ayes === wantAyes && p1.nays === arrived(parseEther("300000")) / 10n, `ayes ${formatEther(p1.ayes)}`);

  // 4. person 6 votes on P2 (a small Aye, a winning Nay at conviction 2) and on P3
  await vote(6, P2, GovChoice.Aye, 0, parseEther("300000"), "P2 aye c0");
  await vote(6, P2, GovChoice.Nay, 2, parseEther("1000000"), "P2 nay c2");
  await vote(6, P3, GovChoice.Aye, 3, parseEther("500000"), "P3 aye c3 (exit)");

  // 5. bad signatures on removeVote: person 5's Nay is revoted (nonce 1), then three bad removals, then the real one
  const sv = v("P1 nay c0 (signatures)");
  await (await core(5).sync(), govRevote)(core(5), sv, GovChoice.Abstain, 0);
  const owner5 = signerOf(5, sv);
  const stranger = privateKeyToAccount(generatePrivateKey());
  let n = await rd("nonces", [sv.account]);
  const rmRight = await rd("removeDigest", [sv.account, n]);
  const rmOld = await rd("removeDigest", [sv.account, n - 1n]);
  const rmOther = enc(["bytes32", "uint256", "address", "address", "uint256"], [domain("cloak.gov.remove.v1"), OTHER_CHAIN, GOVERNOR, sv.account, n]);
  const rm = async (sig) => (await wouldRevert("removeVote", [sv.key, sig])) === "BadSignature";
  check("removeVote signed by another key: refused", await rm(await stranger.sign({ hash: rmRight })));
  check("removeVote with an old nonce: refused", n === 1n && (await rm(await owner5.sign({ hash: rmOld }))));
  check("removeVote signed for another chain: refused", await rm(await owner5.sign({ hash: rmOther })));
  await (await core(5).sync(), govRemoveVote)(core(5), sv);
  check("the real removal went through", (await govPosition(pub, sv)).removed === true);

  // 6. bad signatures on release and exit, on that removed vote (free at once, nonce 2)
  n = await rd("nonces", [sv.account]);
  const relRight = await rd("finishDigest", [sv.account, []]);
  const relOld = enc(["bytes32", "uint256", "address", "address", "uint256", "bytes32"], [domain("cloak.gov.finish.v1"), BigInt(ELYSIUM_TESTNET_ID), GOVERNOR, sv.account, n - 1n, keccak256("0x")]);
  const relOther = enc(["bytes32", "uint256", "address", "address", "uint256", "bytes32"], [domain("cloak.gov.finish.v1"), OTHER_CHAIN, GOVERNOR, sv.account, n, keccak256("0x")]);
  check("the release digest is rebuilt exactly as the governor builds it", relRight === enc(["bytes32", "uint256", "address", "address", "uint256", "bytes32"], [domain("cloak.gov.finish.v1"), BigInt(ELYSIUM_TESTNET_ID), GOVERNOR, sv.account, n, keccak256("0x")]));
  const rel = async (sig) => (await wouldRevert("release", [sv.key, [], sig])) === "BadSignature";
  check("release signed by another key: refused", await rel(await stranger.sign({ hash: relRight })));
  check("release with an old nonce: refused", n === 2n && (await rel(await owner5.sign({ hash: relOld }))));
  check("release signed for another chain: refused", await rel(await owner5.sign({ hash: relOther })));
  const exRight = await rd("exitDigest", [sv.account, exitTo, n]);
  const exOld = await rd("exitDigest", [sv.account, exitTo, n - 1n]);
  const exOther = enc(["bytes32", "uint256", "address", "address", "address", "uint256"], [domain("cloak.gov.exit.v1"), OTHER_CHAIN, GOVERNOR, sv.account, exitTo, n]);
  const ex = async (sig) => (await wouldRevert("exit", [sv.key, exitTo, sig])) === "BadSignature";
  check("exit signed by another key: refused", await ex(await stranger.sign({ hash: exRight })));
  check("exit with an old nonce: refused", await ex(await owner5.sign({ hash: exOld })));
  check("exit signed for another chain: refused", await ex(await owner5.sign({ hash: exOther })));
  check("the right signature would go through (release of nothing)", (await wouldRevert("release", [sv.key, [], await owner5.sign({ hash: relRight })])) === null);

  // 7. the guardian cancels P3 (the queued P4 starts), then kills P4; P4's seed's counted part is burned
  await guardian("cancel P3", "cancel", [P3, "part C: cancel"]);
  check("P3 cancelled, and the queued P4 started deciding in its slot", (await st(P3)) === "Cancelled" && (await st(P4)) === "Deciding");
  const p3free = await Promise.all(["seed P3 a", "seed P3 b", "P3 aye c3 (exit)"].map(async (t) => govPosition(pub, v(t))));
  check("P3's two seeds and its vote are free at once, whole (nothing burned)", p3free.every((x) => x.freeAt === 0n) && p3free[0].amount === arrived(parseEther("300000")) && p3free[1].amount === arrived(parseEther("250000")) && p3free[2].amount === arrived(parseEther("500000")));
  await guardian("kill P4", "kill", [P4, "part C: kill"]);
  check("P4 killed", (await st(P4)) === "Killed");
  const s4 = await supply();
  const k4 = v("seed P4");
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.burnForfeited(k4.account) });
  const pos4 = await govPosition(pub, k4);
  check("burnForfeited burned P4's seed's counted part, 500,000, and the rest stays its owner's", s4 - (await supply()) === P.decisionDeposit && pos4.amount === arrived(DEC) - P.decisionDeposit, `burned ${formatEther(s4 - (await supply()))}, left ${formatEther(pos4.amount)}`);
  check("burnForfeited a second time is refused", (await wouldRevert("burnForfeited", [k4.account])) === "BadState");

  // 8. a real exit in the clear: P3's vote to a fresh address
  const xr = v("P3 aye c3 (exit)");
  const xAmt = (await govPosition(pub, xr)).amount;
  const xSig = await signerOf(6, xr).sign({ hash: await rd("exitDigest", [xr.account, exitTo, await rd("nonces", [xr.account])]) });
  await relay({ kind: "escrow", to: GOVERNOR, data: encodeFunctionData({ abi: GOV, functionName: "exit", args: [xr.key, exitTo, xSig] }) });
  check("exit sent P3's vote's tCLOAK to a fresh address in the clear", (await pub.readContract({ address: TCLOAK, abi: EXTRA, functionName: "balanceOf", args: [exitTo] })) === xAmt && (await govPosition(pub, xr)).amount === 0n, formatEther(xAmt));
  recs.find((x) => x.r === xr).done = true;

  // 9. release what's free now: P3's seeds, the removed vote, P4's seed's remainder
  const releaseFree = async () => {
    let k = 0;
    for (const x of recs) {
      if (x.done) continue;
      const pos = await govPosition(pub, x.r);
      if (pos.freeAt === null || pos.freeAt > BigInt(await chainNow())) continue;
      if (pos.kind === 2 && !pos.removed && [5, 8].includes((await rd("proposal", [pos.proposalId])).state)) await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.burnForfeited(x.r.account) });
      if ((await govPosition(pub, x.r)).amount > 0n) await (await core(x.i).sync(), govRelease)(core(x.i), x.r);
      x.done = true;
      k++;
    }
    return k;
  };
  console.log(`  released ${await releaseFree()} free positions`);

  // 10. P1 and P2 end: P1 approved, P2 rejected and both its seeds' counted parts burned
  const end = Math.max(Number((await rd("proposal", [P1])).endsAt), Number((await rd("proposal", [P2])).endsAt));
  await waitUntil(end + 5, "P1's and P2's voting periods");
  const s2 = await supply();
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.finish(P2) });
  check("P2 rejected", (await st(P2)) === "Rejected");
  for (const t of ["seed P2 a", "seed P2 b"]) await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.burnForfeited(v(t).account) });
  const a = await govPosition(pub, v("seed P2 a"));
  const b = await govPosition(pub, v("seed P2 b"));
  check("P2's two seeds lost exactly their counted parts, 500,000 together, burned", s2 - (await supply()) === P.decisionDeposit && a.amount === 0n && b.amount === arrived(parseEther("250000")) - (P.decisionDeposit - arrived(parseEther("300000"))), `burned ${formatEther(s2 - (await supply()))}`);
  p1 = await rd("proposal", [P1]);
  if (p1.confirmingSince > 0n) await waitUntil(Number(p1.confirmingSince + BigInt(P.confirmPeriod)) + 5, "P1's confirm period");
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.finish(P1) });
  check("P1 approved after its confirm period held", (await st(P1)) === "Approved");
  const F1 = (await rd("proposal", [P1])).finishedAt;
  const F2 = (await rd("proposal", [P2])).finishedAt;
  const L = BigInt(P.lockPeriod);

  // 11. locks: each winning vote locked for its conviction's periods; everything else free; early release refused
  const want = [["P1 aye c2", F1 + 2n * L], ["P1 aye c3", F1 + 4n * L], ["P1 aye c4", F1 + 8n * L], ["P1 aye c5", F1 + 16n * L], ["P1 aye c6", F1 + 32n * L], ["P2 nay c2", F2 + 2n * L], ["P2 aye c0", 0n], ["seed P1", 0n]];
  const got = await Promise.all(want.map(async ([t]) => (await govPosition(pub, v(t))).freeAt));
  check("winning votes locked 2, 4, 8, 16 and 32 periods (convictions 2 to 6); the losing vote and the seed free", got.every((g, k) => g === want[k][1]), want.map(([t], k) => `${t}: ${got[k] === 0n ? "free" : new Date(Number(got[k]) * 1000).toISOString().slice(5, 16)}`).join(", "));
  check("releasing the conviction-6 vote now is refused by the SDK", await (await core(5).sync(), govRelease)(core(5), v("P1 aye c6")).then(() => false, (e) => /still locked/i.test(String(e?.message))));
  Object.assign(saveOnCrash, { fromBlock, s0, xAmt, F1, F2, P1, P2, P3, P4, exitTo });
  await finishOne(P, saveOnCrash);
}

/** Phase 1 from a crash: what the run had saved, then the lock checks on. */
async function resumeOne(P) {
  const ctx = JSON.parse(readFileSync(`${STATE}.crash`, "utf8"), s2big);
  saveOnCrash.recs = ctx.recs;
  const rcpt = await pub.getTransactionReceipt({ hash: ctx.recs[0].r.txHash });
  const ids = [...new Set(ctx.recs.map((x) => x.r.proposalId).filter((x) => x !== undefined))].sort((a, b) => (a < b ? -1 : 1));
  const [P1, P2, P3, P4] = ids;
  const fin = async (id) => (await rd("proposal", [id])).finishedAt;
  const ex = (await pub.getContractEvents({ address: GOVERNOR, abi: EXTRA, eventName: "Exited", fromBlock: rcpt.blockNumber })).find((e) => same(e.args.to, exitTo));
  Object.assign(ctx, { fromBlock: rcpt.blockNumber - 1n, s0: 0n, xAmt: ex.args.amount, F1: await fin(P1), F2: await fin(P2), P1, P2, P3, P4, exitTo });
  console.log(`  resumed: proposals ${ids.join(", ")}, ${ctx.recs.filter((x) => !x.done).length} positions still held`);
  await finishOne(P, ctx);
}

/** The end of phase 1: the governor refuses the early release, the cap is lowered, the free positions come back. */
async function finishOne(P, ctx) {
  const { recs, F1, P1 } = ctx;
  const base = { governor: GOVERNOR, fallbackTo: zeroAddress, exitAfter: 0n };
  const v = (tag) => recs.find((x) => x.tag === tag).r;
  const L = BigInt(P.lockPeriod);
  const releaseFree = async () => {
    let k = 0;
    for (const x of recs) {
      if (x.done) continue;
      const pos = await govPosition(pub, x.r);
      if (pos.freeAt === null || pos.freeAt > BigInt(await chainNow())) continue;
      if (pos.kind === 2 && !pos.removed && [5, 8].includes((await rd("proposal", [pos.proposalId])).state)) await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.burnForfeited(x.r.account) });
      if ((await govPosition(pub, x.r)).amount > 0n) await (await core(x.i).sync(), govRelease)(core(x.i), x.r);
      x.done = true;
      k++;
    }
    return k;
  };
  check("and by the governor", (await wouldRevert("release", [v("P1 aye c6").key, [], await signerOf(5, v("P1 aye c6")).sign({ hash: await rd("finishDigest", [v("P1 aye c6").account, []]) })])) === "Locked");

  // 12. lower the cap below what one more action needs: refused; nothing held moves
  const held = async () => ({ total: await rd("totalLocked"), bal: await pub.readContract({ address: TCLOAK, abi: EXTRA, functionName: "balanceOf", args: [GOVERNOR] }), pos: await Promise.all(recs.map(async (x) => (await govPosition(pub, x.r)).amount)) });
  const before = await held();
  const oldCap = await rd("maxLocked");
  const newCap = before.total + parseEther("1000000");
  await guardian("lower the cap", "lowerMaxLocked", [newCap]);
  const after = await held();
  check("cap lowered; nothing held moved (total, the governor's balance, every position)", (await rd("maxLocked")) === newCap && after.total === before.total && after.bal === before.bal && after.pos.every((x, k) => x === before.pos[k]), `cap ${formatEther(newCap)}, held ${formatEther(after.total)}`);
  await core(0).sync();
  const largest = core(0).ownNotes(TCLOAK).reduce((a, x) => (x.amount > a ? x.amount : a), 0n); // a whole note: no split needed
  // sent as an eth_call, not through the relay: the node's gas estimate hides custom errors ("unknown reason")
  const c0 = core(0);
  const sendIt = c0.config.submit;
  let capTry = "not tried";
  c0.config.submit = async (call) => {
    try {
      await pub.call({ account: OWNER, to: call.to, data: call.data });
      capTry = "went through";
    } catch (e) {
      const d = e?.cause?.data ?? e?.data ?? e?.walk?.((x) => x?.data)?.data;
      try { capTry = decodeErrorResult({ abi: EXTRA, data: d }).errorName; } catch { capTry = errorOf(e); }
    }
    throw new Error("checked only");
  };
  await govPropose(c0, { ...base, amount: largest, text: "Live part C: over the cap", uri: "" }).catch(() => {});
  c0.config.submit = sendIt;
  check(`an action of ${formatEther(largest)}, above the lowered cap, is refused (OverCap)`, largest > parseEther("1000000") && capTry === "OverCap" && (await rd("totalLocked")) === before.total, capTry);
  check("raising the cap at once is refused", (await wouldRevert("lowerMaxLocked", [oldCap])) !== null);
  await guardian("queue the old cap back (applies after 3 days)", "queueParams", [P, oldCap]);
  check("the old cap is queued back, to apply after 3 days", (await rd("queuedParamsAt")) > 0n);

  // 13. release what's free now, save the rest for phase 2
  console.log(`  released ${await releaseFree()} more free positions`);
  writeFileSync(STATE, JSON.stringify(ctx, big2s), { mode: 0o600 });
  const left = recs.filter((x) => !x.done);
  console.log(`  phase 1 done. ${left.length} locked: ${left.map((x) => x.tag).join(", ")}. Last free ${new Date(Number(F1 + 32n * L) * 1000).toISOString()}`);
}

/** Phase 2: release whatever has come free; once everything is back, check every person's books to the wei. */
async function phaseTwo() {
  const S = JSON.parse(readFileSync(STATE, "utf8"), s2big);
  const { recs, fromBlock } = S;
  const now = BigInt(await chainNow());
  let k = 0;
  for (const x of recs) {
    if (x.done) continue;
    const pos = await govPosition(pub, x.r);
    if (pos.freeAt === null || pos.freeAt > now) {
      const early = pos.freeAt !== null && (await wouldRevert("release", [x.r.key, [], await signerOf(x.i, x.r).sign({ hash: await rd("finishDigest", [x.r.account, []]) })])) === "Locked";
      check(`${x.tag}: still locked until ${new Date(Number(pos.freeAt ?? 0n) * 1000).toISOString()}, release refused`, early);
      continue;
    }
    await (await core(x.i).sync(), govRelease)(core(x.i), x.r);
    check(`${x.tag}: released after its lock, ${formatEther(pos.amount)} back as notes`, (await govPosition(pub, x.r)).amount === 0n);
    x.done = true;
    k++;
  }
  writeFileSync(STATE, JSON.stringify(S, big2s), { mode: 0o600 });
  if (recs.some((x) => !x.done)) return console.log(`  ${k} released this time; ${recs.filter((x) => !x.done).length} still locked`);

  const burned = new Map();
  for (const e of await pub.getContractEvents({ address: GOVERNOR, abi: EXTRA, eventName: "Burned", fromBlock })) {
    const x = recs.find((y) => same(y.r.account, e.args.account));
    if (x) burned.set(x.i, (burned.get(x.i) ?? 0n) + e.args.amount);
  }
  const burnedAll = [...burned.values()].reduce((a, b) => a + b, 0n);
  const P = await rd("params");
  check("burned in all: 4 submission deposits and 2 decision deposits (P2 rejected, P4 killed)", burnedAll === 4n * P.submissionDeposit + 2n * P.decisionDeposit, formatEther(burnedAll));
  let books = true;
  const rows = [];
  for (let i = 0; i < N; i++) {
    const want = START[i] - recs.filter((x) => x.i === i).reduce((a, x) => a + fee(x.amount), 0n) - (burned.get(i) ?? 0n) - (i === 6 ? S.xAmt : 0n);
    const have = await priv(i);
    rows.push(`${i}:${have === want ? "ok" : `${formatEther(have)}≠${formatEther(want)}`}`);
    if (have !== want) books = false;
  }
  check("each person's private tCLOAK = start - the vault's 0.5% per action - their burned deposits - what they exited, to the wei", books, rows.join(" "));
  const mine = await Promise.all(recs.map(async (x) => (await govPosition(pub, x.r)).amount));
  check("the governor holds nothing of theirs any more", mine.every((x) => x === 0n));
}
