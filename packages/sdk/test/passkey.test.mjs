// Passkey accounts (the login spec, path B): the same PRF output always opens the same account, each chain gets its
// own, and the source can never collide with a wallet signature or a claim link's seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { passkeyAccountKeys, passkeyPrfSalt, gloamKeysFromBytes, PASSKEY_RP_ID } from "../dist/index.js";

const prf = new Uint8Array(32).map((_, i) => i + 1);

test("the same PRF output gives the same account every time", () => {
  const a = passkeyAccountKeys(prf);
  const b = passkeyAccountKeys(Uint8Array.from(prf));
  assert.equal(a.noteSeed, b.noteSeed);
  assert.equal(a.pqReceiveTag, b.pqReceiveTag);
});

test("a different passkey gives a different account", () => {
  const other = Uint8Array.from(prf);
  other[0] ^= 1;
  assert.notEqual(passkeyAccountKeys(prf).noteSeed, passkeyAccountKeys(other).noteSeed);
});

test("the passkey label keeps it apart from the same bytes used as a raw secret", () => {
  assert.notEqual(passkeyAccountKeys(prf).noteSeed, gloamKeysFromBytes(prf).noteSeed);
});

test("mainnet and testnet use different salts", () => {
  assert.notDeepEqual(passkeyPrfSalt(99901), passkeyPrfSalt(99801));
  assert.equal(passkeyPrfSalt(99901).length, 32);
});

test("a PRF output that isn't 32 bytes is refused", () => {
  assert.throws(() => passkeyAccountKeys(new Uint8Array(31)), /32 bytes/);
});

test("one relying party for every Cloak site", () => {
  assert.equal(PASSKEY_RP_ID, "oncloak.xyz");
});
