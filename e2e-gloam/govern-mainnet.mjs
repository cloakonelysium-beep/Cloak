// Governance on a fork of Elysium MAINNET with the governor that is live there, real proofs, and the relay set up with
// the exact lists mainnet's keeper has in render.yaml. Three people, two proposals:
//   A  proposed, its deposit seeded by two people, voted Yes (and changed), No and Abstain, one vote taken back; it
//      passes, pressed on by the keeper's own upkeep code; HYPE reaches the governor and each lock earns its share;
//      a person on a new device finds their votes from the chain alone and brings the $CLOAK and HYPE home;
//   B  proposed and voted down: the deposit is burned, the votes come back.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/govern-mainnet.mjs
import { readFileSync } from "node:fs";
import { encodeFunctionData, erc20Abi, formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { CLOAK_GOVERNOR_ABI as GOV, GloamPrivate, GovChoice, deployments, gloamPqProvers, govActivity, govPosition, govProposals, govRewards, privateConfigFor, proposalDoc, readProposalDoc } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createGovUpkeep } from "../services/keeper/govUpkeep.mjs";
import { assert, clients, rpc, startAnvil } from "./lib.mjs";

const CHAIN = 99901;
const D = deployments[CHAIN];
const G = D.token.governor;
const CLOAK = D.cloak.token;
const POOL_MANAGER = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1"; // holds $CLOAK's pool, so a fork can lend some
const ONE = 10n ** 18n;
const say = (m) => console.log(`  ${m}`);
const n = (x) => Number(formatEther(x)).toLocaleString("en", { maximumFractionDigits: 4 });
const grossOf = (net) => (net * 10_000n + 9_949n) / 9_950n;
const refused = async (f, what) => {
  const e = await f().then(() => null, (x) => x);
  assert(e, `refused: ${what} (${(e?.shortMessage ?? e?.message ?? "").split("\n")[0].slice(0, 90)})`);
};

// mainnet's section of render.yaml, as the keeper reads it
const yaml = readFileSync(new URL("../render.yaml", import.meta.url), "utf8");
const main = yaml.slice(yaml.indexOf("cloak-mainnet-keeper"));
const env = (k) => (main.match(new RegExp(`key: ${k}\\s+value: "([^"]+)"`)) ?? [])[1] ?? "";
const list = (k) => env(k).split(",").map((s) => s.trim()).filter(Boolean);

const anvil = await startAnvil({ port: Number(process.env.PORT ?? 8643), forkUrl: process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz", chainId: CHAIN });
const url = anvil.rpcUrl;
const realNow = Date.now.bind(Date);
try {
  console.log("Governance on a fork of Elysium mainnet, live governor", G);
  const person = () => clients(url, generatePrivateKey(), CHAIN);
  const [alice, bob, carol, keeper] = [person(), person(), person(), person()];
  for (const p of [alice, bob, carol, keeper]) await rpc(url, "anvil_setBalance", [p.account.address, "0x56bc75e2d63100000"]);
  const pub = alice.pub;
  const rd = (functionName, args = []) => pub.readContract({ address: G, abi: GOV, functionName, args });
  const bal = (a) => pub.readContract({ address: CLOAK, abi: erc20Abi, functionName: "balanceOf", args: [a] });
  await rpc(url, "anvil_impersonateAccount", [POOL_MANAGER]);
  await rpc(url, "anvil_setBalance", [POOL_MANAGER, "0x56bc75e2d63100000"]);
  const params = await rd("params");
  assert(params.submissionDeposit === 10_000n * ONE && params.decisionDeposit === 500_000n * ONE && params.lockPeriod === 604_800 && params.votingPeriod === 604_800, "mainnet's rules: 10,000 to propose, 500,000 to start a vote, 7 days of voting, 1 week lock steps");
  const fee = await pub.readContract({ address: D.gloam.gloamVault, abi: parseAbi(["function withdrawFeeBps() view returns (uint16)"]), functionName: "withdrawFeeBps" });
  assert(fee === 50, `the vault's fee is the 0.5% the page counts with (${fee} bps)`);
  const [per] = await pub.readContract({ address: D.gloam.gloamVault, abi: parseAbi(["function depositLimit(address) view returns (uint128, uint128)"]), functionName: "depositLimit", args: [CLOAK] });
  say(`$CLOAK goes into the vault in deposits of up to ${n(per)}`);

  const relay = createGloamRelay({
    publicClient: pub, walletClient: keeper.wallet, vault: env("GLOAM_VAULT") || D.gloam.gloamVault, launchVault: env("GLOAM_LAUNCH_VAULT") || D.gloam.launchVault, ecosystemVault: env("GLOAM_ECOSYSTEM_VAULT"),
    memoBoard: env("GLOAM_MEMO"), escrows: list("GLOAM_ESCROWS"), gloamEscrows: list("GLOAM_ROUTERS"), hourlySpendWei: parseEther("50"),
  });
  const gas = [];
  const submit = async (c) => {
    const h = await relay({ kind: c.kind, to: c.to, data: c.data });
    if (c.to.toLowerCase() === G.toLowerCase()) gas.push((await pub.waitForTransactionReceipt({ hash: h })).gasUsed);
    return h;
  };
  const open = async (who) => {
    const box = { saved: [], gov: [] };
    box.p = await GloamPrivate.unlock(who.wallet, { ...privateConfigFor(D), publicClient: pub, chainId: CHAIN, provers: gloamPqProvers(), submit, logChunk: 5_000_000n,
      records: { load: () => box.saved, save: (x) => (box.saved = x) }, govRecords: { load: () => box.gov, save: (x) => (box.gov = x) } }, { checkStable: false, search: false });
    await box.p.loadMarkets();
    return box;
  };
  const held = async (box, asset) => {
    let sum = 0n;
    for (const c of box.p.cores) { await c.sync(); sum += c.ownNotes(asset).reduce((a, x) => a + x.amount, 0n); }
    return sum;
  };
  const jump = async (t) => {
    await rpc(url, "evm_setNextBlockTimestamp", [t]);
    await rpc(url, "evm_mine");
    const off = t * 1000 - realNow();
    Date.now = () => realNow() + off;
  };
  const fund = async (who, box, amounts) => {
    const total = amounts.reduce((a, x) => a + x, 0n);
    const hash = await rpc(url, "eth_sendTransaction", [{ from: POOL_MANAGER, to: CLOAK, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [who.account.address, total] }) }]);
    assert((await pub.waitForTransactionReceipt({ hash })).status === "success", `${n(total)} $CLOAK lent on the fork`);
    for (const a of amounts) await box.p.shieldToken(who.wallet, CLOAK, a);
  };
  const [A, B, C] = await Promise.all([open(alice), open(bob), open(carol)]);
  await fund(alice, A, [grossOf(10_000n * ONE), grossOf(300_000n * ONE), 10_000_000n * ONE, 1_000_000n * ONE]);
  await fund(bob, B, [grossOf(10_000n * ONE), grossOf(200_000n * ONE), 2_000_000n * ONE, grossOf(500_000n * ONE)]);
  await fund(carol, C, [500_000n * ONE, 3_000_000n * ONE]);

  // ── proposal A ──
  const supply0 = await rd("circulating");
  const doc = proposalDoc({ title: "Raise the per-bid cap on launches", body: "From 10 to 20 HYPE.\n\nA test on a copy of the chain." });
  const pa = await A.p.govPropose(G, doc.text, doc.uri, grossOf(params.submissionDeposit));
  const [p0] = await govProposals(pub, G);
  const id = p0.id;
  assert(p0.state === "Submitted" && supply0 - (await rd("circulating")) >= params.submissionDeposit, "proposed, and the 10,000 $CLOAK is burned");
  const acts0 = await govActivity(pub, G, id, D.token.governorBlock);
  const read = readProposalDoc(acts0[0].uri, p0.content);
  assert(read.title === "Raise the per-bid cap on launches" && read.matches, "its title and text read back from the chain and match");
  const seedA = await A.p.govDecide(G, id, grossOf(300_000n * ONE));
  assert((await govProposals(pub, G))[0].state === "Submitted", "300,000 seeded: still waiting");
  await refused(() => C.p.govVote(G, id, GovChoice.Aye, 1, 500_000n * ONE), "a vote before voting opens");
  const seedB = await B.p.govDecide(G, id, grossOf(200_000n * ONE));
  assert((await govProposals(pub, G))[0].state === "Deciding", "the second person fills the deposit: voting opens");

  const voteA = await A.p.govVote(G, id, GovChoice.Aye, 0, 10_000_000n * ONE);
  await A.p.govRevote(voteA, GovChoice.Aye, 2);
  const voteB = await B.p.govVote(G, id, GovChoice.Nay, 1, 2_000_000n * ONE);
  const voteC = await C.p.govVote(G, id, GovChoice.Abstain, 0, 500_000n * ONE);
  const voteA2 = await A.p.govVote(G, id, GovChoice.Aye, 1, 1_000_000n * ONE);
  let p = (await govProposals(pub, G))[0];
  const net = (x) => x - (x * 50n) / 10_000n;
  assert(p.ayes === net(10_000_000n * ONE) * 2n + net(1_000_000n * ONE) && p.nays === net(2_000_000n * ONE) && p.support === net(11_000_000n * ONE) + net(500_000n * ONE), `counted: Yes ${n(p.ayes)} (one changed from no lock to x2), No ${n(p.nays)}, support ${n(p.support)}`);
  await A.p.govRemoveVote(voteA2);
  p = (await govProposals(pub, G))[0];
  assert(p.ayes === net(10_000_000n * ONE) * 2n, "a vote taken back stops counting");
  const c1 = await held(A, CLOAK);
  await A.p.govRelease(voteA2);
  assert((await held(A, CLOAK)) - c1 === net(1_000_000n * ONE), "and its $CLOAK is back in the private balance at once");
  await refused(() => A.p.govRelease(voteA), "bringing back a vote while voting is open");
  // nobody can act for someone else: Bob's account signs with other keys
  await refused(() => B.p.govRemoveVote(voteA), "someone else taking back Alice's vote");
  // who voted isn't in the calls: the wallets never touch the governor
  const acts = await govActivity(pub, G, id, D.token.governorBlock);
  const senders = new Set(await Promise.all(acts.map(async (a) => (await pub.getTransaction({ hash: a.txHash })).from.toLowerCase())));
  assert(senders.size === 1 && senders.has(keeper.account.address.toLowerCase()), `all ${acts.length} steps were sent by the relay, none by a voter's wallet`);

  await alice.wallet.sendTransaction({ to: G, value: ONE }); // as $CLOAK's holder rewards do
  const upkeep = createGovUpkeep({ publicClient: pub, governor: G, account: keeper.account, now: () => Math.floor(Date.now() / 1000), log: () => {},
    send: async (c) => { const h = await keeper.wallet.writeContract({ ...c, account: keeper.account }); await pub.waitForTransactionReceipt({ hash: h }); return h; } });
  assert(!(await upkeep.tick()).length, "the keeper has nothing to press while voting is open");
  await jump(Number(p.endsAt) + 1);
  const pressed = [...(await upkeep.tick())];
  p = (await govProposals(pub, G))[0];
  if (p.state === "Deciding") { await jump(Number(p.confirmingSince) + p.params.confirmPeriod + 1); pressed.push(...(await upkeep.tick())); p = (await govProposals(pub, G))[0]; }
  assert(p.state === "Approved", `it passed, pressed by the keeper (${pressed.join(", ")})`);

  // ── a new device: no records at all ──
  const A2 = await open(alice);
  assert(A2.p.govMine(G).length === 0, "Alice on a new device: nothing remembered");
  const got = await A2.p.govRestore(G, D.token.governorBlock);
  const kinds = A2.p.govMine(G).map((r) => `${r.kind} ${r.account}`).sort();
  const want = [seedA, voteA].map((r) => `${r.kind} ${r.account}`).sort();
  assert(got === 2 && JSON.stringify(kinds) === JSON.stringify(want), "found from the chain: her seed and her vote, not the one already back, and nobody else's");
  assert((await A2.p.govRestore(G, D.token.governorBlock)) === 0, "looking again adds nothing twice");
  const back = async (box, rec) => {
    const [c, h, owed] = [await held(box, CLOAK), await held(box, zeroAddress), await govRewards(pub, rec)];
    await box.p.govRelease(rec);
    return { cloak: (await held(box, CLOAK)) - c, hype: (await held(box, zeroAddress)) - h, owed };
  };
  const mine = (box, r) => box.p.govMine(G).find((x) => x.account === r.account);
  const s = await back(A2, mine(A2, seedA));
  assert(s.cloak >= 300_000n * ONE && s.hype === s.owed && s.hype > 0n, `passed: Alice's seed is back, ${n(s.cloak)} $CLOAK and ${n(s.hype)} HYPE it earned`);
  const sb = await back(B, seedB);
  assert(sb.cloak >= 200_000n * ONE, `Bob's part of the deposit too, ${n(sb.cloak)}`);
  const vb = await back(B, voteB);
  assert(vb.cloak === net(2_000_000n * ONE), "a losing vote is free at once");
  const vc = await back(C, voteC);
  assert(vc.cloak === net(500_000n * ONE), "so is an abstain");
  await refused(() => A2.p.govRelease(mine(A2, voteA)), "the winning vote before its 2 weeks are over");
  const free = (await govPosition(pub, voteA)).freeAt;
  assert(Number(free - p.finishedAt) === 2 * 604_800, "it stays locked exactly 2 weeks");
  await jump(Number(free) + 1);
  const va = await back(A2, mine(A2, voteA));
  assert(va.cloak === net(10_000_000n * ONE) && va.hype > 0n, `then it comes home from the new device: ${n(va.cloak)} $CLOAK and ${n(va.hype)} HYPE`);
  assert(A2.p.govMine(G).length === 0 && (await A2.p.govRestore(G, D.token.governorBlock)) === 0, "nothing left, and a new search doesn't bring the finished ones back");

  // ── proposal B, voted down ──
  const doc2 = proposalDoc({ title: "A bad idea", body: "Vote no." });
  await B.p.govPropose(G, doc2.text, doc2.uri, grossOf(params.submissionDeposit));
  const id2 = (await govProposals(pub, G))[0].id;
  const seed2 = await B.p.govDecide(G, id2, grossOf(500_000n * ONE));
  const no = await C.p.govVote(G, id2, GovChoice.Nay, 1, 3_000_000n * ONE);
  await jump(Number((await govProposals(pub, G))[0].endsAt) + 1);
  await keeper.wallet.writeContract({ address: G, abi: GOV, functionName: "finish", args: [id2] }).then((hash) => pub.waitForTransactionReceipt({ hash }));
  assert((await govProposals(pub, G))[0].state === "Rejected", "the second one is voted down");
  const lost = await govPosition(pub, seed2);
  assert(lost.burned >= 500_000n * ONE && lost.amount < 10n ** 15n, "its seeder sees the deposit as burned, not as $CLOAK to bring back");
  const dead = await bal("0x000000000000000000000000000000000000dEaD");
  const supply = await pub.readContract({ address: CLOAK, abi: erc20Abi, functionName: "totalSupply" });
  assert((await upkeep.tick()).includes(`burn ${id2}`) && !(await upkeep.tick()).length, "the keeper burns it, once");
  assert((await govPosition(pub, seed2)).burned >= 500_000n * ONE && (await B.p.govRestore(G, D.token.governorBlock)) === 0, "and a new search doesn't offer it");
  const burned = (await bal("0x000000000000000000000000000000000000dEaD")) - dead + supply - (await pub.readContract({ address: CLOAK, abi: erc20Abi, functionName: "totalSupply" }));
  assert(burned >= 500_000n * ONE, `its deposit is burned: ${n(burned)} $CLOAK`);
  await jump(Number((await govPosition(pub, no)).freeAt) + 1);
  assert((await back(C, no)).cloak === net(3_000_000n * ONE), "the winning No comes back after its week");
  say(`left in the governor: ${n(await rd("totalLocked"))} $CLOAK (rounding on the deposits)`);
  say(`gas of a governance call through the relay: ${Math.min(...gas.map(Number)).toLocaleString("en")} to ${Math.max(...gas.map(Number)).toLocaleString("en")}`);
  console.log("ALL PASSED");
} finally {
  Date.now = realNow;
  await anvil.stop?.();
}
