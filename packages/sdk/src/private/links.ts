/**
 * Payment links: money and requests that travel as a URL.
 *
 *   claim link    https://oncloak.xyz/claim#k=<secret>&b=<block>&t=HYPE&m=Happy+birthday
 *                 The link holds a whole throwaway private account. The sender funds it with a private send, and
 *                 whoever opens the link moves that money into their own private balance, or out to any wallet. The
 *                 relayer submits the claim and takes its fee from the link, so the claimer needs no gas and no
 *                 Cloak account. Until someone claims it, the sender can take it back the same way.
 *                 With a passcode (`p=1`), the account's seed also needs the code, sent another way or posed as a
 *                 riddle (`q=`): a link posted in public that only the right person can open.
 *                 Split into shares (`n=`), it is a red envelope: several equal notes, and each person who opens the
 *                 link claims one, first come first served.
 *
 *   request link  https://oncloak.xyz/pay#to=cloak:…&amount=25&token=USDC&note=Invoice+42&name=Robin
 *                 Asks someone to pay you. `to` is a cloak: address (a private payment) or a 0x address (paid from
 *                 the payer's private balance, so the payer's wallet never shows). Leave out the amount for a tip
 *                 jar. Nothing about a request is on chain.
 *
 * Everything sits in the URL fragment (after #), which browsers never send to a server or put in a referrer, so a
 * link stays between the people who share it.
 */
import { isReceiveTag, isShortReceiveTag } from "@gloamtrade/sdk";
import { randomBytes } from "@noble/hashes/utils";
import { concat, formatUnits, isAddress, keccak256, toBytes, toHex, type Hex } from "viem";

export const LINK_ORIGIN = "https://oncloak.xyz";
export const LINK_MESSAGE_MAX = 140;
export const LINK_NAME_MAX = 40;
export const LINK_HINT_MAX = 120;
/** Most shares one link can be split into. Each share is its own private send, so more means a longer wait to make it. */
export const LINK_SHARES_MAX = 20;
/**
 * Tokens a link can carry: the big four in Gloam's vault. CLOAK is $CLOAK (test $CLOAK on testnet), wherever a vault
 * lists it. The order is the v2 format's token index: new tokens are only ever appended.
 */
export const LINK_TOKENS = ["HYPE", "USDC", "CLOAK", "KNTQ"] as const;
export type LinkToken = (typeof LINK_TOKENS)[number];
export const LINK_TOKEN_DECIMALS: Record<LinkToken, number> = { HYPE: 18, USDC: 6, CLOAK: 18, KNTQ: 18 };

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(t + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

/** Unicode-safe trim to `max` characters, with control characters removed. */
export function cleanLinkText(s: string | null | undefined, max: number): string {
  // eslint-disable-next-line no-control-regex
  return Array.from((s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, max).join("");
}

/** A passcode as both sides type it: case, outer spaces and repeated spaces don't matter. */
export const normalizePasscode = (code: string) => code.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

/** A fresh link secret (32 random bytes). */
export const newLinkSecret = (): Uint8Array => randomBytes(32);

/** Thrown when a link's check says the passcode is wrong. */
export class WrongPasscodeError extends Error {
  constructor(riddle: boolean) {
    super(riddle ? "That's not the answer. Check the spelling and try again." : "That's not the passcode. Check it with the sender and try again.");
    this.name = "WrongPasscodeError";
  }
}

/** Ways a phone may have typed the same code: curly quotes and long dashes from autocorrect, a trailing full stop. */
/** @internal The spellings a passcode is tried in (case, spacing, punctuation), shared by both link kinds. */
export function passcodeVariants(code: string): string[] {
  const base = normalizePasscode(code);
  const straight = base.replace(/[\u2018\u2019\u201b\u2032]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"').replace(/[\u2013\u2014\u2212]/g, "-");
  return [...new Set([base, straight, straight.replace(/[.!?]+$/, "")])].filter(Boolean);
}

export interface ClaimLink {
  secret: Uint8Array;
  /** Block the link was funded in. Shown to the claimer; scanning still starts at the vaults' first block, because
   *  a note's Merkle proof needs every leaf before it. */
  block: bigint;
  /** What the sender put in (a display hint; the claim page reads the real balance). */
  token?: LinkToken;
  amount?: string;
  /** A message from the sender. */
  message?: string;
  /** The sender's name, as they chose to give it. */
  from?: string;
  /** Needs a passcode. */
  locked?: boolean;
  /** A hint or riddle whose answer is the passcode. */
  hint?: string;
  /** Split into this many equal shares: each person who opens the link claims one (a red envelope). */
  shares?: number;
  /** A short check of the account a passcode opens, so a wrong passcode is caught on the device, before any
   *  network call. It tells a guesser nothing a copy of the link didn't already: each guess still costs a full scrypt. */
  check?: string;
  /**
   * 2 for a v2 link (docs/specs/PAYMENT-LINKS-V2.md): `secret` is then a 16-byte seed from which every share's note
   * secret is worked out, and `each` is each share's amount in the token's smallest unit, so opening the link is one
   * read of the vault (isSpent per share) instead of a search. Absent for a v1 link (a throwaway account's secret).
   */
  version?: 2;
  each?: bigint;
}

/** The fields of a claim link as query parameters (the secret in hex). */
function claimParams(l: ClaimLink): URLSearchParams {
  const p = new URLSearchParams();
  p.set("k", toHex(l.secret).slice(2));
  p.set("b", l.block.toString());
  if (l.token) p.set("t", l.token);
  if (l.amount) p.set("a", l.amount);
  const m = cleanLinkText(l.message, LINK_MESSAGE_MAX);
  if (m) p.set("m", m);
  const f = cleanLinkText(l.from, LINK_NAME_MAX);
  if (f) p.set("f", f);
  if (l.locked) p.set("p", "1");
  const q = cleanLinkText(l.hint, LINK_HINT_MAX);
  if (l.locked && q) p.set("q", q);
  if (l.shares && l.shares > 1) p.set("n", String(Math.min(Math.floor(l.shares), LINK_SHARES_MAX)));
  if (l.check && /^[0-9a-f]{8}$/.test(l.check)) p.set("c", l.check);
  return p;
}

/**
 * A claim link: https://oncloak.xyz/claim#c<letters and digits>. Everything after the # is one run of letters
 * and digits (base 62), because chat apps end a link at characters like "-", "_", "." or "%" (WhatsApp and Telegram
 * both cut links that way) and a cut link loses the money's key.
 */
export function buildClaimLink(l: ClaimLink, origin = LINK_ORIGIN): string {
  return `${origin.replace(/\/+$/, "")}/claim#c${toBase62(new TextEncoder().encode(claimParams(l).toString()))}`;
}

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function toBase62(bytes: Uint8Array): string {
  // a leading 1 byte keeps leading zero bytes; the payload is a few hundred bytes, so plain bigint math is fine
  let n = BigInt(toHex(concat([new Uint8Array([1]), bytes])));
  let out = "";
  while (n > 0n) {
    out = B62[Number(n % 62n)] + out;
    n /= 62n;
  }
  return out;
}
function fromBase62(s: string): Uint8Array {
  let n = 0n;
  for (const ch of s) {
    const v = B62.indexOf(ch);
    if (v < 0) throw new Error("bad link");
    n = n * 62n + BigInt(v);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const b = toBytes(`0x${hex}`);
  if (b[0] !== 1) throw new Error("bad link");
  return b.slice(1);
}

// ── v2: a link that names its notes ─────────────────────────────────────

/** Bytes of a v2 link's seed: 128 bits, the whole security of the link (Gloam's links use the same). */
export const LINK_V2_SEED_BYTES = 16;
const V2 = 2;
const F_LOCKED = 1, F_MESSAGE = 2, F_FROM = 4, F_HINT = 8, F_CHECK = 16;

/** A fresh v2 link seed. */
export const newLinkSeed = (): Uint8Array => randomBytes(LINK_V2_SEED_BYTES);

function varint(n: bigint): number[] {
  if (n < 0n) throw new Error("bad number");
  const out: number[] = [];
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) b |= 0x80;
    out.push(b);
  } while (n > 0n);
  return out;
}

/**
 * A v2 claim link: https://oncloak.xyz/claim#v<letters and digits>. A small binary record (version, flags, seed, token,
 * shares, each share's amount, funding block, optional passcode check and texts, a 2-byte checksum), base 62 so chat apps
 * never cut it.
 */
export function buildClaimLinkV2(l: ClaimLink & { each: bigint; token: LinkToken }, origin = LINK_ORIGIN): string {
  if (l.secret.length !== LINK_V2_SEED_BYTES) throw new Error("a v2 link carries a 16-byte seed");
  const shares = Math.min(Math.max(Math.floor(l.shares ?? 1), 1), LINK_SHARES_MAX);
  const text = (t: string) => {
    const b = new TextEncoder().encode(t);
    return [...varint(BigInt(b.length)), ...b];
  };
  const m = cleanLinkText(l.message, LINK_MESSAGE_MAX);
  const f = cleanLinkText(l.from, LINK_NAME_MAX);
  const q = l.locked ? cleanLinkText(l.hint, LINK_HINT_MAX) : "";
  const check = l.locked && l.check && /^[0-9a-f]{8}$/.test(l.check) ? l.check : "";
  const flags = (l.locked ? F_LOCKED : 0) | (m ? F_MESSAGE : 0) | (f ? F_FROM : 0) | (q ? F_HINT : 0) | (check ? F_CHECK : 0);
  const body = [
    V2,
    flags,
    ...l.secret,
    LINK_TOKENS.indexOf(l.token),
    shares,
    ...varint(l.each),
    ...varint(l.block),
    ...(check ? toBytes(`0x${check}`) : []),
    ...(m ? text(m) : []),
    ...(f ? text(f) : []),
    ...(q ? text(q) : []),
  ];
  const sum = toBytes(keccak256(new Uint8Array(body))).slice(0, 2);
  return `${origin.replace(/\/+$/, "")}/claim#v${toBase62(new Uint8Array([...body, ...sum]))}`;
}

function parseClaimLinkV2(code: string): ClaimLink {
  let b: Uint8Array;
  try {
    b = fromBase62(code);
  } catch {
    throw new Error("This claim link is cut short or damaged. Ask the sender to copy the whole link again.");
  }
  const damaged = () => new Error("This claim link is cut short or damaged. Ask the sender to copy the whole link again.");
  if (b.length < 2 + LINK_V2_SEED_BYTES + 5) throw damaged();
  const body = b.slice(0, -2);
  const sum = toBytes(keccak256(body)).slice(0, 2);
  if (sum[0] !== b[b.length - 2] || sum[1] !== b[b.length - 1]) throw damaged();
  let i = 0;
  const byte = () => {
    if (i >= body.length) throw damaged();
    return body[i++];
  };
  const num = () => {
    let n = 0n;
    for (let shift = 0n; ; shift += 7n) {
      if (shift > 140n) throw damaged();
      const v = byte();
      n |= BigInt(v & 0x7f) << shift;
      if (!(v & 0x80)) return n;
    }
  };
  const text = () => {
    const len = Number(num());
    if (i + len > body.length) throw damaged();
    const t = new TextDecoder("utf-8", { fatal: false }).decode(body.slice(i, i + len));
    i += len;
    return t;
  };
  if (byte() !== V2) throw new Error("This claim link is from a newer version of Cloak. Open it on oncloak.xyz.");
  const flags = byte();
  const seed = body.slice(i, i + LINK_V2_SEED_BYTES);
  i += LINK_V2_SEED_BYTES;
  const token = LINK_TOKENS[byte()];
  if (!token) throw damaged();
  const shares = byte();
  if (!(shares >= 1 && shares <= LINK_SHARES_MAX)) throw damaged();
  const each = num();
  if (each <= 0n) throw damaged();
  const block = num();
  let check: string | undefined;
  if (flags & F_CHECK) {
    if (i + 4 > body.length) throw damaged();
    check = toHex(body.slice(i, i + 4)).slice(2);
    i += 4;
  }
  const message = flags & F_MESSAGE ? cleanLinkText(text(), LINK_MESSAGE_MAX) || undefined : undefined;
  const from = flags & F_FROM ? cleanLinkText(text(), LINK_NAME_MAX) || undefined : undefined;
  const hint = flags & F_HINT ? cleanLinkText(text(), LINK_HINT_MAX) || undefined : undefined;
  if (i !== body.length) throw damaged();
  return {
    version: 2,
    secret: seed,
    block,
    token,
    each,
    amount: formatUnits(each, LINK_TOKEN_DECIMALS[token]),
    message,
    from,
    locked: !!(flags & F_LOCKED),
    hint,
    shares: shares > 1 ? shares : undefined,
    check,
  };
}

/** Reads a claim link, v1 or v2 (the whole URL or just its fragment). Throws on anything that isn't one. */
export function parseClaimLink(link: string): ClaimLink {
  let frag = (link.includes("#") ? link.slice(link.indexOf("#") + 1) : link).trim();
  if (/^v[0-9A-Za-z]+$/.test(frag)) return parseClaimLinkV2(frag.slice(1));
  if (/^c[0-9A-Za-z]+$/.test(frag)) {
    try {
      frag = new TextDecoder("utf-8", { fatal: true }).decode(fromBase62(frag.slice(1)));
    } catch {
      throw new Error("This claim link is cut short or damaged. Ask the sender to copy the whole link again.");
    }
  }
  const p = new URLSearchParams(frag);
  const k = p.get("k");
  if (!k) throw new Error("This isn't a Cloak claim link.");
  let secret: Uint8Array;
  try {
    secret = /^[0-9a-fA-F]{64}$/.test(k) ? toBytes(`0x${k}`) : unb64url(k);
  } catch {
    throw new Error("This claim link is damaged. Ask the sender to copy it again.");
  }
  if (secret.length !== 32) throw new Error("This claim link is cut short. Ask the sender to copy the whole link again.");
  const b = p.get("b") ?? "0";
  const t = p.get("t");
  const a = p.get("a");
  return {
    secret,
    block: /^\d{1,12}$/.test(b) ? BigInt(b) : 0n,
    token: (LINK_TOKENS as readonly string[]).includes(t ?? "") ? (t as LinkToken) : undefined,
    amount: a && /^\d{1,15}(\.\d{1,18})?$/.test(a) ? a : undefined,
    message: cleanLinkText(p.get("m"), LINK_MESSAGE_MAX) || undefined,
    from: cleanLinkText(p.get("f"), LINK_NAME_MAX) || undefined,
    locked: p.get("p") === "1",
    hint: cleanLinkText(p.get("q"), LINK_HINT_MAX) || undefined,
    shares: /^\d{1,2}$/.test(p.get("n") ?? "") && Number(p.get("n")) > 1 ? Math.min(Number(p.get("n")), LINK_SHARES_MAX) : undefined,
    check: /^[0-9a-f]{8}$/.test(p.get("c") ?? "") ? (p.get("c") as string) : undefined,
  };
}

export interface PaymentRequest {
  /** A cloak: address (paid privately) or a 0x address (paid from the payer's private balance). */
  to: string;
  token: LinkToken;
  /** Whole units as a decimal ("25", "0.5"); leave out to let the payer choose. */
  amount?: string;
  /** What it's for: an invoice number, an order. Only the payer sees it. */
  note?: string;
  /** Who is asking. */
  name?: string;
}

/**
 * An amount as a person typed it, with a dot for decimals. Phones in comma-decimal regions offer only a comma, so one
 * comma with no dot is read as the decimal point ("0,5" is 0.5) unless it could be a thousands separator ("1,000"),
 * which is refused rather than guessed. Any other comma is refused. Commas were once deleted, so "0,5" became 5
 * (review S-15).
 */
export function typedDecimal(input: string): string {
  const s = input.trim().replace(/[\s\u00a0\u202f']/g, "");
  if (!s.includes(",")) return s;
  const parts = s.split(",");
  if (parts.length === 2 && !s.includes(".")) {
    const [i, f] = parts;
    // "1,000" or "12,500" reads as thousands in some places and decimals in others: ask instead of guessing
    if (f.length === 3 && /[1-9]/.test(i)) throw new Error(`Did you mean ${i}.${f} or ${i}${f}? Use a dot for decimals, like 0.5, and no thousands commas.`);
    return `${i}.${f}`;
  }
  throw new Error("Use a dot for decimals, like 0.5, and no thousands commas.");
}

/** Checks an amount and returns it as a plain decimal, or throws a plain-language error. Empty means "payer chooses". */
export function normalizeLinkAmount(input: string, decimals: number): string {
  const s = typedDecimal(input);
  if (!s) return "";
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) throw new Error("Use numbers and one dot for the amount, like 25 or 0.5.");
  const [i = "", f = ""] = s.split(".");
  if (f.length > decimals) throw new Error(`Use at most ${decimals} decimal places.`);
  const int = i.replace(/^0+(?=\d)/, "") || "0";
  const frac = f.replace(/0+$/, "");
  if (int.length > 15) throw new Error("That amount is too large.");
  if (/^0*$/.test(int) && !frac) throw new Error("Use an amount above zero, or leave it empty.");
  return frac ? `${int}.${frac}` : int;
}

/**
 * True for a classic address (`gloamr1.`, with or without `cloak:`). Cloak shows and shares only `gloamr2.`, but
 * Gloam's app still hands out `gloamr1.` until it switches post-quantum addresses on (Dec 11). A payment to one still
 * arrives (accounts keep receiving on it), but its memo has classic sealing only, so apps say so before paying.
 */
export function isRetiredAddress(to: string): boolean {
  return /^(cloak:)?gloamr1\./.test(to.trim());
}

/** What apps show next to a classic address. Plain words, no colons, semicolons or dashes. */
export const RETIRED_ADDRESS_WARNING = "This address isn't post-quantum. The payment still arrives, but the note that tells them about it is sealed the classic way only. If they have an address starting gloamr2, use that instead.";

/** Throws unless `to` is a cloak: address, a short gloamr3. one or a 0x address. */
export function checkPayee(to: string): "cloak" | "wallet" {
  const t = to.trim();
  if (/^cloak:gloamr[12]\./.test(t)) {
    // Cloak v2 on Gloam: the cloak: form of a Gloam receive tag, classic (gloamr1.) or post-quantum (gloamr2.)
    if (!isReceiveTag(t.slice("cloak:".length))) throw new Error("not a cloak: address");
    return "cloak";
  }
  // the short form (36 characters): well formed here, and what it pays is read from Base before anything is proved
  if (/^(cloak:)?gloamr3\./.test(t)) {
    if (!isShortReceiveTag(t.replace(/^cloak:/, ""))) throw new Error("not a cloak: address");
    return "cloak";
  }
  // a Cloak v1 address (cloak:<keys>) can't receive on v2
  if (t.startsWith("cloak:")) throw new Error("That's a Cloak v1 address. Ask for their Cloak v2 address (it starts with cloak:gloamr2. or cloak:gloamr1.).");
  if (isAddress(t)) return "wallet";
  throw new Error("Pay to a cloak: address or a 0x wallet address.");
}

export function buildRequestLink(r: PaymentRequest, origin = LINK_ORIGIN): string {
  checkPayee(r.to);
  if (!(LINK_TOKENS as readonly string[]).includes(r.token)) throw new Error(`Requests take ${LINK_TOKENS.join(" or ")}.`);
  const p = new URLSearchParams();
  p.set("to", r.to.trim());
  if (r.amount) p.set("amount", normalizeLinkAmount(r.amount, LINK_TOKEN_DECIMALS[r.token]));
  p.set("token", r.token);
  const note = cleanLinkText(r.note, LINK_MESSAGE_MAX);
  if (note) p.set("note", note);
  const name = cleanLinkText(r.name, LINK_NAME_MAX);
  if (name) p.set("name", name);
  return `${origin.replace(/\/+$/, "")}/pay#${p.toString()}`;
}

/** Reads a request link (fragment first, then the query string, so hand-made `?to=…` links work too). */
export function parseRequestLink(link: string): PaymentRequest {
  const url = new URL(link, LINK_ORIGIN);
  const p = new URLSearchParams(url.search);
  const frag = url.hash.replace(/^#/, "");
  for (const [k, v] of new URLSearchParams(frag)) p.set(k, v);
  const to = (p.get("to") ?? "").trim();
  checkPayee(to);
  // an unknown token is refused, never read as HYPE: paying the right number in the wrong token is the worst outcome
  const asked = (p.get("token") ?? "HYPE").toUpperCase();
  if (!(LINK_TOKENS as readonly string[]).includes(asked)) throw new Error(`This request asks for ${asked.slice(0, 12)}, which this version can't pay. Update the app, or ask for ${LINK_TOKENS.join(" or ")}.`);
  const token = asked as LinkToken;
  const raw = p.get("amount") ?? "";
  // links are made by buildRequestLink, so the amount is always plain digits and a dot: anything else was damaged on
  // the way, and is said so rather than shown as "any amount" (review U-6)
  let amount: string | undefined;
  try {
    if (raw.includes(",")) throw new Error();
    amount = normalizeLinkAmount(raw, LINK_TOKEN_DECIMALS[token]) || undefined;
  } catch {
    throw new Error("This payment link's amount is damaged. Ask for a new link.");
  }
  return { to, token, amount, note: cleanLinkText(p.get("note"), LINK_MESSAGE_MAX) || undefined, name: cleanLinkText(p.get("name"), LINK_NAME_MAX) || undefined };
}

export type { Hex };
