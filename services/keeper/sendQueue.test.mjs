// node --test services/keeper/sendQueue.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { inTurn, makeQueue } from "./sendQueue.mjs";

// a wallet that picks its nonce the way a real one does: read the account's count, wait for the RPC, send
function fakeWallet() {
  let next = 0;
  const used = new Set();
  const send = async () => {
    const nonce = next; // eth_getTransactionCount(pending)
    await new Promise((r) => setTimeout(r, 5)); // the RPC round trip
    if (used.has(nonce)) throw new Error(`nonce ${nonce} too low`);
    used.add(nonce);
    next = nonce + 1;
    return `0x${nonce}`;
  };
  return { account: { address: "0x1" }, sendTransaction: send, writeContract: send, deployContract: send };
}

test("sends started together collide without the queue", async () => {
  const w = fakeWallet();
  const r = await Promise.allSettled(Array.from({ length: 8 }, () => w.sendTransaction({})));
  assert.ok(r.some((x) => x.status === "rejected"));
});

test("inTurn: 8 sends started together all land, each with its own nonce", async () => {
  const w = inTurn(fakeWallet());
  const r = await Promise.all([...Array.from({ length: 4 }, () => w.sendTransaction({})), ...Array.from({ length: 4 }, () => w.writeContract({}))]);
  assert.deepEqual([...r].sort(), ["0x0", "0x1", "0x2", "0x3", "0x4", "0x5", "0x6", "0x7"]);
  assert.equal(w.account.address, "0x1");
});

test("a failed send doesn't stop the queue", async () => {
  const turn = makeQueue();
  const a = turn(async () => {
    throw new Error("boom");
  });
  const b = turn(async () => "next");
  await assert.rejects(a, /boom/);
  assert.equal(await b, "next");
});

// final sweep FS-O-1: the governor upkeep's send was put in the queue twice (once around, once inside writeContract),
// so its first send waited on itself and every send after it stalled. Both shapes must finish now.
test("a send made from inside a queued send runs, and later sends still go out in order", async () => {
  const q = makeQueue();
  const order = [];
  const writeContract = (tag) => q(async () => (await new Promise((r) => setTimeout(r, 2)), order.push(tag), tag));
  const nested = q(async () => writeContract("upkeep")); // the old govUpkeep send: queued, then writeContract queued again
  const after = writeContract("relay");
  const settle = writeContract("settle");
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error("stalled")), 1000));
  assert.deepEqual(await Promise.race([Promise.all([nested, after, settle]), timeout]), ["upkeep", "relay", "settle"]);
  assert.deepEqual(order, ["upkeep", "relay", "settle"]);
});

test("the governor upkeep through the keeper's own send wrapper doesn't stall the queue", async () => {
  const { createGovUpkeep } = await import("./govUpkeep.mjs");
  const q = makeQueue();
  const sent = [];
  const writeContract = (c) => q(async () => (sent.push(c.functionName), `0x${sent.length}`));
  const publicClient = {
    readContract: async ({ functionName }) => ({ proposalCount: 1n, proposal: { state: 3, endsAt: 100n }, queued: [], deciding: 0n, params: { maxDeciding: 3 } })[functionName],
    simulateContract: async () => ({}),
    waitForTransactionReceipt: async () => ({ status: "success" }),
  };
  // the same send index.mjs gives the upkeep, plus the old outer queue to show nesting is safe either way
  const up = createGovUpkeep({ publicClient, governor: "0x0000000000000000000000000000000000060000", account: "0x01", now: () => 1000,
    send: (c) => q(async () => { const hash = await writeContract(c); await publicClient.waitForTransactionReceipt({ hash }); return hash; }) });
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error("stalled")), 1000));
  await Promise.race([up.tick(), timeout]);
  await Promise.race([writeContract({ functionName: "settle" }), timeout]);
  assert.deepEqual(sent, ["finish", "settle"]);
});
