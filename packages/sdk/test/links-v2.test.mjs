import { test } from "node:test";
import assert from "node:assert/strict";
import { noteCommitmentPoseidon, noteNullifierPoseidon, FIELD_PRIME } from "@gloamtrade/sdk";
import {
  buildClaimLinkV2,
  buildClaimLink,
  parseClaimLink,
  newLinkSeed,
  newLinkSecret,
  linkV2Base,
  linkV2Check,
  linkV2Secret,
  linkV2Notes,
  openLinkV2,
  linkV2State,
  WrongPasscodeError,
} from "../dist/index.js";

const USDC = "0x0000000000000000000000000000000000000abc";

test("a v2 link round-trips every field, in letters and digits only", () => {
  const secret = newLinkSeed();
  const url = buildClaimLinkV2({ secret, block: 18124766n, token: "USDC", each: 5_000_000n, shares: 4, message: "Happy birthday 🎉", from: "Robin", locked: true, hint: "Our chain?", check: "0a1b2c3d" });
  assert.match(url, /^https:\/\/oncloak\.xyz\/claim#v[0-9A-Za-z]+$/);
  const l = parseClaimLink(url);
  assert.equal(l.version, 2);
  assert.deepEqual([...l.secret], [...secret]);
  assert.equal(l.block, 18124766n);
  assert.equal(l.token, "USDC");
  assert.equal(l.each, 5_000_000n);
  assert.equal(l.amount, "5", "each share, in whole units");
  assert.equal(l.shares, 4);
  assert.equal(l.message, "Happy birthday 🎉");
  assert.equal(l.from, "Robin");
  assert.equal(l.locked, true);
  assert.equal(l.hint, "Our chain?");
  assert.equal(l.check, "0a1b2c3d");
});

test("a plain one-share v2 link is short", () => {
  const url = buildClaimLinkV2({ secret: newLinkSeed(), block: 18124766n, token: "HYPE", each: 10n ** 17n });
  const frag = url.slice(url.indexOf("#") + 1);
  assert.ok(frag.length < 50, `about Gloam's length: ${frag.length} characters`);
  const l = parseClaimLink(url);
  assert.equal(l.shares, undefined);
  assert.equal(l.amount, "0.1");
  assert.equal(l.locked, false);
});

test("a changed or cut v2 link is refused by its checksum", () => {
  const url = buildClaimLinkV2({ secret: newLinkSeed(), block: 1n, token: "HYPE", each: 1n, message: "gm" });
  for (const cut of [1, 3, 10]) assert.throws(() => parseClaimLink(url.slice(0, -cut)), /cut short|damaged/);
  const i = url.length - 8;
  const swapped = url.slice(0, i) + (url[i] === "a" ? "b" : "a") + url.slice(i + 1);
  assert.throws(() => parseClaimLink(swapped), /cut short|damaged/);
});

test("v1 links still parse as v1", () => {
  const secret = newLinkSecret();
  const l = parseClaimLink(buildClaimLink({ secret, block: 5n, token: "HYPE", amount: "1" }));
  assert.equal(l.version, undefined);
  assert.equal(l.secret.length, 32);
});

test("share secrets are fixed by the seed, distinct, and inside the field", async () => {
  const seed = newLinkSeed();
  const b = await linkV2Base(seed);
  assert.deepEqual([...(await linkV2Base(seed))], [...b], "the same seed, the same base");
  const s = [0, 1, 2, 3].map((i) => linkV2Secret(b, i));
  assert.equal(new Set(s.map(String)).size, 4);
  for (const x of s) assert.ok(x > 0n && x < FIELD_PRIME);
  assert.notDeepEqual([...(await linkV2Base(newLinkSeed()))], [...b], "another seed, another base");
});

test("a v2 share is a Gloam bearer note: Gloam's own commitment and nullifier", async () => {
  const b = await linkV2Base(newLinkSeed());
  const [n0, n1] = await linkV2Notes(b, 2, 7n, USDC);
  assert.equal(n0.commitment, await noteCommitmentPoseidon(n0.secret, 7n, USDC));
  assert.equal(n0.nullifier, await noteNullifierPoseidon(n0.secret, n0.commitment));
  assert.notEqual(n0.commitment, n1.commitment);
  assert.equal(n1.index, 1);
});

test("a locked v2 link opens only with the passcode, in its usual spellings", async () => {
  const seed = newLinkSeed();
  const right = await linkV2Base(seed, "Blue Whale");
  const url = buildClaimLinkV2({ secret: seed, block: 1n, token: "HYPE", each: 1n, locked: true, hint: "Biggest animal?", check: linkV2Check(right) });
  const l = parseClaimLink(url);
  assert.deepEqual([...(await openLinkV2(l, "  blue   WHALE. "))], [...right]);
  await assert.rejects(() => openLinkV2(l, "orca"), WrongPasscodeError);
  await assert.rejects(() => openLinkV2(l), /answer/);
  assert.notDeepEqual([...(await linkV2Base(seed))], [...right], "without the passcode, other notes");
});

test("linkV2State reads spent, waiting and unfunded per share", async () => {
  const b = await linkV2Base(newLinkSeed());
  const notes = await linkV2Notes(b, 3, 1n, USDC);
  const hex = (x) => "0x" + x.toString(16).padStart(64, "0");
  const spent = new Set([hex(notes[0].nullifier)]);
  const seen = new Set([hex(notes[0].commitment), hex(notes[1].commitment)]);
  const fake = { readContract: async ({ functionName, args }) => (functionName === "isSpent" ? spent.has(args[0]) : seen.has(args[0])) };
  assert.deepEqual(await linkV2State(fake, USDC, notes), ["spent", "waiting", "unfunded"]);
});

test("KNTQ rides in v2 links, and old token indexes never move", async () => {
  const { LINK_TOKENS, LINK_TOKEN_DECIMALS } = await import("../dist/index.js");
  assert.deepEqual(LINK_TOKENS.slice(0, 3), ["HYPE", "USDC", "CLOAK"], "links already sent keep their token");
  assert.equal(LINK_TOKENS.indexOf("KNTQ"), 3);
  assert.equal(LINK_TOKEN_DECIMALS.KNTQ, 18);
  const url = buildClaimLinkV2({ secret: newLinkSeed(), block: 7n, token: "KNTQ", each: 25n * 10n ** 17n, shares: 2 });
  const l = parseClaimLink(url);
  assert.equal(l.token, "KNTQ");
  assert.equal(l.amount, "2.5");
  assert.equal(l.shares, 2);
});
