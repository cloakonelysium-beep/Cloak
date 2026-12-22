// node --test services/keeper/references.test.mjs
// The keeper keeps each batch market's reference price current: a checkpoint when the pool has moved over 1% away from
// it, at most one a round per token and 60 an hour in all.
import assert from "node:assert/strict";
import test from "node:test";
import { createGloamLoop } from "./gloamLoop.mjs";

const B = "0x00000000000000000000000000000000000000b4";
const F = "0x00000000000000000000000000000000000000fa";
const addr = (n) => `0x${(n + 1).toString(16).padStart(40, "0")}`;

/** `ref` and `spot` in tokens per HYPE (whole numbers), `last` the newest checkpoint's time; the block's time is 1000. */
function world(tokens) {
  const sent = [];
  const at = (a) => tokens[Number(BigInt(a)) - 1];
  const publicClient = {
    getBlock: async () => ({ timestamp: 1000n }),
    getBlockNumber: async () => 1n,
    getLogs: async () => [],
    simulateContract: async () => ({}),
    readContract: async ({ address, functionName, args }) => {
      if (functionName === "launchesCount") return BigInt(tokens.length);
      if (functionName === "launches") return [addr(1000), addr(Number(args[0]))];
      if (functionName === "marketOf") return args[0]; // the market shares its token's address here
      if (functionName === "roundSecs") return 60n;
      if (functionName === "referencePrice") return BigInt(at(args[0]).ref) * 10n ** 18n;
      if (functionName === "cpNew") return [0n, BigInt(at(args[0]).last ?? 100)];
      if (functionName === "reserves") return [1n * 10n ** 18n, BigInt(at(address).spot) * 10n ** 18n, 0];
      throw new Error(`unexpected read ${functionName}`);
    },
  };
  const loop = createGloamLoop({ publicClient, account: {}, send: async (c) => (sent.push(c), "0x1"), launchFactory: F, batcherV4: B });
  return { loop, sent };
}

test("only a market whose price left its reference by over 1% gets a checkpoint", async () => {
  const w = world([{ ref: 10_000, spot: 10_000 }, { ref: 10_000, spot: 10_090 }, { ref: 10_000, spot: 10_200 }, { ref: 10_000, spot: 9_500 }, { ref: 0, spot: 5 }]);
  await w.loop.registerMarkets();
  await w.loop.refreshReferences(0);
  assert.deepEqual(w.sent.map((c) => [c.functionName, c.args[0]]), [["checkpoint", addr(2)], ["checkpoint", addr(3)]]);
});

test("a checkpoint under a round old is left to fill in, and a pass runs once a minute", async () => {
  const w = world([{ ref: 10_000, spot: 12_000, last: 950 }, { ref: 10_000, spot: 12_000, last: 940 }]);
  await w.loop.registerMarkets();
  await w.loop.refreshReferences(0);
  assert.deepEqual(w.sent.map((c) => c.args[0]), [addr(1)]);
  await w.loop.refreshReferences(59_000);
  assert.equal(w.sent.length, 1);
  await w.loop.refreshReferences(60_000);
  assert.equal(w.sent.length, 2);
});

test("prices pushed around on many tokens cost at most 60 checkpoints an hour", async () => {
  const w = world(Array.from({ length: 100 }, () => ({ ref: 10_000, spot: 20_000 })));
  await w.loop.registerMarkets();
  for (let m = 0; m < 59; m++) await w.loop.refreshReferences(m * 60_000);
  assert.equal(w.sent.length, 60);
  await w.loop.refreshReferences(3_660_000);
  assert.equal(w.sent.length, 120);
});
