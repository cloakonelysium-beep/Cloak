import { test } from "node:test";
import assert from "node:assert/strict";
import { bridgeQueries, receivedOf, tally, usdOf } from "../api/bridges.js";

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

const req = (id, usd, createdAt) => ({ id, createdAt, data: { route: { actual: { destination: { outputCurrency: cur(String(usd)) } } } } });

test("bridges are asked for twice: keyless ones by referrer, keyed ones by Cloak's Relay app", () => {
  const [byRef, byApp] = bridgeQueries(99901, "app_id_x");
  assert.equal(byRef.get("referrer"), "oncloak.xyz");
  assert.equal(byRef.get("appId"), null, "Relay returns nothing for referrer together with appId");
  assert.equal(byApp.get("appId"), "app_id_x");
  assert.equal(byApp.get("referrer"), null, "referrer alone would leave out every keyed bridge");
  for (const q of [byRef, byApp]) {
    assert.equal(q.get("destinationChainId"), "99901");
    assert.equal(q.get("status"), "success");
  }
});

test("a keyed bridge (only under appId) counts, and one returned by both queries counts once (Dec 20)", async () => {
  // what Relay answered on Dec 20: the referrer query held only the keyless November bridges
  const keyless = [req("0xAA", 1, "2026-11-13T22:41:07.744Z"), req("0xbb", 0.5, "2026-11-20T23:10:33.217Z")];
  const keyed = [req("0xcc", 2.952006, "2026-12-20T12:52:33.722Z"), req("0xaa", 1, "2026-11-13T22:41:07.744Z")];
  const page = async (q) => ({ requests: q.get("appId") ? keyed : keyless });
  const t = await tally(bridgeQueries(99901, "app_id_x"), page, async () => 0);
  assert.equal(t.count, 3);
  assert.equal(t.usd, 4.45);
  assert.equal(t.since, "2026-11-13T22:41:07.744Z");
  assert.equal(t.atLeast, false);
});

test("pages follow Relay's continuation for each query", async () => {
  const asked = [];
  const page = async (q) => {
    asked.push(`${q.get("appId") ? "app" : "ref"}:${q.get("continuation") ?? "-"}`);
    if (!q.get("appId")) return { requests: [] };
    return q.get("continuation") ? { requests: [req("0x2", 1, "2026-12-15T00:00:00Z")] } : { requests: [req("0x1", 1, "2026-12-20T00:00:00Z")], continuation: "next" };
  };
  const t = await tally(bridgeQueries(99901), page, async () => 0);
  assert.deepEqual(asked, ["ref:-", "app:-", "app:next"]);
  assert.equal(t.count, 2);
});

test("a record with no USD value is priced from what arrived", async () => {
  const r = { id: "0x9", createdAt: "2026-12-20T00:00:00Z", data: { route: { actual: { destination: { outputCurrency: cur(null, "2") } } } } };
  const t = await tally([new URLSearchParams({ appId: "a" })], async () => ({ requests: [r] }), async () => 3.5);
  assert.equal(t.usd, 7);
});
