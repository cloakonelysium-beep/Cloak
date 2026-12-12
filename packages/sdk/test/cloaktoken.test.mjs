// $CLOAK's mainnet entry: the pool id must be the hash of the pool key, so an app can't read the wrong pool.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, keccak256 } from "viem";
import { deployments } from "../dist/index.js";

test("$CLOAK's pool id matches its pool key", () => {
  const c = deployments[99901].cloak;
  assert.ok(c, "mainnet has a $CLOAK entry");
  const key = encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
    ["0x0000000000000000000000000000000000000000", c.token, c.pool.fee, c.pool.tickSpacing, c.pool.hooks],
  );
  assert.equal(keccak256(key), c.pool.id);
  assert.equal(c.launchSupply, 1_000_001_010n);
});

test("$CLOAK isn't offered as a tradeable asset until the router and Gloam's listing exist", () => {
  const d = deployments[99901];
  assert.ok(!(d.assets ?? []).some((a) => a.token.toLowerCase() === d.cloak.token.toLowerCase()));
});
