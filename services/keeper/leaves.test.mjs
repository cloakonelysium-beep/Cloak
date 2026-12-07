import { test } from "node:test";
import assert from "node:assert/strict";
import { startLeaves } from "./leaves.mjs";

/** A stand-in for GloamTree: `fails` lists which update calls throw (1-based). */
function fakeTree(fails = []) {
  let calls = 0;
  const leaves = [];
  return {
    pool: "0x0000000000000000000000000000000000000001",
    fromBlock: 1n,
    scannedTo: 1n,
    get leafCount() { return leaves.length; },
    list: () => leaves,
    get calls() { return calls; },
    async update() {
      calls++;
      if (fails.includes(calls)) throw new Error(`rpc down (call ${calls})`);
      leaves.push(`0x${calls.toString(16).padStart(64, "0")}`);
      this.scannedTo += 10n;
    },
  };
}

test("a failed first read is tried again before anyone gets a 503", async () => {
  const t = fakeTree([1]);
  const l = startLeaves(null, { trees: [t], retryMs: 1 });
  const [a, b] = await Promise.all([l.get(t.pool), l.get(t.pool)]);
  assert.equal(t.calls, 2, "one retry, shared by both requests");
  assert.ok(a && b && JSON.parse(a.json).leaves.length === 1);
});

test("a keeper that never read a vault still says so when both tries fail", async () => {
  const t = fakeTree([1, 2]);
  const l = startLeaves(null, { trees: [t], retryMs: 1 });
  await assert.rejects(() => l.get(t.pool), /rpc down/);
});
