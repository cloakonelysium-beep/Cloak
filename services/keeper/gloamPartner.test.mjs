// node --test services/keeper/gloamPartner.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { encodeFunctionData, pad, parseAbi, toHex } from "viem";
import { createGloamPartner, createPartnerTotal, createSendBudget, GloamNoAnswer } from "./gloamPartner.mjs";
import { createGloamRelay } from "./gloam.mjs";

const KEY = "gloam_live_test0000000000000000";
const PQ_VAULT = "0x10c4b04c78c9d4713877f36f0ded13ac61f487e1";
const OLD_VAULT = "0x89d3042390204f57b8b4f8949d3c2203e4002164";
const TO = "0x00000000000000000000000000000000000000aa";
const ASSET = "0x0000000000000000000000000000000000000000";
const HASH = `0x${"ab".repeat(32)}`;
const OWN_HASH = `0x${"cd".repeat(32)}`;
const args = ["0x" + "11".repeat(64), `0x${"22".repeat(32)}`, `0x${"33".repeat(32)}`, ASSET, TO, 5n * 10n ** 17n];

const answer = (status, json) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => json });

test("off without a key or a vault", () => {
  assert.equal(createGloamPartner({ apiKey: "", vault: PQ_VAULT, chainId: 99901 }), null);
  assert.equal(createGloamPartner({ apiKey: KEY, vault: "", chainId: 99901 }), null);
  assert.throws(() => createGloamPartner({ apiKey: "sk_wrong", vault: PQ_VAULT, chainId: 99901 }));
});

test("takes only an unshield on the vault Gloam serves", () => {
  const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901 });
  assert.equal(p.takes(PQ_VAULT.toUpperCase().replace("0X", "0x"), "unshield"), true);
  assert.equal(p.takes(PQ_VAULT, "transfer"), false);
  assert.equal(p.takes(OLD_VAULT, "unshield"), false);
});

test("sends the key and the unshield, returns Gloam's hash", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, json: async () => ({ data: { hash: HASH, action: "unshield" } }) };
  };
  const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl });
  assert.equal(await p.unshield(args), HASH);
  assert.equal(seen.url, "https://www.gloam.trade/api/v1/relay");
  assert.equal(seen.init.headers.authorization, `Bearer ${KEY}`);
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body, { chainId: 99901, action: "unshield", proof: args[0], root: args[1], nullifier: args[2], asset: ASSET, to: TO, amount: "500000000000000000" });
  assert.equal(body.partnerFee, undefined); // no partner fee, ever
});

test("a refusal returns null, so the keeper sends it", async () => {
  for (const [status, json] of [[429, { error: { code: "rate_limited" } }], [503, { error: { code: "relay_off" } }], [400, { error: { code: "network" } }], [500, null]]) {
    const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: answer(status, json) });
    assert.equal(await p.unshield(args), null);
  }
});

test("no answer, or a 2xx without a hash, throws: it may have sent", async () => {
  const down = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(down.unshield(args), GloamNoAnswer);
  const odd = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: answer(200, { data: {} }) });
  await assert.rejects(odd.unshield(args), GloamNoAnswer);
});

// the keeper's relay with a fake chain: which path a cash out takes
const VAULT_ABI = parseAbi(["function unshield(bytes proof, bytes32 root, bytes32 nullifier, address asset, address to, uint256 amount)"]);
function keeper(partner, { opts = {}, spent = () => false } = {}) {
  const sentByKeeper = [];
  const publicClient = {
    readContract: async ({ functionName }) => (functionName === "isKnownRoot" ? true : functionName === "isSpent" ? spent() : 0n),
    estimateGas: async () => 100_000n,
    getGasPrice: async () => 1n,
    getBalance: async () => 10n ** 18n, // above the relay's reserve (it refuses when it can't read the balance)
    getTransaction: async () => ({ nonce: 0 }),
    waitForTransactionReceipt: async () => ({ status: "success", gasUsed: 100_000n, effectiveGasPrice: 1n }),
    getTransactionReceipt: async () => null,
    getTransactionCount: async () => 1,
  };
  const walletClient = { account: { address: "0x00000000000000000000000000000000000000ee" }, chain: { id: 99901 }, sendTransaction: async (tx) => (sentByKeeper.push(tx), OWN_HASH) };
  const relay = createGloamRelay({ publicClient, walletClient, vault: OLD_VAULT, extraVaults: [PQ_VAULT], partner, ...opts });
  return { relay, sentByKeeper };
}
const data = encodeFunctionData({ abi: VAULT_ABI, functionName: "unshield", args });

test("keeper: a cash out on Gloam's vault goes through Gloam, the keeper sends nothing", async () => {
  const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: answer(200, { data: { hash: HASH } }) });
  const { relay, sentByKeeper } = keeper(p);
  assert.equal(await relay({ to: PQ_VAULT, data }), HASH);
  assert.equal(sentByKeeper.length, 0);
  assert.deepEqual(p.stats(), { vault: PQ_VAULT, sent: 1, refused: 0, noAnswer: 0 });
  // the same spend again is refused while Gloam's send stands
  await assert.rejects(relay({ to: PQ_VAULT, data }), /already being relayed/);
});

test("keeper: Gloam refuses, the keeper sends it itself", async () => {
  const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: answer(429, { error: { code: "rate_limited" } }) });
  const { relay, sentByKeeper } = keeper(p);
  assert.equal(await relay({ to: PQ_VAULT, data }), OWN_HASH);
  assert.equal(sentByKeeper.length, 1);
});

test("keeper: Gloam doesn't answer, nothing is sent and the caller tries again", async () => {
  const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  const { relay, sentByKeeper } = keeper(p);
  await assert.rejects(relay({ to: PQ_VAULT, data }), (e) => e.status === 503);
  assert.equal(sentByKeeper.length, 0);
});

test("keeper: a cash out on the old vault stays on the keeper", async () => {
  let asked = 0;
  const p = createGloamPartner({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, fetchImpl: async () => (asked++, { ok: true, status: 200, json: async () => ({ data: { hash: HASH } }) }) });
  const { relay, sentByKeeper } = keeper(p);
  assert.equal(await relay({ to: OLD_VAULT, data }), OWN_HASH);
  assert.equal(asked, 0);
  assert.equal(sentByKeeper.length, 1);
});

// ── the total for the Volume page ──
const GLOAM_WALLET = "0x00000000000000000000000000000000000060a0";
const KEEPER = "0x000000000000000000000000000000000000beef";
const TOPIC = "0x30b76ac0da56cfe7d189cac50fddb8605587482a710e09bbf79ef47e5ef8c300";
const h = (n) => toHex(n, { size: 32 });
const DAY = 86_400;
/** `txs`: hash number -> { amount, day, from, vault, asset, status }. The clock reads day 10, noon. */
function totalWorld(txs, { recent, cashOuts, status = 200 } = {}) {
  let reads = 0;
  const publicClient = {
    getTransactionReceipt: async ({ hash }) => {
      reads++;
      const t = txs[Number(BigInt(hash))];
      if (!t) throw new Error("not found");
      return {
        status: t.status ?? "success", from: t.from ?? GLOAM_WALLET, blockNumber: BigInt(t.day * DAY + 5),
        logs: [{ address: t.vault ?? PQ_VAULT, topics: [TOPIC, h(1), pad(t.asset ?? ASSET), pad(TO)], data: toHex(t.amount, { size: 32 }) }],
      };
    },
    getBlock: async ({ blockNumber }) => ({ timestamp: blockNumber }),
  };
  const items = recent ?? Object.keys(txs).map((n) => ({ kind: "cash_out", chainId: 99901, txHash: h(Number(n)) }));
  const seen = [];
  const fetchImpl = async (url, init) => (seen.push({ url, init }), { ok: status === 200, status, json: async () => ({ totals: { cashOuts: cashOuts ?? items.filter((x) => x.kind === "cash_out").length }, recent: items }) });
  const p = createPartnerTotal({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, publicClient, keeper: KEEPER, fetchImpl, now: () => (10 * DAY + DAY / 2) * 1000 });
  return { p, seen, reads: () => reads };
}

test("the total adds what the vault paid, up to the end of yesterday", async () => {
  const w = totalWorld({ 1: { amount: 4n, day: 8 }, 2: { amount: 3n, day: 9 }, 3: { amount: 100n, day: 10 } });
  assert.deepEqual(w.p.total(), { withdrawn: null, atLeast: false }); // not read yet: never shown as zero
  await w.p.refresh();
  assert.deepEqual(w.p.total(), { withdrawn: "7", atLeast: false });
  assert.match(w.seen[0].url, /^https:\/\/www\.gloam\.trade\//);
  assert.equal(w.seen[0].init.redirect, "manual"); // the key never follows a redirect
  await w.p.refresh();
  assert.equal(w.reads(), 3); // each transaction is read once
});

test("only HYPE cash outs from this vault on this chain count, and not the keeper's own", async () => {
  const w = totalWorld(
    { 1: { amount: 4n, day: 8 }, 2: { amount: 50n, day: 8, status: "reverted" }, 3: { amount: 50n, day: 8, vault: OLD_VAULT }, 4: { amount: 50n, day: 8, asset: TO }, 5: { amount: 50n, day: 8, from: KEEPER }, 6: { amount: 50n, day: 8 }, 7: { amount: 50n, day: 8 } },
    { recent: [...[1, 2, 3, 4, 5].map((n) => ({ kind: "cash_out", chainId: 99901, txHash: h(n) })), { kind: "cash_out", chainId: 4663, txHash: h(6) }, { kind: "deposit", chainId: 99901, txHash: h(7) }, { kind: "cash_out", chainId: 99901, txHash: "0xnope" }] },
  );
  await w.p.refresh();
  assert.deepEqual(w.p.total(), { withdrawn: "4", atLeast: false });
});

test("a list shorter than Gloam's count, or a receipt that can't be read, makes it 'at least'", async () => {
  const short = totalWorld({ 1: { amount: 4n, day: 8 } }, { cashOuts: 300 });
  await short.p.refresh();
  assert.deepEqual(short.p.total(), { withdrawn: "4", atLeast: true });
  const gone = totalWorld({ 1: { amount: 4n, day: 8 } }, { recent: [1, 2].map((n) => ({ kind: "cash_out", chainId: 99901, txHash: h(n) })) });
  await gone.p.refresh();
  assert.deepEqual(gone.p.total(), { withdrawn: "4", atLeast: true });
});

test("no answer from Gloam keeps the total unknown, and no key turns it off", async () => {
  const w = totalWorld({ 1: { amount: 4n, day: 8 } }, { status: 500 });
  await w.p.refresh();
  assert.equal(w.p.total().withdrawn, null);
  assert.equal(createPartnerTotal({ apiKey: "", vault: PQ_VAULT, chainId: 99901 }), null);
});

// ── private sends, within a month's gas budget ──
const GAS = 27_000_000n; // what one send counts as, at a gas price of 1 below
const DEC26 = Date.UTC(2026, 11, 26, 12);
const paid = (n, ts = DEC26, kind = "private_payment", chainId = 99901) => ({ kind, chainId, txHash: h(n), ts });
/** A budget over a pretend record: `w.recent` is what Gloam lists, `w.gas` what each transaction used. */
async function budgetWorld({ cap = 10n * GAS, recent = [], gas = {}, at = DEC26, status = 200, read = true } = {}) {
  const w = { recent, gas, at, status, receipts: 0 };
  w.make = () =>
    createSendBudget({
      apiKey: KEY, vault: PQ_VAULT, chainId: 99901, capWei: cap, now: () => w.at,
      publicClient: {
        getGasPrice: async () => 1n,
        getTransactionReceipt: async ({ hash }) => {
          w.receipts++;
          const used = w.gas[Number(BigInt(hash))];
          if (used === undefined) throw new Error("not found");
          return { status: "success", gasUsed: used, effectiveGasPrice: 1n };
        },
      },
      fetchImpl: async () => ({ ok: w.status === 200, status: w.status, json: async () => ({ ok: true, data: { recent: w.recent } }) }),
    });
  w.b = w.make();
  if (read) await w.b.refresh();
  return w;
}
const sendArgs = [args[0], args[1], args[2], [h(7), h(8)]];
const sendData = encodeFunctionData({ abi: parseAbi(["function transfer(bytes proof, bytes32 root, bytes32 nullifier, bytes32[2] newCommitments)"]), functionName: "transfer", args: sendArgs });
/** A partner relay with sends on, answering with `reply` (a function may throw), and how often it was asked. */
function sender(budget, reply, more = {}) {
  const x = { asked: 0, bodies: [] };
  x.p = createGloamPartner({
    apiKey: KEY, vault: PQ_VAULT, chainId: 99901, sendBudget: budget, ...more,
    fetchImpl: async (url, init) => {
      x.asked++;
      x.bodies.push(JSON.parse(init.body));
      const [status, json] = typeof reply === "function" ? reply() : reply;
      return { ok: status >= 200 && status < 300, status, json: async () => json };
    },
  });
  return x;
}
const OK = [200, { ok: true, data: { hash: HASH } }];

test("sends are off without a budget: never asked, the keeper sends them", async () => {
  assert.equal(createSendBudget({ apiKey: KEY, vault: PQ_VAULT, chainId: 99901, capWei: 0n }), null);
  assert.equal(createSendBudget({ apiKey: "", vault: PQ_VAULT, chainId: 99901, capWei: 1n }), null);
  const x = sender(null, OK);
  const { relay, sentByKeeper } = keeper(x.p);
  assert.equal(await relay({ to: PQ_VAULT, data: sendData }), OWN_HASH);
  assert.equal(x.asked, 0);
  assert.equal(sentByKeeper.length, 1);
});

test("on: a send on Gloam's vault goes through Gloam once, its body as Gloam takes it", async () => {
  const w = await budgetWorld();
  const x = sender(w.b, OK);
  const { relay, sentByKeeper } = keeper(x.p);
  assert.equal(await relay({ to: PQ_VAULT, data: sendData }), HASH);
  assert.equal(sentByKeeper.length, 0);
  assert.deepEqual(x.bodies, [{ chainId: 99901, action: "transfer", pool: PQ_VAULT, proof: args[0], root: args[1], nullifier: args[2], commitments: [h(7), h(8)] }]);
  assert.equal(w.b.status().usedWei, GAS);
  await assert.rejects(relay({ to: PQ_VAULT, data: sendData }), /already being relayed/);
  // Cloak's other vaults stay on the keeper
  assert.equal(await relay({ to: OLD_VAULT, data: sendData }), OWN_HASH);
  assert.equal(x.asked, 1);
  // a check only (a scheduled piece handed over) asks nobody
  const y = sender(w.b, OK);
  assert.equal(await keeper(y.p).relay({ to: PQ_VAULT, data: sendData }, { dryRun: true }), null);
  assert.equal(y.asked, 0);
});

test("a refusal that sends nothing: the keeper sends it at once, and it uses no budget", async () => {
  const gone = () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); };
  const refusals = [[429, { error: { code: "rate_limited" } }], [429, { error: { code: "spend_cap" } }], [422, { error: { code: "reverted" } }], [409, { error: { code: "UnknownRoot" } }], [401, { error: { code: "missing_key" } }], [308, null], [503, { error: { code: "relay_off" } }], [503, { error: { code: "gas_high" } }], [503, { error: { code: "check_failed" } }], gone];
  for (const reply of refusals) {
    const w = await budgetWorld();
    const x = sender(w.b, reply);
    const { relay, sentByKeeper } = keeper(x.p);
    assert.equal(await relay({ to: PQ_VAULT, data: sendData }), OWN_HASH);
    assert.equal(x.asked, 1);
    assert.equal(sentByKeeper.length, 1);
    assert.equal(w.b.status().usedWei, 0n);
  }
});

test("an unclear answer: never sent twice, a retry waits, then the keeper sends it", async () => {
  const reset = () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); };
  const late = () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); };
  for (const reply of [reset, late, [500, null], [502, { error: { code: "rpc" } }], [503, { error: { code: "unavailable" } }], [409, { error: { code: "in_flight" } }], [200, { data: {} }]]) {
    const w = await budgetWorld();
    const x = sender(w.b, reply);
    const { relay, sentByKeeper } = keeper(x.p, { opts: { unclearSendMs: 60 } });
    await assert.rejects(relay({ to: PQ_VAULT, data: sendData }), (e) => e.status === 503);
    await assert.rejects(relay({ to: PQ_VAULT, data: sendData }), (e) => e.status === 409 && /could still land/.test(e.message));
    assert.equal(sentByKeeper.length, 0);
    assert.equal(w.b.status().usedWei, GAS); // it may have gone out, so it counts
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(await relay({ to: PQ_VAULT, data: sendData }), OWN_HASH);
    assert.equal(x.asked, 1);
  }
});

test("an unclear send that landed is refused as spent, and others go straight to the keeper meanwhile", async () => {
  const w = await budgetWorld();
  let landed = false;
  let t = DEC26;
  const x = sender(w.b, [500, null], { now: () => t });
  const { relay, sentByKeeper } = keeper(x.p, { opts: { unclearSendMs: 0 }, spent: () => landed });
  await assert.rejects(relay({ to: PQ_VAULT, data: sendData }), (e) => e.status === 503);
  landed = true;
  await assert.rejects(relay({ to: PQ_VAULT, data: sendData }), /already spent/);
  landed = false;
  const other = encodeFunctionData({ abi: parseAbi(["function transfer(bytes proof, bytes32 root, bytes32 nullifier, bytes32[2] newCommitments)"]), functionName: "transfer", args: [args[0], args[1], h(99), [h(7), h(8)]] });
  assert.equal(await relay({ to: PQ_VAULT, data: other }), OWN_HASH);
  assert.equal(x.asked, 1);
  assert.equal(sentByKeeper.length, 1);
  t += 31 * 60_000; // and later Gloam is asked again
  assert.equal(await x.p.transfer(sendArgs).catch(() => "asked"), "asked");
});

test("the month's budget holds, sends arriving together included", async () => {
  const w = await budgetWorld({ cap: 3n * GAS });
  let n = 0;
  const x = sender(w.b, () => [200, { data: { hash: h(500 + n++) } }]);
  const got = await Promise.all(Array.from({ length: 8 }, () => x.p.transfer(sendArgs)));
  assert.equal(got.filter(Boolean).length, 3);
  assert.equal(x.asked, 3);
  assert.equal(await x.p.transfer(sendArgs), null);
});

test("a restart counts the month again from Gloam's record, at what each send paid", async () => {
  const w = await budgetWorld({ cap: 4n * GAS, gas: { 1: 1_000_000n, 2: 2n * GAS }, recent: [paid(1), paid(2, DEC26 / 1000), paid(3, Date.UTC(2026, 10, 30)), paid(4, DEC26, "cash_out"), paid(5, DEC26, "private_payment", 1)] });
  // 1 at the least a send costs, 2 at what it paid; last month's, a cash out and another chain's don't count
  assert.equal(w.b.status().usedWei, 3n * GAS);
  const reads = w.receipts;
  await w.b.refresh();
  assert.equal(w.receipts, reads); // each receipt is read once
  assert.ok(w.b.hold());
  assert.equal(w.b.hold(), null);
  const fresh = w.make(); // a new process
  assert.equal(fresh.hold(), null); // nothing until the record is read
  await fresh.refresh();
  assert.equal(fresh.status().usedWei, 3n * GAS);
});

test("a send is counted once when the record catches up, and an unmined one at the estimate", async () => {
  const w = await budgetWorld();
  w.b.hold().sent(h(9));
  w.recent = [paid(9)];
  await w.b.refresh();
  assert.equal(w.b.status().usedWei, GAS);
  w.gas[9] = 30_000_000n;
  await w.b.refresh();
  assert.equal(w.b.status().usedWei, 30_000_000n);
});

test("a record that can't be read, or doesn't reach the month's start, keeps sends on the keeper", async () => {
  assert.equal((await budgetWorld({ status: 500 })).b.hold(), null);
  const full = Array.from({ length: 200 }, (_, i) => paid(1000 + i, DEC26, "cash_out"));
  const w = await budgetWorld({ recent: full });
  assert.equal(w.b.hold(), null);
  // full, but it reaches last month
  assert.ok((await budgetWorld({ recent: [...full.slice(1), paid(1, Date.UTC(2026, 10, 30))] })).b.hold());
  // full, but each read joins on to the one before
  const j = await budgetWorld({ recent: full.slice(0, 150) });
  j.recent = [...Array.from({ length: 60 }, (_, i) => paid(5000 + i, DEC26, "cash_out")), ...full.slice(0, 140)];
  await j.b.refresh();
  assert.ok(j.b.hold());
});

test("a new month starts from nothing", async () => {
  const w = await budgetWorld({ cap: GAS, recent: [paid(1)], gas: { 1: GAS } });
  assert.equal(w.b.hold(), null);
  w.at = Date.UTC(2027, 0, 1, 0, 1);
  assert.ok(w.b.hold());
});
