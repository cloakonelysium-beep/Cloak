// Part 32: premium launches into Ramses, public and private, on a fork of Elysium MAINNET (docs/specs/RAMSES-LAUNCHES.md).
//   1. The new stack as part 30 deploys it, plus the second premium factory built with CloakRamsesSeeder on Ramses' real
//      factory and position manager (deployV2Factory with `ramses`), listed by launch vault 2 from the start.
//   2. Launch A (locked forever, the creator earns the fees), through the SDK: a private $CLOAK holder's bid sent by the
//      keeper's relay, three public bids, opened from drand, settled into the 2% Ramses pool at the clearing price.
//      The keeper's loop admits the token to launch vault 2, the holder's app finishes the bid (the tokens arrive as a
//      private note), and trades them privately through the Ramses pool both ways (router V5's CL route), the sale
//      paying the trade fee to the buyback. Public bidders claim. The creator's fees through the SDK.
//   3. Launch B (burned, the SDK's default) into a pool someone made early at a silly price: moved to the clearing price.
//
//   node e2e-gloam/part32-ramses-launch.mjs
//
// Build first: forge build in contracts, contracts-v4 and contracts-gloam, and the SDK.
import { join } from "node:path";
import { formatEther, parseAbi, parseEther, parseEventLogs, zeroAddress } from "viem";
import { Cloak, GloamPrivate, drandRoundTime } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { CLOAK, D, G, MAINNET, MONTRA_HOOK, ONE, RAMSES, deployMainnetV5, impersonate, same } from "./mainnet-v5-stack.mjs";
import { ANVIL_KEYS, CIRCUITS, assert, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const fundsProver = (input) => snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));
const MAINNET_RPC = process.env.MAINNET_RPC ?? "https://rpc.elysium.kinetiq.xyz";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RF = parseAbi(["function getPool(address,address,int24) view returns (address)", "function createPool(address,address,int24,uint160) returns (address)"]);
const SEEDER = parseAbi([
  "function launchOf(address) view returns ((address pool, uint256 tokenId, address feeTo, uint64 listedAt))",
  "function sqrtPriceFor(uint256 price, bool tokenIs0) view returns (uint160)",
]);
const AUCTION = parseAbi([
  "function uniPair() view returns (address)",
  "function clearingPrice() view returns (uint256)",
  "function sold() view returns (uint256)",
  "function claim(uint256)",
  "function allocationOf(uint256) view returns (uint256 tokens, uint256 refund, uint256 penalty)",
  "function bidsCount() view returns (uint256)",
]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const NFT = parseAbi(["function ownerOf(uint256) view returns (address)"]);
const FEES = parseAbi([
  "event FeesCollected(address indexed token, address indexed to, uint256 hype, uint256 tokens)",
  "event ProtocolFeesCollected(address indexed token, address indexed treasury, uint256 hype, uint256 tokens)",
]);

const t0 = performance.now();
const anvil = await startAnvil({ port: Number(process.env.PART32_PORT ?? 8620), forkUrl: MAINNET_RPC, chainId: MAINNET });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], MAINNET);
const [alice, bob, carol, dave, creatorC, keeper] = [who(1), who(2), who(3), who(5), who(4), who(8)];
const pub = bob.pub;
const mine = () => rpc(rpcUrl, "evm_mine");
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const sqrtOf = async (pool) => BigInt((await pub.call({ to: pool, data: "0x3850c7bd" })).data.slice(0, 66));
const waitChainTime = async (t) => {
  for (;;) {
    if (Number((await pub.getBlock()).timestamp) >= t) return;
    await mine();
    await sleep(1000);
  }
};

try {
  console.log(`Part 32 on a fork of Elysium MAINNET at block ${await pub.getBlockNumber()}: launches into Ramses`);
  // ── 1. the stack, with the Ramses factory listed by launch vault 2 from the start ───────────────────────────
  const S = await deployMainnetV5({ pub, rpcUrl, keeper, ramses: true });
  const R = S.ram;
  assert(R && R.ramses && !same(R.seeder, S.prem.hook), "a second premium factory, on Ramses, sharing the premium settings");

  // the keeper's relay and loop (it admits launches from both premium factories), and Alice's private account
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, extraVaults: [S.lv2, S.ev2], memoBoard: G.memoBoard, escrows: [G.bids, S.premiumBids, S.router, G.fundsGate], hourlySpendWei: parseEther("50") });
  const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (call) => (await sendAndLog(pub, call.functionName, keeper.wallet.writeContract(call))).transactionHash, launchVault2: S.lv2, launchVault2Factories: [S.prem.factory, R.factory] });
  const pm = await impersonate(rpcUrl, D.poolManager);
  await sendAndLog(pub, "$CLOAK to Alice", pm.writeContract({ address: CLOAK, abi: ERC20, functionName: "transfer", args: [alice.account.address, 1_500_000n * ONE], gas: 300_000n }));
  let saved = [];
  const Al = await GloamPrivate.unlock(alice.wallet, {
    publicClient: pub,
    chainId: MAINNET,
    gloamVault: { pool: G.gloamVault, poolBlock: G.block },
    launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock },
    ecosystemVault: { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock },
    launchVault2: { pool: S.lv2, poolBlock: S.lv2Block },
    ecosystemVault2: { pool: S.ev2, poolBlock: S.lv2Block },
    payMemo: G.memoBoard,
    provers: { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") },
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: G.whype,
    router: G.router,
    routerV5: S.router,
    launchSwapV4: G.launchSwapV4,
    poolManager: D.poolManager,
    launchHooks: [S.prem.hook],
    ramsesSeeders: [R.seeder],
    ramsesQuoter: RAMSES.quoter,
    ramsesWhype: RAMSES.whype,
    bids: G.bids,
    premiumBids: S.premiumBids,
    receive: G.receive,
    logChunk: 2_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  });
  await Al.loadMarkets();
  Al.addAsset({ symbol: "CLOAK", token: CLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing, hooks: MONTRA_HOOK } });
  const held = async (v, asset) => {
    const c = Al.cores.find((x) => same(x.config.pool, v));
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };
  for (const c of Al.cores) await c.sync();
  await Al.shieldToken(alice.wallet, CLOAK, 1_200_000n * ONE);
  await Al.shieldHype(alice.wallet, parseEther("5"));
  assert((await held(G.gloamVault, CLOAK)) === 1_200_000n * ONE && (await held(G.gloamVault, zeroAddress)) === parseEther("5"), "Alice holds 1.2M $CLOAK and 5 HYPE privately");

  // ── 2. launches A and B, side by side (one clock jump past both reveal windows) ──────────────────────────────
  const unit = 10n ** 9n;
  const creator = new Cloak(pub, creatorC.wallet, D.factory, undefined, S.prem.factory, R.factory);
  const launch = async (symbol, lpLockUntil) => {
    const now = Number((await pub.getBlock()).timestamp);
    return creator.createLaunch({ ramses: true, name: `Ramses ${symbol}`, symbol, saleSupply: 1_000_000n * ONE, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 240, revealEnd: now + 600, lpBps: 8000, lpLockUntil });
  };
  const A = await launch("RAMA", "fees"); // locked forever, the creator earns the fees
  const B = await launch("RAMB"); // the SDK's default: liquidity burned, fees to 0x…dEaD
  assert((await creator.listLaunches()).some((x) => same(x.auction, A.auction) && same(x.factory, R.factory)), "the SDK lists launches from the Ramses factory");
  // someone makes B's pool early, at 1000x the minimum price
  const tIs0 = BigInt(B.token) < BigInt(RAMSES.whype);
  await sendAndLog(pub, "someone makes B's pool early", carol.wallet.writeContract({ address: RAMSES.factory, abi: RF, functionName: "createPool", args: [B.token, RAMSES.whype, 200, await read(R.seeder, SEEDER, "sqrtPriceFor", [unit * 1_000n, tIs0])] }));
  const madeEarly = await read(RAMSES.factory, RF, "getPool", [B.token, RAMSES.whype, 200]);

  // Alice's private holder bid on A, sent by the relay; then public bids on both
  const r = await Al.bidPrivately(A.auction, { maxPrice: unit * 10n, quantity: 300_000n * ONE, holder: true, prover: fundsProver });
  assert(same((await pub.getTransaction({ hash: r.fundTx })).from, keeper.account.address), "Alice's holder bid was sent by the relay: her wallet appears nowhere");
  for (const L of [A, B]) {
    for (const [w, price, qty] of [[bob, 12n, 400_000n], [carol, 10n, 400_000n], [dave, 8n, 400_000n]]) await new Cloak(pub, w.wallet).bid(L.auction, { maxPrice: unit * price, quantity: qty * ONE });
  }
  const sA = await creator.getAuction(A.auction);
  const sB = await creator.getAuction(B.auction);
  await waitChainTime(Math.max(sA.commitEnd, sB.commitEnd));
  while (Date.now() / 1000 < Math.max(drandRoundTime(sA.tlockRound), drandRoundTime(sB.tlockRound)) + 1) await sleep(500);
  assert((await creator.revealAll(A.auction, { fromBlock: A.block })).revealed === 4, "A: four bids opened from drand (Alice's among them)");
  assert((await creator.revealAll(B.auction, { fromBlock: B.block })).revealed === 3, "B: three bids opened from drand");
  const bidsA = await Promise.all(Array.from({ length: 4 }, (_, i) => creator.readBid(A.auction, BigInt(i))));
  const aliceId = bidsA.findIndex((b) => same(b.bidder, r.bidWallet));
  assert(aliceId >= 0 && bidsA[aliceId].holder, "Alice's bid is still a holder bid when opened");
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [Math.max(sA.revealEnd, sB.revealEnd) + 1]);
  await mine();
  const settleTx = await creator.settle(A.auction);
  await creator.settle(B.auction);
  console.log(`  settle used ${(await pub.getTransactionReceipt({ hash: settleTx })).gasUsed} gas`);

  // A's market: the 2% Ramses pool at the clearing price, its position kept by the seeder
  const token = A.token;
  const pool = await read(RAMSES.factory, RF, "getPool", [token, RAMSES.whype, 200]);
  const s = await creator.getAuction(A.auction);
  assert(pool !== zeroAddress && same(s.uniPair, pool) && s.pool === "ramses" && same(s.ramsesSeeder, R.seeder), "A settled into the 2% Ramses pool, and the SDK reads it as a Ramses launch");
  assert((await sqrtOf(pool)) === (await read(R.seeder, SEEDER, "sqrtPriceFor", [s.clearingPrice, BigInt(token) < BigInt(RAMSES.whype)])), `opened at the clearing price (${s.clearingPrice} wei per token)`);
  const LA = await read(R.seeder, SEEDER, "launchOf", [token]);
  assert(same(LA.feeTo, creatorC.account.address) && same(await read(RAMSES.positions, NFT, "ownerOf", [LA.tokenId]), R.seeder), "fees to the creator, the position NFT kept by the seeder");
  for (const a of [token, RAMSES.whype]) assert((await read(a, ERC20, "balanceOf", [R.seeder])) === 0n, `the seeder holds nothing loose (${same(a, token) ? "tokens" : "WHYPE"})`);

  // the keeper admits both to launch vault 2; Alice's app finishes her bid into it
  const tk = await loop.tick();
  assert([A, B].every((L) => tk.admitted.some((x) => same(x.token, L.token) && same(x.vault, S.lv2))), "the keeper's loop admitted both Ramses launches to launch vault 2");
  await Al.loadMarkets();
  assert(same(Al.market(token).clPool, pool), "Alice's app trades A's token through its Ramses pool");
  const fin = await Al.finishPending();
  assert(fin.errors.length === 0, `the app finished the bid: ${fin.done.map((d) => d.outcome).join("; ") || JSON.stringify(fin.errors)}`);
  const [owed] = await read(A.auction, AUCTION, "allocationOf", [BigInt(aliceId)]);
  const won = await held(S.lv2, token);
  assert(owed > 0n && won === owed, `${formatEther(won)} RAMA, exactly her allocation, as a private note in launch vault 2`);
  assert((await held(G.gloamVault, CLOAK)) === 1_200_000n * ONE, "her $CLOAK never moved for the bid");

  // private trades through the Ramses pool, both ways
  const fee0 = await pub.getBalance({ address: S.buyback });
  const h0 = await held(G.gloamVault, zeroAddress);
  const sale = await Al.trade(token, zeroAddress, won / 2n);
  assert((await held(G.gloamVault, zeroAddress)) - h0 === sale.amountOut && sale.amountOut > 0n, `RAMA to HYPE through Ramses: ${formatEther(sale.amountOut)} HYPE as a private note`);
  const fee = (await pub.getBalance({ address: S.buyback })) - fee0;
  assert(fee > 0n, `the sale paid ${formatEther(fee)} HYPE of trade fee to the buyback`);
  const t1 = await held(S.lv2, token);
  const buy = await Al.trade(zeroAddress, token, parseEther("0.01"));
  assert((await held(S.lv2, token)) - t1 === buy.amountOut && buy.amountOut > 0n, `HYPE to RAMA through Ramses: ${formatEther(buy.amountOut)} RAMA back into launch vault 2`);

  // public bidders claim; the books close with Alice's private allocation
  let got = 0n;
  for (let i = 0; i < 4; i++) if (i !== aliceId) await sendAndLog(pub, "claim", bob.wallet.writeContract({ address: A.auction, abi: AUCTION, functionName: "claim", args: [BigInt(i)] }));
  for (const w of [bob, carol, dave]) got += await read(token, ERC20, "balanceOf", [w.account.address]);
  assert(got + owed === (await read(A.auction, AUCTION, "sold")), "public claims and Alice's private allocation add up to what was sold");
  // the creator's fees, through the SDK: the trades above paid them
  const cf = await creator.creatorFees(A.auction);
  assert(cf && same(cf.locker, R.seeder) && cf.whype + cf.tokens > 0n, `the creator's fees so far: ${formatEther(cf.whype)} HYPE and ${formatEther(cf.tokens)} RAMA`);
  const tx = await creator.claimCreatorFees(A.auction);
  const ev = parseEventLogs({ abi: FEES, logs: (await pub.getTransactionReceipt({ hash: tx })).logs });
  const paid = ev.find((e) => e.eventName === "FeesCollected" && same(e.address, R.seeder));
  const cut = ev.find((e) => e.eventName === "ProtocolFeesCollected" && same(e.address, R.seeder));
  assert(paid && same(paid.args.to, creatorC.account.address) && paid.args.hype === cf.whype && paid.args.tokens === cf.tokens, `the creator collected exactly that: ${formatEther(paid?.args.hype ?? 0n)} HYPE and ${formatEther(paid?.args.tokens ?? 0n)} RAMA`);
  assert(cut && cut.args.hype * 4n <= cf.whype + 4n && cut.args.hype * 4n + 4n >= cf.whype, `Cloak's 20% to the treasury: ${formatEther(cut?.args.hype ?? 0n)} HYPE`);

  // ── 3. B: the pool made early, too expensive ─────────────────────────────────────────────────────────────────
  assert(same(await read(B.auction, AUCTION, "uniPair"), madeEarly), "B settled into the pool made early");
  assert(same((await read(R.seeder, SEEDER, "launchOf", [B.token])).feeTo, "0x000000000000000000000000000000000000dEaD"), "a burned launch's fees go to 0x…dEaD");
  const target = await read(R.seeder, SEEDER, "sqrtPriceFor", [await read(B.auction, AUCTION, "clearingPrice"), tIs0]);
  const now_ = await sqrtOf(madeEarly);
  assert((now_ > target ? now_ - target : target - now_) <= target / 10_000n, "moved to the clearing price");

  writeMeasurements("part32-ramses-launch", { seconds: Math.round((performance.now() - t0) / 1000), seeder: R.seeder, factory: R.factory });
  console.log(`\nPart 32 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
