// CloakRouterV5's route encoding and the direction walk, as the router reads them (contracts-gloam/src/CloakRouterV5.sol).
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeAbiParameters, slice } from "viem";
import { routeV5V4, routeV5V2, v4Directions } from "../dist/index.js";

const HYPE = "0x0000000000000000000000000000000000000000";
const WHYPE = "0x6521f9729d6C65e5e743De144f5546F334eA7d15";
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const hook = "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC";
const key = (c0, c1) => ({ currency0: c0, currency1: c1, fee: 8388608, tickSpacing: 200, hooks: hook });

test("a v4 route is the kind byte 0 then the pool keys", () => {
  const r = routeV5V4([key(HYPE, A)]);
  assert.equal(slice(r, 0, 1), "0x00");
  const [keys] = decodeAbiParameters([{ type: "tuple[]", components: [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }] }], slice(r, 1));
  assert.equal(keys.length, 1);
  assert.equal(keys[0][1].toLowerCase(), A.toLowerCase());
});

test("a V2 route is the kind byte 1 then the pairs", () => {
  const r = routeV5V2([A, B]);
  assert.equal(slice(r, 0, 1), "0x01");
  const [pairs] = decodeAbiParameters([{ type: "address[]" }], slice(r, 1));
  assert.deepEqual(pairs.map((x) => x.toLowerCase()), [A, B].map((x) => x.toLowerCase()));
});

test("directions: buy, sell, through HYPE, and WHYPE standing in for HYPE", () => {
  assert.deepEqual(v4Directions([key(HYPE, A)], HYPE, A, WHYPE), [true]);
  assert.deepEqual(v4Directions([key(HYPE, A)], A, HYPE, WHYPE), [false]);
  assert.deepEqual(v4Directions([key(HYPE, A), key(HYPE, B)], A, B, WHYPE), [false, true]);
  // a WHYPE note into a native HYPE pool, and a native HYPE note into a WHYPE pool
  assert.deepEqual(v4Directions([key(HYPE, A)], WHYPE, A, WHYPE), [true]);
  assert.deepEqual(v4Directions([key(A, WHYPE)], HYPE, A, WHYPE), [false]);
});

test("directions refuse routes the router would refuse", () => {
  assert.throws(() => v4Directions([], HYPE, A, WHYPE));
  assert.throws(() => v4Directions([key(HYPE, A)], HYPE, B, WHYPE), /ends elsewhere/);
  assert.throws(() => v4Directions([key(HYPE, B)], A, B, WHYPE), /connect/);
});
