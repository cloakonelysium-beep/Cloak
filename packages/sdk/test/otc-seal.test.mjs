import { test } from "node:test";
import assert from "node:assert/strict";
import { x25519 } from "@noble/curves/ed25519";
import { bytesToHex } from "viem";
import { CloakOtc } from "../dist/index.js";

const pair = () => {
  const s = x25519.utils.randomPrivateKey();
  return { secret: bytesToHex(s), pub: bytesToHex(x25519.getPublicKey(s)) };
};
const offer = { seller: "0x76b7E410a227c888aBD2Bdc24Ee32E094B0FD4D8", amount: 100_000n * 10n ** 18n, price: 100n * 10n ** 18n, note: "x".repeat(280) };

test("audit round 3 H-01: an offer carries a copy only the seller can open, and the buyer still opens theirs", () => {
  const buyer = pair(), seller = pair(), stranger = pair();
  const sealed = CloakOtc.sealOffer(buyer.pub, offer, seller.pub);
  assert.deepEqual(CloakOtc.openOffer(buyer.secret, sealed), offer);
  assert.deepEqual(CloakOtc.openOffer(seller.secret, sealed), offer);
  assert.equal(CloakOtc.openOffer(stranger.secret, sealed), null);
  assert.ok((sealed.length - 2) / 2 <= 2048, `fits the contract's 2,048 bytes with the longest note (${(sealed.length - 2) / 2})`);
});

test("offers sealed the old way (one copy) still open", () => {
  const buyer = pair();
  const old = CloakOtc.sealOffer(buyer.pub, offer);
  assert.deepEqual(CloakOtc.openOffer(buyer.secret, old), offer);
});
