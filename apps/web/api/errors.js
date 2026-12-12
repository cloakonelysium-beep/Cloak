// Crash reports from the site (src/report.ts): each one becomes a single line in this project's Vercel logs, so crashes
// can be counted and read there (Vercel → the project → Logs, search "cloak-crash"). Nothing is stored and nothing is
// sent anywhere else. A report holds the error text, the page path, the browser, the chain and whether it was online.
// No IP, no wallet: addresses and long hex are cut here too, in case the page missed one.
//
//   POST /api/errors  { message, stack?, where?, path?, chain?, ua?, online? }  → 204

export const config = { maxDuration: 5 };

const MAX_BODY = 8_000;
const redact = (v, n) => String(v ?? "").replace(/0x[0-9a-fA-F]{40,}/g, "0x…").replace(/gloamr\d\.[A-Za-z0-9_-]+/g, "gloamr…").replace(/gloam1\.[\w-]+/g, "gloam1…").replace(/#[cv][0-9A-Za-z_-]{20,}/g, "#…").replace(/\d{20,}/g, "…").replace(/[\r\n\t]+/g, " ").slice(0, n);

export async function POST(req) {
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return new Response(null, { status: 413 });
    const r = JSON.parse(text);
    if (!r || typeof r.message !== "string" || !r.message) return new Response(null, { status: 400 });
    console.error(
      "cloak-crash " +
        JSON.stringify({
          message: redact(r.message, 500),
          where: redact(r.where, 20),
          path: redact(r.path, 120).split(/[?#]/)[0],
          chain: Number(r.chain) || undefined,
          online: r.online === false ? false : undefined,
          ua: redact(r.ua, 200),
          stack: redact(r.stack, 1500),
        }),
    );
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 400 });
  }
}
