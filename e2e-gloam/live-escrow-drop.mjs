// An auction of NFTs that already exist, on live Elysium testnet through the live keeper: three test NFTs move into
// CloakEscrowDropFactory's auction, a public bid takes one, the keeper opens and settles it, the winner gets the NFT, the
// seller the HYPE, and the two unsold NFTs go back to the seller. Then nothing is left in the auction.
//
//   NFT_ARTIFACT=<a test ERC-721's build json> DEPLOYER_PK=… NODE_USE_ENV_PROXY=1 node e2e-gloam/live-escrow-drop.mjs
// The seller is DEPLOYER_PK, the bidder a fresh wallet. About 0.01 test HYPE.
import { readFileSync } from "node:fs";
import { formatEther, parseAbi, parseEther } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { CloakDrops, deployments, drandRoundTime } from "@cloakely/sdk";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, assert, clients, sendAndLog, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const seller = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const bidder = clients(ELYSIUM_TESTNET_RPC, generatePrivateKey(), ELYSIUM_TESTNET_ID);
const pub = seller.pub;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = performance.now();
const art = JSON.parse(readFileSync(process.env.NFT_ARTIFACT, "utf8"));
const ERC721 = parseAbi(["function ownerOf(uint256) view returns (address)", "function mint(address,uint256)"]);
const dep = await sendAndLog(pub, "a test ERC-721", seller.wallet.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [] }));
const nft = dep.contractAddress;
for (const id of [11n, 22n, 33n]) await sendAndLog(pub, `mint #${id}`, seller.wallet.writeContract({ address: nft, abi: ERC721, functionName: "mint", args: [seller.account.address, id] }));
await sendAndLog(pub, "HYPE for the bidder", seller.wallet.sendTransaction({ to: bidder.account.address, value: parseEther("0.0065") }));
const owner = async (id) => (await pub.readContract({ address: nft, abi: ERC721, functionName: "ownerOf", args: [id] })).toLowerCase();
const drops = (w) => new CloakDrops(pub, w, D.dropFactory, D.dropFactoryBlock, D.escrowDropFactory, D.premiumDropFactory, D.premiumEscrowDropFactory);
const S = drops(seller.wallet);
const B = drops(bidder.wallet);

const { drop } = await S.createEscrow({ premium: true, collection: nft, tokenIds: [11n, 22n, 33n], name: "Live escrow", symbol: "LESC", floor: parseEther("0.001"), biddingSecs: 120, revealSecs: 300 });
console.log(`  auction ${drop}`);
assert((await Promise.all([11n, 22n, 33n].map(owner))).every((o) => o === drop.toLowerCase()), "all three NFTs moved into the auction");
const early = await S.mintUnsold(drop, seller.account.address, 3).then(() => null, (e) => e);
assert(early, "the seller can't take them back while it runs");
for (let s = await S.get(drop); s.phase !== "bidding"; s = await S.get(drop)) await sleep(4000);
await B.bid(drop, { price: parseEther("0.0015"), quantity: 1 });
let s = await S.get(drop);
while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(1000);
for (let i = 0; i < 40 && !(await S.bids(drop)).every((b) => b.revealed); i++) await sleep(5000);
const keeperOpened = (await S.bids(drop)).every((b) => b.revealed);
if (!keeperOpened) await S.revealAll(drop);
assert((await S.bids(drop)).every((b) => b.revealed), `the bid opened from drand (${keeperOpened ? "by the live keeper" : "by this script"})`);
while (Number((await pub.getBlock()).timestamp) <= Number(s.revealEnd)) await sleep(4000);
for (let i = 0; i < 24 && !(await S.get(drop)).settled; i++) await sleep(5000);
const keeperSettled = (await S.get(drop)).settled;
if (!keeperSettled) await S.settle(drop);
s = await S.get(drop);
assert(s.settled && s.sold === 1, `settled, one sold (${keeperSettled ? "by the live keeper" : "by this script"})`);
if (!(await S.bids(drop))[0].claimed) await B.claim(drop, 0n);
const heldBy = async (a) => (await Promise.all([11n, 22n, 33n].map(owner))).filter((o) => o === a.toLowerCase()).length;
assert((await heldBy(bidder.account.address)) === 1, "the winner has their NFT");
await S.mintUnsold(drop, seller.account.address, 2);
assert((await heldBy(seller.account.address)) === 2, "both unsold NFTs are back with the seller");
const before = await pub.getBalance({ address: drop });
await S.payOut(drop);
const left = await pub.getBalance({ address: drop });
assert(before > 0n && left === 0n, `the seller and the fee were paid out: ${formatEther(before)} HYPE left the auction, nothing remains`);
writeMeasurements("live-escrow-drop", { drop, keeperOpened, keeperSettled, seconds: Math.round((performance.now() - t0) / 1000) });
console.log(`\nLive auction of existing NFTs passed in ${Math.round((performance.now() - t0) / 1000)} s`);
process.exit(0);
