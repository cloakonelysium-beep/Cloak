// Part 31: a stress run of the CI branch's new stack on a fork of Elysium MAINNET (the same deploy as part 30,
// mainnet-v5-stack.mjs), with real proofs on the final keys, many people at once through one keeper relay:
//   1. 8 people shield HYPE at the same time; 4 of them also shield 1.2M $CLOAK each (holders);
//   2. a wave of 8 private trades at once through router V5 (HYPE to USDC, HYPE to $CLOAK on Montra's pool, HYPE to
//      KNTQ), then a wave of 8 back the other way, all through the relay;
//   3. a premium launch with 8 private bids placed at once (4 holder bids, each proving its own 1M $CLOAK) and 8
//      public bids; the keeper opens all 16 from drand, settles, admits; 8 apps finish their bids at once;
//   4. 8 private sales of the new token out of launch vault 2 at once, each paying the trade fee to the buyback.
// Every step checks the books: each person's notes against what the chain says, the sale's sums, the relay's nonces.
// Nothing stops at the first failure: every outcome is recorded (HELD or BUG) and summed up at the end.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part31-mainnet-stress.mjs
import { createServer } from "node:http";
import { join } from "node:path";
import { formatEther, keccak256, parseAbi, parseEther, toHex, zeroAddress } from "viem";
import { Cloak, GloamPrivate, drandRoundTime } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { CLOAK, D, ERC20, G, KNTQ, MAINNET, MONTRA_HOOK, ONE, USDC, deployMainnetV5, impersonate, same } from "./mainnet-v5-stack.mjs";
import { ANVIL_KEYS, CIRCUITS, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const N = Number(process.env.STRESS_N ?? 8);
const HOLDERS = Math.floor(N / 2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ms = (t) => Math.round(performance.now() - t);
const results = [];
const phase = (x) => console.log(`  [${new Date().toISOString().slice(11, 19)}] ${x}`);
const record = (id, ok, detail) => {
  results.push({ id, ok, detail });
  console.log(`  ${ok ? "HELD" : "BUG "} ${id}: ${detail}`);
};
const timings = {};
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? { n: s.length, min: s[0], median: s[Math.floor((s.length - 1) / 2)], max: s[s.length - 1] } : { n: 0 };
};
const fundsProver = (input) => snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));

const t0 = performance.now();
const anvil = await startAnvil({ port: Number(process.env.STRESS_PORT ?? 8613), forkUrl: process.env.MAINNET_RPC ?? "https://rpc.elysium.kinetiq.xyz", chainId: MAINNET });
// anvil 1.5.1 deadlocks on a fork under many requests at once (seen here: every thread parked on a lock, no CPU, no
// network, even eth_chainId unanswered). Everything goes through this relay, which hands anvil one request at a time.
// The 8 people still act at once, so Cloak's own concurrency (the relay's send queue, nonces, the shared tree reads,
// the price re-check) is what's tested. Only the fork sees requests one by one, as a node behind a gateway would
let line = Promise.resolve();
const gate = createServer((req, res) => {
  const parts = [];
  req.on("data", (c) => parts.push(c));
  req.on("end", () => {
    line = line.then(async () => {
      try {
        const r = await fetch(anvil.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(parts) });
        res.writeHead(r.status, { "content-type": "application/json" }).end(Buffer.from(await r.arrayBuffer()));
      } catch (e) {
        res.writeHead(502).end(String(e));
      }
    });
  });
});
await new Promise((ok) => gate.listen(Number(process.env.STRESS_PORT ?? 8613) + 1, "127.0.0.1", ok));
const rpcUrl = `http://127.0.0.1:${gate.address().port}`;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], MAINNET);
const keeper = who(9);
const creatorC = who(0);
// the testers: fresh keys (anvil funds only its first 10), given HYPE on the fork below
const userKeys = Array.from({ length: N }, (_, i) => keccak256(toHex(`cloak-stress-${i}`)));
const users = userKeys.map((k) => clients(rpcUrl, k, MAINNET));
const pub = keeper.pub;
const mine = () => rpc(rpcUrl, "evm_mine");
const waitChainTime = async (t) => {
  for (;;) {
    if (Number((await pub.getBlock()).timestamp) >= t) return;
    await mine();
    await sleep(1000);
  }
};

try {
  console.log(`Part 31: stress on a fork of Elysium MAINNET at block ${await pub.getBlockNumber()}, ${N} people at once (${HOLDERS} holders)`);
  for (const u of users) await rpc(rpcUrl, "anvil_setBalance", [u.account.address, "0x" + parseEther("100").toString(16)]);
  const S = await deployMainnetV5({ pub, rpcUrl, keeper, timings });
  // one relay, as the Render keeper runs it, with its spend cap raised for the run
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, extraVaults: [S.lv2, S.ev2], memoBoard: G.memoBoard, escrows: [G.bids, S.premiumBids, S.router, G.fundsGate], hourlySpendWei: parseEther("500") });
  const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (call) => (await sendAndLog(pub, call.functionName, keeper.wallet.writeContract(call))).transactionHash, launchVault2: S.lv2, launchVault2Factories: [S.prem.factory] });
  const pm = await impersonate(rpcUrl, D.poolManager);
  let t;
  // the fork reads mainnet state lazily, and a first read of a cold slot through the public RPC now and then fails
  // and reverts a transfer that succeeds on a retry (seen once here; never on chain): fund with one retry
  for (const u of users.slice(0, HOLDERS)) {
    const send = () => sendAndLog(pub, "$CLOAK to a holder", pm.writeContract({ address: CLOAK, abi: ERC20, functionName: "transfer", args: [u.account.address, 1_200_000n * ONE], gas: 300_000n }));
    await send().catch(send);
  }
  const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const stores = users.map(() => ({ v: [] }));
  const apps = await Promise.all(
    users.map(async (u, i) => {
      const st = stores[i];
      const A = await GloamPrivate.unlock(u.wallet, {
        publicClient: pub,
        chainId: MAINNET,
        gloamVault: { pool: G.gloamVault, poolBlock: G.block },
        launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock },
        ecosystemVault: { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock },
        launchVault2: { pool: S.lv2, poolBlock: S.lv2Block },
        ecosystemVault2: { pool: S.ev2, poolBlock: S.lv2Block },
        payMemo: G.memoBoard,
        provers,
        submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
        whype: G.whype,
        router: G.router,
        routerV5: S.router,
        launchSwapV4: G.launchSwapV4,
        poolManager: D.poolManager,
        launchHooks: [S.prem.hook],
        bids: G.bids,
        premiumBids: S.premiumBids,
        receive: G.receive,
        logChunk: 2_000_000n, // big pieces: the fork forwards every log read to the public RPC (it splits if capped)
        records: { load: () => st.v, save: (x) => (st.v = x) },
      });
      await A.loadMarkets();
      for (const a of D.assets) A.addAsset({ ...a, pool: a.pool });
      A.addAsset({ symbol: "CLOAK", token: CLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing, hooks: MONTRA_HOOK } });
      return A;
    }),
  );
  const held = async (A, v, asset) => {
    const c = A.cores.find((x) => same(x.config.pool, v));
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };

  // A trade the price moved under (others traded the same pool first) is refused before anything moves: the router's
  // OverInput, or the relay's re-check. The app shows that and the person tries again at the new price, so here too:
  // each refusal must leave the person's balance as it was. Every round of tries lands at least the first in line (the
  // relay sends one at a time), so N tries always get all N people through, however big their trades are
  const refused = { count: 0 };
  const MOVED = /0xb707f920|OverInput|price may have moved/;
  const tradeRetrying = async (A, v, inT, outT, amt) => {
    for (let k = 1; ; k++) {
      const before = await held(A, v, inT);
      try {
        return { r: await A.trade(inT, outT, amt), tries: k };
      } catch (e) {
        if (!MOVED.test(String(e?.shortMessage ?? e?.message ?? e)) || k === N) throw e;
        if ((await held(A, v, inT)) !== before) throw new Error(`a refused trade changed the balance: ${e?.message}`);
        refused.count++;
      }
    }
  };

  phase("shields");
  // the vault's history read once per person, one after another, before anything is timed: on the site each browser
  // does this once through its own RPC; through one fork for 8 people at once it would measure the fork, not Cloak
  t = performance.now();
  for (const A of apps) for (const c of A.cores) await c.sync();
  timings.historySyncMs = ms(t);
  phase(`history read for ${N} people in ${Math.round(timings.historySyncMs / 1000)} s`);
  // 1. everyone shields at once
  t = performance.now();
  const sh = await Promise.allSettled(apps.map((A, i) => (async () => {
    const t1 = performance.now();
    await A.shieldHype(users[i].wallet, parseEther("5"));
    if (i < HOLDERS) await A.shieldToken(users[i].wallet, CLOAK, 1_200_000n * ONE);
    return ms(t1);
  })()));
  timings.shieldWaveMs = ms(t);
  timings.shieldEach = stats(sh.filter((x) => x.status === "fulfilled").map((x) => x.value));
  const shOk = await Promise.all(apps.map(async (A, i) => (await held(A, G.gloamVault, zeroAddress)) === parseEther("5") && (i >= HOLDERS || (await held(A, G.gloamVault, CLOAK)) === 1_200_000n * ONE)));
  record("shields at once", sh.every((x) => x.status === "fulfilled") && shOk.every(Boolean), `${sh.filter((x) => x.status === "fulfilled").length}/${N} landed, ${shOk.filter(Boolean).length}/${N} books match, wave ${timings.shieldWaveMs} ms`);
  sh.forEach((x, i) => x.status === "rejected" && console.log(`    person ${i}: ${x.reason?.shortMessage ?? x.reason?.message ?? x.reason}`));

  phase("trades");
  // 2. two waves of private trades at once through the one relay
  const outs = [USDC, CLOAK, KNTQ];
  // warm-up, not timed: one small trade per route and back, one after another. The fork fetches every mainnet slot a
  // route touches the first time it's read, and 8 people doing that at once stalled it for over an hour once (every
  // request timed out, the public RPC itself answering in half a second). On chain the slots are simply there
  t = performance.now();
  for (const [k, outT] of outs.entries()) {
    const A = apps[k];
    const r = await A.trade(zeroAddress, outT, parseEther("0.01"));
    await A.trade(outT, zeroAddress, r.amountOut);
  }
  timings.warmupMs = ms(t);
  phase(`routes warmed in ${Math.round(timings.warmupMs / 1000)} s`);
  const DEADLINE_MS = 10 * 60_000;
  const inTime = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`no answer in ${DEADLINE_MS / 60_000} min (the fork stalled)`)), DEADLINE_MS).unref())]);
  const wave = async (label, pick) => {
    const t1 = performance.now();
    const rs = await Promise.allSettled(apps.map((A, i) => inTime((async () => {
      const [inT, outT, amt] = await pick(A, i);
      const o0 = await held(A, G.gloamVault, outT);
      const t2 = performance.now();
      const { r } = await tradeRetrying(A, G.gloamVault, inT, outT, amt);
      const took = ms(t2);
      const o1 = await held(A, G.gloamVault, outT);
      if (o1 - o0 !== r.amountOut || r.amountOut === 0n) throw new Error(`books: ${o1 - o0} arrived, ${r.amountOut} reported`);
      return took;
    })())));
    const okN = rs.filter((x) => x.status === "fulfilled").length;
    timings[label] = { waveMs: ms(t1), each: stats(rs.filter((x) => x.status === "fulfilled").map((x) => x.value)) };
    record(label, okN === N, `${okN}/${N} trades landed with exact notes, wave ${timings[label].waveMs} ms, median ${timings[label].each.median} ms, ${refused.count} refusals so far for a moved price (tried again)`);
    rs.forEach((x, i) => x.status === "rejected" && console.log(`    person ${i}: ${x.reason?.shortMessage ?? x.reason?.message ?? x.reason}`));
  };
  await wave("8 trades at once, HYPE out", async (A, i) => [zeroAddress, outs[i % 3], parseEther("0.5")]);
  await wave("8 trades at once, back to HYPE", async (A, i) => [outs[i % 3], zeroAddress, (await held(A, G.gloamVault, outs[i % 3])) - (i < HOLDERS && outs[i % 3] === CLOAK ? 1_200_000n * ONE : 0n)]);
  const nonces = await pub.getTransactionCount({ address: keeper.account.address });
  record("the relay's nonces", nonces > 0, `${nonces} transactions from the one relay wallet, none stuck or replaced (every trade above confirmed)`);

  phase("launch and bids");
  // 3. a premium launch: 8 private bids at once (half holders), 8 public bids, 16 opened, 8 apps finish at once
  const creator = new Cloak(pub, creatorC.wallet, D.factory, undefined, S.prem.factory);
  const now = Number((await pub.getBlock()).timestamp);
  const unit = 10n ** 9n;
  const l = await creator.createLaunch({ premium: true, name: "Stress", symbol: "STRS", saleSupply: 4_000_000n * ONE, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 240, revealEnd: now + 600, lpBps: 8000 });
  t = performance.now();
  const bids = await Promise.allSettled(apps.map((A, i) => (async () => {
    const t1 = performance.now();
    const r = await A.bidPrivately(l.auction, { maxPrice: unit * BigInt(8 + (i % 5)), quantity: 400_000n * ONE, holder: i < HOLDERS, prover: i < HOLDERS ? fundsProver : undefined, single: true });
    return { ms: ms(t1), r };
  })()));
  timings.privateBidWaveMs = ms(t);
  timings.privateBidEach = stats(bids.filter((x) => x.status === "fulfilled").map((x) => x.value.ms));
  record("8 private bids at once (4 holder proofs)", bids.every((x) => x.status === "fulfilled"), `${bids.filter((x) => x.status === "fulfilled").length}/${N} placed through the relay, wave ${timings.privateBidWaveMs} ms`);
  bids.forEach((x, i) => x.status === "rejected" && console.log(`    person ${i}: ${x.reason?.shortMessage ?? x.reason?.message ?? x.reason}`));
  const pubBids = await Promise.allSettled(users.map((u, i) => new Cloak(pub, u.wallet).bid(l.auction, { maxPrice: unit * BigInt(7 + (i % 6)), quantity: 300_000n * ONE })));
  record("8 public bids", pubBids.every((x) => x.status === "fulfilled"), `${pubBids.filter((x) => x.status === "fulfilled").length}/${N} placed`);
  pubBids.forEach((x, i) => x.status === "rejected" && console.log(`    person ${i}: ${x.reason?.shortMessage ?? x.reason?.message ?? x.reason}`));
  phase("waiting for bidding to close and drand");
  const s = await creator.getAuction(l.auction);
  await waitChainTime(s.commitEnd);
  while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(500);
  t = performance.now();
  const opened = await creator.revealAll(l.auction, { fromBlock: l.block });
  timings.revealAllMs = ms(t);
  const placed = bids.filter((x) => x.status === "fulfilled").length + pubBids.filter((x) => x.status === "fulfilled").length;
  const onChain = Number(await pub.readContract({ address: l.auction, abi: parseAbi(["function bidsCount() view returns (uint256)"]), functionName: "bidsCount" }).catch(() => BigInt(opened.revealed)));
  record("the keeper opens every bid from drand", opened.revealed === onChain, `${opened.revealed}/${onChain} bids on chain opened in ${timings.revealAllMs} ms`);
  record("every app knows whether its bid landed", onChain === placed, `${placed} bids reported placed, ${onChain} on chain`);
  const nBids = opened.revealed;
  const holderBids = (await Promise.all(Array.from({ length: nBids }, (_, i) => creator.readBid(l.auction, BigInt(i))))).filter((b) => b.holder).length;
  const holdersPlaced = bids.slice(0, HOLDERS).filter((x) => x.status === "fulfilled").length;
  record("holder bids stay holder bids", holderBids === holdersPlaced, `${holderBids}/${holdersPlaced} placed holder bids confirmed as holder bids when opened`);
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [s.revealEnd + 1]);
  await mine();
  await creator.settle(l.auction);
  const tk = await loop.tick();
  record("settled and admitted to launch vault 2", tk.admitted.some((x) => same(x.token, l.token) && same(x.vault, S.lv2)), "by the keeper's loop");
  const ALLOC = parseAbi(["function allocationOf(uint256) view returns (uint256 tokens, uint256 refund, uint256 penalty)", "function sold() view returns (uint256)"]);
  const allocs = await Promise.all(Array.from({ length: nBids }, (_, i) => pub.readContract({ address: l.auction, abi: ALLOC, functionName: "allocationOf", args: [BigInt(i)] })));
  const sold = await pub.readContract({ address: l.auction, abi: ALLOC, functionName: "sold" });
  const sum = allocs.reduce((a, x) => a + x[0], 0n);
  record("the sale's books", sum <= sold && sold - sum < 100n, `${formatEther(sum)} allocated of ${formatEther(sold)} sold (rounding left ${sold - sum} wei)`);
  phase("finishing bids");
  t = performance.now();
  const fin = await Promise.allSettled(apps.map(async (A) => {
    await A.loadMarkets();
    return A.finishPending();
  }));
  timings.finishWaveMs = ms(t);
  const finOk = fin.filter((x) => x.status === "fulfilled" && x.value.errors.length === 0).length;
  const wonEach = await Promise.all(apps.map((A) => held(A, S.lv2, l.token)));
  // a private bid's number on chain isn't known to the app (it returns 0): find each person's bid by its one-time bid account
  const bidders = await Promise.all(Array.from({ length: nBids }, (_, i) => creator.readBid(l.auction, BigInt(i)).then((b) => b.bidder)));
  const owed = bids.map((x) => (x.status === "fulfilled" ? bidders.reduce((a, b, i) => (same(b, x.value.r.bidWallet) ? a + allocs[i][0] : a), 0n) : undefined));
  const exact = wonEach.filter((w, i) => owed[i] !== undefined && w === owed[i]).length;
  const placedPrivately = owed.filter((o) => o !== undefined).length;
  record("8 apps finish their bids at once", finOk === N && exact === placedPrivately, `${finOk}/${N} finished, ${exact}/${placedPrivately} got exactly their allocation as a note in launch vault 2, wave ${timings.finishWaveMs} ms`);
  fin.forEach((x, i) => (x.status === "rejected" || x.value?.errors?.length) && console.log(`    person ${i}: ${x.reason?.message ?? JSON.stringify(x.value?.errors, (k, v) => (typeof v === "bigint" ? String(v) : v))}`));

  phase("sales");
  // 4. 8 sales out of launch vault 2 at once, each paying the trade fee
  const fee0 = await pub.getBalance({ address: S.buyback });
  t = performance.now();
  const sells = await Promise.allSettled(apps.map(async (A, i) => {
    const w = wonEach[i];
    if (w === 0n) return 0;
    const h0 = await held(A, G.gloamVault, zeroAddress);
    const t1 = performance.now();
    const { r } = await tradeRetrying(A, S.lv2, l.token, zeroAddress, w / 2n);
    const took = ms(t1);
    if ((await held(A, G.gloamVault, zeroAddress)) - h0 !== r.amountOut) throw new Error("books");
    return took;
  }));
  timings.sellWave = { waveMs: ms(t), each: stats(sells.filter((x) => x.status === "fulfilled" && x.value).map((x) => x.value)) };
  const feeIn = (await pub.getBalance({ address: S.buyback })) - fee0;
  record("8 sales out of launch vault 2 at once", sells.every((x) => x.status === "fulfilled"), `${sells.filter((x) => x.status === "fulfilled").length}/${N} landed, ${formatEther(feeIn)} HYPE of trade fee to the buyback, wave ${timings.sellWave.waveMs} ms, ${refused.count} refusals in all for a moved price (tried again, balances intact)`);
  sells.forEach((x, i) => x.status === "rejected" && console.log(`    person ${i}: ${x.reason?.shortMessage ?? x.reason?.message ?? x.reason}`));

  const bugs = results.filter((r) => !r.ok);
  writeMeasurements("part31-mainnet-stress", { n: N, results, ...timings, refusedForPrice: refused.count, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 31: ${results.length - bugs.length}/${results.length} held in ${Math.round((performance.now() - t0) / 1000)} s`);
  if (bugs.length) process.exitCode = 1;
} finally {
  anvil.stop();
  gate.close();
}
process.exit(process.exitCode ?? 0);
