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
