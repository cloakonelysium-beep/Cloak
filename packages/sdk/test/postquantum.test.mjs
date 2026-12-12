import { test } from "node:test";
import assert from "node:assert/strict";
import { classicReceiveTag, isPostQuantumReceiveTag, isReceiveTag, openSealedTicket, sealToReceiveTag } from "@gloamtrade/sdk";
import { gloamKeysFromSignature, gloamKeysFromBytes, gloamLinkKeys, gloamLinkCheck, newLinkSecret, checkPayee, GloamPrivate } from "../dist/index.js";

// What the SDK on main (Gloam 0.7.0, before post-quantum addresses) derives from this made-up signature. The upgrade
// must leave every one of these byte for byte: balances, gloamr1 addresses, saved state and locked links depend on them.
const BEFORE = {"sig": "0xa5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a55a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a1b", "noteSeed": "845924434296179944133012777250104574851321877377132310884639384783665337742", "receiveTag": "gloamr1.MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEOKt-Q3BTPyIaXdkWvFAzftLqGzTqUYi6vA6SusX8CRojXZi77ELUAlz2Ia0z5qWsWMbGkHR5bQn6BM4L794xVQ", "d": "ZUTZnE_hZeIXNPUsTlN_Q_goCQeLXXDDXI3HFhKm5eE"};

test("today's keys are unchanged: note seed, P-256 key and the gloamr1 address", () => {
  const k = gloamKeysFromSignature(BEFORE.sig);
  assert.equal(k.noteSeed.toString(), BEFORE.noteSeed);
  assert.equal(k.receiveJwk.d, BEFORE.d);
  assert.equal(k.receiveTag, BEFORE.receiveTag);
  assert.ok(k.receiveTag.startsWith("gloamr1."));
});

test("the post-quantum address comes from the same signature: same every time, gloamr2, and its classic form is today's", () => {
  const a = gloamKeysFromSignature(BEFORE.sig);
  const b = gloamKeysFromSignature(BEFORE.sig);
  assert.equal(a.pqReceiveTag, b.pqReceiveTag, "same signature, same gloamr2 on every device");
  assert.ok(a.pqReceiveTag.startsWith("gloamr2.") && isPostQuantumReceiveTag(a.pqReceiveTag) && isReceiveTag(a.pqReceiveTag));
  assert.equal(a.pqReceiveTag.length, 1674);
  assert.equal(classicReceiveTag(a.pqReceiveTag), a.receiveTag, "the same P-256 key under it");
  assert.equal(a.receiveKey.tag, a.pqReceiveTag);
  const other = gloamKeysFromSignature("0x" + "11".repeat(64) + "1c");
  assert.notEqual(other.pqReceiveTag, a.pqReceiveTag, "another signature, another address");
});

test("the ML-KEM seed is its own derivation, sharing nothing with the note seed or the P-256 key", () => {
  const k = gloamKeysFromBytes(new Uint8Array(65).fill(7));
  const seed = Buffer.from(k.receiveKey.mlkemSeed, "base64url");
  assert.equal(seed.length, 64);
  const d = Buffer.from(k.receiveJwk.d, "base64url").toString("hex");
  const note = k.noteSeed.toString(16).padStart(64, "0");
  for (let i = 0; i + 32 <= 64; i += 8) {
    const part = seed.subarray(i, i + 32).toString("hex");
    assert.ok(part !== d && part !== note && !d.includes(part.slice(0, 16)) && !note.includes(part.slice(0, 16)));
  }
});

test("tickets open either way with the whole key; a post-quantum one refuses the P-256 key alone", async () => {
  const k = gloamKeysFromSignature(BEFORE.sig);
  const pq = await sealToReceiveTag("hello pq", k.pqReceiveTag);
  const classic = await sealToReceiveTag("hello classic", k.receiveTag);
  assert.equal(await openSealedTicket(pq, k.receiveKey), "hello pq");
  assert.equal(await openSealedTicket(classic, k.receiveKey), "hello classic");
  await assert.rejects(() => openSealedTicket(pq, k.receiveJwk));
  const stranger = gloamKeysFromSignature("0x" + "22".repeat(64) + "1b");
  await assert.rejects(() => openSealedTicket(pq, stranger.receiveKey));
});

test("cloak:gloamr2 is a payee everywhere cloak:gloamr1 is", () => {
  const k = gloamKeysFromSignature(BEFORE.sig);
  assert.equal(checkPayee(`cloak:${k.pqReceiveTag}`), "cloak");
  assert.equal(checkPayee(`cloak:${k.receiveTag}`), "cloak");
  assert.equal(GloamPrivate.tagOf(`cloak:${k.pqReceiveTag}`), k.pqReceiveTag);
  assert.equal(GloamPrivate.tagOf(`cloak:${k.receiveTag}`), k.receiveTag);
  assert.throws(() => checkPayee(`cloak:gloamr2.${"A".repeat(40)}`), /not a cloak: address/);
});

test("a locked v1 link's passcode check is unchanged (it hashes the classic address)", async () => {
  const secret = newLinkSecret();
  const keys = await gloamLinkKeys(secret);
  assert.ok(keys.receiveTag.startsWith("gloamr1."), "a link account's address stays classic");
  assert.match(gloamLinkCheck(keys), /^[0-9a-f]{8}$/);
});

test("tickets that don't fit one memo go in several, each under the board's 8,192 bytes", async () => {
  const { memoGroups, MEMO_MAX_BYTES } = await import("../dist/index.js");
  const k = gloamKeysFromSignature(BEFORE.sig);
  const t = await sealToReceiveTag("x".repeat(40), k.pqReceiveTag);
  assert.ok(t.length > 2000, `a post-quantum ticket is ${t.length} bytes`);
  const groups = memoGroups(Array(7).fill(t));
  assert.equal(groups.flat().length, 7, "no ticket lost");
  for (const g of groups) assert.ok(new TextEncoder().encode(g.join("\n")).length <= MEMO_MAX_BYTES);
  assert.ok(groups.length >= 2);
  assert.deepEqual(memoGroups([t]), [[t]], "one ticket, one memo");
});

test("no silent downgrade: a broken gloamr2 is refused everywhere, never paid as its classic form", async () => {
  const k = gloamKeysFromSignature(BEFORE.sig);
  // the same address with its ML-KEM key corrupted (every byte 0xff fails the FIPS 203 check); its P-256 half is fine
  const bytes = Buffer.from(k.pqReceiveTag.slice("gloamr2.".length), "base64url");
  bytes.fill(0xff, 65, 65 + 384);
  const broken = "gloamr2." + bytes.toString("base64url");
  assert.equal(broken.length, k.pqReceiveTag.length);
  assert.equal(isReceiveTag(broken), false);
  assert.throws(() => checkPayee(`cloak:${broken}`), /not a cloak: address/);
  await assert.rejects(sealToReceiveTag("x", broken));
  // GloamPrivate only strips cloak: and never rewrites a post-quantum address to its classic form
  assert.equal(GloamPrivate.tagOf(`cloak:${broken}`), broken);
  // and nothing in Cloak's SDK turns a payee's gloamr2 into a gloamr1 (classicReceiveTag is never called)
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = new URL("../dist/", import.meta.url);
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(e.name + "/", d)) : e.name.endsWith(".js") ? [new URL(e.name, d)] : []));
  for (const f of walk(dir)) assert.ok(!readFileSync(f, "utf8").includes("classicReceiveTag"), `${f.pathname} calls classicReceiveTag`);
});

test("classic addresses are retired: flagged with the app's warning, new ones never are", async () => {
  const { isRetiredAddress, RETIRED_ADDRESS_WARNING } = await import("../dist/index.js");
  const k = gloamKeysFromSignature(BEFORE.sig);
  for (const t of [k.receiveTag, `cloak:${k.receiveTag}`, ` cloak:${k.receiveTag} `]) assert.equal(isRetiredAddress(t), true, t.slice(0, 16));
  for (const t of [k.pqReceiveTag, `cloak:${k.pqReceiveTag}`, "0x0000000000000000000000000000000000000001", "bona.ely", ""]) assert.equal(isRetiredAddress(t), false, t.slice(0, 16));
  // a retired address is still a payee: the payment goes through, with the warning
  assert.equal(checkPayee(`cloak:${k.receiveTag}`), "cloak");
  assert.ok(/isn't post-quantum/.test(RETIRED_ADDRESS_WARNING) && /still arrives/.test(RETIRED_ADDRESS_WARNING) && !/[:;—]/.test(RETIRED_ADDRESS_WARNING));
  // on-screen copy rules: no colons, semicolons or em dashes
  assert.ok(!/[:;—]/.test(RETIRED_ADDRESS_WARNING));
});

test("a memo split over several posts never drops tickets: a failure keeps only what's still to go, a repeat is skipped", async () => {
  const { GloamCore } = await import("../dist/index.js");
  const keys = gloamKeysFromSignature(BEFORE.sig);
  // 5 post-quantum tickets: about 11.5 KB, so 2 memos
  const tickets = [];
  for (let i = 0; i < 5; i++) tickets.push(await sealToReceiveTag("x".repeat(300), keys.pqReceiveTag));
  let saved = null;
  const posted = [];
  let failNext = 1; // the second memo fails once (the relay busy)
  const relayed = new Set();
  const submit = async ({ data }) => {
    if (posted.length === 1 && failNext-- > 0) throw new Error("relay busy");
    if (relayed.has(data)) throw new Error("a memo for this payment was already relayed");
    relayed.add(data);
    posted.push(data);
    return "0x" + String(posted.length).padStart(64, "0");
  };
  const core = new GloamCore({ chainId: 99801, pool: "0x0000000000000000000000000000000000000001", payMemo: "0x0000000000000000000000000000000000000002", submit, pendingStore: { load: () => saved, save: (s) => (saved = s) } }, keys);
  await core.postSafe(7n, tickets, () => {});
  assert.equal(posted.length, 1, "the first memo went out");
  const kept = JSON.parse(saved).memos;
  assert.equal(kept.length, 1);
  assert.ok(kept[0].tickets.length > 0 && kept[0].tickets.length < 5, `only the tickets still to go are kept (${kept[0].tickets.length} of 5)`);
  assert.deepEqual(kept[0].tickets, tickets.slice(5 - kept[0].tickets.length), "and they're the last ones, in order");
  // a retry of everything: the first memo is a repeat (skipped), the rest goes out
  await core.post(7n, tickets, () => {});
  assert.equal(posted.length, 2, "the retry posts only the missing memo");
});
