// Bridge volume for /volume: money brought onto Elysium through Cloak's bridge (Relay), counted from Relay's own record
// of the bridges Cloak's site tagged with its referrer (src/bridge.tsx, RELAY_REFERRER). Nothing about who bridged is
// read or returned: only totals.
//
//   GET /api/bridges -> { available, count, usd, since }
//
// Needs RELAY_API_KEY (Relay's GET /requests/v3 asks for one). Without it, or on testnet (Relay doesn't serve it), it
// answers { available: false } and the page leaves the card out.
import { netOf } from "./_chain.js";
import { MAINNET } from "./_net.js";

export const config = { maxDuration: 20 };

const REFERRER = "oncloak.xyz";
const PAGES = 20; // up to 2,000 bridges a refresh; past that the total says "at least"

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

export async function GET(req) {
  const n = netOf(req);
  const key = (typeof process !== "undefined" ? process.env.RELAY_API_KEY : "")?.trim();
  const headers = { "content-type": "application/json", "cache-control": "public, s-maxage=600, stale-while-revalidate=3600" };
  if (n.id !== MAINNET || !key) return new Response(JSON.stringify({ available: false }), { headers });
  let count = 0;
  let usd = 0;
  let since = null;
  let more = false;
  let continuation;
  const prices = new Map();
  try {
    for (let page = 0; page < PAGES; page++) {
      const q = new URLSearchParams({ referrer: REFERRER, destinationChainId: String(n.id), status: "success", limit: "100" });
      if (continuation) q.set("continuation", continuation);
      const res = await fetch(`https://api.relay.link/requests/v3?${q}`, { headers: { "x-api-key": key }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`relay ${res.status}`);
      const d = await res.json();
      const rows = Array.isArray(d?.requests) ? d.requests : [];
      for (const r of rows) {
        count++;
        let v = usdOf(r);
        if (!v) {
          const got = receivedOf(r);
          if (got) v = got.amount * (await priceOf(prices, got));
        }
        usd += v;
        const at = Date.parse(r?.createdAt ?? "");
        if (Number.isFinite(at) && (since === null || at < since)) since = at;
      }
      continuation = typeof d?.continuation === "string" && d.continuation && rows.length ? d.continuation : undefined;
      if (!continuation) break;
      if (page === PAGES - 1) more = true;
    }
  } catch {
    return new Response(JSON.stringify({ available: false }), { headers: { ...headers, "cache-control": "public, s-maxage=60" } });
  }
  return new Response(JSON.stringify({ available: true, count, usd: Math.round(usd * 100) / 100, atLeast: more, since: since ? new Date(since).toISOString() : null }), { headers });
}
