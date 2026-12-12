// The post-quantum baseline: CloakGovernor with lockers earning HYPE (D-17), on a fork of Elysium testnet with the
// baseline's live contracts (the SDK's record) and real post-quantum proofs, every action sent by the keeper's relay.
//   - Alice holds tCLOAK privately in the post-quantum vault and proposes, seeds the decision deposit and votes, each
//     from its own one-time account;
//   - HYPE reaches the governor (as $CLOAK's holder rewards would): each action is owed its share by what it holds;
//   - the proposal ends (rejected: one vote is under the support line), the seed's counted part is burned and keeps the
//     HYPE it earned;
//   - Alice releases her vote: its tCLOAK back as notes and its HYPE as a HYPE note, both in the post-quantum vault,
//     and the governor's HYPE falls by exactly that.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/baseline-govern.mjs
import { createWalletClient, formatEther, http, parseAbi, parseEther } from "viem";
import { GloamPrivate, GovChoice, deployments, gloamPqProvers, govDecide, govPropose, govRelease, govRewards, govVote, privateConfigFor } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createSaleCheck, saleFactoriesOf } from "../services/keeper/sales.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, chainFor, clients, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const G = D.gloam;
const B = G.baseline;
const GOVERNOR = D.token.governor;
const TCLOAK = D.cloak.token;
const OWNER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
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

const t0 = performance.now();
const anvil = await startAnvil({ port: 8612, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, keeper] = [who(1), who(8)];
const pub = alice.pub;
const rd = (functionName, args = []) => pub.readContract({ address: GOVERNOR, abi: GOV, functionName, args });
try {
  console.log("The baseline on a fork of Elysium testnet: CloakGovernor, lockers earn the HYPE");
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
  const owner = createWalletClient({ chain: chainFor(rpcUrl, ELYSIUM_TESTNET_ID), account: OWNER, transport: http(rpcUrl) });
  const relay = createGloamRelay({ isCloakSale: createSaleCheck({ publicClient: pub, ...saleFactoriesOf(D) }), publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, memoBoard: G.memoBoard, escrows: [B.router, G.bids, G.receive, G.fundsGate, GOVERNOR], gloamEscrows: [B.moveRouter, B.proofStage], hourlySpendWei: parseEther("5") });
  let saved = [];
  const A = await GloamPrivate.unlock(alice.wallet, {
    ...privateConfigFor(D),
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    logChunk: 1_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  }, { checkStable: false, search: false });
  const core = A.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  const held = async (asset) => (await core.sync(), core.ownNotes(asset).reduce((a, n) => a + n.amount, 0n));

  // tCLOAK and a little HYPE into Alice's private balance (one deposit holds up to 2.5M tCLOAK)
  await sendAndLog(pub, "tCLOAK to Alice", owner.writeContract({ address: TCLOAK, abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [alice.account.address, 3_000_000n * ONE] }));
  for (const amt of [20_000n * ONE, 503_000n * ONE, 2_000_000n * ONE]) await A.shieldToken(alice.wallet, TCLOAK, amt);
  assert((await held(TCLOAK)) === 2_523_000n * ONE, "Alice holds 2.523M tCLOAK privately in the post-quantum vault, in three notes");

  // propose, seed, vote: each a note of tCLOAK into its own one-time account, sent by the relay
  const base = { governor: GOVERNOR, fallbackTo: "0x0000000000000000000000000000000000000000", exitAfter: 0n };
  const prop = await govPropose(core, { ...base, amount: 20_000n * ONE, text: "Baseline fork: lockers earn HYPE", uri: "" });
  const id = (await rd("proposalCount")) - 1n;
  const seed = await govDecide(core, { ...base, amount: 503_000n * ONE, id }); // arrives over the 500,000 deposit after the vault's 0.5%
  const vote = await govVote(core, { ...base, amount: 2_000_000n * ONE, id, choice: GovChoice.Aye, conviction: 0 });
  assert(Number((await rd("proposal", [id])).state) === 3, "the proposal is deciding once its decision deposit filled");
  const tx = await pub.getTransaction({ hash: vote.txHash });
  assert(tx.from.toLowerCase() === keeper.account.address.toLowerCase(), "the vote was sent by the relay: Alice's wallet appears nowhere");

  // HYPE reaches the governor: each action is owed its share of it by what it holds
  const H = parseEther("0.3");
  await sendAndLog(pub, "HYPE to the governor", owner.sendTransaction({ to: GOVERNOR, value: H }));
  await sendAndLog(pub, "collectHolderRewards", keeper.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName: "collectHolderRewards" }));
  const held3 = await Promise.all([prop, seed, vote].map(async (r) => (await rd("positionOf", [r.account])).amount));
  const total = await rd("totalLocked");
  const owed = await Promise.all([prop, seed, vote].map((r) => govRewards(pub, r)));
  const before = await pub.getBalance({ address: GOVERNOR });
  console.log(`  held ${held3.map((x) => formatEther(x)).join(", ")} of ${formatEther(total)}; owed ${owed.map((x) => formatEther(x)).join(", ")} HYPE`);
  assert(held3.every((h, i) => { const want = (H * h) / total; return owed[i] <= want && want - owed[i] <= 10n; }) && owed.reduce((a, b) => a + b, 0n) <= before, "each action is owed the HYPE by its share of what the governor holds, and the HYPE covers all of it");

  // voting ends; one vote is under the support line, so it's rejected
  const p = await rd("proposal", [id]);
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [Number(p.endsAt) + 1]);
  await rpc(rpcUrl, "evm_mine");
  await sendAndLog(pub, "finish", keeper.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName: "finish", args: [id] }));
  assert(Number((await rd("proposal", [id])).state) === 5, "the proposal is rejected (under the support line)");
  await sendAndLog(pub, "burnForfeited", keeper.wallet.writeContract({ address: GOVERNOR, abi: GOV, functionName: "burnForfeited", args: [seed.account] }));
  const seedOwed = await govRewards(pub, seed);
  assert(seedOwed >= owed[1], `the seed's counted part is burned, and it keeps the ${formatEther(seedOwed)} HYPE it earned`);

  // Alice releases her vote: tCLOAK back as notes, HYPE as a HYPE note, both private
  const [cloak0, hype0, gov0] = [await held(TCLOAK), await held(HYPE), await pub.getBalance({ address: GOVERNOR })];
  const voteOwed = await govRewards(pub, vote);
  const r = await govRelease(core, vote);
  const [cloak1, hype1, gov1] = [await held(TCLOAK), await held(HYPE), await pub.getBalance({ address: GOVERNOR })];
  assert(cloak1 - cloak0 === held3[2], `the vote's ${formatEther(held3[2])} tCLOAK is back as private notes`);
  assert(hype1 - hype0 === voteOwed && voteOwed > 0n, `and its ${formatEther(voteOwed)} HYPE as a private HYPE note`);
  assert(gov0 - gov1 === voteOwed && (await govRewards(pub, vote)) === 0n, "the governor's HYPE fell by exactly that, and the vote is owed nothing more");
  const rel = await pub.getTransaction({ hash: r[0] });
  assert(rel.from.toLowerCase() === keeper.account.address.toLowerCase(), "the release was sent by the relay");
  // the proposer's action too
  const propOwed = await govRewards(pub, prop);
  const hype2 = await held(HYPE);
  await govRelease(core, prop);
  assert((await held(HYPE)) - hype2 === propOwed, `the proposer's ${formatEther(propOwed)} HYPE back too`);

  writeMeasurements("baseline-govern", { owed: owed.map((x) => formatEther(x)), voteOwed: formatEther(voteOwed), seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nBaseline governor passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
