// The post-quantum baseline: a premium launch on live Elysium testnet, small, through the live keeper (its relay for
// every private spend, its loop for opening bids, settling and admitting; this script steps in only if it's slow).
//   - the main wallet makes a premium launch on CloakFactory (1M for sale, a 5 minute reveal window);
//   - Alice holds 1.5M tCLOAK privately in the post-quantum vault and bids privately as a holder; Bob bids publicly;
//     a wallet without private tCLOAK can't bid as a holder;
//   - the bids open from drand, the launch settles and is admitted to CloakLaunchVault;
//   - Alice's app finishes the bid: tokens back as a note in CloakLaunchVault, the refund as HYPE; she sells part of
//     them privately through CloakRouter.
// Keys are written down before anything is funded (LAUNCH_KEYS). About 0.02 HYPE from the main wallet.
//
//   DEPLOYER_PK=… NODE_USE_ENV_PROXY=1 node e2e-gloam/live-launch.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { Cloak, GloamPrivate, deployments, drandRoundTime, gloamPqProvers, gloamRelaySubmitter, privateConfigFor } from "@cloakely/sdk";
import { CIRCUITS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, sendAndLog, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const G = D.gloam;
const B = G.baseline;
const TCLOAK = D.cloak.token;
const ONE = 10n ** 18n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fundsProver = (input) => snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));

const KEYS = process.env.LAUNCH_KEYS ?? "/tmp/cloak-live-launch-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : { alice: generatePrivateKey(), bob: generatePrivateKey() };
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK (the main testnet wallet)");
const main = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const alice = clients(ELYSIUM_TESTNET_RPC, keys.alice, ELYSIUM_TESTNET_ID);
const bob = clients(ELYSIUM_TESTNET_RPC, keys.bob, ELYSIUM_TESTNET_ID);
const pub = main.pub;
const notUs = [main, alice, bob].map((c) => c.account.address.toLowerCase());
const t0 = performance.now();
const chainNow = async () => Number((await pub.getBlock()).timestamp);
const waitChain = async (t) => {
  while ((await chainNow()) < t) await sleep(3000);
};
const topUp = async (c, want, label) => {
  const have = await pub.getBalance({ address: c.account.address });
  if (have < want) await sendAndLog(pub, `HYPE for ${label}`, main.wallet.sendTransaction({ to: c.account.address, value: want - have }));
};

console.log(`Live premium launch on the baseline, through ${D.relayerUrl}. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE. Keys in ${KEYS}`);

// Alice's private account, as the app opens it, through the live relay
// the app's records (a bid's one-time account and secrets) kept on disk: without them a private bid can only exit to the
// fallback 30 days after its reveal
const RECORDS = process.env.LAUNCH_RECORDS ?? "/tmp/cloak-live-launch-records.json";
const b2s = (_k, v) => (typeof v === "bigint" ? { __b: v.toString() } : v);
const s2b = (_k, v) => (v && typeof v === "object" && "__b" in v ? BigInt(v.__b) : v);
let saved = existsSync(RECORDS) ? JSON.parse(readFileSync(RECORDS, "utf8"), s2b) : [];
const A = await GloamPrivate.unlock(alice.wallet, {
  ...privateConfigFor(D),
  publicClient: pub,
  chainId: ELYSIUM_TESTNET_ID,
  provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
  submit: gloamRelaySubmitter(D.relayerUrl),
  logChunk: 2_000_000n,
  records: { load: () => saved, save: (x) => ((saved = x), writeFileSync(RECORDS, JSON.stringify(x, b2s), { mode: 0o600 })) },
}, { checkStable: false, search: false });
await A.loadMarkets();
A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
const core = (v) => A.cores.find((c) => c.config.pool.toLowerCase() === v.toLowerCase());
const held = async (v, asset) => {
  const c = core(v);
  await c.sync();
  return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
};
// fund only what this run will use: gas for Alice (and HYPE to shield if her private balance is short), Bob's bid
const RESUMING = !!process.env.RESUME;
const shortHype = (await held(G.gloamVault, zeroAddress)) < parseEther("0.005");
await topUp(alice, parseEther("0.004") + (shortHype ? parseEther("0.006") : 0n), "Alice");
if (!RESUMING) await topUp(bob, parseEther("0.0065"), "Bob"); // a public bid deposits its cost rounded up to a bucket (0.005 here), plus gas
const HOLD = 1_500_000n * ONE;
if ((await held(G.gloamVault, TCLOAK)) < HOLD) {
  await sendAndLog(pub, "tCLOAK to Alice", main.wallet.writeContract({ address: TCLOAK, abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [alice.account.address, HOLD] }));
  await A.shieldToken(alice.wallet, TCLOAK, HOLD);
}
if ((await held(G.gloamVault, zeroAddress)) < parseEther("0.005")) await A.shieldHype(alice.wallet, parseEther("0.006"));
assert((await held(G.gloamVault, TCLOAK)) >= HOLD, "Alice holds 1.5M tCLOAK privately in the post-quantum vault");

// a premium launch, as the create page makes one. RESUME=auction,token,block picks up a launch whose bids are in
const creator = Cloak.forNetwork(pub, main.wallet, D);
const now = await chainNow();
const unit = 10n ** 9n;
const RESUME = process.env.RESUME?.split(",");
const l = RESUME ? { auction: RESUME[0], token: RESUME[1], block: BigInt(RESUME[2]) } : await creator.createLaunch({ premium: true, name: "Live Baseline", symbol: "LBASE", saleSupply: 1_000_000n * ONE, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 240, revealEnd: now + 560, lpBps: 8000 });
console.log(`  launch ${l.auction}, token ${l.token}`);
if (!RESUME) {
const terms = await creator.holderTerms(l.auction);
assert(terms && terms.gate.toLowerCase() === G.fundsGate.toLowerCase(), `the launch is premium, on the baseline's funds gate (${terms?.boostBps / 100}% for ${formatEther(terms?.threshold ?? 0n)} tCLOAK)`);

// a wallet without private tCLOAK can't bid as a holder
let refused = null;
await creator.bidAsHolder(l.auction, { maxPrice: unit * 20n, quantity: 1000n * ONE }).catch((e) => (refused = e));
assert(refused && /not a holder/.test(String(refused.shortMessage ?? refused.message)), "a wallet without private tCLOAK can't bid as a holder");

// Alice bids as a holder, privately; Bob bids publicly
const r = await A.bidPrivately(l.auction, { maxPrice: unit * 10n, quantity: 300_000n * ONE, holder: true, prover: fundsProver });
const placed = await pub.getTransaction({ hash: r.fundTx });
assert(!notUs.includes(placed.from.toLowerCase()), `Alice's holder bid was sent by the live keeper (${placed.from}): her wallet appears nowhere`);
const bid0 = await creator.readBid(l.auction, 0n);
assert(bid0.holder && bid0.bidder.toLowerCase() === r.bidWallet.toLowerCase(), "bid 0 is a holder bid from a one-time bid account");
await new Cloak(pub, bob.wallet).bid(l.auction, { maxPrice: unit * 11n, quantity: 300_000n * ONE });
}

// opening, settling, admitting: the live keeper's loop does it; this steps in only if it hasn't
const s = await creator.getAuction(l.auction);
await waitChain(s.commitEnd);
while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(1000);
for (let i = 0; i < 40 && !((await creator.readBid(l.auction, 0n)).revealed && (await creator.readBid(l.auction, 1n)).revealed); i++) await sleep(5000);
const keeperOpened = (await creator.readBid(l.auction, 0n)).revealed && (await creator.readBid(l.auction, 1n)).revealed;
if (!keeperOpened) await creator.revealAll(l.auction, { fromBlock: l.block });
assert((await creator.readBid(l.auction, 0n)).revealed && (await creator.readBid(l.auction, 1n)).revealed, `both bids opened from drand (${keeperOpened ? "by the live keeper" : "by this script"})`);
assert((await creator.readBid(l.auction, 0n)).holder, "Alice's bid stayed a holder bid once opened");
await waitChain(s.revealEnd + 1);
for (let i = 0; i < 24 && !(await creator.getAuction(l.auction)).settled; i++) await sleep(5000);
const keeperSettled = (await creator.getAuction(l.auction)).settled;
if (!keeperSettled) await creator.settle(l.auction);
assert((await creator.getAuction(l.auction)).settled, `settled (${keeperSettled ? "by the live keeper" : "by this script"})`);
const LV = parseAbi(["function isLaunchToken(address) view returns (bool)", "function admitLaunch(address factory, uint256 launchIndex) returns (address)"]);
for (let i = 0; i < 24 && !(await pub.readContract({ address: G.launchVault, abi: LV, functionName: "isLaunchToken", args: [l.token] })); i++) await sleep(5000);
let keeperAdmitted = await pub.readContract({ address: G.launchVault, abi: LV, functionName: "isLaunchToken", args: [l.token] });
if (!keeperAdmitted) {
  const idx = (await creator.listLaunches()).find((x) => x.auction.toLowerCase() === l.auction.toLowerCase()).index;
  await sendAndLog(pub, "admitLaunch", main.wallet.writeContract({ address: G.launchVault, abi: LV, functionName: "admitLaunch", args: [D.factory, BigInt(idx)] }));
}
assert(await pub.readContract({ address: G.launchVault, abi: LV, functionName: "isLaunchToken", args: [l.token] }), `admitted to CloakLaunchVault (${keeperAdmitted ? "by the live keeper" : "by this script"})`);

const bobC = new Cloak(pub, bob.wallet);
const ALLOC0 = parseAbi(["function allocationOf(uint256) view returns (uint256 tokens, uint256 refund, uint256 penalty)"]);
const [bobTokens, bobRefund] = await pub.readContract({ address: l.auction, abi: ALLOC0, functionName: "allocationOf", args: [1n] });
assert(bobTokens > 0n, `Bob's public bid won ${formatEther(bobTokens)} LBASE (refund ${formatEther(bobRefund)} HYPE)`);
if (!saved.some((x) => x.kind === "bid")) {
  console.log("  Alice's bid record was lost (an earlier run kept it in memory only): her bid exits to her receive address 30 days after the reveal. Stopping before her part.");
  writeMeasurements("live-launch", { auction: l.auction, token: l.token, keeperOpened, keeperSettled, keeperAdmitted, aliceRecordLost: true, seconds: Math.round((performance.now() - t0) / 1000) });
  process.exit(0);
}
// Alice's app finishes the bid: tokens into CloakLaunchVault, refund as HYPE
const ALLOC = parseAbi(["function allocationOf(uint256) view returns (uint256 tokens, uint256 refund, uint256 penalty)"]);
const [aliceTokens] = await pub.readContract({ address: l.auction, abi: ALLOC, functionName: "allocationOf", args: [0n] });
await A.loadMarkets();
const hypeBefore = await held(G.gloamVault, zeroAddress);
const res = await A.finishPending();
assert(res.done.length >= 1 && res.errors.length === 0, `the app finished the bid: ${res.done[0]?.outcome ?? JSON.stringify(res.errors)}`);
const won = await held(G.launchVault, l.token);
assert(won === aliceTokens && won > 0n, `${formatEther(won)} LBASE back as a private note in CloakLaunchVault`);
const refund = (await held(G.gloamVault, zeroAddress)) - hypeBefore;
assert(refund >= 0n, `and ${formatEther(refund)} HYPE of refund back in the post-quantum vault`);
assert((await held(G.gloamVault, TCLOAK)) >= HOLD, "her tCLOAK never moved: the proof only showed it was there");

// part of it sold privately through CloakRouter
const h0 = await held(G.gloamVault, zeroAddress);
const sell = await A.trade(l.token, D.whype, won / 4n, { slippageBps: 500, maxImpactBps: 10_000 });
const sellTx = await pub.getTransaction({ hash: sell.txHash });
assert((await held(G.gloamVault, zeroAddress)) > h0 && !notUs.includes(sellTx.from.toLowerCase()), `a quarter sold through CloakRouter for ${formatEther(sell.amountOut ?? 0n)} HYPE, sent by the live keeper`);

writeMeasurements("live-launch", { auction: l.auction, token: l.token, won: formatEther(won), refund: formatEther(refund), keeperOpened, keeperSettled, keeperAdmitted, seconds: Math.round((performance.now() - t0) / 1000) });
console.log(`\nLive launch passed in ${Math.round((performance.now() - t0) / 1000)} s. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE.`);
process.exit(0);
