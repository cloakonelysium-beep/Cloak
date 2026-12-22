// Several notes in one trade: how a trade's notes add up into pieces, and what a relay's answer says about a send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_TRADE_NOTES, gloamRelaySubmitter, joinNotes, neverSent } from "../dist/index.js";

const sum = (xs) => xs.reduce((a, b) => a + b, 0n);

test("notes add up into one trade when the output fits", () => {
  assert.deepEqual(joinNotes([12n, 12n, 6n], 30n, 100n), { parts: [30n], spends: 3 });
  assert.deepEqual(joinNotes([12n, 12n, 6n], 13n, 100n), { parts: [13n], spends: 2 });
});

test("the output's cap and the note limit still split a trade, and nothing is lost or added", () => {
  assert.deepEqual(joinNotes([12n, 12n, 6n], 30n, 20n).parts, [20n, 10n]);
  const many = Array.from({ length: 20 }, () => 5n);
  const r = joinNotes(many, 100n, 1_000n);
  assert.deepEqual(r.parts, [40n, 40n, 20n]);
  assert.equal(r.spends, 20);
  for (let i = 0; i < 500; i++) {
    const notes = Array.from({ length: 1 + (i % 25) }, (_, j) => BigInt(1 + ((i * 7919 + j * 104729) % 1000))).sort((a, b) => (a < b ? 1 : -1));
    const amount = 1n + (sum(notes) * BigInt(i % 97)) / 97n;
    const want = amount > sum(notes) ? sum(notes) : amount;
    const cap = BigInt(1 + ((i * 31) % 700));
    const { parts, spends } = joinNotes(notes, want, cap);
    assert.equal(sum(parts), want);
    assert.ok(parts.every((p) => p > 0n && p <= cap));
    assert.ok(spends <= parts.length * MAX_TRADE_NOTES);
  }
});

test("only a refusal before sending counts as never sent", async () => {
  const real = globalThis.fetch;
  const answer = async (status, error) => {
    globalThis.fetch = async () => ({ ok: false, status, json: async () => (error ? { error } : {}) });
    return gloamRelaySubmitter("http://relay")({ kind: "escrow", to: "0x", data: "0x" }).then(() => null, (e) => e);
  };
  try {
    assert.equal(neverSent(await answer(400, "this call would fail: OverInput")), true);
    assert.equal(neverSent(await answer(409, "this call would fail now (a price may have moved while it waited): ShortOutput")), true);
    assert.equal(neverSent(await answer(409, "this call would fail now: ShortOutput")), false, "refused after its parts went out");
    assert.equal(neverSent(await answer(409, "this spend is already being relayed")), false);
    assert.equal(neverSent(await answer(502, "writing this call's parts failed (0xab), try again")), false);
    assert.equal(neverSent(await answer(504, "writing this call's parts is taking longer than usual, try again in a minute")), false);
    assert.equal(neverSent(await answer(503, "the relay is low on gas right now, try again later or send it yourself")), true);
    assert.equal(neverSent(await answer(400, "reverted on chain (0xab)")), false);
    assert.equal(neverSent(await answer(409, "an earlier send of this spend could still land, try again in a few minutes")), false);
    assert.equal(neverSent(await answer(500, "timed out")), false);
    assert.equal(neverSent(await answer(503)), false, "a gateway's own answer says nothing");
    globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
    assert.equal(neverSent(await gloamRelaySubmitter("http://relay")({ kind: "escrow", to: "0x", data: "0x" }).catch((e) => e)), false);
  } finally {
    globalThis.fetch = real;
  }
});
