// Log searches read once (src/logCache.ts): the same search shared, settled history kept, the next pieces read early
import { test } from "node:test";
import assert from "node:assert/strict";
import { readLogsOnce } from "../src/logCache.ts";

const hex = (n) => `0x${n.toString(16)}`;
const M = 1_000_000;
/** A chain at block `head` that counts what reaches it, and answers with the range it was asked. */
function chain(head, fail = () => false) {
  const sent = [];
  const ask = readLogsOnce(async (a) => {
    if (a.method === "eth_blockNumber") return hex(head);
    if (a.method !== "eth_getLogs") return a.method;
    const f = a.params[0];
    sent.push(`${f.address}:${Number(f.fromBlock)}-${Number(f.toBlock)}`);
    await new Promise((r) => setTimeout(r, 2));
    if (fail(sent.length)) throw new Error("busy");
    return [f.fromBlock, f.toBlock];
  });
  const logs = (from, to, address = "a") => ask({ method: "eth_getLogs", params: [{ address, topics: ["t"], fromBlock: hex(from), toBlock: typeof to === "string" ? to : hex(to) }] });
  return { ask, logs, sent };
}
const idle = () => new Promise((r) => setTimeout(r, 30));

test("the same search asked four times at once is sent once, and everyone gets the answer", async () => {
  const c = chain(10 * M);
  const all = await Promise.all([1, 2, 3, 4].map(() => c.logs(5, 900)));
  assert.equal(c.sent.length, 1);
  for (const r of all) assert.deepEqual(r, [hex(5), hex(900)]);
});

test("settled history is kept; a search up to the head is asked again every time", async () => {
  const c = chain(10 * M);
  await c.ask({ method: "eth_blockNumber" });
  await c.logs(0, 900_000);
  await c.logs(0, 900_000);
  assert.equal(c.sent.length, 1);
  await c.logs(9 * M, 10 * M - 1000);
  await c.logs(9 * M, 10 * M - 1000);
  await c.logs(9 * M, "latest");
  await c.logs(9 * M, "latest");
  assert.equal(c.sent.length, 5);
});

test("before the head is known nothing is kept or read early", async () => {
  const c = chain(10 * M);
  await c.logs(0, M - 1);
  await idle();
  await c.logs(0, M - 1);
  assert.equal(c.sent.length, 2);
});

test("a full piece reads the next ones early, never past settled history, and they're not sent twice", async () => {
  const c = chain(4 * M + 100);
  await c.ask({ method: "eth_blockNumber" });
  for (let i = 0; i < 3; i++) await c.logs(i * M, (i + 1) * M - 1);
  await idle();
  assert.deepEqual([...new Set(c.sent)].sort(), ["a:0-999999", "a:1000000-1999999", "a:2000000-2999999"]);
  assert.equal(c.sent.length, 3);
});

test("different contracts are different searches", async () => {
  const c = chain(10 * M);
  await Promise.all([c.logs(1, 2, "a"), c.logs(1, 2, "b")]);
  assert.equal(c.sent.length, 2);
});

test("a failed search isn't kept: the next ask tries again", async () => {
  const c = chain(10 * M, (n) => n === 1);
  await c.ask({ method: "eth_blockNumber" });
  await assert.rejects(c.logs(0, 900_000), /busy/);
  assert.deepEqual(await c.logs(0, 900_000), [hex(0), hex(900_000)]);
});

test("everything else passes straight through", async () => {
  assert.equal(await chain(1).ask({ method: "eth_call", params: [] }), "eth_call");
});
