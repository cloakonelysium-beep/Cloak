import { test } from "node:test";
import assert from "node:assert/strict";
import * as g from "@gloamtrade/sdk";
import { GloamPrivate, buildRequestLink, checkPayee, ensureShortAddress, gloamNameOf, parseRequestLink, pqTagFromKeys, resolveGloamName, resolvePayee, shortAddressWrite } from "../dist/index.js";

const hex = (n, b) => "0x" + b.toString(16).padStart(2, "0").repeat(n);
// a real key pair's shape: a generated post-quantum receive key, taken apart the way the registry stores it
const key = g.upgradeReceiveKey(await g.generateReceiveKey());
const body = Buffer.from(key.tag.slice("gloamr2.".length), "base64url");
const X = "0x" + body.subarray(1, 33).toString("hex"), Y = "0x" + body.subarray(33, 65).toString("hex"), K = "0x" + body.subarray(65).toString("hex");
const later = BigInt(Math.floor(Date.now() / 1000) + 86400 * 30);
const reader = (rec) => ({ readContract: async ({ args }) => rec(args[0]) });
const zero = "0x0000000000000000000000000000000000000000";

test("gloamNameOf takes @name, any case, and refuses the rest", () => {
  assert.equal(gloamNameOf(" @Duke "), "duke");
  assert.equal(gloamNameOf("@a_1"), "a_1");
  assert.equal(gloamNameOf("duke"), null);
  assert.equal(gloamNameOf("@ab"), null);
  assert.equal(gloamNameOf("@has-dash"), null);
  assert.equal(gloamNameOf("@" + "x".repeat(21)), null);
});

test("pqTagFromKeys rebuilds exactly the gloamr2 address the keys came from", () => {
  assert.equal(pqTagFromKeys(X, Y, K), key.tag);
  assert.throws(() => pqTagFromKeys(X, Y, hex(10, 1)), /isn't whole/);
});

test("a held name with its post-quantum key pays that address", async () => {
  const r = await resolveGloamName("@duke", { client: reader(() => ["0x76b7E410a227c888aBD2Bdc24Ee32E094B0FD4D8", X, Y, later, K]) });
  assert.equal(r.tag, key.tag);
  assert.equal(r.grace, false);
});

test("an expired name in its grace still pays, flagged", async () => {
  const r = await resolveGloamName("duke", { client: reader(() => ["0x76b7E410a227c888aBD2Bdc24Ee32E094B0FD4D8", X, Y, 1000n, K]) });
  assert.equal(r.grace, true);
});

test("an unheld name, or one without its post-quantum key, is refused in plain words", async () => {
  await assert.rejects(resolveGloamName("@nobody", { client: reader(() => [zero, hex(32, 0), hex(32, 0), 0n, "0x"]) }), /Nobody holds @nobody/);
  await assert.rejects(resolveGloamName("@classic", { client: reader(() => [zero.replace(/0$/, "1"), X, Y, later, "0x"]) }), /no post-quantum address yet/);
});

test("resolvePayee: gloamr2 passes, gloamr1 and junk are refused before anything is read", async () => {
  assert.deepEqual(await resolvePayee(` ${key.tag} `), { kind: "address", tag: key.tag });
  const classic = g.classicReceiveTag(key.tag);
  await assert.rejects(resolvePayee(classic), /classic Gloam address/);
  await assert.rejects(resolvePayee("0x76b7E410a227c888aBD2Bdc24Ee32E094B0FD4D8"), /Enter a Gloam address/);
});

test("resolvePayee: a short address is read and checked (unreachable store answers plainly)", async () => {
  const short = g.shortReceiveTag(key.tag);
  assert.ok(short.startsWith("gloamr3.") && short.length === 36);
  // the part holds the keys: a reader that returns the stage's code for it
  const written = { getCode: async () => "0x00" + body.toString("hex") };
  const r = await resolvePayee(short, { short: { client: written } });
  assert.equal(r.kind, "short");
  assert.equal(r.tag, key.tag);
  // another address whose keys were never written (a resolved one is kept for the process, so not the same one)
  const other = g.shortReceiveTag(g.upgradeReceiveKey(await g.generateReceiveKey()).tag);
  await assert.rejects(resolvePayee(other, { short: { client: { getCode: async () => "0x" } } }), /not on chain/);
});

test("live, read only: @duke pays a post-quantum address (skipped offline)", async (t) => {
  let r;
  try {
    r = await resolveGloamName("@duke");
  } catch (e) {
    if (/Couldn't look up/.test(e.message)) return t.skip("Robinhood Chain RPC not reachable");
    throw e;
  }
  assert.ok(g.isPostQuantumReceiveTag(r.tag));
});

test("ensureShortAddress: ready once Base has the keys, whatever the relay says, else null", async () => {
  const tag = g.upgradeReceiveKey(await g.generateReceiveKey()).tag;
  const code = "0x00" + Buffer.from(tag.slice("gloamr2.".length), "base64url").toString("hex");
  let onBase = false;
  const client = { getCode: async () => (onBase ? code : "0x") };
  const asked = [];
  const relay = (ok, writes) => async (url, init) => (asked.push([url, JSON.parse(init.body)]), (onBase = writes), { ok });
  const go = (fetchImpl) => ensureShortAddress(`cloak:${tag}`, { relayUrl: "https://relay.test/", short: { client }, fetchImpl, waitMs: 1 });
  assert.equal(await go(relay(false, false)), null); // refused
  assert.equal(await go(relay(true, false)), null); // says it wrote it, and Base has nothing
  assert.equal(await go(async () => { throw new Error("offline"); }), null);
  assert.equal(await go(relay(true, true)), g.shortReceiveTag(tag));
  assert.deepEqual(asked.at(-1), ["https://relay.test/short-address", { address: tag }]);
  const n = asked.length;
  assert.equal(await go(relay(true, true)), g.shortReceiveTag(tag)); // already there: the relay isn't asked
  assert.equal(asked.length, n);
  assert.equal(shortAddressWrite(g.classicReceiveTag(tag)), null);
});

test("a short address is a payee and goes in a request link, whole or not at all", () => {
  const short = g.shortReceiveTag(key.tag);
  assert.equal(checkPayee(short), "cloak");
  assert.equal(checkPayee(`cloak:${short}`), "cloak");
  assert.throws(() => checkPayee(short.slice(0, -1)), /not a cloak: address/);
  assert.equal(GloamPrivate.tagOf(`cloak:${short}`), short);
  const url = buildRequestLink({ to: short, token: "HYPE", amount: "1" });
  assert.ok(url.length < 120);
  assert.equal(parseRequestLink(url).to, short);
});
