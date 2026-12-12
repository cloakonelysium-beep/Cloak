// The bridge's quotes (src/bridge.tsx through the SDK's relayQuote), sent on to Relay's POST /quote/v3 with Cloak's
// API key. Relay's v3 quote needs a key on every request (docs.relay.link/references/api/get-quote-v3, and its
// v1 quote retires on Feb 23, 2027), and a key can't sit in a browser, so it is added here.
//
// It forwards a quote and nothing else: only a quote's own fields, only to Elysium mainnet, tagged with Cloak's
// referrer once there is a key. Nothing is logged or kept: the request holds a receive address and a refund address, and this
// endpoint must not become a record that links them. The SDK still checks Relay's answer itself.
//
//   POST /api/relay-quote  (body: Relay's quote request)
//
// Needs RELAY_API_KEY (the same key /api/bridges reads) for v3. Without it, it uses the old keyless v1 quote.
//
// Abuse (SECURITY-REVIEW.md S-1): with the key set, anyone calling this could use up Cloak's Relay allowance. So it
// answers only the site itself (a browser's POST always carries Origin, and it must be this site's own host), and at
// most RATE_MAX quotes a minute per visitor on each running instance. Scripts can fake Origin and instances are many,
// so the firm limit is Vercel's firewall: a rate-limit rule on /api/relay-quote (the token security review, kept privately).
import { MAINNET } from "./_net.js";

export const config = { maxDuration: 15 };

const FIELDS = ["user", "recipient", "originChainId", "destinationChainId", "originCurrency", "destinationCurrency", "amount", "tradeType", "useDepositAddress", "refundTo"];
const REFERRER = "oncloak.xyz";
const RATE_MAX = 30;
const RATE_WINDOW_MS = 60_000;
/** Recent quote times per visitor (IP), on this instance only. */
const seen = new Map();

/** This site's own pages: the request's own host, or one of Cloak's domains. */
function fromSite(req) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  let host;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const own = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
  return host === own || host === "oncloak.xyz" || host.endsWith(".oncloak.xyz");
}

/** Whether this visitor has asked for more than RATE_MAX quotes in the last minute (and counts this one). */
function tooMany(req, now = Date.now()) {
  const ip = (req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  const recent = (seen.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  seen.set(ip, recent);
  if (seen.size > 10_000) for (const [k, v] of seen) if (now - v[v.length - 1] >= RATE_WINDOW_MS) seen.delete(k);
  return recent.length > RATE_MAX;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Whether quotes here carry Cloak's key, so the bridge can offer chains that need one (Solana). Says nothing else. */
export async function GET() {
  const key = (typeof process !== "undefined" ? process.env.RELAY_API_KEY : "")?.trim();
  return new Response(JSON.stringify({ keyed: !!key }), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } });
}

export async function POST(req) {
  const key = (typeof process !== "undefined" ? process.env.RELAY_API_KEY : "")?.trim();
  if (!fromSite(req)) return json({ message: "Quotes are for Cloak's bridge page." }, 403);
  if (tooMany(req)) return json({ message: "Too many quotes. Wait a minute and try again." }, 429);
  const text = await req.text();
  if (text.length > 4096) return json({ message: "Request too large." }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ message: "Not a quote request." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ message: "Not a quote request." }, 400);
  const out = {};
  for (const k of FIELDS) if (body[k] !== undefined) out[k] = body[k];
  // Cloak's bridge only ever brings money onto Elysium mainnet
  if (Number(out.destinationChainId) !== MAINNET) return json({ message: "This bridge only delivers to Elysium." }, 400);
  if (typeof out.amount !== "string" || !/^[0-9]{1,78}$/.test(out.amount)) return json({ message: "Enter an amount." }, 400);
  if (out.tradeType !== "EXACT_INPUT") return json({ message: "Not a quote request." }, 400);
  // the referrer needs a key (Relay answers 401 to a keyless quote that carries one), so it rides only with v3
  if (key) out.referrer = REFERRER;
  let res;
  try {
    // until RELAY_API_KEY is set, the old keyless quote (it works until Relay retires it on Feb 23, 2027; the SDK reads
    // both answers), so turning this on never breaks the bridge
    const url = key ? "https://api.relay.link/quote/v3" : "https://api.relay.link/quote";
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-api-key": key } : {}) }, body: JSON.stringify(out), signal: AbortSignal.timeout(12_000) });
  } catch {
    return json({ message: "Couldn't reach the bridge. Try again." }, 502);
  }
  const answer = await res.text();
  return new Response(answer, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
