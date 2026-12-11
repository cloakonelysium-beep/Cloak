// Staged sends: Cloak's planner cuts any call (proofs inside structs, two or three proofs) so that GloamProofStage's
// forward() rebuilds exactly the call, and every transaction fits Elysium's 95,000 bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decodeFunctionData, size, toHex } from "viem";
import { cloakStagePlan, cloakTxMaxBytes, joinPlan, PROOF_STAGE_ABI } from "../dist/index.js";

const TARGET = "0x00000000000000000000000000000000000c10a0";
const call = (n) => toHex(randomBytes(n));

test("a call that fits one transaction is sent as it is", () => {
  assert.equal(cloakStagePlan(99801, TARGET, call(20_000)), null);
  assert.equal(cloakStagePlan(99801, TARGET, call(84_000)), null);
  assert.ok(cloakStagePlan(99801, TARGET, call(90_000)), "over Elysium testnet's 85,000 bytes: staged");
});

for (const [what, n] of [["one 152 KB proof", 156_000], ["a swap (unshield and shield proofs)", 215_000], ["two notes", 312_000], ["three proofs", 380_000]]) {
  test(`${what}: rebuilt exactly, every transaction under 95,000 bytes`, () => {
    for (const chain of [99801, 99901]) {
      const c = call(n);
      const p = cloakStagePlan(chain, TARGET, c);
      assert.ok(p, "staged");
      assert.equal(joinPlan(p), c);
      const max = cloakTxMaxBytes(chain);
      assert.equal(max, 85_000); // Elysium testnet refuses more (measured Dec 11)
      assert.ok(size(p.forward) + 512 <= max, `forward ${size(p.forward)}`);
      for (const w of p.writes) assert.ok(size(w.data) + 512 <= max, `write ${size(w.data)}`);
      for (const part of p.parts) assert.ok(size(part) <= 24_575);
      // every part is written by exactly one stageMany, in order
      assert.deepEqual(p.writes.flatMap((w) => w.parts), p.parts.map((_, i) => i));
      for (const w of p.writes) assert.deepEqual(decodeFunctionData({ abi: PROOF_STAGE_ABI, data: w.data }).args[0], w.parts.map((i) => p.parts[i]));
      const fwd = decodeFunctionData({ abi: PROOF_STAGE_ABI, data: p.forward });
      assert.equal(fwd.functionName, "forward");
      assert.equal(fwd.args[0].toLowerCase(), TARGET);
      assert.equal(fwd.args[2], 4n);
      assert.ok(p.writes.every((w) => w.parts.length <= 3));
    }
  });
}
