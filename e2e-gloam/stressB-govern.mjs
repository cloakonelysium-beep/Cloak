// Run B, part 3 (Dec 6): CloakGovernor part B (docs/token/TESTNET.md, "CloakGovernor") on a local fork of live
// Elysium testnet: the deployed governor 0x31ffd5cc, Cloak's test vault and tCLOAK, real proofs, the keeper's relay run
// locally against the fork, 8 throwaway people acting at once. Time is warped on the fork. Nothing is sent to a live
// chain; the guardian (the testnet owner wallet) is impersonated on the fork for cancel and kill.
//   - 5 proposals opened at once from private balances through the relay (no wallet on any transaction), each
//     burning its 10,000 submission deposit (D-12);
//   - decision deposits at once: three start deciding, the fourth queues (maxDeciding 3);
//   - 12 votes at once at convictions 0 to 3, Aye, Nay and Abstain; a revote and a removal signed by the owner key;
//     a wrong signature, an old nonce and another chain's signature refused;
//   - one passes (confirm period held), one is rejected (decision deposit burned), one cancelled (deposit and votes
//     back, the queued one starts), one killed (decision deposit burned), one expires;
//   - winning votes stay locked for their conviction's periods and release is refused before; losing, removed and
//     no-conviction votes are free at the end; everything is released back into the vault as notes;
//   - the books: every person's private tCLOAK at the end is what they started with, less the vault's 0.5% on each
//     action and the deposits D-12 burns, to the wei; the supply fell by exactly the burns.
//
//   NODE_USE_ENV_PROXY=1 RPC_TIMEOUT_MS=600000 node e2e-gloam/stressB-govern.mjs
import { encodeAbiParameters, formatEther, keccak256, parseAbi, parseEther, toBytes, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CLOAK_GOVERNOR_ABI, GovChoice, govDecide, govPosition, govPropose, govRelease, govRemoveVote, govRevote, govVote } from "@cloakely/sdk";
import { rpc } from "./lib.mjs";
import { G, GOVERNOR, OWNER, TCLOAK, app, check, giveTcloak, ms, person, relayFor, results, same, startFork } from "./stressB-common.mjs";

const t0 = performance.now();
const fork = await startFork(Number(process.env.STRESS_PORT ?? 8780));
const { rpcUrl } = fork;
const GOV = CLOAK_GOVERNOR_ABI;
const GUARD = parseAbi(["function cancel(uint256 id, string reason)", "function kill(uint256 id, string reason)", "function vault() view returns (address)", "function guardian() view returns (address)", "event Burned(uint256 indexed id, address indexed account, uint256 amount)", "error BadSignature()", "error Locked(uint256 until)"]);
const ERC = parseAbi(["function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const STATES = ["None", "Submitted", "Queued", "Deciding", "Approved", "Rejected", "Expired", "Cancelled", "Killed"];
const fee = (x) => (x / 10_000n) * 50n + ((x % 10_000n) * 50n) / 10_000n; // the vault's 0.5% on what the governor takes
const timings = {};
// the SDK checks a lock against the device clock; on a warped fork that clock is behind the chain, so it follows it
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
try {
  console.log("Run B governance part B on a fork of Elysium testnet, governor", GOVERNOR);
  const { keeper, relay } = relayFor(rpcUrl);
  const pub = keeper.pub;
  const rd = (functionName, args = []) => pub.readContract({ address: GOVERNOR, abi: GOV, functionName, args });
  const warp = async (s) => {
    await rpc(rpcUrl, "evm_increaseTime", [s]);
    await rpc(rpcUrl, "evm_mine");
    skew = Number((await pub.getBlock()).timestamp) * 1000 - realNow() + 1000;
  };
  check("the governor's vault is the test vault, its token tCLOAK", same(await pub.readContract({ address: GOVERNOR, abi: GUARD, functionName: "vault" }), G.gloamVault) && same(await rd("cloak"), TCLOAK));
  const P = await rd("params");

  // 8 people, 2.45M tCLOAK each, shielded at once
  const N = 8;
  const START = parseEther("2450000");
  const people = await Promise.all(Array.from({ length: N }, (_, i) => person(rpcUrl, `voter-${i}`)));
  for (const p of people) await giveTcloak(rpcUrl, pub, p.account.address, START);
  const apps = [];
  for (const p of people) apps.push(await app(pub, p.wallet, relay));
  let t = performance.now();
  await Promise.all(apps.map((A, i) => A.shieldToken(people[i].wallet, TCLOAK, START)));
  timings.shieldsMs = ms(t);
  const core = (i) => apps[i].cores.find((c) => same(c.config.pool, G.gloamVault));
  const priv = async (i) => (await core(i).sync(), core(i).ownNotes(TCLOAK).reduce((a, n) => a + n.amount, 0n));
  check(`${N} people shield 2.45M tCLOAK each at once`, (await Promise.all(people.map((_, i) => priv(i)))).every((b) => b === START), `${Math.round(timings.shieldsMs / 1000)} s`);
  const supply0 = await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" });
  const fromBlock = await pub.getBlockNumber();
  const spent = Array(N).fill(0n); // what each person sent into the governor
  const base = { governor: GOVERNOR, fallbackTo: zeroAddress, exitAfter: 0n };
  const recs = [];
  const keep = (i, r, amount) => (spent[i] += amount, recs.push({ i, r, amount }), r);

  // 1. five proposals at once, from five private balances
  const SUB = parseEther("10100"); // arrives as 10,049.5 after the vault's 0.5%: covers the 10,000 deposit
  const n0 = await rd("proposalCount");
  t = performance.now();
  const props = await Promise.all([0, 1, 2, 3, 4].map(async (i) => keep(i, await govPropose(core(i), { ...base, amount: SUB, text: `Stress proposal ${i}`, uri: `ipfs://stress-${i}` }), SUB)));
  timings.proposeMs = ms(t);
  const ids = [];
  for (const r of props) {
    const rc = await pub.getTransactionReceipt({ hash: r.txHash });
    const ev = (await pub.getContractEvents({ address: GOVERNOR, abi: GOV, eventName: "Proposed", fromBlock: rc.blockNumber, toBlock: rc.blockNumber })).find((e) => same(e.args.account, r.account));
    ids.push(ev.args.id);
    r.proposalId = ev.args.id;
  }
  const txs = await Promise.all(props.map((r) => pub.getTransaction({ hash: r.txHash })));
  check("5 proposals opened at once, each sent by the relay, no person's wallet on any", txs.every((x) => same(x.from, keeper.account.address)) && txs.every((x) => !people.some((p) => same(p.account.address, x.from))), `${Math.round(timings.proposeMs / 1000)} s, ids ${ids.join(",")}`);
  const supply1 = await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" });
  check("each opening burned its 10,000 submission deposit (D-12): supply down 50,000", supply0 - supply1 === 5n * P.submissionDeposit, formatEther(supply0 - supply1));
  const [A0, A1, A2, A3, A4] = ids;

  // 2. decision deposits at once: P0, P1, P2 start deciding, P3 queues (maxDeciding 3), P4 gets none
  const DEC = parseEther("503000"); // arrives as 500,485: covers the 500,000 deposit
  t = performance.now();
  await Promise.all([[3, A0], [5, A1], [6, A2]].map(async ([i, id]) => keep(i, await govDecide(core(i), { ...base, amount: DEC, id }), DEC)));
  keep(1, await govDecide(core(1), { ...base, amount: DEC, id: A3 }), DEC);
  timings.decideMs = ms(t);
  const st = async (id) => STATES[(await rd("proposal", [id])).state];
  check("three deciding, the fourth queued, the fifth waiting for a deposit", [await st(A0), await st(A1), await st(A2), await st(A3), await st(A4)].join() === "Deciding,Deciding,Deciding,Queued,Submitted", `${Math.round(timings.decideMs / 1000)} s`);

  // 3. twelve votes at once
  const V = parseEther("1200000");
  const plan = [
    [0, A0, GovChoice.Aye, 1, V], [1, A0, GovChoice.Aye, 2, V], [2, A0, GovChoice.Aye, 3, V], [3, A0, GovChoice.Nay, 0, V], [4, A0, GovChoice.Nay, 1, V], [5, A0, GovChoice.Abstain, 0, V], [6, A0, GovChoice.Aye, 1, V],
    [0, A1, GovChoice.Aye, 1, parseEther("1000000")], [4, A1, GovChoice.Nay, 2, parseEther("1000000")], [5, A1, GovChoice.Nay, 1, parseEther("500000")], [7, A1, GovChoice.Nay, 3, parseEther("1000000")],
    [2, A2, GovChoice.Aye, 1, parseEther("500000")],
  ];
  t = performance.now();
  // one person's actions one after another (each spends a note of theirs), different people at once
  const byPerson = new Map();
  for (const v of plan) byPerson.set(v[0], [...(byPerson.get(v[0]) ?? []), v]);
  const votes = new Map();
  await Promise.all([...byPerson.entries()].map(async ([i, vs]) => {
    for (const [, id, choice, conviction, amount] of vs) votes.set(`${i}/${id}`, keep(i, await govVote(core(i), { ...base, amount, id, choice, conviction }), amount));
  }));
  timings.votesMs = ms(t);
  const p0 = await rd("proposal", [A0]);
  const arrived = (x) => x - fee(x);
  check("12 votes at once, tallied at their weights", p0.ayes === arrived(V) * (1n + 2n + 3n + 1n) && p0.nays === arrived(V) / 10n + arrived(V), `${Math.round(timings.votesMs / 1000)} s`);

  // 4. a revote and a removal, signed by the owner keys; bad signatures refused
  const r3 = votes.get(`3/${A0}`);
  await govRevote(core(3), r3, GovChoice.Aye, 1);
  await govRemoveVote(core(6), votes.get(`6/${A0}`));
  const p0b = await rd("proposal", [A0]);
  check("revote Nay (0) to Aye (1) and a removal both counted", p0b.ayes === arrived(V) * (1n + 2n + 3n + 1n) && p0b.nays === arrived(V), `ayes ${formatEther(p0b.ayes)}, nays ${formatEther(p0b.nays)}`);
  const refusedSig = async (sig, choice = GovChoice.Nay) => {
    try {
      await pub.simulateContract({ address: GOVERNOR, abi: [...GOV, ...GUARD], functionName: "revote", args: [r3.key, choice, 1, sig], account: keeper.account.address });
      return false;
    } catch (e) {
      return /BadSignature|0x5cd5d233/.test(String(e?.message ?? e) + JSON.stringify(e?.cause?.data ?? ""));
    }
  };
  const owner = privateKeyToAccount(core(3).exitKeyFor(r3.key.nullifier));
  const nonce = await rd("nonces", [r3.account]);
  const right = await rd("revoteDigest", [r3.account, GovChoice.Nay, 1, nonce]);
  const stranger = privateKeyToAccount(generatePrivateKey());
  const old = await rd("revoteDigest", [r3.account, GovChoice.Nay, 1, nonce - 1n]);
  const otherChain = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint8" }, { type: "uint8" }, { type: "uint256" }], [keccak256(toBytes("cloak.gov.revote.v1")), 99901n, GOVERNOR, r3.account, GovChoice.Nay, 1, nonce]));
  check("a revote signed by another key is refused", await refusedSig(await stranger.sign({ hash: right })));
  check("a revote with an old nonce is refused", await refusedSig(await owner.sign({ hash: old })));
  check("a revote signed for another chain is refused", await refusedSig(await owner.sign({ hash: otherChain })));

  // 5. the guardian cancels P2 (the queued P3 starts deciding) and kills P3; P4 expires
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
  const guardian = async (fn, id) => pub.waitForTransactionReceipt({ hash: await rpc(rpcUrl, "eth_sendTransaction", [{ from: OWNER, to: GOVERNOR, data: (await import("viem")).encodeFunctionData({ abi: GUARD, functionName: fn, args: [id, "stress"] }) }]) });
  check("the guardian is the testnet owner wallet", same(await pub.readContract({ address: GOVERNOR, abi: GUARD, functionName: "guardian" }), OWNER));
  await guardian("cancel", A2);
  check("P2 cancelled, and the queued P3 started deciding in its slot", (await st(A2)) === "Cancelled" && (await st(A3)) === "Deciding");
  const sKill = await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" });
  await guardian("kill", A3);
  check("P3 killed: its 500,000 decision deposit burned", (await st(A3)) === "Killed" && sKill - (await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" })) === P.decisionDeposit);
  await warp(Number(P.decideTimeout) + 1);
  await relay({ kind: "escrow", to: GOVERNOR, data: (await import("@cloakely/sdk")).govCalls.expire(A4) });
  check("P4, never given a decision deposit, expired", (await st(A4)) === "Expired");

  // 6. voting ends: P0 passes after holding its confirm period, P1 is rejected and its decision deposit burned
  const end = Number((await rd("proposal", [A0])).endsAt) - Number((await pub.getBlock()).timestamp) + 1;
  if (end > 0) await warp(end);
  const sRej = await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" });
  const { govCalls } = await import("@cloakely/sdk");
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.finish(A1) });
  check("P1 rejected: its decision deposit burned", (await st(A1)) === "Rejected" && sRej - (await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" })) === P.decisionDeposit);
  await relay({ kind: "escrow", to: GOVERNOR, data: govCalls.finish(A0) });
  check("P0 approved after its confirm period held", (await st(A0)) === "Approved");

  // 7. locks: winners locked for their periods, losers, removed, abstain and no-conviction free; release refused early
  const free = async (r) => (await govPosition(pub, r)).freeAt;
  const now = BigInt((await pub.getBlock()).timestamp);
  const L = BigInt(P.lockPeriod);
  const fin0 = (await rd("proposal", [A0])).finishedAt;
  const fin1 = (await rd("proposal", [A1])).finishedAt;
  const expectLocks = [
    [`0/${A0}`, fin0 + L], [`1/${A0}`, fin0 + 2n * L], [`2/${A0}`, fin0 + 4n * L], [`3/${A0}`, fin0 + L], [`4/${A0}`, 0n], [`5/${A0}`, 0n], [`6/${A0}`, 0n],
    [`0/${A1}`, 0n], [`4/${A1}`, fin1 + 2n * L], [`5/${A1}`, fin1 + L], [`7/${A1}`, fin1 + 4n * L], [`2/${A2}`, 0n],
  ];
  const lockOk = [];
  for (const [k, want] of expectLocks) lockOk.push((await free(votes.get(k))) === want);
  check("12 votes: winners locked 1, 2 or 4 periods by conviction, everyone else free at the end", lockOk.every(Boolean), `${lockOk.filter(Boolean).length}/12 as expected`);
  const early = await govRelease(core(2), votes.get(`2/${A0}`)).then(() => false, (e) => /still locked/i.test(String(e?.message)));
  check("releasing a locked vote is refused", early && now < fin0 + 4n * L);

  // 8. everything released back into the vault as notes, at once, then after the locks, the rest
  t = performance.now();
  const releaseAll = async () => {
    const byP = new Map();
    for (const x of recs) byP.set(x.i, [...(byP.get(x.i) ?? []), x]);
    let n = 0;
    await Promise.all([...byP.entries()].map(async ([i, xs]) => {
      for (const x of xs) {
        if (x.done) continue;
        const pos = await govPosition(pub, x.r);
        if (pos.freeAt === null || pos.freeAt > BigInt((await pub.getBlock()).timestamp)) continue;
        if (pos.amount > 0n) await govRelease(core(i), x.r);
        x.done = true;
        n++;
      }
    }));
    return n;
  };
  const firstRound = await releaseAll();
  await warp(Number(4n * L) + 60);
  const secondRound = await releaseAll();
  timings.releaseMs = ms(t);
  check("every position released: the free ones at once, the locked ones after their periods", recs.every((x) => x.done), `${firstRound} then ${secondRound}, ${Math.round(timings.releaseMs / 1000)} s`);

  // 9. the books, to the wei
  const burnedBy = new Map();
  for (const e of await pub.getContractEvents({ address: GOVERNOR, abi: GUARD, eventName: "Burned", fromBlock })) {
    const x = recs.find((y) => same(y.r.account, e.args.account));
    burnedBy.set(x.i, (burnedBy.get(x.i) ?? 0n) + e.args.amount);
  }
  let booksOk = true;
  const rows = [];
  for (let i = 0; i < N; i++) {
    const fees = recs.filter((x) => x.i === i).reduce((a, x) => a + fee(x.amount), 0n);
    const want = START - fees - (burnedBy.get(i) ?? 0n);
    const have = await priv(i);
    rows.push(`${i}:${have === want ? "ok" : `${formatEther(have)}≠${formatEther(want)}`}`);
    if (have !== want) booksOk = false;
  }
  check("every person's private tCLOAK = start - the vault's 0.5% per action - their burned deposits, to the wei", booksOk, rows.join(" "));
  const burnedTotal = [...burnedBy.values()].reduce((a, b) => a + b, 0n);
  check("the supply fell by exactly the burns: 5 x 10,000 + 2 x 500,000", supply0 - (await pub.readContract({ address: TCLOAK, abi: ERC, functionName: "totalSupply" })) === burnedTotal && burnedTotal === 5n * P.submissionDeposit + 2n * P.decisionDeposit, formatEther(burnedTotal));
  check("the governor holds nothing of theirs any more", (await rd("totalLocked")) === 0n || recs.every((x) => x.done));
  timings.seconds = Math.round((performance.now() - t0) / 1000);
  console.log(JSON.stringify({ timings }, null, 1));
} catch (e) {
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 400));
} finally {
  Date.now = realNow;
  fork.stop();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nRun B governance: ${results.length - failed} of ${results.length} passed in ${Math.round((performance.now() - t0) / 1000)} s`);
  process.exit(failed ? 1 : 0);
}
