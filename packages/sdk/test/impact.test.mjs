// node --test test/impact.test.mjs
// Second pass F-22: price impact read 0 for nearly every trade (the ratio was compared unscaled). The reviewers'
// numbers from testnet, and their constant-product regression, against the SDK's own priceImpactBps.
import assert from "node:assert/strict";
import test from "node:test";
import { GloamPrivate, impactFromQuotes } from "../dist/index.js";

const ONE = 10n ** 18n;

test("10 HYPE into testnet's thin pool reads 9,986 bps, not 0 (the reviewers' measured quotes)", () => {
  const big = 506_944_970_000_000_000_000_000n; // 506,944.97 LBASE for 10 HYPE
  const small = 355_385_250_000_000_000_000_000n; // 355,385.25 LBASE for 0.01 HYPE
  assert.equal(impactFromQuotes(big, small, 10n * ONE, 10n * ONE / 1000n), 9986);
});

test("a trade at the probe's own rate reads 0, and an unmeasurable one null", () => {
  assert.equal(impactFromQuotes(1000n * ONE, ONE, 1000n, 1n), 0);
  assert.equal(impactFromQuotes(1000n, 9_999n, 1000n, 1n), null);
  assert.equal(impactFromQuotes(1000n, 50_000n, 1000n, 0n), null);
});

test("constant-product pool: priceImpactBps matches the real impact within 0.5% (the reviewers' regression)", async () => {
  const pool = { rIn: 100n * ONE, rOut: 100_000n * ONE };
  const quote = async (_a, _b, x) => { const y = x * 997n; return (y * pool.rOut) / (pool.rIn * 1000n + y); };
  const self = { quoteTrade: quote };
  for (const hype of [1n, 10n, 50n, 100n, 400n]) {
    const amountIn = hype * ONE;
    const shown = await GloamPrivate.prototype.priceImpactBps.call(self, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000001", amountIn);
    const out = await quote("", "", amountIn);
    const spotOut = (amountIn * 997n * pool.rOut) / (pool.rIn * 1000n);
    const real = Number(10_000n - (out * 10_000n) / spotOut);
    assert.ok(shown !== null && Math.abs(shown - real) <= 50, `${hype} HYPE: real ${real}, shown ${shown}`);
  }
});

test("with a limit set, a split trade is checked whole (100 HYPE in 10 pieces, 50%, refused); with none, it goes ahead", async () => {
  const pool = { rIn: 100n * ONE, rOut: 100_000n * ONE };
  const quote = async (_a, _b, x) => { const y = x * 997n; return (y * pool.rOut) / (pool.rIn * 1000n + y); };
  let piecesSent = 0;
  const self = {
    assetOf: (t) => t,
    quoteTrade: quote,
    priceImpactBps: GloamPrivate.prototype.priceImpactBps,
    tradePlan: async (_i, _o, amount) => Array.from({ length: 10 }, () => amount / 10n),
    trade: async () => { piecesSent++; return { txHash: "0x", amountOut: 0n, expectedOut: 0n, minOut: 0n, relayerFee: 0n }; },
  };
  await assert.rejects(
    GloamPrivate.prototype.trade.call(self, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000001", 100n * ONE, { maxImpactBps: 3000 }),
    /moves the price (49|5\d)\.\d%, over the 30% limit/,
  );
  assert.equal(piecesSent, 0);
  // with no limit (the default, Bob Dec 12: show it, let the person decide) the same trade goes ahead in its ten pieces
  await GloamPrivate.prototype.trade.call(self, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000001", 100n * ONE);
  assert.equal(piecesSent, 10);
});
