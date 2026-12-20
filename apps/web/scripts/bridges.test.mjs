import { test } from "node:test";
import assert from "node:assert/strict";
import { receivedOf, usdOf } from "../api/bridges.js";

const cur = (amountUsd, amountFormatted = "1.5") => ({ currency: { chainId: 99901, address: "0x0000000000000000000000000000000000000000", symbol: "HYPE" }, amount: "1500000000000000000", amountFormatted, amountUsd });

test("usdOf reads Relay's v3 record (route.actual / quoted, destination or origin)", () => {
  assert.equal(usdOf({ data: { route: { actual: { destination: { outputCurrency: cur("99.5") } } } } }), 99.5);
  assert.equal(usdOf({ data: { route: { quoted: { origin: { inputCurrency: cur("100") } } } } }), 100);
  assert.equal(usdOf({ data: { metadata: { currencyOut: cur("12") } } }), 12, "older records still read");
});

test("the shape read before Dec 20 (route without actual/quoted) is not what v3 sends: v3 records no longer read as $0", () => {
  const v3 = { data: { route: { actual: { destination: { outputCurrency: cur("42") } } } } };
  assert.equal(v3.data.route.outputCurrency, undefined);
  assert.equal(usdOf(v3), 42);
});

test("no USD in the record: what arrived, for pricing", () => {
  const r = { data: { route: { actual: { destination: { outputCurrency: cur(null, "2.25") } } } } };
  assert.equal(usdOf(r), 0);
  assert.deepEqual(receivedOf(r), { chainId: 99901, address: "0x0000000000000000000000000000000000000000", amount: 2.25 });
  assert.equal(receivedOf({ data: {} }), null);
});
