// Bridge volume for /volume: money brought onto Elysium through Cloak's bridge (Relay), counted from Relay's own record
// of the bridges Cloak's site made. Nothing about who bridged is read or returned: only totals.
//
// Two kinds of record, read separately and counted once each:
//   - keyless quotes (before RELAY_API_KEY was set), tagged with Cloak's referrer: GET /requests/v3?referrer=
//   - quotes made with Cloak's key (api/relay-quote.js): GET /requests/v3?appId=, Cloak's App at Relay
// Relay's referrer filter alone returns only keyless requests ("Without apiKeyId or apiKey, returns only matching
// public keyless requests"), and referrer together with appId returns nothing, so until Dec 20 every keyed bridge
// (from Dec 15 on) was missing from the count.
//
//   GET /api/bridges -> { available, count, usd, since }
//
// Needs RELAY_API_KEY (Relay's GET /requests/v3 asks for one). Without it, or on testnet (Relay doesn't serve it), it
// answers { available: false } and the page leaves the card out.
import { netOf } from "./_chain.js";
import { MAINNET } from "./_net.js";

export const config = { maxDuration: 20 };

const REFERRER = "oncloak.xyz";
/** Cloak's App at Relay (the "Cloak" key belongs to it). An id, not a secret: it reads nothing without Cloak's key. */
const APP_ID = "app_id_26f61596-43b4-4b15-99ce-38ee4e54fa06";
const PAGES = 20; // up to 2,000 bridges per query a refresh; past that the total says "at least"

/** A positive number from a USD string, or 0. */
const num = (t) => {
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * The bridge's value in USD from Relay's own record. Relay's requests/v3 keeps it under data.route.actual (or .quoted),
 * then destination.outputCurrency or origin.inputCurrency; older records used data.metadata.currencyIn/Out. Until Dec 20
 * this read only data.route.outputCurrency, which v3 never has, so every bridge counted as $0.
 */
export function usdOf(r) {
  const d = r?.data ?? {};
  const route = d.route ?? {};
  const tries = [
    route.actual?.destination?.outputCurrency?.amountUsd,
    route.quoted?.destination?.outputCurrency?.amountUsd,
    route.actual?.origin?.inputCurrency?.amountUsd,
    route.quoted?.origin?.inputCurrency?.amountUsd,
    route.outputCurrency?.amountUsd,
    route.inputCurrency?.amountUsd,
    d.metadata?.currencyOut?.amountUsd,
    d.metadata?.currencyIn?.amountUsd,
    d.amountUsd,
  ];
  for (const t of tries) if (num(t)) return num(t);
  return 0;
}

/** What arrived (token and amount) when Relay gave no USD value: priced with Relay's public price below. */
export function receivedOf(r) {
  const route = r?.data?.route ?? {};
  const o = route.actual?.destination?.outputCurrency ?? route.quoted?.destination?.outputCurrency ?? r?.data?.metadata?.currencyOut;
  const c = o?.currency;
  const amount = Number(o?.amountFormatted);
  if (!c || !Number.isFinite(amount) || amount <= 0) return null;
  return { chainId: Number(c.chainId), address: String(c.address ?? "").toLowerCase(), amount };
}

/** Relay's public token price (no key needed), once per token per refresh. */
async function priceOf(cache, t) {
  const k = `${t.chainId}:${t.address}`;
  if (!cache.has(k)) {
    cache.set(
      k,
      fetch(`https://api.relay.link/currencies/token/price/v2?address=${t.address}&chainId=${t.chainId}`, { signal: AbortSignal.timeout(5000) })
        .then((res) => (res.ok ? res.json() : null))
        .then((j) => num(j?.price))
        .catch(() => 0),
    );
  }
  return cache.get(k);
}

/** The GET /requests/v3 queries that together hold every Cloak bridge into `destinationChainId`. */
export function bridgeQueries(destinationChainId, appId = APP_ID) {
  const base = { destinationChainId: String(destinationChainId), status: "success", limit: "100" };
  return [new URLSearchParams({ referrer: REFERRER, ...base }), new URLSearchParams({ appId, ...base })];
}

/**
 * Totals over Relay's records. `page(query)` answers one GET /requests/v3 page ({ requests, continuation }). A bridge
 * that comes back from both queries counts once. `price(token)` gives a USD price when a record has no USD value.
 */
export async function tally(queries, page, price) {
  let count = 0;
  let usd = 0;
  let since = null;
  let more = false;
  const seen = new Set();
  for (const base of queries) {
    let continuation;
    for (let p = 0; p < PAGES; p++) {
      const q = new URLSearchParams(base);
      if (continuation) q.set("continuation", continuation);
      const d = await page(q);
      const rows = Array.isArray(d?.requests) ? d.requests : [];
      for (const r of rows) {
        const id = typeof r?.id === "string" ? r.id.toLowerCase() : null;
        if (id) {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        count++;
        let v = usdOf(r);
        if (!v) {
          const got = receivedOf(r);
          if (got) v = got.amount * (await price(got));
        }
        usd += v;
        const at = Date.parse(r?.createdAt ?? "");
        if (Number.isFinite(at) && (since === null || at < since)) since = at;
      }
      continuation = typeof d?.continuation === "string" && d.continuation && rows.length ? d.continuation : undefined;
      if (!continuation) break;
      if (p === PAGES - 1) more = true;
    }
  }
  return { count, usd: Math.round(usd * 100) / 100, atLeast: more, since: since ? new Date(since).toISOString() : null };
}

export async function GET(req) {
  const n = netOf(req);
  const key = (typeof process !== "undefined" ? process.env.RELAY_API_KEY : "")?.trim();
  const appId = (typeof process !== "undefined" ? process.env.RELAY_APP_ID : "")?.trim() || APP_ID;
  const headers = { "content-type": "application/json", "cache-control": "public, s-maxage=600, stale-while-revalidate=3600" };
  if (n.id !== MAINNET || !key) return new Response(JSON.stringify({ available: false }), { headers });
  const prices = new Map();
  const page = async (q) => {
    const res = await fetch(`https://api.relay.link/requests/v3?${q}`, { headers: { "x-api-key": key }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`relay ${res.status}`);
    return res.json();
  };
  let t;
  try {
    t = await tally(bridgeQueries(n.id, appId), page, (tok) => priceOf(prices, tok));
  } catch {
    return new Response(JSON.stringify({ available: false }), { headers: { ...headers, "cache-control": "public, s-maxage=60" } });
  }
  return new Response(JSON.stringify({ available: true, ...t }), { headers });
}
