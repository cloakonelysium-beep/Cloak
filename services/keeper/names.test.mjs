import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEther } from "viem";
import { gloamKeysFromBytes, namePartsOf } from "@cloakely/sdk";
import { createNameSales, namePrices } from "./names.mjs";

const tagOf = async (n) => (await gloamKeysFromBytes(new Uint8Array(32).fill(n), 99801)).pqReceiveTag;
const [ALICE, MALLORY] = await Promise.all([1, 2].map(tagOf));
const ME = "0x000000000000000000000000000000000000beef";
const GLOAM = "0x00000000000000000000000000000000000000aa";
const HOLDER = "0x00000000000000000000000000000000000a11ce";
const REFUND = "0x0000000000000000000000000000000000000bac";
const ZERO = "0x" + "00".repeat(20);
const Z32 = "0x" + "00".repeat(32);
const low = (x) => String(x).toLowerCase();

/** A registry and an Elysium in memory: the names, this relay's $GLOAM, and what each pay address holds. */
function world({ gloam = parseEther("100"), eth = parseEther("0.01"), failAt = null, ...opts } = {}) {
  let clock = Date.UTC(2026, 11, 23, 12);
  const s = { names: new Map(), pq: new Map(), gloam, eth, hype: new Map(), calls: [], logs: [], failAt, allowance: 0n };
  const cost = (name, years) => parseEther(String(name.length === 3 ? 50 : name.length === 4 ? 15 : 5)) * years;
  const names = {
    publicClient: {
      readContract: async ({ functionName: f, args }) => {
        const r = s.names.get(args?.[0]);
        if (f === "token") return GLOAM;
        if (f === "available") return !r;
        if (f === "priceOf") return cost(...args);
        if (f === "resolve") return r ? [r.holder, r.keyX, r.keyY, 1n] : [ZERO, Z32, Z32, 0n];
        if (f === "pqKey") return s.pq.get(args[0]) ?? "0x";
        if (f === "balanceOf") return s.gloam;
        if (f === "allowance") return s.allowance;
        throw new Error(f);
      },
      getBalance: async () => s.eth,
      getGasPrice: async () => 20_000_000n,
      waitForTransactionReceipt: async () => ({ status: "success" }),
    },
    walletClient: {
      account: { address: ME },
      writeContract: async ({ functionName: f, args }) => {
        if (s.failAt === f) throw new Error("the node went away");
        s.calls.push(f);
        if (f === "approve") s.allowance = args[1];
        if (f === "register") {
          assert.ok(!s.names.has(args[0]));
          s.gloam -= cost(args[0], args[4]);
          s.allowance -= cost(args[0], args[4]);
          s.names.set(args[0], { keyX: args[1], keyY: args[2], holder: args[3] });
        }
        if (f === "setPQKey") (assert.equal(low(s.names.get(args[0]).holder), ME), s.pq.set(args[0], args[1]));
        if (f === "transferName") (assert.equal(low(s.names.get(args[0]).holder), ME), (s.names.get(args[0]).holder = args[1]));
        return "0x01";
      },
    },
  };
  const hype = (a) => s.hype.get(low(a)) ?? 0n;
  const pay = {
    keeper: ME,
    publicClient: { getBalance: async ({ address }) => hype(address), getGasPrice: async () => 1n, estimateGas: async () => 21_000n, waitForTransactionReceipt: async () => ({ status: "success" }) },
  };
  const sendPay = async (key, tx) => (s.hype.set(low(key.address), hype(key.address) - tx.value), s.hype.set(low(tx.to), hype(tx.to) + tx.value), "0x02");
  const make = () => createNameSales({ names, pay, sendPay, prices: namePrices("3:0.6,4:0.2,5:0.08"), secret: "a secret", now: () => clock, log: (m) => s.logs.push(m), ...opts });
  return { s, make, sales: make(), pay: (to, x) => s.hype.set(low(to), hype(to) + parseEther(x)), hype, later: (secs) => (clock += secs * 1000) };
}
const ask = (x = {}) => ({ name: "alice_1", years: 2, address: ALICE, holder: HOLDER, refundTo: REFUND, ...x });

test("a paid order: the name goes to its holder with the buyer's keys, both halves, and the HYPE comes here", async () => {
  const w = world();
  const q = await w.sales.quote(ask());
  assert.equal(q.order.price, String(parseEther("0.16")));
  assert.deepEqual(await w.sales.claim(q), { done: false, waiting: true, paid: "0", price: q.order.price });
  w.pay(q.payTo, "0.16");
  const [a, b] = await Promise.all([w.sales.claim(q), w.sales.claim(q)]);
  assert.ok(a.done && b.done);
  const n = w.s.names.get("alice_1");
  const p = namePartsOf(ALICE);
  assert.deepEqual([low(n.holder), n.keyX, n.keyY, w.s.pq.get("alice_1")], [HOLDER, p.keyX, p.keyY, p.mlkem]);
  assert.ok(w.hype(ME) > parseEther("0.159"));
  assert.ok((await w.sales.claim(q)).done);
  assert.equal(w.s.calls.filter((f) => f === "register").length, 1);
  assert.ok(!/alice|a11ce|gloamr/i.test(w.s.logs.join()));
});

test("terms can't be changed, and a made-up order isn't taken", async () => {
  const w = world();
  const q = await w.sales.quote(ask());
  w.pay(q.payTo, "0.16");
  for (const x of [{ price: "1" }, { name: "bob11" }, { holder: REFUND }, { refundTo: HOLDER }, { address: MALLORY }, { years: 5 }, { until: q.order.until + 9 }]) {
    await assert.rejects(w.sales.claim({ order: { ...q.order, ...x }, seal: q.seal }), /not an order this relay made/);
  }
  await assert.rejects(w.sales.claim({ order: q.order }), /not an order this relay made/);
  assert.equal(w.s.calls.length, 0);
});

test("somebody else took the name first: the HYPE goes back, once", async () => {
  const w = world();
  const q = await w.sales.quote(ask());
  w.pay(q.payTo, "0.16");
  w.s.names.set("alice_1", { holder: REFUND, keyX: Z32, keyY: Z32 });
  const r = await w.sales.claim(q);
  assert.ok(r.refunded && w.hype(REFUND) > parseEther("0.159"));
  assert.ok((await w.sales.claim(q)).waiting);
  assert.equal(w.s.calls.length, 0);
});

for (const step of ["approve", "register", "setPQKey", "transferName"]) {
  test(`stopped at ${step}: the same claim finishes after a restart, and the name is paid for once`, async () => {
    const w = world({ failAt: step });
    const q = await w.sales.quote(ask());
    w.pay(q.payTo, "0.16");
    await assert.rejects(w.sales.claim(q), /your payment is safe/);
    assert.ok(w.hype(q.payTo) === parseEther("0.16"));
    w.s.failAt = null;
    assert.ok((await w.make().claim(q)).done);
    assert.equal(low(w.s.names.get("alice_1").holder), HOLDER);
    assert.equal(w.s.gloam, parseEther("90"));
  });
}

test("a stranger who knows the buyer's address can't take a name that stopped half way", async () => {
  const w = world({ failAt: "transferName" });
  const [mine, theirs] = [await w.sales.quote(ask()), await w.sales.quote(ask({ holder: "0x0000000000000000000000000000000000000bad" }))];
  w.pay(mine.payTo, "0.16");
  await assert.rejects(w.sales.claim(mine), /your payment is safe/);
  w.s.failAt = null;
  assert.ok((await w.sales.claim(theirs)).waiting);
  assert.ok((await w.sales.claim(mine)).done);
  assert.equal(low(w.s.names.get("alice_1").holder), HOLDER);
});

test("no $GLOAM, no gas or a full day: no quote; money already in is kept, then sent back", async () => {
  for (const x of [{ gloam: parseEther("9") }, { eth: 0n }, { perDay: 0 }]) await assert.rejects(world(x).sales.quote(ask()), /paused/);
  const w = world();
  const q = await w.sales.quote(ask());
  w.pay(q.payTo, "0.16");
  w.s.gloam = 0n;
  await assert.rejects(w.sales.claim(q), /your payment is safe/);
  assert.equal(w.hype(q.payTo), parseEther("0.16"));
  w.later(31 * 60);
  assert.ok((await w.sales.claim(q)).refunded);
});

test("part of the price: waits for the rest, then goes back", async () => {
  const w = world();
  const q = await w.sales.quote(ask());
  w.pay(q.payTo, "0.1");
  assert.ok((await w.sales.claim(q)).waiting);
  w.later(31 * 60);
  assert.ok((await w.sales.claim(q)).refunded);
});

test("bad asks and prices are refused", async () => {
  const { sales } = world();
  for (const x of [{ name: "ab" }, { name: "Not ok" }, { years: 0 }, { years: 1.5 }, { years: 99 }, { address: "gloamr1.abc" }, { address: ALICE.slice(0, -9) }, { holder: ZERO }, { refundTo: "0x1" }]) await assert.rejects(sales.quote(ask(x)), (e) => e.status === 400);
  for (const s of ["", "3:1", "3:1,4:1,5:0", "3:a,4:1,5:1", undefined]) assert.equal(namePrices(s), null);
});
