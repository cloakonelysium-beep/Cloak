// Cloak OTC paid from a private balance, on a fork of Elysium MAINNET with the contracts that are live there and real
// proofs: a $CLOAK holder's private bid with extra HYPE on top, a plain private bid that pays its whole deposit, and a
// public bid between them. Every private step goes through the keeper's relay (in process). Checks that the holder's
// boost decides the ranking, that each winner's tokens reach the wallet it named (before and after the keeper's own
// delivery), and that the refund comes back as a private note.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/otc-private.mjs
import { encodeFunctionData, erc20Abi, formatEther, parseEther, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CloakDrops, CloakOtc, GloamPrivate, deployments, drandRoundTime, gloamHolderProver, gloamPqProvers, privateConfigFor } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createSaleCheck, saleFactoriesOf } from "../services/keeper/sales.mjs";
import { assert, clients, rpc, startAnvil } from "./lib.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prover = gloamHolderProver("funds"); // the proof files come from where the site gets them
const CHAIN = 99901;
const D = deployments[CHAIN];
const B = D.gloam.baseline;
const CLOAK = "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877";
const POOL_MANAGER = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1"; // holds $CLOAK's pool, so a fork can lend some
const E18 = 10n ** 18n;
const say = (m) => console.log(`  ${m}`);

const anvil = await startAnvil({ port: 8641, forkUrl: process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz", chainId: CHAIN });
const url = anvil.rpcUrl;
try {
  console.log("OTC paid privately, on a fork of Elysium mainnet with the live contracts");
  // fresh keys: the well-known test wallets have been used on mainnet by others
  const person = () => clients(url, generatePrivateKey(), CHAIN);
  const [seller, alice, carol, bob, keeper] = [person(), person(), person(), person(), person()];
  for (const p of [seller, alice, carol, bob, keeper]) await rpc(url, "anvil_setBalance", [p.account.address, "0x56bc75e2d63100000"]);
  const pub = seller.pub;
  const bal = (a) => pub.readContract({ address: CLOAK, abi: erc20Abi, functionName: "balanceOf", args: [a] });
  await rpc(url, "anvil_impersonateAccount", [POOL_MANAGER]);
  await rpc(url, "anvil_setBalance", [POOL_MANAGER, "0x56bc75e2d63100000"]);
  const lend = async (to, amount) => {
    const hash = await rpc(url, "eth_sendTransaction", [{ from: POOL_MANAGER, to: CLOAK, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }) }]);
    assert((await pub.waitForTransactionReceipt({ hash })).status === "success", `lent ${formatEther(amount)} $CLOAK on the fork`);
  };
  await lend(alice.account.address, 1_100_000n * E18);
  await lend(seller.account.address, 30_000n * E18);

  const relay = createGloamRelay({
    isCloakSale: createSaleCheck({ publicClient: pub, ...saleFactoriesOf(D) }), publicClient: pub, walletClient: keeper.wallet,
    vault: D.gloam.gloamVault, launchVault: D.gloam.launchVault, ecosystemVault: D.gloam.ecosystemVault, memoBoard: D.gloam.memoBoard,
    escrows: [B.router, D.gloam.batcherV4, D.gloam.bids, D.gloam.receive, D.gloam.fundsGate], gloamEscrows: [B.proofStage, B.moveRouter].filter(Boolean), hourlySpendWei: parseEther("50"),
  });
  const cfg = () => ({ ...privateConfigFor(D), publicClient: pub, chainId: CHAIN, provers: gloamPqProvers(), submit: (c) => relay({ kind: c.kind, to: c.to, data: c.data }), logChunk: 5_000_000n });
  const open = async (who) => {
    const box = { saved: [] };
    box.p = await GloamPrivate.unlock(who.wallet, { ...cfg(), records: { load: () => box.saved, save: (x) => (box.saved = x) } }, { checkStable: false, search: false });
    await box.p.loadMarkets();
    return box;
  };
  const [A, C] = [await open(alice), await open(carol)];
  const hypeOf = async (P) => {
    let n = 0n;
    for (const c of P.cores) {
      await c.sync();
      n += c.ownNotes(zeroAddress).reduce((a, x) => a + x.amount, 0n);
    }
    return n;
  };
  await A.p.shieldHype(alice.wallet, parseEther("2"));
  await A.p.shieldToken(alice.wallet, CLOAK, 1_050_000n * E18);
  await C.p.shieldHype(carol.wallet, parseEther("2"));
  say("Alice has 2 HYPE and 1,050,000 $CLOAK in private, Carol 2 HYPE");

  // 3 lots of 10,000 $CLOAK, floor 0.1 HYPE a lot, prices in steps of 0.005
  const otc = new CloakOtc(pub, seller.wallet, D.otc);
  const { sale } = await otc.createSale({ token: CLOAK, lots: 3, lotSize: 10_000n * E18, floor: parseEther("0.1"), biddingSecs: 150, name: "Fork block", symbol: "FORK" });
  const drops = (w) => new CloakDrops(pub, w, D.otc.saleFactory, D.otc.block, undefined, undefined, undefined, D.otc.saleFactory);
  const s0 = await drops().get(sale);
  assert(s0.holder && s0.holder.boostBps === 1500 && s0.holder.threshold === 1_000_000n * E18, "the sale gives holders of 1M $CLOAK 15%");
  const waitChain = async (t) => {
    while (Number((await pub.getBlock()).timestamp) < t) (await rpc(url, "evm_mine"), await sleep(500));
  };
  await waitChain(s0.gtdEnd + 1);

  const [toA, toC] = [0, 0].map(() => privateKeyToAccount(generatePrivateKey()).address);
  const price = parseEther("0.2");
  const poor = await C.p.bidDropPrivately(sale, { price, quantity: 1, nftTo: toC, holder: true, prover }).then(() => null, (e) => e);
  assert(/enough \$CLOAK/.test(poor?.message ?? ""), "a holder bid without the $CLOAK is refused before anything is spent");
  const a = await A.p.bidDropPrivately(sale, { price, quantity: 2, deposit: price * 2n + parseEther("0.35"), nftTo: toA, holder: true, prover });
  const c = await C.p.bidDropPrivately(sale, { price: parseEther("0.21"), quantity: 1, nftTo: toC });
  await drops(bob.wallet).bid(sale, { price: parseEther("0.205"), quantity: 1, deposit: parseEther("0.5") });
  const bids = await drops().bids(sale);
  const by = (addr) => bids.find((b) => b.bidder.toLowerCase() === addr.toLowerCase());
  assert(by(a.bidAccount)?.holder && by(a.bidAccount).deposit === parseEther("0.75"), "Alice's holder bid is in, and the chain shows 0.75 HYPE for a 0.4 bid");
  assert(!by(c.bidAccount)?.holder && by(c.bidAccount).deposit === parseEther("0.21"), "Carol's private bid is in, with nothing extra");
  for (const h of [a.txHash, c.txHash]) assert((await pub.getTransaction({ hash: h })).from.toLowerCase() === keeper.account.address.toLowerCase(), "sent by the relay, not by the bidder's wallet");

  await waitChain(s0.commitEnd);
  while (Date.now() / 1000 < drandRoundTime(s0.tlockRound) + 1) await sleep(500);
  const k = drops(keeper.wallet);
  await k.revealAll(sale);
  await k.settle(sale);
  const s1 = await k.get(sale);
  assert(s1.settled && !s1.failed && s1.sold === 3, "all bids opened and the sale settled, 3 lots sold");
  const after = await k.bids(sale);
  const won = (addr) => after.find((b) => b.bidder.toLowerCase() === addr.toLowerCase());
  assert(won(a.bidAccount).nfts === 2 && won(c.bidAccount).nfts === 1 && won(bob.account.address).nfts === 0, "Alice's 0.200 counts as 0.230 and beats Bob's 0.205");
  say(`Alice pays ${formatEther(won(a.bidAccount).paid)} HYPE for 2 lots, Carol ${formatEther(won(c.bidAccount).paid)} for 1`);

  // Alice collects before the keeper delivers, Carol after
  const before = await hypeOf(A.p);
  const fa = await A.p.finishPending();
  assert(fa.errors.length === 0 && A.saved.filter((r) => r.kind === "dropBid").length === 0, `Alice collects with no error${fa.errors[0] ? `: ${fa.errors[0].error}` : ""}`);
  assert((await bal(toA)) === 20_000n * E18, "Alice's 20,000 $CLOAK are in the wallet she named");
  const back = (await hypeOf(A.p)) - before;
  assert(back === won(a.bidAccount).refund && back > parseEther("0.35"), `her refund, extra HYPE included, is private again (${formatEther(back)} HYPE)`);
  await k.claimAll(sale);
  assert((await bal(c.bidAccount)) === 10_000n * E18, "the keeper delivers Carol's lot to her one-time account");
  const fc = await C.p.finishPending();
  assert(fc.errors.length === 0 && C.saved.filter((r) => r.kind === "dropBid").length === 0, `Carol collects with no error and no refund due${fc.errors[0] ? `: ${fc.errors[0].error}` : ""}`);
  assert((await bal(toC)) === 10_000n * E18 && (await bal(c.bidAccount)) === 0n, "Carol's 10,000 $CLOAK are in the wallet she named");
  assert((await bal(sale)) === 0n && (await bal(a.bidAccount)) === 0n, "nothing is left behind in the sale or the one-time accounts");
  const seller0 = await pub.getBalance({ address: seller.account.address });
  await k.payOut(sale);
  const due = won(a.bidAccount).paid + won(c.bidAccount).paid;
  const paid = (await pub.getBalance({ address: seller.account.address })) - seller0;
  assert(paid === due - (due * 100n) / 10_000n, `the seller is paid ${formatEther(paid)} HYPE by the keeper, the price less 1%`);
  console.log("OTC paid privately: all passed");
} finally {
  anvil.stop();
}
process.exit(0);
