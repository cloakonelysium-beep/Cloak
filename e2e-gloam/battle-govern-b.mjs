// Battle-test of CloakGovernor on LIVE Elysium testnet, part B (D-08, docs/token/TESTNET.md section 4, "CloakGovernor"):
// proposing, deposits, votes, revote, removal, release and exit, all from private tCLOAK with real proofs, sent by a
// relay (the keeper's relay code, sending from the testnet main wallet). Part B passed 22 of 22 on a fork on Dec 6
// (stressB-govern.mjs); this is the same on the live chain, with real waiting instead of a warped clock.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/battle-govern-b.mjs
//
// Three throwaway people (keys kept in the scratch file named by GOV_B_KEYS, never committed). Since Dec 11 the
// decision deposit is seeded by two people (Bob, Dec 9) and A carries its title and text on chain (proposalDoc).
// It runs in two phases so each fits a 2-hour job: phase 1 (about 1.5 hours: setup, 1-hour voting) ends once the
// early release is refused and saves its state to GOV_B_STATE; `PHASE=2` waits out the 1-hour lock, releases the
// rest and checks the books. Spends about 0.05 test HYPE. Submission deposits always burn (D-12).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { encodeAbiParameters, formatEther, keccak256, parseAbi, parseEther, toBytes, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CLOAK_GOVERNOR_ABI, GloamPrivate, GovChoice, govCalls, govDecide, govPosition, govPropose, govRelease, govRemoveVote, govRevote, govVote, proposalDoc, proposalContent, readProposalDoc } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients, finalProver, sendAndLog } from "./lib.mjs";
import { D, G, V5, GOVERNOR, TCLOAK, OWNER, same } from "./stressB-common.mjs";

const RPC = ELYSIUM_TESTNET_RPC;
const GOV = CLOAK_GOVERNOR_ABI;
const X = parseAbi(["function totalSupply() view returns (uint256)", "function transfer(address,uint256) returns (bool)", "event Burned(uint256 indexed id, address indexed account, uint256 amount)", "error BadSignature()"]);
const STATES = ["None", "Submitted", "Queued", "Deciding", "Approved", "Rejected", "Expired", "Cancelled", "Killed"];
const fee = (x) => (x / 10_000n) * 50n + ((x % 10_000n) * 50n) / 10_000n;
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const main = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const pub = main.pub;
if (!same(main.account.address, OWNER)) throw new Error("DEPLOYER_PK isn't the testnet main wallet");
const rd = (functionName, args = []) => pub.readContract({ address: GOVERNOR, abi: GOV, functionName, args });
const supply = () => pub.readContract({ address: TCLOAK, abi: X, functionName: "totalSupply" });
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

// people: keys kept in a scratch file so a crash can be resumed by hand
const KEYS = process.env.GOV_B_KEYS ?? "/tmp/cloak-gov-b-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const people = keys.map((k) => clients(RPC, k, ELYSIUM_TESTNET_ID));
// the test vault takes at most 2.5M tCLOAK per deposit, so person 0 holds notes of 2.5M and votes with three of them
const START = [parseEther("8100000"), parseEther("600000"), parseEther("320000")];
const PHASE = process.env.PHASE === "2" ? 2 : 1;
const STATE = process.env.GOV_B_STATE ?? "/tmp/cloak-gov-b-state.json";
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

const t0 = Date.now();
try {
  console.log(`Governor part B phase ${PHASE} on live testnet, governor ${GOVERNOR}. Main wallet ${formatEther(await pub.getBalance({ address: OWNER }))} HYPE.`);
  const P = await rd("params");
  if (PHASE === 2) {
    await phaseTwo(P);
  } else {
  // 1. three people, tCLOAK and a little gas each, shielded
  for (const [i, p] of people.entries()) {
    await sendAndLog(pub, `gas for person ${i}`, main.wallet.sendTransaction({ to: p.account.address, value: parseEther("0.008"), account: main.account }));
    await sendAndLog(pub, `tCLOAK for person ${i}`, main.wallet.writeContract({ address: TCLOAK, abi: X, functionName: "transfer", args: [p.account.address, START[i]], account: main.account }));
  }
  const apps = [];
  for (const p of people) apps.push(await appFor(p.wallet));
  for (const [i, A] of apps.entries()) await A.shieldToken(people[i].wallet, TCLOAK, START[i]);
  const core = (i) => apps[i].cores[0];
  const priv = async (i) => (await core(i).sync(), core(i).ownNotes(TCLOAK).reduce((a, n) => a + n.amount, 0n));
  check("3 people hold tCLOAK privately", (await Promise.all([0, 1, 2].map(priv))).every((b, i) => b === START[i]));
  const fromBlock = await pub.getBlockNumber();
  const base = { governor: GOVERNOR, fallbackTo: zeroAddress, exitAfter: 0n };
  const recs = [];
  const keep = (i, r, amount) => (recs.push({ i, r, amount }), r);
  const s0 = await supply();

  // 2. two proposals from private balances
  const SUB = parseEther("10100");
  const idOf = async (r) => {
    const rc = await pub.getTransactionReceipt({ hash: r.txHash });
    return (await pub.getContractEvents({ address: GOVERNOR, abi: GOV, eventName: "Proposed", fromBlock: rc.blockNumber, toBlock: rc.blockNumber })).find((e) => same(e.args.account, r.account)).args.id;
  };
  const docA = proposalDoc({ title: "Live part B: proposal A", body: "A test proposal on testnet. Its title and text travel on chain with it." }); // no "also published" link: a test has nowhere real to point
  const pa = keep(0, await govPropose(core(0), { ...base, amount: SUB, ...docA }), SUB);
  const pb = keep(1, await govPropose(core(1), { ...base, amount: SUB, text: "Live part B: proposal B", uri: "" }), SUB); // the old way: no text on chain, and no link
  const A = await idOf(pa);
  const B = await idOf(pb);
  const txs = await Promise.all([pa, pb].map((r) => pub.getTransaction({ hash: r.txHash })));
  check("2 proposals opened from private balances, sent by the relay, no person's wallet on them", txs.every((x) => same(x.from, OWNER)), `ids ${A}, ${B}`);
  check("each opening burned its 10,000 submission deposit (D-12)", s0 - (await supply()) === 2n * P.submissionDeposit);
  const evA = (await pub.getContractEvents({ address: GOVERNOR, abi: GOV, eventName: "Proposed", args: { id: A }, fromBlock })).at(-1);
  const readA = readProposalDoc(evA?.args.uri, (await rd("proposal", [A])).content);
  check("A's title and text are on chain and match its content hash", readA.matches && readA.title === "Live part B: proposal A" && (await rd("proposal", [A])).content === proposalContent(docA.text));

  // 3. two people seed A's decision deposit: the first share leaves it waiting, the second fills it and voting starts
  const SEED1 = parseEther("200000");
  keep(1, await (await core(1).sync(), govDecide)(core(1), { ...base, amount: SEED1, id: A }), SEED1);
  let pS = await rd("proposal", [A]);
  check("a first seed counts toward the deposit and A still waits", (await st(A)) === "Submitted" && pS.seeded === SEED1 - fee(SEED1) && pS.seeders === 1n, `${formatEther(pS.seeded)} of ${formatEther(P.decisionDeposit)}`);
  const SEED2 = parseEther("400000"); // more than is left: only what's left counts, the rest comes back on release
  keep(0, await (await core(0).sync(), govDecide)(core(0), { ...base, amount: SEED2, id: A }), SEED2);
  pS = await rd("proposal", [A]);
  check("a second seed fills it, only what was left counts, and A is deciding; B waits", (await st(A)) === "Deciding" && pS.seeded === P.decisionDeposit && pS.seeders === 2n && (await st(B)) === "Submitted");

  // 4. votes at conviction 1 and 0, Aye and Nay
  const BIG = parseEther("2400000");
  const SMALL = parseEther("300000");
  const big = [];
  for (let k = 0; k < 3; k++) big.push(keep(0, await (await core(0).sync(), govVote)(core(0), { ...base, amount: BIG, id: A, choice: GovChoice.Aye, conviction: 1 }), BIG));
  const v0 = big[0];
  const v1 = keep(1, await (await core(1).sync(), govVote)(core(1), { ...base, amount: SMALL, id: A, choice: GovChoice.Aye, conviction: 0 }), SMALL);
  const v2 = keep(2, await (await core(2).sync(), govVote)(core(2), { ...base, amount: SMALL, id: A, choice: GovChoice.Nay, conviction: 0 }), SMALL);
  const arrived = (x) => x - fee(x);
  let pA = await rd("proposal", [A]);
  check("5 votes tallied at their weights (conviction 0 counts a tenth)", pA.ayes === 3n * arrived(BIG) + arrived(SMALL) / 10n && pA.nays === arrived(SMALL) / 10n, `ayes ${formatEther(pA.ayes)}, nays ${formatEther(pA.nays)}`);

  // 5. a revote and a removal, signed by the owner keys; bad signatures refused
  await (await core(2).sync(), govRevote)(core(2), v2, GovChoice.Abstain, 0);
  await (await core(1).sync(), govRemoveVote)(core(1), v1);
  pA = await rd("proposal", [A]);
  check("revote Nay to Abstain and a removal both counted", pA.nays === 0n && pA.ayes === 3n * arrived(BIG), `ayes ${formatEther(pA.ayes)}, nays ${formatEther(pA.nays)}`);
  const refused = async (sig) => {
    try {
      await pub.simulateContract({ address: GOVERNOR, abi: [...GOV, ...X], functionName: "revote", args: [v2.key, GovChoice.Nay, 0, sig], account: OWNER });
      return false;
    } catch (e) {
      return /BadSignature|0x5cd5d233/.test(String(e?.message ?? e) + JSON.stringify(e?.cause?.data ?? ""));
    }
  };
  const owner2 = privateKeyToAccount(core(2).exitKeyFor(v2.key.nullifier));
  const nonce = await rd("nonces", [v2.account]);
  const right = await rd("revoteDigest", [v2.account, GovChoice.Nay, 0, nonce]);
  const old = await rd("revoteDigest", [v2.account, GovChoice.Nay, 0, nonce - 1n]);
  const other = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint8" }, { type: "uint8" }, { type: "uint256" }], [keccak256(toBytes("cloak.gov.revote.v1")), 99901n, GOVERNOR, v2.account, GovChoice.Nay, 0, nonce]));
  check("a revote signed by another key is refused", await refused(await privateKeyToAccount(generatePrivateKey()).sign({ hash: right })));
  check("a revote with an old nonce is refused", await refused(await owner2.sign({ hash: old })));
  check("a revote signed for another chain is refused", await refused(await owner2.sign({ hash: other })));

  // 6. B never gets a decision deposit and expires
  const pB = await rd("proposal", [B]);
  await waitUntil(Number(pB.submittedAt ?? 0n) + Number(P.decideTimeout) + 5, "B's decision timeout");
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.expire(B) });
  check("B, never given a decision deposit, expired", (await st(B)) === "Expired");

  // 7. A ends: approved after its confirm period held
  pA = await rd("proposal", [A]);
  await waitUntil(Number(pA.endsAt) + 5, "A's voting period");
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.finish(A) });
  check("A approved after its confirm period held", (await st(A)) === "Approved");
  const finA = (await rd("proposal", [A])).finishedAt;

  // 8. locks: the winning conviction-1 vote locked one period, the rest free; release refused early
  check("the conviction-1 Ayes are locked one period after A finished", (await Promise.all(big.map((v) => govPosition(pub, v)))).every((x) => x.freeAt === finA + BigInt(P.lockPeriod)));
  check("the removed vote and the abstain are free", (await govPosition(pub, v1)).freeAt !== null && (await govPosition(pub, v2)).freeAt <= BigInt(await chainNow()));
  const early = await (await core(0).sync(), govRelease)(core(0), v0).then(() => false, (e) => /still locked/i.test(String(e?.message)));
  check("releasing the locked vote early is refused", early);
  for (const x of recs) {
    const pos = await govPosition(pub, x.r);
    if (pos.freeAt !== null && pos.freeAt <= BigInt(await chainNow())) {
      if (pos.amount > 0n) await (await core(x.i).sync(), govRelease)(core(x.i), x.r);
      x.done = true;
    }
  }
  check("everything already free released back into the vault", recs.filter((x) => x.done).length === recs.length - big.length, `${recs.filter((x) => x.done).length} of ${recs.length}`);
  writeFileSync(STATE, JSON.stringify({ recs, fromBlock, finA, A }, big2s), { mode: 0o600 });
  console.log(`  phase 1 done. Run PHASE=2 after ${new Date(Number(finA + BigInt(P.lockPeriod)) * 1000).toISOString()}`);
  }
} catch (e) {
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 400));
} finally {
  console.log(`\nGovernor part B live, phase ${PHASE}: ${log.length - failed} of ${log.length} passed in ${Math.round((Date.now() - t0) / 60000)} min`);
  writeFileSync(new URL(`./battle-govern-b${PHASE === 2 ? "2" : ""}.last.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), governor: GOVERNOR, log }, null, 1));
  process.exit(failed ? 1 : 0);
}

/** Phase 2: the conviction-1 votes unlock after one lock period; release them and check every person's books. */
async function phaseTwo(P) {
  const { recs, fromBlock, finA } = JSON.parse(readFileSync(STATE, "utf8"), s2big);
  const apps = [];
  for (const p of people) apps.push(await appFor(p.wallet));
  const core = (i) => apps[i].cores[0];
  const priv = async (i) => (await core(i).sync(), core(i).ownNotes(TCLOAK).reduce((a, n) => a + n.amount, 0n));

  // 9. release the rest back into the vault as notes, once the lock is over
  const release = async () => {
    for (const x of recs) {
      if (x.done) continue;
      const pos = await govPosition(pub, x.r);
      if (pos.freeAt === null || pos.freeAt > BigInt(await chainNow())) continue;
      if (pos.amount > 0n) await (await core(x.i).sync(), govRelease)(core(x.i), x.r);
      x.done = true;
    }
  };
  await waitUntil(Number(finA + BigInt(P.lockPeriod)) + 10, "the conviction-1 lock");
  await release();
  check("every position released back into the vault as notes", recs.every((x) => x.done));

  // 10. the books, to the wei
  const burned = new Map();
  for (const e of await pub.getContractEvents({ address: GOVERNOR, abi: X, eventName: "Burned", fromBlock })) {
    const x = recs.find((y) => same(y.r.account, e.args.account));
    if (x) burned.set(x.i, (burned.get(x.i) ?? 0n) + e.args.amount);
  }
  let books = true;
  const rows = [];
  for (const i of [0, 1, 2]) {
    const want = START[i] - recs.filter((x) => x.i === i).reduce((a, x) => a + fee(x.amount), 0n) - (burned.get(i) ?? 0n);
    const have = await priv(i);
    rows.push(`${i}:${have === want ? "ok" : `${formatEther(have)}≠${formatEther(want)}`}`);
    if (have !== want) books = false;
  }
  check("each person's private tCLOAK = start - the vault's 0.5% per action - their burned deposits, to the wei", books, rows.join(" "));
}
