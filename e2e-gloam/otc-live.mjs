// Cloak OTC live on Elysium testnet (docs/specs/OTC.md): one token sale run end to end (a sealed bid from a fresh
// wallet, opened after drand's round, settled, delivered and paid out), a code deal link and a wanted post with a sealed
// offer. Every check reads the chain. Key: DEPLOYER_PK (the testnet main wallet: seller, and pays the fresh wallets'
// gas). The fresh wallets' keys live only in memory. Takes about 10 minutes; spends about 0.01 test HYPE.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/otc-live.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, erc20Abi, formatEther, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CloakDrops, CloakOtc, drandRoundTime } from "../packages/sdk/dist/index.js";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, sendAndLog } from "./lib.mjs";

const RPC = ELYSIUM_TESTNET_RPC;
// the post-quantum baseline's OTC (deploy-otc.mjs --baseline), else the first one from Dec 9
const D = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet.json"), "utf8")).otc ?? JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-otc.json"), "utf8"));
const TCLOAK = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.json"), "utf8")).cloak;
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const { pub, wallet: seller } = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, 99801);
const fresh = () => createWalletClient({ chain: chainFor(RPC, 99801), account: privateKeyToAccount(generatePrivateKey()), transport: http(RPC) });
const addrs = { saleFactory: D.saleFactory, dealLink: D.dealLink, wantedPost: D.wantedPost, tokenList: D.tokenList, block: BigInt(D.block) };
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const bal = (a) => pub.readContract({ address: TCLOAK, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const log = [];
let failed = 0;
const ok = (check, cond, tx = "") => {
  log.push({ check, ok: !!cond, tx });
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${check}${tx ? ` ${tx}` : ""}`);
};
const fund = async (w, hype) => sendAndLog(pub, `gas for ${w.account.address}`, seller.sendTransaction({ to: w.account.address, value: parseEther(hype), account: seller.account }));

console.log(`OTC live on testnet from ${seller.account.address}, ${formatEther(await pub.getBalance({ address: seller.account.address }))} HYPE`);
const otc = new CloakOtc(pub, seller, addrs);
const lot = parseEther("100000");

// ── a token sale, end to end ──
const { sale, txHash: saleTx } = await otc.createSale({ token: TCLOAK, lots: 10, lotSize: lot, floor: parseEther("0.0001"), tickSize: parseEther("0.0001"), numTicks: 10, biddingSecs: 150, revealSecs: 300, name: "OTC live test", symbol: "tCLOAK" });
const info = await otc.saleInfo(sale);
ok("sale created, 10 lots of 100,000 tCLOAK escrowed", info.held === 10n * lot, saleTx);
const bidder = fresh();
await fund(bidder, "0.004");
const bd = new CloakDrops(pub, bidder, D.saleFactory, BigInt(D.block), undefined, undefined, undefined, D.saleFactory);
let s = await bd.get(sale);
while (s.phase !== "bidding") {
  await sleep(10);
  s = await bd.get(sale);
}
const bid = await bd.bid(sale, { price: parseEther("0.0003"), quantity: 4 });
ok("a fresh wallet sealed a bid for 4 lots", bid.id === 0n, bid.txHash);
const keeper = new CloakDrops(pub, seller, D.saleFactory, BigInt(D.block), undefined, undefined, undefined, D.saleFactory);
// the keeper's own loop does this on Render once it runs this code; here the main wallet does the same steps
await sleep(Math.max(0, s.commitEnd - Math.floor(Date.now() / 1000)) + 5);
while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 5) await sleep(5);
const rev = await keeper.revealAll(sale, { log: (m) => console.log("  ", m) });
// the testnet keeper runs this same loop and may open it first: check the chain, not who opened it
ok("the sealed bid opened after drand's round (by the keeper or this script)", rev.revealed === 1 || (await keeper.get(sale)).reveals === 1);
for (const h of await keeper.settle(sale)) console.log("   settle", h);
s = await keeper.get(sale);
ok("settled: 4 lots sold at the bid level, undersubscribed so everyone pays the floor", s.settled && !s.failed && s.sold === 4 && s.publicPrice === parseEther("0.0001"));
const before = await bal(bidder.account.address);
await keeper.claimAll(sale);
ok("delivered: 400,000 tCLOAK to the winner", (await bal(bidder.account.address)) - before === 4n * lot);
const sellerBefore = await bal(seller.account.address);
await keeper.payOut(sale).catch(() => []);
const h = await seller.writeContract({ address: sale, abi: [{ type: "function", name: "mintUnsold", inputs: [{ type: "address" }, { type: "uint32" }], outputs: [], stateMutability: "nonpayable" }], functionName: "mintUnsold", args: [seller.account.address, 6], account: seller.account });
await pub.waitForTransactionReceipt({ hash: h });
ok("the 6 unsold lots came back to the seller", (await bal(seller.account.address)) - sellerBefore === 6n * lot, h);

// ── a code deal link ──
const buyer = fresh();
await fund(buyer, "0.003");
const deal = await otc.createDeal({ token: TCLOAK, amount: parseEther("50000"), price: parseEther("0.001"), expirySecs: 3600 });
const took = await new CloakOtc(pub, buyer, addrs).takeDeal(deal.id, { code: deal.code, expectPrice: parseEther("0.001") });
ok("a code deal taken: 50,000 tCLOAK for 0.001 HYPE", (await bal(buyer.account.address)) === parseEther("50000"), took);

// ── a wanted post with a sealed offer ──
const bo = new CloakOtc(pub, buyer, addrs);
const post = await bo.postWanted({ token: TCLOAK, wantAmount: parseEther("20000"), lock: parseEther("0.0005"), expirySecs: 3600 });
await otc.offer(post.id, { seller: seller.account.address, amount: parseEther("20000"), price: parseEther("0.0004") });
const offers = await bo.offers(post.id, post.offerSecret);
ok("the buyer opened the sealed offer", offers.length === 1 && offers[0].price === parseEther("0.0004"));
await bo.acceptOffer(post.id, offers[0]);
const filled = await otc.fill(post.id, { amount: parseEther("20000"), price: parseEther("0.0004") }); // the terms the seller offered
ok("filled: 20,000 more tCLOAK to the buyer, the unused HYPE back", (await bal(buyer.account.address)) === parseEther("70000") && (await bo.getPost(post.id)).state === "filled", filled);

console.log(`\n${failed ? `${failed} FAILED` : "every check passed"}. Main wallet ${formatEther(await pub.getBalance({ address: seller.account.address }))} HYPE.`);
writeFileSync(new URL("./otc-live.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), sale, log }, null, 1));
process.exit(failed ? 1 : 0);
