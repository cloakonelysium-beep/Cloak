// The post-quantum baseline: payment links v2 on a fork of Elysium testnet, in the post-quantum vault with real
// post-quantum proofs, set up the way the site's links.ts sets up a link's account (provers and vault by the record's
// layout), every claim sent by the keeper's relay.
//   - Alice shields HYPE and pays a locked 2-share link;
//   - the link opens with its passcode, both shares read "waiting" in one round;
//   - one share goes to a wallet that never held gas, the other into Bob's private balance; a second claim of a share
//     is refused, and the link reads spent.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/baseline-links.mjs
import { parseEther } from "viem";
import { GloamPrivate, buildClaimLinkV2, deployments, gloamPqProvers, linkV2Base, linkV2Check, linkV2Keys, linkV2Notes, linkV2State, newLinkSeed, openLinkV2, parseClaimLink, privateConfigFor } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, rejects, startAnvil, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const G = D.gloam;
const B = G.baseline;
const HYPE = "0x0000000000000000000000000000000000000000";

const t0 = performance.now();
const anvil = await startAnvil({ port: 8614, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, bob, keeper] = [who(1), who(2), who(8)];
const pub = alice.pub;
const timings = {};
try {
  console.log("The baseline on a fork of Elysium testnet: payment links in the post-quantum vault");
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, memoBoard: G.memoBoard, escrows: [B.router, G.bids, G.receive, G.fundsGate], gloamEscrows: [B.moveRouter, B.proofStage], hourlySpendWei: parseEther("5") });
  const provers = gloamPqProvers([`file://${GLOAM}/app/public/circuits`]);
  const submit = (call) => relay({ kind: call.kind, to: call.to, data: call.data });
  const cfg = { ...privateConfigFor(D), publicClient: pub, chainId: ELYSIUM_TESTNET_ID, provers, submit, logChunk: 1_000_000n };
  const A = await GloamPrivate.unlock(alice.wallet, cfg, { checkStable: false, search: false });
  const Bob = await GloamPrivate.unlock(bob.wallet, cfg, { checkStable: false, search: false });
  const coreA = A.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  const coreB = Bob.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  const held = async (core) => (await core.sync(), core.ownNotes(HYPE).reduce((a, n) => a + n.amount, 0n));
  const block = await pub.getBlockNumber();

  await coreA.shield(alice.wallet, HYPE, parseEther("0.5"));
  assert((await held(coreA)) === parseEther("0.5"), "Alice holds 0.5 HYPE privately in the post-quantum vault");

  // ── a locked link of 2 shares of 0.1 HYPE ──────────────────────────────────────────────────────────────────
  const seed = newLinkSeed();
  const base = await linkV2Base(seed, "Elysium");
  const each = parseEther("0.1");
  const notes = await linkV2Notes(base, 2, each, HYPE);
  let t = performance.now();
  for (const n of notes) await coreA.payToSecret(HYPE, each, n.secret);
  timings.fundMs = Math.round(performance.now() - t);
  const url = buildClaimLinkV2({ secret: seed, block, token: "HYPE", each, shares: 2, locked: true, check: linkV2Check(base) }, "https://cloak.example");
  assert(/#v[0-9A-Za-z]+$/.test(url), `the link funded with post-quantum transfers (${timings.fundMs} ms for both)`);

  // ── opened, as the Claim page does ────────────────────────────────────────────────────────────────────────
  const link = parseClaimLink(url);
  const opened = await linkV2Notes(await openLinkV2(link, "elysium"), link.shares, link.each, HYPE);
  assert((await linkV2State(pub, G.gloamVault, opened)).every((s) => s === "waiting"), "opened with its passcode: both shares waiting, in one round of reads");

  // ── claimed: the link's own account, as links.ts builds it (the record's vault, post-quantum) ───────────────
  const L = new GloamPrivate({ publicClient: pub, chainId: ELYSIUM_TESTNET_ID, gloamVault: { pool: G.gloamVault, poolBlock: G.block, pq: true }, payMemo: G.memoBoard, provers, submit, whype: G.whype, spendReceived: true, logChunk: 1_000_000n }, linkV2Keys(await openLinkV2(link, "elysium")));
  const LC = L.cores[0];
  const fresh = who(9).account.address;
  const before = await pub.getBalance({ address: fresh });
  t = performance.now();
  const claim = await LC.spendBearer(opened[0], fresh);
  timings.claimToWalletMs = Math.round(performance.now() - t);
  const got = (await pub.getBalance({ address: fresh })) - before;
  assert(got === parseEther("0.0995"), `one share to a wallet that never held gas: ${Number(got) / 1e18} HYPE (0.1 less the vault's 0.5%), in ${timings.claimToWalletMs} ms`);
  const froms = await Promise.all(claim.map(async (h) => (await pub.getTransaction({ hash: h })).from.toLowerCase()));
  assert(froms.length > 0 && froms.every((f) => f === keeper.account.address.toLowerCase()), `sent by the relay (${froms.length} of ${froms.length} transactions)`);
  await rejects(LC.spendBearer(opened[0], fresh), "the same share claimed again: refused, nothing moves twice");
  t = performance.now();
  await LC.spendBearer(opened[1], GloamPrivate.tagOf(await Bob.address()));
  timings.claimToPrivateMs = Math.round(performance.now() - t);
  assert((await held(coreB)) === each, `the other share into Bob's private balance, in ${timings.claimToPrivateMs} ms`);
  assert((await linkV2State(pub, G.gloamVault, opened)).every((s) => s === "spent"), "the link reads spent");

  writeMeasurements("baseline-links", { ...timings, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nbaseline-links passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
