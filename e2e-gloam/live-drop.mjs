// The post-quantum baseline: a premium NFT drop on live Elysium testnet, small, through the live keeper (its relay for
// the private bid, its loop for opening and settling; this script steps in only if it's slow).
//   - the main wallet makes a premium drop of 2 NFTs on CloakDropFactory, floor 0.001 HYPE;
//   - Alice (holding tCLOAK privately, from live-launch.mjs's keys) bids privately as a holder from a one-time bid
//     account, paid from her post-quantum vault balance; Bob bids publicly;
//   - opened from drand and settled; Alice's app finishes her bid: the NFT to the wallet she named, the refund back
//     as a private note; her tCLOAK never moves.
// Keys and the app's records are written down before anything is funded. About 0.01 HYPE from the main wallet.
//
//   LAUNCH_KEYS=… DEPLOYER_PK=… NODE_USE_ENV_PROXY=1 node e2e-gloam/live-drop.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CloakDrops, GloamPrivate, deployments, drandRoundTime, gloamPqProvers, gloamRelaySubmitter, privateConfigFor } from "@cloakely/sdk";
import { CIRCUITS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, sendAndLog, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const G = D.gloam;
const TCLOAK = D.cloak.token;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fundsProver = (input) => snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));

const KEYS = process.env.LAUNCH_KEYS ?? "/tmp/cloak-live-launch-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : { alice: generatePrivateKey(), bob: generatePrivateKey() };
keys.nftTo ??= generatePrivateKey();
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const RECORDS = process.env.DROP_RECORDS ?? "/tmp/cloak-live-drop-records.json";
const b2s = (_k, v) => (typeof v === "bigint" ? { __b: v.toString() } : v);
const s2b = (_k, v) => (v && typeof v === "object" && "__b" in v ? BigInt(v.__b) : v);
let saved = existsSync(RECORDS) ? JSON.parse(readFileSync(RECORDS, "utf8"), s2b) : [];

const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK (the main testnet wallet)");
const main = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const alice = clients(ELYSIUM_TESTNET_RPC, keys.alice, ELYSIUM_TESTNET_ID);
const bob = clients(ELYSIUM_TESTNET_RPC, keys.bob, ELYSIUM_TESTNET_ID);
const nftTo = privateKeyToAccount(keys.nftTo).address;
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

console.log(`Live premium drop on the baseline, through ${D.relayerUrl}. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE`);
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
const core = A.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
const held = async (asset) => (await core.sync(), core.ownNotes(asset).reduce((a, n) => a + n.amount, 0n));
const cloak0 = await held(TCLOAK);
assert(cloak0 >= 10n ** 24n, `Alice holds ${formatEther(cloak0)} tCLOAK privately (a holder: 1M or more)`);
// a bid spends one note, so it's the largest note that counts, not the total (notes split by earlier runs)
const largest = async (asset) => (await core.sync(), core.ownNotes(asset).reduce((m, n) => (n.amount > m ? n.amount : m), 0n));
if ((await largest(zeroAddress)) < parseEther("0.002")) {
  await topUp(alice, parseEther("0.012"), "Alice");
  await A.shieldHype(alice.wallet, parseEther("0.003"));
}

// the drop, as the create page makes one
const creator = new CloakDrops(pub, main.wallet, D.dropFactory, D.dropFactoryBlock, D.escrowDropFactory, D.premiumDropFactory);
// DROP=0x… picks up a drop already made
const { drop } = process.env.DROP ? { drop: process.env.DROP } : await creator.create({ premium: true, name: "Live Baseline Drop", symbol: "LBDROP", baseURI: "ipfs://live-baseline/", supply: 2, floor: parseEther("0.001"), biddingSecs: 120, revealSecs: 300 });
console.log(`  drop ${drop}`);
assert(await creator.isPremium(drop), "the drop is premium");
// a drop opens with its guaranteed-mint window: bidding starts when it closes
for (let st = await creator.get(drop); st.phase === "gtd"; st = await creator.get(drop)) await sleep(3000);

// Alice: 1 at 0.0015 as a holder, privately; Bob: 1 at 0.0016, public
const hype0 = await held(zeroAddress);
const placed = await A.bidDropPrivately(drop, { price: parseEther("0.0015"), quantity: 1, nftTo, holder: true, prover: fundsProver });
const fundTx = await pub.getTransaction({ hash: placed.txHash });
assert(!notUs.includes(fundTx.from.toLowerCase()), `Alice's holder bid was sent by the live keeper (${fundTx.from})`);
assert(saved.some((r) => r.kind === "dropBid"), "the bid is kept (on disk here, on the device in the app) to finish later");
await topUp(bob, parseEther("0.0065"), "Bob");
const bobDrops = new CloakDrops(pub, bob.wallet, D.dropFactory, D.dropFactoryBlock, D.escrowDropFactory, D.premiumDropFactory);
await bobDrops.bid(drop, { price: parseEther("0.0016"), quantity: 1 });

// opening and settling: the live keeper's loop, this script only if it's slow
let s = await creator.get(drop);
await waitChain(Number(s.commitEnd));
while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(1000);
const allOpen = async () => (await creator.bids(drop)).every((b) => b.revealed);
for (let i = 0; i < 40 && !(await allOpen()); i++) await sleep(5000);
const keeperOpened = await allOpen();
if (!keeperOpened) await creator.revealAll(drop);
assert(await allOpen(), `both bids opened from drand (${keeperOpened ? "by the live keeper" : "by this script"})`);
s = await creator.get(drop);
await waitChain(Number(s.revealEnd) + 1);
for (let i = 0; i < 24 && !(await creator.get(drop)).settled; i++) await sleep(5000);
const keeperSettled = (await creator.get(drop)).settled;
if (!keeperSettled) await creator.settle(drop);
s = await creator.get(drop);
assert(s.settled, `settled (${keeperSettled ? "by the live keeper" : "by this script"})`);
const bids = await creator.bids(drop);
const hb = bids.find((b) => b.holder);
assert(hb && hb.nfts === 1, `Alice's holder bid won its NFT (holder price ${formatEther(s.holder?.price ?? 0n)} HYPE)`);

// Alice's app finishes the bid: the NFT to the wallet she named, the refund as a private note
const fin = await A.finishPending();
assert(fin.done.length >= 1 && fin.errors.length === 0, `the app finished the drop bid (${fin.done[0]?.outcome ?? JSON.stringify(fin.errors)})`);
const owned = await pub.readContract({ address: drop, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [nftTo] });
assert(owned === 1n, "the NFT is in the wallet Alice named");
const spent = hype0 - (await held(zeroAddress));
assert(spent > 0n && spent < parseEther("0.0015") + parseEther("0.0002"), `her refund is back as a private note: she paid ${formatEther(spent)} HYPE in all`);
assert((await held(TCLOAK)) === cloak0, "her tCLOAK never moved: the proof only showed it was there");

writeMeasurements("live-drop", { drop, keeperOpened, keeperSettled, spent: formatEther(spent), seconds: Math.round((performance.now() - t0) / 1000) });
console.log(`\nLive drop passed in ${Math.round((performance.now() - t0) / 1000)} s. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE.`);
process.exit(0);
