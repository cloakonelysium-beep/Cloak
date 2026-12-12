// Split withdrawals: piece sizes come from the secure random source (review R-06), and the pieces always add up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { secureRandom, splitAmount } from "../dist/private/common.js";

test("secureRandom: in [0, 1), and not Math.random", () => {
  const orig = Math.random;
  Math.random = () => { throw new Error("Math.random was called"); };
  try {
    for (let i = 0; i < 2000; i++) {
      const x = secureRandom();
      assert.ok(x >= 0 && x < 1);
    }
    splitAmount(10n ** 18n, 4); // must not touch Math.random either
  } finally {
    Math.random = orig;
  }
});

test("splitAmount: pieces add up, all above zero, and differ between calls", () => {
  const amount = 1_234_567_890_123_456_789n;
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const p = splitAmount(amount, 4);
    assert.equal(p.length, 4);
    assert.equal(p.reduce((a, b) => a + b, 0n), amount);
    assert.ok(p.every((x) => x > 0n));
    seen.add(p.join(","));
  }
  assert.ok(seen.size > 1);
  assert.deepEqual(splitAmount(50n, 4), [50n]); // too small to split
});

test("splitAmount: the pieces of one split are all different sizes", () => {
  for (let i = 0; i < 500; i++) {
    const p = splitAmount(3n * 10n ** 18n, 3);
    assert.equal(new Set(p).size, p.length, `pieces ${p.join(", ")}`);
  }
});
