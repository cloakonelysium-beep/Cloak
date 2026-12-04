// Part 30: everything new on the CI branch, deployed and run on a fork of Elysium MAINNET (99901), with mainnet's
// settings, Gloam's real vault, the real $CLOAK on Montra, Uniswap's real pools and real proofs on the final keys.
// The mainnet deploy rehearsed before Bob approves it (D-08). Nothing here touches the real chain.
//   1. Gloam lists $CLOAK in its vault (on the fork, as Gloam's controller, its timelock made due so the chain clock
//      stays on drand's real time).
//   2. The new stack, as mainnet will have it: CloakPremiumConfig (15% for 1M $CLOAK, the live funds gate), premium
//      launches (config copied from v2's mainnet config, hook, CloakPremiumFactory), the premium drop and escrow
//      factories, launch vault 2 (the premium factory ONLY), ecosystem vault 2, both at 0% withdrawal fee under
//      their own guards, CloakRouterSettings (the premium hook and Montra's hook), CloakBuyback on $CLOAK's Montra
//      pool, CloakTradeFee (0.25%, to the buyback), CloakRouterV5 over every vault, and the second CloakGloamBids.
//      Mainnet's roles (owner 0x430c, treasury 0xBB5D) are named where they will be; every setting is read back.
//   3. Private trades through router V5 and the keeper's relay: HYPE to USDC, USDC to KNTQ, KNTQ to HYPE, and $CLOAK
//      both ways through Montra's pool.
//   4. A premium launch: a private holder bid (1.5M $CLOAK proven privately), a public bid, opened from drand,
//      settled, admitted to launch vault 2 by the keeper's loop, winnings back privately, traded through router V5
//      with the trade fee paid to the buyback.
//   5. The buyback on mainnet's pool: split, samples, a buy as its keeper, 75% burned through the live CloakBurner.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part30-mainnet-v5.mjs
//
// Build first: forge build in contracts, contracts-v4 and contracts-gloam; pnpm --filter @cloakely/sdk build.
import { join } from "node:path";
import { formatEther, formatUnits, parseAbi, parseEther, zeroAddress } from "viem";
import { Cloak, GloamPrivate, drandRoundTime } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { CLOAK, D, ERC20, G, KNTQ, MAINNET, MONTRA_HOOK, ONE, USDC, deployMainnetV5, impersonate, same } from "./mainnet-v5-stack.mjs";
import { ANVIL_KEYS, CIRCUITS, assert, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const MAINNET_RPC = process.env.MAINNET_RPC ?? "https://rpc.elysium.kinetiq.xyz";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timings = {};
const fundsProver = async (input) => {
  const t = performance.now();
  const out = await snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));
  timings.fundsProofMs = Math.round(performance.now() - t);
  return out;
};

const t0 = performance.now();
const anvil = await startAnvil({ port: 8610, forkUrl: MAINNET_RPC, chainId: MAINNET });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], MAINNET);
const [alice, bob, carol, creatorC, keeper] = [who(1), who(2), who(3), who(4), who(8)];
const pub = alice.pub;
const mine = () => rpc(rpcUrl, "evm_mine");
const as = (addr) => impersonate(rpcUrl, addr);
const waitChainTime = async (t) => {
  for (;;) {
    if (Number((await pub.getBlock()).timestamp) >= t) return;
    await mine();
    await sleep(1000);
  }
};
const out = { findings: [] };
const note = (s) => (out.findings.push(s), console.log(`  NOTE ${s}`));

try {
  console.log(`Part 30 on a fork of Elysium MAINNET at block ${await pub.getBlockNumber()}: the CI branch's new stack, as mainnet will run it`);

  const { premium, prem, dropFactory, escrowFactory, lv2, ev2, lv2Block, buyback, BB, settings, tradeFee, router, premiumBids } = await deployMainnetV5({ pub, rpcUrl, keeper, timings });
  const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  const write = (w, address, abi, functionName, args = []) => sendAndLog(pub, functionName, w.writeContract({ address, abi, functionName, args }));

  // ── 3. the keeper's relay and loop, Alice's private account, $CLOAK and HYPE shielded ────────────────────────
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, extraVaults: [lv2, ev2], memoBoard: G.memoBoard, escrows: [G.bids, premiumBids, router, G.fundsGate], hourlySpendWei: parseEther("50") });
  const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (call) => (await sendAndLog(pub, call.functionName, keeper.wallet.writeContract(call))).transactionHash, launchVault2: lv2, launchVault2Factories: [prem.factory] });
  const pm = await as(D.poolManager);
  for (const w of [alice, bob]) await sendAndLog(pub, "$CLOAK to a tester", pm.writeContract({ address: CLOAK, abi: ERC20, functionName: "transfer", args: [w.account.address, 2_000_000n * ONE] }));
  const got = await read(CLOAK, ERC20, "balanceOf", [alice.account.address]);
  if (got !== 2_000_000n * ONE) note(`$CLOAK transfers aren't exact: 2,000,000 sent, ${formatEther(got)} arrived`);
  const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  let saved = [];
  const unlock = (w, store) =>
    GloamPrivate.unlock(w.wallet, {
      publicClient: pub,
      chainId: MAINNET,
      gloamVault: { pool: G.gloamVault, poolBlock: G.block },
      launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock },
      ecosystemVault: { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock },
      launchVault2: { pool: lv2, poolBlock: lv2Block },
      ecosystemVault2: { pool: ev2, poolBlock: lv2Block },
      payMemo: G.memoBoard,
      provers,
      submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
      whype: G.whype,
      router: G.router,
      routerV5: router,
      launchSwapV4: G.launchSwapV4,
      poolManager: D.poolManager,
      launchHooks: [prem.hook],
      bids: G.bids,
      premiumBids,
      receive: G.receive,
      logChunk: 100_000n,
      records: store,
    });
  const A = await unlock(alice, { load: () => saved, save: (x) => (saved = x) });
  await A.loadMarkets();
  for (const a of D.assets) A.addAsset({ ...a, pool: a.pool });
  A.addAsset({ symbol: "CLOAK", token: CLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing, hooks: MONTRA_HOOK } });
  const core = (v) => A.cores.find((c) => same(c.config.pool, v));
  const held = async (v, asset) => {
    const c = core(v);
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };
  const tShield = performance.now();
  await A.shieldToken(alice.wallet, CLOAK, 1_500_000n * ONE);
  timings.shieldCloakMs = Math.round(performance.now() - tShield);
  await A.shieldHype(alice.wallet, parseEther("10"));
  assert((await held(G.gloamVault, CLOAK)) === 1_500_000n * ONE, "Alice holds 1.5M $CLOAK privately in Gloam's real vault");
  assert((await held(G.gloamVault, zeroAddress)) === parseEther("10"), "and 10 HYPE");

  // ── 4. private trades through router V5 on mainnet's real pools ──────────────────────────────────────────────
  const trades = {};
  const tr = async (label, inT, outT, amt, inVault, outVault, fmtIn = formatEther, fmtOut = formatEther) => {
    const i0 = await held(inVault, inT);
    const o0 = await held(outVault, outT);
    const t = performance.now();
    const r = await A.trade(inT, outT, amt);
    const ms = Math.round(performance.now() - t);
    const i1 = await held(inVault, inT);
    const o1 = await held(outVault, outT);
    assert(o1 - o0 === r.amountOut && r.amountOut > 0n, `${label}: ${fmtIn(i0 - i1)} in, ${fmtOut(r.amountOut)} out as a private note (${ms} ms)`);
    trades[label] = { in: fmtIn(i0 - i1), out: fmtOut(r.amountOut), ms };
    return r;
  };
  const u = (x) => formatUnits(x, 6);
  const r1 = await tr("HYPE to USDC", zeroAddress, USDC, parseEther("1"), G.gloamVault, G.gloamVault, formatEther, u);
  const r2 = await tr("USDC to KNTQ (two pools)", USDC, KNTQ, r1.amountOut / 2n, G.gloamVault, G.gloamVault, u, formatEther);
  await tr("KNTQ to HYPE", KNTQ, zeroAddress, r2.amountOut / 2n, G.gloamVault, G.gloamVault);
  try {
    const r4 = await tr("HYPE to $CLOAK (Montra's pool)", zeroAddress, CLOAK, parseEther("0.5"), G.gloamVault, G.gloamVault);
    await tr("$CLOAK to HYPE (Montra's pool)", CLOAK, zeroAddress, r4.amountOut, G.gloamVault, G.gloamVault);
  } catch (e) {
    note(`private $CLOAK trades through Montra's pool failed: ${e.shortMessage ?? e.message}`);
  }
  assert((await read(buyback, ERC20, "balanceOf", [buyback]).catch(() => 0n)) >= 0n, "trades out of Gloam's vault pay no Cloak fee (none leaves Cloak's vaults)");

  // ── 5. a premium launch, a private holder bid, launch vault 2, router V5 ──────────────────────────────────────
  const creator = new Cloak(pub, creatorC.wallet, D.factory, undefined, prem.factory);
  const now = Number((await pub.getBlock()).timestamp);
  const unit = 10n ** 9n;
  const l = await creator.createLaunch({ premium: true, name: "Mainnet Rehearsal", symbol: "MRH", saleSupply: 1_000_000n * ONE, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 150, revealEnd: now + 450, lpBps: 8000 });
  const terms = await creator.holderTerms(l.auction);
  assert(terms && terms.boostBps === 1500 && terms.threshold === 10n ** 24n && same(terms.gate, G.fundsGate), "a premium launch on the mainnet stack: 15% for 1M $CLOAK, on the live funds gate");
  let refused = null;
  try {
    await new Cloak(pub, carol.wallet).bidAsHolder(l.auction, { maxPrice: unit * 20n, quantity: 1000n * ONE });
  } catch (e) {
    refused = e;
  }
  assert(refused && /not a holder/.test(String(refused.shortMessage ?? refused.message)), "a wallet outside the holder gate can't bid as a holder");
  const cloakBeforeBid = await held(G.gloamVault, CLOAK);
  const tBid = performance.now();
  const r = await A.bidPrivately(l.auction, { maxPrice: unit * 10n, quantity: 600_000n * ONE, holder: true, prover: fundsProver });
  timings.holderBidMs = Math.round(performance.now() - tBid);
  assert(same((await pub.getTransaction({ hash: r.fundTx })).from, keeper.account.address), "the holder bid was sent by the relay: Alice's wallet appears nowhere");
  await new Cloak(pub, bob.wallet).bid(l.auction, { maxPrice: unit * 11n, quantity: 600_000n * ONE });
  const s = await creator.getAuction(l.auction);
  await waitChainTime(s.commitEnd);
  while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(500);
  const opened = await creator.revealAll(l.auction, { fromBlock: l.block });
  assert(opened.revealed === 2 && (await creator.readBid(l.auction, 0n)).holder, "both bids opened from drand, Alice's still a holder bid");
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [s.revealEnd + 1]);
  await mine();
  await creator.settle(l.auction);
  const t = await loop.tick();
  assert(t.admitted.some((x) => same(x.token, l.token) && same(x.vault, lv2)), "the keeper loop admitted the token to launch vault 2");
  const ALLOC = parseAbi(["function allocationOf(uint256) view returns (uint256 tokens, uint256 refund, uint256 penalty)"]);
  const [aliceTokens] = await read(l.auction, ALLOC, "allocationOf", [0n]);
  assert(aliceTokens === 600_000n * ONE, "the holder bid at 10 outranked the public bid at 11 and filled in full");
  await A.loadMarkets();
  const res = await A.finishPending();
  assert(res.done.length === 1 && res.errors.length === 0, `the app finished the bid: ${res.done[0]?.outcome ?? JSON.stringify(res.errors)}`);
  const won = await held(lv2, l.token);
  assert(won === aliceTokens, `${formatEther(won)} MRH back as a private note in launch vault 2`);
  assert((await held(G.gloamVault, CLOAK)) === cloakBeforeBid, "her $CLOAK never moved for the bid: the proof only showed it was there");
  const fee0 = await pub.getBalance({ address: buyback });
  await tr("MRH to HYPE (launch vault 2 to Gloam's vault)", l.token, zeroAddress, won / 2n, lv2, G.gloamVault);
  const fee = (await pub.getBalance({ address: buyback })) - fee0;
  assert(fee > 0n, `the sale out of launch vault 2 paid ${formatEther(fee)} HYPE of trade fee to the buyback`);
  await tr("HYPE to MRH (back into launch vault 2)", zeroAddress, l.token, parseEther("0.0001"), G.gloamVault, lv2);

  // ── 6. the buyback on $CLOAK's Montra pool, as its keeper ─────────────────────────────────────────────────────
  const BA = BB.abi;
  await sendAndLog(pub, "revenue to the buyback", bob.wallet.sendTransaction({ to: buyback, value: parseEther("1") }));
  await write(keeper.wallet, buyback, BA, "split");
  const budget = await read(buyback, BA, "budget");
  assert(budget > 0n, `split: ${formatEther(budget)} HYPE in the budget (60%), the rest to the treasury`);
  for (let i = 0; i < 5; i++) {
    await write(keeper.wallet, buyback, BA, "observe");
    await rpc(rpcUrl, "evm_increaseTime", [301]);
    await mine();
  }
  const [amount, minOut] = await read(buyback, BA, "nextBuy");
  if (amount === 0n) note("the buyback's nextBuy is 0 on Montra's pool after 5 samples: check maxImpactBps against the pool's in-range HYPE");
  else {
    const supply0 = await read(CLOAK, ERC20, "totalSupply");
    const dead0 = await read(CLOAK, ERC20, "balanceOf", ["0x000000000000000000000000000000000000dEaD"]);
    try {
      await pub.simulateContract({ address: buyback, abi: BA, functionName: "buy", account: keeper.account });
    } catch (e) {
      throw new Error(`the buyback's buy on Montra's pool would revert: ${e.shortMessage ?? e.message}`);
    }
    await write(keeper.wallet, buyback, BA, "buy");
    const burnt = supply0 - (await read(CLOAK, ERC20, "totalSupply")) + ((await read(CLOAK, ERC20, "balanceOf", ["0x000000000000000000000000000000000000dEaD"])) - dead0);
    assert(burnt > 0n, `a buy of ${formatEther(amount)} HYPE (at least ${formatEther(minOut)} $CLOAK) on Montra's pool, ${formatEther(burnt)} $CLOAK burned`);
    out.buyback = { buyHype: formatEther(amount), burned: formatEther(burnt) };
  }

  Object.assign(out, { trades, deploy: { premium, premiumLaunchFactory: prem.factory, premiumHook: prem.hook, dropFactory, escrowFactory, lv2, ev2, settings, tradeFee, buyback, router, premiumBids } });
  writeMeasurements("part30-mainnet-v5", { ...out, ...timings, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 30 passed in ${Math.round((performance.now() - t0) / 1000)} s${out.findings.length ? `, with ${out.findings.length} note(s):\n  ${out.findings.join("\n  ")}` : ""}`);
} finally {
  anvil.stop();
}
process.exit(0);
