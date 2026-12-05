// Part 32: a premium launch into Ramses, on a fork of Elysium MAINNET (docs/specs/RAMSES-LAUNCHES.md).
//   1. The new stack, as part 30 deploys it (premium config, launch vault 2, router V5 ...).
//   2. A second premium factory, the same code, built with CloakRamsesSeeder on Ramses' real factory and position
//      manager, through the same deploy path as the v4 one (deployV2Factory with `ramses`). Every setting read back.
//   3. A launch through the SDK on the Ramses factory: public bids, opened from drand, settled. Its market is the 2%
//      Ramses pool at the clearing price, the seeder keeps the position, bidders claim, the keeper's loop runs over it.
//   4. A pool made early by someone else, at a silly price: settlement moves it to the clearing price.
//
//   node e2e-gloam/part32-ramses-launch.mjs
//
// Build first: forge build in contracts, contracts-v4 and contracts-gloam.
import { parseAbi, parseEther, zeroAddress } from "viem";
import { Cloak, drandRoundTime } from "@cloakely/sdk";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { D, GM, MAINNET, ONE, OWNER, RAMSES, TREASURY, V2, DEPLOYER, deployMainnetV5, impersonate, same } from "./mainnet-v5-stack.mjs";
import { deployV2Factory } from "./v2factory.mjs";
import { ANVIL_KEYS, assert, clients, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const MAINNET_RPC = process.env.MAINNET_RPC ?? "https://rpc.elysium.kinetiq.xyz";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RF = parseAbi(["function getPool(address,address,int24) view returns (address)", "function createPool(address,address,int24,uint160) returns (address)"]);
const SEEDER = parseAbi([
  "function launchOf(address) view returns ((address pool, uint256 tokenId, address feeTo, uint64 listedAt))",
  "function sqrtPriceFor(uint256 price, bool tokenIs0) view returns (uint160)",
]);
const AUCTION = parseAbi(["function uniPair() view returns (address)", "function clearingPrice() view returns (uint256)", "function sold() view returns (uint256)", "function lpShares() view returns (uint256)", "function claim(uint256)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const NFT = parseAbi(["function ownerOf(uint256) view returns (address)"]);

const t0 = performance.now();
const anvil = await startAnvil({ port: Number(process.env.PART32_PORT ?? 8620), forkUrl: MAINNET_RPC, chainId: MAINNET });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], MAINNET);
const [bob, carol, dave, creatorC, keeper] = [who(2), who(3), who(5), who(4), who(8)];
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
  const S = await deployMainnetV5({ pub, rpcUrl, keeper });

  // ── 2. the Ramses premium factory, through the same deploy path ──────────────────────────────────────────────
  const dep = await impersonate(rpcUrl, DEPLOYER);
  const R = await deployV2Factory({ pub, wallet: dep, treasury: TREASURY, copyFrom: V2.config, owner: OWNER, vaultVerifier: GM.verifier, premium: S.premium, ramses: RAMSES });
  assert(R.ramses && !same(R.seeder, S.prem.hook), "a second premium factory, on Ramses, sharing the premium settings");

  // ── 3. a launch on it, through the SDK ───────────────────────────────────────────────────────────────────────
  const unit = 10n ** 9n;
  const launch = async (symbol, lpLockUntil) => {
    const creator = new Cloak(pub, creatorC.wallet, D.factory, undefined, R.factory);
    const now = Number((await pub.getBlock()).timestamp);
    const l = await creator.createLaunch({ premium: true, name: `Ramses ${symbol}`, symbol, saleSupply: 1_000_000n * ONE, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 120, revealEnd: now + 450, lpBps: 8000, lpLockUntil });
    return { creator, l };
  };
  // both launches run side by side: bids, drand, reveals, then one jump of the chain clock past both reveal windows
  // (settling one first would move the fork's clock ahead of drand's, and the other's reveals would land too late)
  const bidOn = async ({ l }) => {
    for (const [w, price, qty] of [[bob, 12n, 400_000n], [carol, 10n, 400_000n], [dave, 8n, 400_000n]]) await new Cloak(pub, w.wallet).bid(l.auction, { maxPrice: unit * price, quantity: qty * ONE });
  };
  const A = await launch("RAMA", "fees"); // locked forever, the creator earns the fees
  const B = await launch("RAMB"); // the SDK's default: liquidity burned, fees to 0x…dEaD
  // someone makes B's pool early, at 1000x the minimum price
  const tIs0 = BigInt(B.l.token) < BigInt(RAMSES.whype);
  const early = await read(R.seeder, SEEDER, "sqrtPriceFor", [unit * 1_000n, tIs0]);
  await sendAndLog(pub, "someone makes the pool early", carol.wallet.writeContract({ address: RAMSES.factory, abi: RF, functionName: "createPool", args: [B.l.token, RAMSES.whype, 200, early] }));
  const madeEarly = await read(RAMSES.factory, RF, "getPool", [B.l.token, RAMSES.whype, 200]);
  await bidOn(A);
  await bidOn(B);
  const sA = await A.creator.getAuction(A.l.auction);
  const sB = await B.creator.getAuction(B.l.auction);
  await waitChainTime(Math.max(sA.commitEnd, sB.commitEnd));
  while (Date.now() / 1000 < Math.max(drandRoundTime(sA.tlockRound), drandRoundTime(sB.tlockRound)) + 1) await sleep(500);
  for (const X of [A, B]) assert((await X.creator.revealAll(X.l.auction, { fromBlock: X.l.block })).revealed === 3, `three bids opened from drand (${X === A ? "A" : "B"})`);
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [Math.max(sA.revealEnd, sB.revealEnd) + 1]);
  await mine();
  const settleTx = await A.creator.settle(A.l.auction);
  await B.creator.settle(B.l.auction);
  const token = A.l.token;
  const pool = await read(RAMSES.factory, RF, "getPool", [token, RAMSES.whype, 200]);
  assert(pool !== zeroAddress && same(await read(A.l.auction, AUCTION, "uniPair"), pool), "settled into the 2% Ramses pool: the auction's market is that pool");
  const tokenIs0 = BigInt(token) < BigInt(RAMSES.whype);
  const price = await read(A.l.auction, AUCTION, "clearingPrice");
  assert((await sqrtOf(pool)) === (await read(R.seeder, SEEDER, "sqrtPriceFor", [price, tokenIs0])), `opened at the clearing price (${price} wei per token)`);
  const L = await read(R.seeder, SEEDER, "launchOf", [token]);
  assert(same(L.pool, pool) && same(L.feeTo, creatorC.account.address), "the seeder recorded it, fees to the creator");
  assert(same(await read(RAMSES.positions, NFT, "ownerOf", [L.tokenId]), R.seeder), "the seeder keeps the position NFT");
  for (const a of [token, RAMSES.whype]) assert((await read(a, ERC20, "balanceOf", [R.seeder])) === 0n, `the seeder holds nothing loose (${same(a, token) ? "tokens" : "WHYPE"})`);
  console.log(`  settle used ${(await pub.getTransactionReceipt({ hash: settleTx })).gasUsed} gas`);
  for (let i = 0n; i < 3n; i++) await sendAndLog(pub, "claim", bob.wallet.writeContract({ address: A.l.auction, abi: AUCTION, functionName: "claim", args: [i] }));
  let got = 0n;
  for (const w of [bob, carol, dave]) got += await read(token, ERC20, "balanceOf", [w.account.address]);
  assert(got === (await read(A.l.auction, AUCTION, "sold")), "every bidder claimed what was sold");
  // the keeper's loop over a Ramses launch: launch vault 2 doesn't list the Ramses factory yet, so it must skip it
  const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (call) => (await sendAndLog(pub, call.functionName, keeper.wallet.writeContract(call))).transactionHash, launchVault2: S.lv2, launchVault2Factories: [S.prem.factory] });
  const tk = await loop.tick();
  assert(!tk.admitted.some((x) => same(x.token, token)), "the keeper's loop leaves it alone until launch vault 2 lists the Ramses factory");

  // ── 4. the pool made early, too expensive ────────────────────────────────────────────────────────────────
  assert(same(await read(B.l.auction, AUCTION, "uniPair"), madeEarly), "settled into the pool made early");
  assert(same((await read(R.seeder, SEEDER, "launchOf", [B.l.token])).feeTo, "0x000000000000000000000000000000000000dEaD"), "a burned launch's fees go to 0x…dEaD");
  const target = await read(R.seeder, SEEDER, "sqrtPriceFor", [await read(B.l.auction, AUCTION, "clearingPrice"), tIs0]);
  const now_ = await sqrtOf(madeEarly);
  const diff = now_ > target ? now_ - target : target - now_;
  assert(diff <= target / 10_000n, "moved to the clearing price");

  writeMeasurements("part32-ramses-launch", { seconds: Math.round((performance.now() - t0) / 1000), seeder: R.seeder, factory: R.factory });
  console.log(`\nPart 32 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
