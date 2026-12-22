// Selling fee tokens (sellTokens.mjs): the size, the floor and the price check of a piece, and what the job does with a
// token that opened on Ramses, one with no pool, dust, and a sale that fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSellJob, hypeFor, medianOf, planPiece } from "./sellTokens.mjs";
import { createBuybackJob, roundHour } from "./buyback.mjs";

const Q96 = 1n << 96n;
const E = 10n ** 18n;
const limits = { maxImpactBps: 50, maxDeviationBps: 100, maxSlippageBps: 300, minObs: 4 };
const P = 1000n * Q96; // 1 HYPE = 1,000,000 tokens
const base = { spot: P, liquidity: 100_000n * E, samples: [P, P, P, P], limits, minValue: 5n * 10n ** 15n };

test("a piece is capped by the pool's depth, and its floor is the median less the slippage", () => {
  // 100 HYPE in range: at most 0.5 HYPE a piece
  const big = planPiece({ ...base, toSell: 10_000_000n * E });
  assert.equal(hypeFor(big.amount, P), E / 2n);
  assert.equal(big.minOut, (E / 2n) * 97n / 100n);
  const small = planPiece({ ...base, toSell: 100_000n * E });
  assert.equal(small.amount, 100_000n * E); // 0.1 HYPE: all of it at once
});

test("no sale without samples, off the median, for dust, or in a shallow pool", () => {
  assert.equal(planPiece({ ...base, toSell: E * 10n ** 6n, samples: [P, P, P] }).why, "few samples");
  // sqrt price up 1%: the token is about 2% cheaper than its median
  assert.equal(planPiece({ ...base, toSell: E * 10n ** 6n, spot: (P * 101n) / 100n }).why, "price is off its median");
  assert.equal(planPiece({ ...base, toSell: E * 10n ** 6n, spot: (P * 99n) / 100n }).why, "price is off its median");
  assert.ok(planPiece({ ...base, toSell: E * 10n ** 6n, spot: (P * 1002n) / 1000n }).amount);
  assert.equal(planPiece({ ...base, toSell: 1000n * E }).why, "too little to sell");
  assert.equal(planPiece({ ...base, toSell: E * 10n ** 6n, liquidity: 100n * E }).why, "pool too shallow");
  assert.equal(medianOf([5n, 1n, 9n]), 5n);
  assert.equal(medianOf([4n, 1n, 9n, 6n]), 5n);
});

const BUY = "0x00000000000000000000000000000000000000bb";
const PM = "0x00000000000000000000000000000000000000aa";
const HOOK = "0x0000000000000000000000000000000000000c01";
const Z = "0x0000000000000000000000000000000000000000";
const [DOG, RAM, LONE] = ["d0", "d1", "d2"].map((x) => `0x${x.padStart(40, "0")}`);
const reverted = () => Object.assign(new Error("execution reverted"), { name: "ContractFunctionExecutionError" });

/** A small chain: balances, toSell, one pool per token through HOOK, and the contract's split. */
function fakeChain({ balances, ramses = [], pools = {}, failSell = false }) {
  const st = { bal: { ...balances }, toSell: {}, calls: [], price: { ...pools } };
  const cfg = { poolManager: PM, whype: Z, sellHookA: HOOK, sellHookB: Z, sellHookC: Z, maxImpactBps: 50, maxDeviationBps: 100, maxSlippageBps: 300, minGap: 3600, obsGap: 300, window: 1800, minObs: 4 };
  let asked = null;
  const publicClient = {
    readContract: async ({ address, functionName, args = [] }) => {
      if (functionName in cfg) return cfg[functionName];
      if (functionName === "balanceOf") return st.bal[address] ?? 0n;
      if (functionName === "toSell") return st.toSell[args[0]] ?? 0n;
      if (functionName === "onRamses") return ramses.includes(args[0]);
      if (functionName === "keyFor") {
        if (!st.price[args[0]]) throw reverted();
        asked = args[0];
        return { currency0: Z, currency1: args[0], fee: 3000, tickSpacing: 60, hooks: address };
      }
      if (functionName === "extsload") {
        // slot0 then the liquidity, for the pool just asked about
        const first = (st.ext = !st.ext);
        return `0x${(first ? st.price[asked] : 100_000n * E).toString(16).padStart(64, "0")}`;
      }
      throw new Error(`unexpected ${functionName}`);
    },
    simulateContract: async ({ functionName }) => {
      if (failSell && functionName === "sellToken") throw reverted();
    },
    waitForTransactionReceipt: async () => ({ status: "success" }),
  };
  const send = async ({ functionName, args }) => {
    st.calls.push([functionName, ...args]);
    if (functionName === "sweep") {
      const [t] = args;
      const fresh = st.bal[t] - (st.toSell[t] ?? 0n);
      const out = ramses.includes(t) ? fresh : (fresh * 4n) / 10n;
      st.bal[t] -= out;
      st.toSell[t] = (st.toSell[t] ?? 0n) + fresh - out;
    } else {
      const [key, amount] = args;
      st.toSell[key.currency1] -= amount;
      st.bal[key.currency1] -= amount;
    }
    return "0xhash";
  };
  return { st, publicClient, send };
}
const job = (c, tokens) => createSellJob({ ...c, account: BUY, buyback: BUY, hooks: [HOOK], tokens: async () => tokens });
const samples = async (j, from) => {
  for (let i = 0; i < 6; i++) await j.sample(from + i * 300);
  return from + 1500;
};

test("splits and sells a launch token, one piece a gap", async () => {
  const c = fakeChain({ balances: { [DOG]: 2_000_000n * E }, pools: { [DOG]: P } });
  const j = job(c, [DOG]);
  assert.equal(await j.waiting(0), true);
  assert.deepEqual(await j.sell(0), []); // no samples yet
  const now = await samples(j, 10);
  assert.equal(await j.waiting(now), false);
  await j.sell(now);
  assert.deepEqual(c.st.calls.map((x) => x[0]), ["sweep", "sellToken"]);
  assert.equal(c.st.calls[1][2], 500_000n * E); // 0.5 HYPE's worth of the 1.2M kept
  assert.deepEqual(await j.sell(now + 60), []); // too soon
  await samples(j, now + 2100);
  await j.sell(now + 3600);
  assert.equal(c.st.calls.length, 3);
});

test("a Ramses launch is swept once and never sold, a token with no pool isn't touched", async () => {
  const c = fakeChain({ balances: { [RAM]: 5n * E, [LONE]: 5n * E }, ramses: [RAM] });
  const j = job(c, [RAM, LONE]);
  const now = await samples(j, 10);
  await j.sell(now);
  assert.deepEqual(c.st.calls, [["sweep", RAM]]);
  c.st.bal[RAM] = 1n; // dust sent to make the keeper pay
  await j.sell(now + 60);
  assert.equal(c.st.calls.length, 1);
});

test("dust costs no transaction, and a failing sale waits a gap and doesn't stop the others", async () => {
  const dust = fakeChain({ balances: { [DOG]: 1000n * E }, pools: { [DOG]: P } });
  const j = job(dust, [DOG]);
  await j.sell(await samples(j, 10));
  assert.deepEqual(dust.st.calls, []);
  const bad = fakeChain({ balances: { [DOG]: 2_000_000n * E, [RAM]: E }, ramses: [RAM], pools: { [DOG]: P }, failSell: true });
  const k = job(bad, [DOG, RAM]);
  const now = await samples(k, 10);
  await k.sell(now);
  assert.deepEqual(bad.st.calls.map((x) => x[0]), ["sweep", "sweep"]); // DOG's split, then RAM still goes
  await k.sell(now + 60);
  assert.equal(bad.st.calls.length, 2);
});

test("a hook the contract doesn't allow is never used", async () => {
  const c = fakeChain({ balances: { [DOG]: 2_000_000n * E }, pools: { [DOG]: P } });
  const j = createSellJob({ ...c, account: BUY, buyback: BUY, hooks: ["0x0000000000000000000000000000000000000bad"], tokens: async () => [DOG] });
  await j.sell(await samples(j, 10));
  assert.deepEqual(c.st.calls, []);
});

// the round: sales come before the split and the budget check, and their trouble never stops it
const SAT = 2 * 86_400;
const lim = { maxPerBuy: E / 10n, maxPerDay: E / 2n, minGap: 3600, window: 1800, minObs: 4 };
function round(sales) {
  const did = [];
  const vals = { ...lim, lastBuyAt: 0n, median: [P, 5n], budget: E, nextBuy: [0n, 0n] };
  const publicClient = {
    readContract: async ({ functionName }) => vals[functionName],
    simulateContract: async () => ({ result: true }),
    waitForTransactionReceipt: async () => ({}),
  };
  const track = sales && Object.fromEntries(Object.entries(sales).map(([k, f]) => [k, async (n) => (did.push(k), f(n))]));
  return { did, job: createBuybackJob({ publicClient, account: BUY, buyback: BUY, minBudget: E / 10n, secret: "0x11", sales: track, send: async ({ functionName }) => (did.push(functionName), "0x1") }) };
}
const at = SAT + roundHour("0x11", 2, lim) * 3600;

test("the round samples before the hour, waits one window for prices at most, then sells before it splits", async () => {
  const a = round({ sample: async () => {}, waiting: async () => true, sell: async () => [["sold", DOG, "0x"]] });
  await a.job.tick(at - 600);
  assert.deepEqual(a.did, ["sample"]);
  assert.equal((await a.job.tick(at)).why, "pricing fee tokens");
  assert.ok(!a.did.includes("split"));
  await a.job.tick(at + 1800);
  assert.deepEqual(a.did.slice(-3), ["sample", "sell", "split"]);
});

test("selling trouble doesn't stop the round", async () => {
  const boom = async () => {
    throw new Error("rpc down");
  };
  const b = round({ sample: boom, waiting: boom, sell: boom });
  await b.job.tick(at);
  assert.equal(b.did.at(-1), "split");
  const none = round();
  await none.job.tick(at);
  assert.deepEqual(none.did, ["split"]);
});
