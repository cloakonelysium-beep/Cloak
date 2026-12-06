// Run B, part 2 (Dec 6): private trades at once through the newly deployed router V5 (0x2b6603eb, the CL route), on a
// local fork of live Elysium testnet, sent through the keeper's relay. Nothing is sent to a live chain.
//   - N people shield HYPE at once, then buy at once: half tCLOAK (its plain pool, the test vault), half a v2 launch
//     token (Cloak's hook pool, the launch vault). Every result lands as an exact private note.
//   - Everyone sells back at once. Sales out of Cloak's launch vault into the test vault pay the 0.25% trade fee to
//     CloakTradeFee's treasury (the buyback), to the wei; sales out of the test vault pay none.
//   - A trade refused for a moved price leaves the balance exactly as it was, and is tried again at the new price.
//
//   NODE_USE_ENV_PROXY=1 RPC_TIMEOUT_MS=600000 node e2e-gloam/stressB-trades.mjs
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { D, G, TCLOAK, V5, app, check, ms, person, relayFor, results, same, startFork } from "./stressB-common.mjs";

const N = Number(process.env.TRADERS ?? 6);
const t0 = performance.now();
const fork = await startFork(Number(process.env.STRESS_PORT ?? 8760));
const { rpcUrl } = fork;
const FEE = parseAbi(["function current() view returns (uint16, address)", "function feeOn(uint256) view returns (uint256)"]);
const ERC = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const timings = {};
try {
  console.log(`Run B trades: ${N} people through router V5 ${V5.router} on a fork of Elysium testnet`);
  const { keeper, relay } = relayFor(rpcUrl);
  const pub = keeper.pub;
  const people = await Promise.all(Array.from({ length: N }, (_, i) => person(rpcUrl, `trader-${i}`)));
  const apps = [];
  let t = performance.now();
  for (const p of people) apps.push(await app(pub, p.wallet, relay));
  timings.unlockMs = ms(t);
  const launch = apps[0].markets.find((m) => m.v4 && m.pair && !m.hypeKey && !m.ecoKey);
  check("a v2 launch token to trade", !!launch, launch?.symbol);
  const core = (A, v) => A.cores.find((c) => c.config.pool.toLowerCase() === v.toLowerCase());
  const held = async (A, v, asset) => {
    const c = core(A, v);
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };
  const MOVED = /0xb707f920|OverInput|price may have moved/;
  let refusals = 0;
  const castRefusals = []; // SafeCastOverflow (0x93dafdf1): seen under concurrency, retried to see whether it's a moved price
  const tradeRetrying = async (A, v, inT, outT, amt) => {
    for (let k = 1; ; k++) {
      const before = await held(A, v, inT === D.whype ? zeroAddress : inT);
      try {
        return await A.trade(inT, outT, amt);
      } catch (e) {
        const msg = String(e?.shortMessage ?? e?.message ?? e);
        const cast = /0x93dafdf1/.test(msg);
        if (cast) castRefusals.push({ who: apps.indexOf(A), inT, outT, amt: String(amt), k });
        if ((!MOVED.test(msg) && !cast) || k === N + 1) throw e;
        if ((await held(A, v, inT === D.whype ? zeroAddress : inT)) !== before) throw new Error(`a refused trade changed the balance: ${e?.message}`);
        refusals++;
      }
    }
  };

  // 1. shields at once
  t = performance.now();
  await Promise.all(apps.map((A, i) => A.shieldHype(people[i].wallet, parseEther("1"))));
  timings.shieldsMs = ms(t);
  const hype0 = await Promise.all(apps.map((A) => held(A, G.gloamVault, zeroAddress)));
  check(`${N} shields at once, 1 HYPE each private`, hype0.every((h) => h === parseEther("1")), `${Math.round(timings.shieldsMs / 1000)} s`);

  // 2. buys at once: half tCLOAK, half the launch token
  const target = (i) => (i % 2 === 0 ? { token: TCLOAK, vault: G.gloamVault } : { token: launch.token, vault: G.launchVault });
  t = performance.now();
  const buys = await Promise.all(apps.map((A, i) => tradeRetrying(A, G.gloamVault, D.whype, target(i).token, parseEther("0.05") + BigInt(i) * 10n ** 15n)));
  timings.buysMs = ms(t);
  let exact = true;
  for (const [i, A] of apps.entries()) if ((await held(A, target(i).vault, target(i).token)) !== buys[i].amountOut || buys[i].amountOut === 0n) exact = false;
  check(`${N} buys at once through router V5, each an exact private note`, exact, `${Math.round(timings.buysMs / 1000)} s, ${refusals} refusals for a moved price`);
  const viaRouter = await Promise.all(buys.map((r) => pub.getTransaction({ hash: r.txHash })));
  check("every buy sent to the new router by the relay, never by the person's wallet", viaRouter.every((x) => same(x.to, V5.router) && same(x.from, keeper.account.address)));

  // 3. sales back at once; the launch token's sales pay the trade fee to the buyback
  const [bps, treasury] = await pub.readContract({ address: V5.tradeFee, abi: FEE, functionName: "current" });
  const tBefore = (await pub.getBalance({ address: treasury })) + (await pub.readContract({ address: D.whype, abi: ERC, functionName: "balanceOf", args: [treasury] }));
  const hBefore = await Promise.all(apps.map((A) => held(A, G.gloamVault, zeroAddress)));
  t = performance.now();
  const r0 = refusals;
  const sells = await Promise.all(apps.map((A, i) => tradeRetrying(A, target(i).vault, target(i).token, D.whype, buys[i].amountOut)));
  timings.sellsMs = ms(t);
  let backExact = true;
  for (const [i, A] of apps.entries()) if ((await held(A, G.gloamVault, zeroAddress)) !== hBefore[i] + sells[i].amountOut) backExact = false;
  check(`${N} sales at once back to HYPE, each an exact note`, backExact, `${Math.round(timings.sellsMs / 1000)} s, ${refusals - r0} refusals`);
  let feeWant = 0n;
  for (const [i] of apps.entries()) if (i % 2 === 1) feeWant += await pub.readContract({ address: V5.tradeFee, abi: FEE, functionName: "feeOn", args: [sells[i].amountOut] });
  const tAfter = (await pub.getBalance({ address: treasury })) + (await pub.readContract({ address: D.whype, abi: ERC, functionName: "balanceOf", args: [treasury] }));
  check(`the trade fee (${bps} bps) on the launch-token sales reached the buyback, to the wei; tCLOAK sales paid none`, tAfter - tBefore === feeWant && feeWant > 0n, `${formatEther(tAfter - tBefore)} HYPE to ${treasury}`);
  check("no swap record left waiting", apps.every((A) => A.saved().length === 0));
  timings.seconds = Math.round((performance.now() - t0) / 1000);
  console.log(JSON.stringify({ timings, refusals, castRefusals, launch: launch?.symbol }, null, 1));
} catch (e) {
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 300));
} finally {
  fork.stop();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nRun B trades: ${results.length - failed} of ${results.length} passed in ${Math.round((performance.now() - t0) / 1000)} s`);
  process.exit(failed ? 1 : 0);
}
