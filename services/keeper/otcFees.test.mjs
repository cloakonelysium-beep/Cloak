// OTC fees (otcFees.mjs): what gets collected, what is left alone, and that the Saturday round collects before it splits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createOtcFees } from "./otcFees.mjs";
import { createBuybackJob, roundHour } from "./buyback.mjs";

const BUY = "0x00000000000000000000000000000000000000bb";
const [DEAL, WANTED, OTHER] = ["d1", "d2", "d3"].map((x) => `0x${x.padStart(40, "0")}`);
const GAS = 40_000n;
const PRICE = 10n ** 9n;
const COST = GAS * PRICE;

function chain({ owed, to = {}, fail = [], status = "success" }) {
  const sent = [];
  const logs = [];
  const publicClient = {
    readContract: async ({ address, functionName }) => {
      if (fail.includes(address)) throw new Error("rpc down");
      return functionName === "feesOwed" ? (owed[address] ?? 0n) : (to[address] ?? BUY.toUpperCase().replace("0X", "0x"));
    },
    estimateContractGas: async () => GAS,
    getGasPrice: async () => PRICE,
    waitForTransactionReceipt: async () => ({ status }),
  };
  const collect = createOtcFees({ publicClient, account: BUY, buyback: BUY, contracts: [DEAL, WANTED], send: async (c) => (sent.push([c.address, c.functionName]), "0x1"), log: (m) => logs.push(m) });
  return { collect, sent, logs };
}

test("collects from each contract that owes fees", async () => {
  const c = chain({ owed: { [DEAL]: COST * 100n, [WANTED]: COST * 5n } });
  assert.equal((await c.collect()).length, 2);
  assert.deepEqual(c.sent, [[DEAL, "collectFees"], [WANTED, "collectFees"]]);
});

test("leaves alone nothing owed, fees not worth the gas, and a contract that pays somebody else", async () => {
  const c = chain({ owed: { [WANTED]: COST * 5n - 1n } });
  assert.deepEqual(await c.collect(), []);
  const other = chain({ owed: { [DEAL]: COST * 100n }, to: { [DEAL]: OTHER } });
  assert.deepEqual(await other.collect(), []);
  assert.deepEqual([...c.sent, ...other.sent], []);
});

test("one contract's trouble doesn't stop the other, and a reverted collection isn't reported as done", async () => {
  const c = chain({ owed: { [WANTED]: COST * 100n }, fail: [DEAL] });
  assert.equal((await c.collect()).length, 1);
  assert.match(c.logs[0], /rpc down/);
  const r = chain({ owed: { [DEAL]: COST * 100n }, status: "reverted" });
  assert.deepEqual(await r.collect(), []);
  assert.match(r.logs[0], /reverted/);
});

const DAY = 86_400;
const lim = { maxPerBuy: 10n ** 17n, maxPerDay: 5n * 10n ** 17n, minGap: 3600 };
const at = 2 * DAY + roundHour("0x11", 2, lim) * 3600;
function round(income) {
  const did = [];
  const reads = { ...lim, window: 1800, minObs: 4, lastBuyAt: 0n, median: [1n, 9n], budget: 0n };
  const publicClient = { readContract: async ({ functionName }) => reads[functionName], simulateContract: async () => ({ result: true }), waitForTransactionReceipt: async () => ({}) };
  const job = createBuybackJob({ publicClient, account: BUY, buyback: BUY, minBudget: 10n ** 17n, secret: "0x11", income: income(did), send: async ({ functionName }) => (did.push(functionName), "0x1") });
  return { did, job };
}

test("the round collects once, at its hour, before it splits", async () => {
  const r = round((did) => async () => (did.push("collect"), []));
  await r.job.tick(at - 600);
  assert.deepEqual(r.did, []);
  await r.job.tick(at);
  assert.deepEqual(r.did, ["collect", "split"]);
  await r.job.tick(at + 60);
  assert.deepEqual(r.did, ["collect", "split"]);
});

test("collecting trouble doesn't stop the round", async () => {
  const r = round(() => async () => {
    throw new Error("rpc down");
  });
  await r.job.tick(at);
  assert.deepEqual(r.did, ["split"]);
});
