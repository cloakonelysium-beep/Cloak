import { test } from "node:test";
import assert from "node:assert/strict";
import { gloamKeysFromBytes, shortAddressWrite } from "@cloakely/sdk";
import { createShortAddresses } from "./shortAddress.mjs";

const tagOf = async (n) => (await gloamKeysFromBytes(new Uint8Array(32).fill(n), 99801)).pqReceiveTag;
const tags = await Promise.all([1, 2, 3].map(tagOf));

/** A Base that writes what it's sent. */
function world({ balance = 10n ** 15n, tip = 0n, ...opts } = {}) {
  const code = new Set();
  const sent = [];
  const logs = [];
  let clock = Date.UTC(2026, 11, 22, 12);
  const publicClient = {
    getCode: async ({ address }) => (code.has(address.toLowerCase()) ? "0x00aa" : undefined),
    estimateGas: async ({ account }) => (assert.equal(typeof account, "string"), 335_000n),
    getBlock: async () => ({ baseFeePerGas: 5_000_000n }),
    estimateMaxPriorityFeePerGas: async () => tip,
    getBalance: async () => balance,
    waitForTransactionReceipt: async () => ({ status: "success", gasUsed: 331_000n, effectiveGasPrice: 7_000_000n, l1Fee: 1_000n }),
  };
  const walletClient = {
    account: { address: "0x000000000000000000000000000000000000beef" },
    sendTransaction: async (t) => {
      sent.push(t);
      await new Promise((r) => setTimeout(r, 5));
      code.add(tags.map(shortAddressWrite).find((w) => w.data === t.data).part.toLowerCase());
      return "0x01";
    },
  };
  const s = createShortAddresses({ publicClient, walletClient, now: () => clock, log: (m) => logs.push(m), ...opts });
  return { s, sent, logs, tomorrow: () => (clock += 86_400_000) };
}

test("a new address is written once, whoever asks and however often", async () => {
  const w = world();
  const short = shortAddressWrite(tags[0]).short;
  const both = await Promise.all([w.s.ensure(tags[0], "a"), w.s.ensure(`cloak:${tags[0]}`, "b")]);
  assert.deepEqual(both, [{ short, written: true }, { short, written: true }]);
  await w.s.ensure(tags[0], "c");
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].value, undefined); // never any ETH with it
  assert.equal(w.sent[0].to.toLowerCase(), "0x2c00706190ea23f8c56fe6f8706e83b5f9d177d2");
  assert.ok(w.logs.length === 1 && !w.logs[0].includes("gloamr")); // the log never names an address
});

test("anything but a whole gloamr2 address is refused before Base is asked", async () => {
  const w = world();
  for (const bad of [undefined, null, 5, "", "gloamr2.AAAA", tags[0].slice(0, -4), shortAddressWrite(tags[0]).short, "0x76b7E410a227c888aBD2Bdc24Ee32E094B0FD4D8", "x".repeat(5_000)])
    await assert.rejects(w.s.ensure(bad, "a"), (e) => e.status === 400);
  assert.equal(w.sent.length, 0);
});

test("a caller gets so many new addresses a day", async () => {
  const w = world({ perCaller: 1 });
  await w.s.ensure(tags[0], "a");
  await assert.rejects(w.s.ensure(tags[1], "a"), (e) => e.status === 429);
  await w.s.ensure(tags[1], "b");
  w.tomorrow();
  await w.s.ensure(tags[2], "a");
  assert.equal(w.sent.length, 3);
});

test("the daily budget holds, counts what was really paid, and starts again the next day", async () => {
  const w = world({ dailyWei: 6_500_000_000_000n }); // room for one: the most it could cost is 4.02e12, it paid 2.32e12
  await w.s.ensure(tags[0], "a");
  await w.s.ensure(tags[1], "a");
  await assert.rejects(w.s.ensure(tags[2], "a"), (e) => e.status === 503);
  assert.deepEqual(w.s.status(), { ok: false, why: "budget" });
  w.tomorrow();
  await w.s.ensure(tags[2], "a");
  assert.deepEqual(w.s.status(), { ok: true });
});

test("no ETH on Base: nothing is sent, and the status says why", async () => {
  const w = world({ balance: 0n });
  await assert.rejects(w.s.ensure(tags[0], "a"), (e) => e.status === 503);
  assert.equal(w.sent.length, 0);
  assert.deepEqual(w.s.status(), { ok: false, why: "gas" });
});

test("a silly suggested tip is cut to the base fee", async () => {
  const w = world({ tip: 1_000_000_000n });
  await w.s.ensure(tags[0], "a");
  assert.equal(w.sent[0].maxPriorityFeePerGas, 5_000_000n);
  assert.equal(w.sent[0].maxFeePerGas, 15_000_000n);
});
