// node --test services/keeper/govUpkeep.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { createGovUpkeep } from "./govUpkeep.mjs";

const GOV = "0x0000000000000000000000000000000000060000";
function world(proposals, { queued = [], deciding = 0n, maxDeciding = 3, simulate = () => true } = {}) {
  const sent = [];
  const publicClient = {
    readContract: async ({ functionName, args }) => {
      if (functionName === "proposalCount") return BigInt(proposals.length);
      if (functionName === "proposal") return proposals[Number(args[0])];
      if (functionName === "queued") return queued;
      if (functionName === "deciding") return deciding;
      if (functionName === "params") return { maxDeciding };
      throw new Error(functionName);
    },
    simulateContract: async ({ functionName, args }) => {
      if (!simulate(functionName, args)) throw new Error("revert");
    },
  };
  const up = createGovUpkeep({ publicClient, governor: GOV, account: "0x01", send: async (c) => (sent.push(`${c.functionName}(${c.args.join(",")})`), "0xh"), now: () => 1000 });
  return { up, sent };
}

test("finishes a proposal whose voting is over, expires one with no decision deposit, leaves the rest", async () => {
  const { up, sent } = world([
    { state: 3, endsAt: 900n }, // deciding, over
    { state: 3, endsAt: 2000n }, // deciding, not over
    { state: 1, endsAt: 0n }, // submitted
    { state: 4, endsAt: 0n }, // approved
  ]);
  await up.tick();
  assert.deepEqual(sent, ["finish(0)", "expire(2)"]);
});

test("a call that would fail (still confirming, deposit window open) isn't sent", async () => {
  const { up, sent } = world([{ state: 3, endsAt: 900n }, { state: 1, endsAt: 0n }], { simulate: () => false });
  await up.tick();
  assert.deepEqual(sent, []);
});

test("advance only when a proposal waits and a slot is free", async () => {
  let w = world([], { queued: [5n], deciding: 2n, maxDeciding: 3 });
  await w.up.tick();
  assert.deepEqual(w.sent, ["advance()"]);
  w = world([], { queued: [5n], deciding: 3n, maxDeciding: 3 });
  await w.up.tick();
  assert.deepEqual(w.sent, []);
  w = world([], { queued: [], deciding: 0n });
  await w.up.tick();
  assert.deepEqual(w.sent, []);
});
