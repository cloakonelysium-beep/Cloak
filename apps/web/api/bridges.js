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

/** The bridge's value in USD, wherever this API version puts it (the request's route, then its metadata). */
function usdOf(r) {
  const tries = [r?.data?.route?.outputCurrency?.amountUsd, r?.data?.metadata?.currencyOut?.amountUsd, r?.data?.route?.inputCurrency?.amountUsd, r?.data?.metadata?.currencyIn?.amountUsd, r?.data?.amountUsd];
  for (const t of tries) {
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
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
        usd += usdOf(r);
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
