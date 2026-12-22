// Comments on governance proposals (src/pages/Govern.tsx, Bob's decision Dec 9): kept off chain, signed with a key
// made from the commenter's private account (GloamPrivate.commentKey), so a comment carries a steady name but never
// the wallet. Nothing else about the commenter is kept: no IP, no wallet, no session.
//
//   GET  /api/comments?chain=99801&governor=0x..&id=4    → { on, comments: [{ author, text, at, sig }] }, newest first
//   POST /api/comments  { chain, governor, id, text, at, sig }
//
// Storage is a Redis store through its REST API, as Vercel's Upstash integration sets it up: KV_REST_API_URL and
// KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN). Without them, GET says { on: false } and
// POST refuses, and the page says comments aren't on yet.
//
// Checks: the signature must be over exactly the message commentMessage() in the SDK builds (keep them in step), the
// governor must be the one this network's deployment names, the text 1 to 500 characters, the time within 10 minutes
// of now, at most 10 comments an hour per author, and the same signature only once.
import { createHash } from "node:crypto";
import { getAddress, isAddress, recoverMessageAddress } from "viem";

export const config = { maxDuration: 10 };

const MAX = 500;
const PER_HOUR = 10;
const SHOWN = 200;
// governors comments may be left on, per chain (testnet: today's post-quantum governor and the one before it). An empty
// list takes no comments at all: mainnet's is set in Vercel (GOVERNORS_99901) once its governor is deployed (final sweep)
const GOVERNORS = {
  99801: (process.env.GOVERNORS_99801 ?? "0xf80e89f6b626b2f29e84e60172c0d1b8e5b6f1d3,0x10e8fa8459ccd4eafc0f935b02d9a9d5d2ac31bd,0xde689841e8f3b17e4a3d08ae8f944a6b1f5ce663").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean),
  99901: (process.env.GOVERNORS_99901 ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean),
};

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const on = !!(URL_ && TOKEN);

const json = (body, status = 200, cache = "no-store") => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": cache } });

/** One or more Redis commands through the REST pipeline. */
async function redis(cmds) {
  const res = await fetch(`${URL_}/pipeline`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(cmds) });
  if (!res.ok) throw new Error(`store ${res.status}`);
  const out = await res.json();
  for (const r of out) if (r.error) throw new Error(r.error);
  return out.map((r) => r.result);
}

function where(chain, governor, id) {
  const c = Number(chain);
  if (!(c in GOVERNORS)) return null;
  if (typeof governor !== "string" || !isAddress(governor)) return null;
  const g = governor.toLowerCase();
  if (!GOVERNORS[c].includes(g)) return null;
  if (!/^\d{1,9}$/.test(String(id))) return null;
  return { chain: c, governor: g, id: String(id), key: `c:${c}:${g}:${id}` };
}

/** The message the SDK's commentMessage() builds. */
const message = (w, at, text) => `Cloak comment v1\nchain ${w.chain}\ngovernor ${w.governor}\nproposal ${w.id}\nat ${at}\n\n${text}`;

export async function GET(req) {
  const u = new URL(req.url);
  const w = where(u.searchParams.get("chain"), u.searchParams.get("governor"), u.searchParams.get("id"));
  if (!w) return json({ error: "bad proposal" }, 400);
  if (!on) return json({ on: false, comments: [] }, 200, "public, max-age=60");
  try {
    const [list] = await redis([["LRANGE", w.key, "0", String(SHOWN - 1)]]);
    const comments = (list ?? []).map((s) => {
      try {
        return JSON.parse(s);
      } catch {
        return null;
      }
    }).filter(Boolean);
    return json({ on: true, comments }, 200, "public, max-age=5");
  } catch {
    return json({ error: "Comments can't be read right now" }, 502);
  }
}

export async function POST(req) {
  if (!on) return json({ error: "Comments aren't on yet" }, 503);
  let b;
  try {
    b = await req.json();
  } catch {
    return json({ error: "bad request" }, 400);
  }
  const w = where(b?.chain, b?.governor, b?.id);
  if (!w) return json({ error: "bad proposal" }, 400);
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text || text.length > MAX) return json({ error: `A comment is 1 to ${MAX} characters` }, 400);
  const at = Number(b.at);
  if (!Number.isInteger(at) || Math.abs(at - Date.now() / 1000) > 600) return json({ error: "The comment's time is off. Check your clock and try again" }, 400);
  if (typeof b.sig !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.sig)) return json({ error: "bad signature" }, 400);
  let author;
  try {
    author = getAddress(await recoverMessageAddress({ message: message(w, at, text), signature: b.sig })).toLowerCase();
  } catch {
    return json({ error: "bad signature" }, 400);
  }
  try {
    const rate = `r:${author}`;
    // what was said, not the signature's bytes: every signature has a second valid form (its high-s twin)
    const seen = `s:${author}:${at}:${createHash("sha256").update(text).digest("hex")}`;
    const [count, , fresh] = await redis([["INCR", rate], ["EXPIRE", rate, "3600", "NX"], ["SET", seen, "1", "NX", "EX", "86400"]]);
    if (Number(count) > PER_HOUR) return json({ error: "That's 10 comments this hour. Try again later" }, 429);
    if (fresh !== "OK") return json({ error: "This comment was already posted" }, 409);
    const c = { author, text, at, sig: b.sig };
    await redis([["LPUSH", w.key, JSON.stringify(c)], ["LTRIM", w.key, "0", "999"]]);
    return json({ ok: true, comment: c }, 201);
  } catch {
    return json({ error: "Comments can't be saved right now" }, 502);
  }
}
