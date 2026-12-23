// What a quote takes off for Cloak's trade fee: from the input of a swap out of Gloam's vault, or from what a swap into
// HYPE or a sale out of Cloak's vaults brings. Never both, and nothing on a router from before the input fee.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zeroAddress } from "viem";
import { GloamPrivate } from "../dist/index.js";

const TOKEN = "0x00000000000000000000000000000000000000aa";
const USDC = "0x00000000000000000000000000000000000000cc";
const E = 10n ** 18n;

/** quoteTrade on a router that answers `fees`, with every pool trading one for one. */
function priced(fees) {
  const p = Object.create(GloamPrivate.prototype);
  const asked = [];
  p.cfg = {
    routerV5: "0x00000000000000000000000000000000000000ee",
    gloamVault: { pool: zeroAddress },
    publicClient: {
      readContract: async ({ functionName, args }) => {
        asked.push(functionName);
        if (!(functionName in fees)) throw new Error("execution reverted");
        return [fees[functionName](...args), zeroAddress];
      },
    },
  };
  p.assetOf = (t) => t;
  p.v2Quote = async (_t, _side, x) => x;
  return { p, asked };
}

test("HYPE into a token: 0.25% comes off what goes in", async () => {
  const { p } = priced({ inputFee: (a, b, x) => (x * 25n) / 10_000n, tradeFee: () => 0n });
  assert.equal(await p.quoteTrade(zeroAddress, TOKEN, 100n * E), (9_975n * E) / 100n);
});

test("a sale: the fee comes off what it brings", async () => {
  const { p } = priced({ inputFee: () => 0n, tradeFee: (a, b, out) => (out * 50n) / 10_000n });
  assert.equal(await p.quoteTrade(TOKEN, zeroAddress, 100n * E), (9_950n * E) / 100n);
});

test("two hops: the input fee once, on the first token", async () => {
  const { p } = priced({ inputFee: (a, b, x) => (assert.equal(a, USDC), assert.equal(b, TOKEN), (x * 25n) / 10_000n), tradeFee: () => 0n });
  assert.equal(await p.quoteTrade(USDC, TOKEN, 400n), 399n);
});

test("a router from before the input fee quotes as it did", async () => {
  const { p } = priced({ tradeFee: () => 0n });
  assert.equal(await p.quoteTrade(zeroAddress, TOKEN, 100n), 100n);
});
