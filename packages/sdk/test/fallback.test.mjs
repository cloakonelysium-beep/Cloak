// node --test test/fallback.test.mjs
// Review S-2: a bid's or a governance action's fallback no longer goes to receive address 0 (the one people share),
// but to an address made from the account's seed and the auction or proposal: the same every time it's worked out,
// different for each auction, proposal and account, and above every address the Receive page hands out.
import assert from "node:assert/strict";
import test from "node:test";
import { createPublicClient, http } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { GloamPrivate, ACCOUNT_TYPED_DATA, FALLBACK_INDEX_BASE, fallbackDayTag } from "../dist/index.js";

const cfg = { publicClient: createPublicClient({ transport: http("http://127.0.0.1:1") }), chainId: 99801, gloamVault: { pool: "0x0000000000000000000000000000000000000001", poolBlock: 0n }, provers: {} };
const account = async () => new GloamPrivate(cfg, await privateKeyToAccount(generatePrivateKey()).signTypedData(ACCOUNT_TYPED_DATA(99801)));
const A1 = "0x00000000000000000000000000000000000a0c01";
const A2 = "0x00000000000000000000000000000000000a0c02";
const GOV = "0x0000000000000000000000000000000000060000";

test("the same auction gives the same fallback; another auction, proposal or account doesn't", async () => {
  const p = await account();
  const q = await account();
  const n = p.fallbackIndex(A1, 0n);
  assert.equal(p.fallbackIndex(A1, 0n), n);
  assert.ok(n >= FALLBACK_INDEX_BASE && n < FALLBACK_INDEX_BASE + 2 ** 32 && Number.isSafeInteger(n));
  const all = [n, p.fallbackIndex(A2, 0n), p.fallbackIndex(GOV, 1n), p.fallbackIndex(GOV, 2n), p.fallbackIndex(GOV, fallbackDayTag(1_800_000_000)), q.fallbackIndex(A1, 0n)];
  assert.equal(new Set(all).size, all.length);
});

test("without a receive contract the fallback is the seed's own key for that number, never address 0's", async () => {
  const p = await account();
  const a = await p.fallbackAddress(A1, 0n);
  assert.match(a, /^0x[0-9a-fA-F]{40}$/);
  assert.notEqual(a.toLowerCase(), (await p.fallbackAddress(A2, 0n)).toLowerCase());
  assert.equal(a, await p.fallbackAddress(A1, 0n));
});

test("a proposal made on one UTC day shares its tag with that day only", () => {
  assert.equal(fallbackDayTag(86_400 * 20_000 + 5), fallbackDayTag(86_400 * 20_000 + 86_399));
  assert.notEqual(fallbackDayTag(86_400 * 20_000), fallbackDayTag(86_400 * 20_001));
});
