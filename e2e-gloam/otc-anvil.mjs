// Cloak OTC end to end on a local chain (anvil): the contracts, the SDK (CloakOtc, CloakDrops with the OTC factory)
// and the keeper's gasless handler, together. Checks that what the SDK signs is what the contracts check.
//
//   node e2e-gloam/otc-anvil.mjs
//
// Needs `forge build` in contracts/ first (the test artifacts give the plain test token and the mock holder gate).
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { CloakOtc, CloakDrops } from "../packages/sdk/dist/index.js";
import { createOtcGasless } from "../services/keeper/otc.mjs";
import { ANVIL_KEYS, REPO, chainFor, startAnvil } from "./lib.mjs";

const art = (file, name) => JSON.parse(readFileSync(`${REPO}/contracts/out/${file}/${name}.json`, "utf8"));
const anvil = await startAnvil({ port: 8561, chainId: 31337 });
let failed = 0;
const ok = (label, cond) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}`);
  if (!cond) failed++;
};
try {
  const chain = chainFor(anvil.rpcUrl, 31337);
  const pub = createPublicClient({ chain, transport: http(anvil.rpcUrl) });
  const wallet = (pk) => createWalletClient({ chain, transport: http(anvil.rpcUrl), account: privateKeyToAccount(pk) });
  const owner = wallet(ANVIL_KEYS[0]);
  const keeper = wallet(ANVIL_KEYS[1]);
  const buyer = wallet(ANVIL_KEYS[2]);
  const bidder = wallet(ANVIL_KEYS[3]);
  const seller = wallet(generatePrivateKey()); // a seller with no gas at all
  const deploy = async (a, args = []) => (await pub.waitForTransactionReceipt({ hash: await owner.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args }) })).contractAddress;

  const tok = art("CloakOtc.t.sol", "Tok");
  const token = await deploy(tok);
  const config = await deploy(art("CloakConfig.sol", "CloakConfig"), [owner.account.address, owner.account.address]);
  const gate = await deploy(art("CloakDropPremium.t.sol", "MockGate"));
  const premium = await deploy(art("CloakPremiumConfig.sol", "CloakPremiumConfig"), [owner.account.address, gate, owner.account.address, 1500, parseEther("1000000")]);
  const list = await deploy(art("CloakOtcTokenList.sol", "CloakOtcTokenList"), [owner.account.address, [token]]);
  const saleFactory = await deploy(art("CloakOtcTokenSale.sol", "CloakOtcTokenSaleFactory"), [config, premium, list, owner.account.address, owner.account.address, 100]);
  const dealLink = await deploy(art("CloakDealLink.sol", "CloakDealLink"), [list, owner.account.address, owner.account.address, 50]);
  const wantedPost = await deploy(art("CloakWantedPost.sol", "CloakWantedPost"), [list, owner.account.address, owner.account.address, 50]);
  const addresses = { saleFactory, dealLink, wantedPost, tokenList: list, block: 0n };
  const mint = (to, a) => owner.writeContract({ address: token, abi: tok.abi, functionName: "mint", args: [to, a] }).then((h) => pub.waitForTransactionReceipt({ hash: h }));
  await mint(owner.account.address, parseEther("10000000"));
  await mint(seller.account.address, parseEther("1000000"));

  // ── a sale from a wallet, bid on, opened, settled and delivered by the keeper's drop loop ──
  const otc = new CloakOtc(pub, owner, addresses);
  const lot = parseEther("20000");
  const { sale } = await otc.createSale({ token, lots: 10, lotSize: lot, floor: parseEther("0.5"), biddingSecs: 120, revealSecs: 300, name: "Block of TOK", symbol: "TOK" });
  const info = await otc.saleInfo(sale);
  ok("sale escrows 10 lots of 20,000", info.held === 10n * lot && info.feeBps === 100);
  const drops = new CloakDrops(pub, keeper, saleFactory, 0n, undefined, undefined, undefined, saleFactory);
  ok("the drops client lists the OTC sale", (await drops.list()).map((x) => x.toLowerCase()).includes(sale.toLowerCase()));
  const bidDrops = new CloakDrops(pub, bidder, saleFactory, 0n, undefined, undefined, undefined, saleFactory);
  const s0 = await bidDrops.get(sale);
  ok("it reads like a drop: phase, floor, supply", s0.supply === 10 && s0.floor === parseEther("0.5"));

  // ── a gasless sale: the seller signs, the keeper's handler sends ──
  const sellerOtc = new CloakOtc(pub, seller, addresses);
  // the seller needs an approval (tokens with EIP-2612 sign a permit instead); give it the gas for that one call here
  await owner.sendTransaction({ to: seller.account.address, value: parseEther("0.01") }).then((h) => pub.waitForTransactionReceipt({ hash: h }));
  await seller.writeContract({ address: token, abi: tok.abi, functionName: "approve", args: [saleFactory, parseEther("1000000")] }).then((h) => pub.waitForTransactionReceipt({ hash: h }));
  const signed = await sellerOtc.signSale({ token, lots: 5, lotSize: lot, floor: parseEther("0.5"), biddingSecs: 120, name: "Gasless block", symbol: "TOK", gasOwed: parseEther("0.003") });
  const handler = createOtcGasless({ publicClient: pub, walletClient: keeper, factory: saleFactory });
  const wire = JSON.parse(JSON.stringify(signed, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  const sent = await handler.send(wire);
  const gi = await otc.saleInfo(sent.sale);
  ok("gasless sale sent by the keeper, owned by the seller", gi.held === 5n * lot && (await bidDrops.get(sent.sale)).creator.toLowerCase() === seller.account.address.toLowerCase());
  let again = false;
  try {
    await handler.send(wire);
  } catch (e) {
    again = /a day|signature|fail/.test(e.message);
  }
  ok("the same seller can't get a second gasless sale the same day", again);
  let tooSmall = false;
  try {
    const s2 = await new CloakOtc(pub, wallet(generatePrivateKey()), addresses).signSale({ token, lots: 1, lotSize: 1n, floor: parseEther("0.1"), biddingSecs: 120, name: "Dust", symbol: "D", gasOwed: parseEther("0.003") }).catch(() => null);
    if (s2) await handler.send(JSON.parse(JSON.stringify(s2, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  } catch (e) {
    tooSmall = /at least 1 HYPE/.test(e.message);
  }
  ok("a sale worth under 1 HYPE at its floor isn't sent gasless", tooSmall);

  // ── a code deal link ──
  const { id: dealId, code } = await otc.createDeal({ token, amount: parseEther("50000"), price: parseEther("2"), expirySecs: 86400 });
  const buyerOtc = new CloakOtc(pub, buyer, addresses);
  let wrongPrice = false;
  try {
    await buyerOtc.takeDeal(dealId, { code, expectPrice: parseEther("1") });
  } catch (e) {
    wrongPrice = /price/.test(e.message);
  }
  ok("the SDK refuses a deal whose price isn't what the buyer expected", wrongPrice);
  await buyerOtc.takeDeal(dealId, { code, expectPrice: parseEther("2") });
  const got = await pub.readContract({ address: token, abi: tok.abi, functionName: "balanceOf", args: [buyer.account.address] });
  ok("code deal taken: 50,000 TOK to the buyer", got === parseEther("50000"));

  // ── a wanted post with a sealed offer ──
  const { id: postId, offerSecret } = await buyerOtc.postWanted({ token, wantAmount: parseEther("100000"), lock: parseEther("5"), expirySecs: 86400 });
  await otc.offer(postId, { seller: owner.account.address, amount: parseEther("90000"), price: parseEther("4"), note: "can do 90k" });
  const offers = await buyerOtc.offers(postId, offerSecret);
  ok("the buyer opens the sealed offer", offers.length === 1 && offers[0].price === parseEther("4"));
  ok("another key can't read it", (await buyerOtc.offers(postId, `0x${"11".repeat(32)}`)).length === 0);
  await buyerOtc.acceptOffer(postId, offers[0]);
  await otc.fill(postId, { amount: parseEther("90000"), price: parseEther("4") }); // the terms the seller offered
  const after = await pub.readContract({ address: token, abi: tok.abi, functionName: "balanceOf", args: [buyer.account.address] });
  ok("filled: 90,000 more TOK to the buyer", after === parseEther("140000"));
  ok("the post is filled", (await buyerOtc.getPost(postId)).state === "filled");

  // ── private seller account ──
  const a1 = CloakOtc.sellerAccount(123n, 0);
  ok("a seller account is the same every time and different per index", a1.address === CloakOtc.sellerAccount(123n, 0).address && a1.address !== CloakOtc.sellerAccount(123n, 1).address);
} finally {
  anvil.stop();
}
console.log(failed ? `${failed} FAILED` : "every check passed");
process.exit(failed ? 1 : 0);
