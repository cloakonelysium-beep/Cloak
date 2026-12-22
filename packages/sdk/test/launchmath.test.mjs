// The launch maths the app shows bidders, matching CloakAuction.settle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cloak, creatorShare, launchOutcome, MAX_COMMIT_SECS, poolReserve } from "../dist/index.js";

const E = 10n ** 18n;
const l = { saleSupply: 295_000n * E, lpReserve: 205_000n * E, lpBps: 7000, minRaise: 60n * E };

test("a sell-out at the lowest price: fee, pool, creator and unused reserve", () => {
  const o = launchOutcome(l, 2n * 10n ** 14n, 150); // 0.0002 HYPE
  assert.equal(o.raised, 59n * E);
  assert.equal(o.opens, false, "59 HYPE is under the 60 HYPE minimum: it fails");
  const ok = launchOutcome({ ...l, minRaise: 59n * E }, 2n * 10n ** 14n, 150);
  assert.equal(ok.opens, true);
  assert.equal(ok.fee, (59n * E * 150n) / 10_000n);
  assert.equal(ok.poolHype, ((59n * E - ok.fee) * 7000n) / 10_000n);
  assert.equal(ok.poolTokens, (ok.poolHype * E) / (2n * 10n ** 14n));
  assert.equal(ok.creatorHype + ok.poolHype + ok.fee, 59n * E);
  assert.equal(ok.unusedReserve, l.lpReserve - ok.poolTokens);
});

test("a reserve too small caps the pool's tokens, and the pool's HYPE with them", () => {
  const o = launchOutcome({ saleSupply: 100n * E, lpReserve: 10n * E, lpBps: 5000 }, E, 0);
  assert.equal(o.poolTokens, 10n * E);
  assert.equal(o.poolHype, 10n * E);
  assert.equal(o.creatorHype, 90n * E);
});

test("an undersold sale: only what sold counts", () => {
  const o = launchOutcome({ ...l, minRaise: 0n }, 10n ** 15n, 150, 100_000n * E);
  assert.equal(o.raised, 100n * E);
});

test("the pool's reserve is what a sold-out sale uses, never a token short of the contract's check", () => {
  assert.equal(poolReserve(1_000_000n * E, 5000), 500_000n * E);
  for (const [sale, bps] of [[1n, 1], [7n, 5000], [999_999_999_999_999_999n, 3333]]) assert.ok(poolReserve(sale, bps) * 10_000n >= sale * BigInt(bps));
});

test("the creator's share is a share of the sale, its pool and itself", () => {
  const share = creatorShare(1_000_000n * E, 5000, 2000);
  assert.equal(share, 375_000n * E);
  // the factory's check: accepted to the wei, refused one wei above
  const fits = (a) => a * 10_000n <= (1_500_000n * E + a) * 2_000n;
  assert.ok(fits(share));
  assert.ok(!fits(share + 1n));
  assert.equal(creatorShare(1_000_000n * E, 5000, 0), 0n);
});

test("createLaunch refuses what the factory would: over 30 days of bidding, over a 20% creator share", async () => {
  const now = 1_900_000_000n;
  const sent = [];
  const pub = { getBlock: async () => ({ timestamp: now }), readContract: async ({ functionName }) => { throw new Error(functionName); } };
  const wallet = { account: { address: "0x000000000000000000000000000000000000dEaD" }, writeContract: async (c) => { sent.push(c); throw new Error("sent"); } };
  const c = new Cloak(pub, wallet, "0x0000000000000000000000000000000000000001");
  c.launchFloors = async () => ({ minRaise: 0n, minLpBps: 5000 });
  const p = { name: "T", symbol: "T", saleSupply: 1_000_000n * E, minPrice: 1n, tickSize: 1n, commitEnd: Number(now) + MAX_COMMIT_SECS, revealEnd: Number(now) + MAX_COMMIT_SECS + 600 };
  await assert.rejects(c.createLaunch({ ...p, commitEnd: p.commitEnd + 1, revealEnd: p.revealEnd + 1 }), /at most 30 days/);
  await assert.rejects(c.createLaunch({ ...p, creatorAlloc: 375_000n * E + 1n }), /at most 20%/);
  assert.equal(sent.length, 0);
  await assert.rejects(c.createLaunch({ ...p, creatorAlloc: 375_000n * E }), /sent/);
  assert.equal(sent[0].args[4].lpReserve, 500_000n * E);
});
