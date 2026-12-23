/**
 * Paying a Gloam name (@duke) or a short Gloam address (gloamr3.…) privately, from Elysium (docs/specs/NAMES.md).
 *
 * Names: one registry on Robinhood Chain mainnet points a name at the P-256 key inside a Gloam address, and
 * GloamNamesPQ adds the ML-KEM-768 half, so the name pays a post-quantum (gloamr2) address on every chain Gloam runs,
 * Elysium included. Reading is free, from Robinhood Chain's public RPC. Cloak pays only post-quantum addresses, so a
 * name without its ML-KEM half is refused (Bob, Dec 11).
 *
 * Short addresses: a gloamr2 address's keys written once on Base mainnet, read back and checked by the payer
 * (Gloam SDK resolveReceiveTag).
 *
 * Nothing here moves money. Call resolvePayee before proving, and show the payer what it resolved to.
 */
import * as gloam from "@gloamtrade/sdk";
import { createPublicClient, http, parseAbi, toBytes, toHex, zeroAddress, type Address, type Hex } from "viem";

/** GloamNames, the registry itself, on Robinhood Chain mainnet. */
export const GLOAM_NAMES: Address = "0x62c435CE6886fa91e3b0e91500c6dC9219723457";
/** GloamNamesPQ on Robinhood Chain mainnet (reads the registry at 0x62c4…3457; live since Dec 11). */
export const GLOAM_NAMES_PQ: Address = "0xEF8103d6563e0C292655c1a8a3624b3a6171cD4a";
export const GLOAM_NAMES_CHAIN_ID = 4663;
export const GLOAM_NAMES_RPCS = ["https://rpc.mainnet.chain.robinhood.com"];
/** After expiry a name still pays its holder for 30 days (renewal only), then reads as unheld. */
export const GLOAM_NAME_GRACE_SECONDS = 30 * 24 * 60 * 60;

const PQ_ABI = parseAbi(["function resolve(string name) view returns (address holder, bytes32 keyX, bytes32 keyY, uint64 expires, bytes mlkemKey)"]);

/** Reads a contract (a viem PublicClient on Robinhood Chain does). */
export interface NamesReader {
  readContract(args: { address: Address; abi: typeof PQ_ABI; functionName: "resolve"; args: [string] }): Promise<readonly [Address, Hex, Hex, bigint, Hex]>;
}

/** The name in `input` ("@duke", any case, spaces trimmed), or null when it isn't a well-formed Gloam name. */
export function gloamNameOf(input: string): string | null {
  const s = input.trim();
  if (!s.startsWith("@")) return null;
  const n = s.slice(1).toLowerCase();
  return /^[a-z0-9_]{3,20}$/.test(n) ? n : null;
}

const b64url = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** The gloamr2 address for a P-256 point and an ML-KEM-768 key (Gloam's layout: 0x04 | X | Y | ML-KEM key). */
export function pqTagFromKeys(keyX: Hex, keyY: Hex, mlkemKey: Hex): string {
  const x = toBytes(keyX, { size: 32 });
  const y = toBytes(keyY, { size: 32 });
  const k = toBytes(mlkemKey);
  if (k.length !== 1184) throw new Error("That name's post-quantum key isn't whole.");
  const body = new Uint8Array(65 + 1184);
  body[0] = 4;
  body.set(x, 1);
  body.set(y, 33);
  body.set(k, 65);
  return gloam.PQ_RECEIVE_TAG_PREFIX + b64url(body);
}

/** The public keys inside a gloamr2 address (with or without `cloak:`), as the names registry takes them. Null for
 *  anything that isn't a whole one. The opposite of pqTagFromKeys. */
export function namePartsOf(address: string): { tag: string; keyX: Hex; keyY: Hex; mlkem: Hex } | null {
  const tag = address.trim().replace(/^cloak:/, "");
  if (!gloam.isPostQuantumReceiveTag(tag)) return null;
  const b = Uint8Array.from(atob(tag.slice(gloam.PQ_RECEIVE_TAG_PREFIX.length).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  if (b.length !== 65 + 1184 || b[0] !== 4) return null;
  return { tag, keyX: toHex(b.slice(1, 33)), keyY: toHex(b.slice(33, 65)), mlkem: toHex(b.slice(65)) };
}

/** Whether anyone can take `name` now. One that Gloam has set aside counts as taken. */
export async function gloamNameFree(name: string, opts: { rpcUrls?: string[] } = {}): Promise<{ name: string; free: boolean }> {
  const n = gloamNameOf(name.startsWith("@") ? name : `@${name}`);
  if (!n) throw new Error("A name is 3 to 20 letters, digits or underscores.");
  const abi = parseAbi(["function available(string name, address account) view returns (bool)"]);
  let last: unknown;
  for (const url of opts.rpcUrls ?? GLOAM_NAMES_RPCS) {
    try {
      const free = await createPublicClient({ transport: http(url) }).readContract({ address: GLOAM_NAMES, abi, functionName: "available", args: [n, "0x000000000000000000000000000000000000dEaD"] });
      return { name: n, free };
    } catch (e) {
      last = e;
    }
  }
  throw new Error("Couldn't check that name just now. Try again in a moment.", { cause: last });
}

/** An order for a name, as Cloak's relay quoted it. Keep the whole of it until the name is yours: it finishes the
 *  purchase, or brings the money back, however often it's sent. It holds no secret. */
export interface NameOrder {
  order: { name: string; years: number; address: string; holder: Address; refundTo: Address; price: string; until: number };
  seal: Hex;
  payTo: Address;
}
export type NameClaim = { done: true; name: string; tx?: Hex } | { done: false; waiting: true; paid: string; price: string } | { done: false; refunded: true; amount: string; reason: string };

async function askRelay<T>(relayUrl: string, path: string, body: unknown, fetchImpl: typeof fetch): Promise<T> {
  const r = await fetchImpl(`${relayUrl.replace(/\/+$/, "")}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw Object.assign(new Error(j.error ?? "Names can't be bought right now."), { status: r.status });
  return j;
}

/** A price in HYPE for a name, and the one-time address to pay it to from the private balance. The quote is checked
 *  against what was asked before it's returned, so a relay can't sell another name or keys that aren't the buyer's. */
export async function quoteName(relayUrl: string, ask: { name: string; years: number; address: string; holder: Address; refundTo: Address }, fetchImpl: typeof fetch = fetch): Promise<NameOrder> {
  const tag = ask.address.replace(/^cloak:/, "");
  const q = await askRelay<NameOrder>(relayUrl, "/names/quote", { ...ask, address: tag }, fetchImpl);
  const o = q.order;
  const low = (x: string) => String(x).toLowerCase();
  if (o?.name !== gloamNameOf(`@${ask.name.replace(/^@/, "")}`) || o.years !== ask.years || o.address !== tag || low(o.holder) !== low(ask.holder) || low(o.refundTo) !== low(ask.refundTo) || !/^0x[0-9a-fA-F]{40}$/.test(q.payTo) || !/^\d+$/.test(o.price)) {
    throw new Error("The relay's quote doesn't match what you asked for.");
  }
  return q;
}
/** Finish a paid order: the name bought and handed over, or the money sent back. Safe to call again at any time. */
export const claimName = (relayUrl: string, q: NameOrder, fetchImpl: typeof fetch = fetch): Promise<NameClaim> => askRelay(relayUrl, "/names/claim", { order: q.order, seal: q.seal }, fetchImpl);

export interface ResolvedName {
  name: string;
  /** the gloamr2 address it pays now */
  tag: string;
  holder: Address;
  expires: Date;
  /** expired, inside the 30 days' grace: still pays, but warn */
  grace: boolean;
}

/** What `@name` pays now. Throws a plain message when nobody holds it or it has no post-quantum address. */
export async function resolveGloamName(name: string, opts: { client?: NamesReader; rpcUrls?: string[] } = {}): Promise<ResolvedName> {
  const n = gloamNameOf(name.startsWith("@") ? name : `@${name}`);
  if (!n) throw new Error("A Gloam name is @ then 3 to 20 letters, digits or underscores.");
  const urls = opts.rpcUrls ?? GLOAM_NAMES_RPCS;
  let last: unknown;
  for (const url of opts.client ? [null] : urls) {
    const client = (opts.client ?? createPublicClient({ transport: http(url!) })) as NamesReader;
    try {
      const [holder, keyX, keyY, expires, mlkem] = await client.readContract({ address: GLOAM_NAMES_PQ, abi: PQ_ABI, functionName: "resolve", args: [n] });
      if (holder === zeroAddress) throw Object.assign(new Error(`Nobody holds @${n}.`), { final: true });
      if (!mlkem || mlkem === "0x") throw Object.assign(new Error(`@${n} has no post-quantum address yet. Ask them for their full Gloam address.`), { final: true });
      const tag = pqTagFromKeys(keyX, keyY, mlkem);
      if (!gloam.isPostQuantumReceiveTag(tag)) throw Object.assign(new Error(`@${n} doesn't lead to a whole Gloam address.`), { final: true });
      const exp = new Date(Number(expires) * 1000);
      return { name: n, tag, holder, expires: exp, grace: exp.getTime() < Date.now() };
    } catch (e) {
      if ((e as { final?: boolean }).final) throw e;
      last = e;
    }
  }
  throw new Error(`Couldn't look up @${n} just now. Try again in a moment, or use the full address.`, { cause: last });
}

export type Payee =
  | { kind: "address"; tag: string }
  | { kind: "short"; tag: string; short: string }
  | ({ kind: "name" } & ResolvedName);

/**
 * The post-quantum address a private payment goes to, from what the payer typed: a gloamr2 address, a short one
 * (gloamr3.…, read from Base), or a Gloam name (@duke, read from Robinhood Chain). Throws a plain message for anything
 * else, a classic (gloamr1) address included, before anything is proved.
 */
export async function resolvePayee(input: string, opts: { names?: { client?: NamesReader; rpcUrls?: string[] }; short?: gloam.ResolveReceiveTagOptions } = {}): Promise<Payee> {
  const s = input.trim();
  if (s.startsWith("@")) return { kind: "name", ...(await resolveGloamName(s, opts.names)) };
  if (gloam.isShortReceiveTag(s)) {
    let tag: string;
    try {
      tag = await gloam.resolveReceiveTag(s, opts.short);
    } catch (e) {
      throw new Error(e instanceof gloam.ShortAddressError ? e.message : "Couldn't read this short address. Use the full address.", { cause: e });
    }
    if (!gloam.isPostQuantumReceiveTag(tag)) throw new Error("This short address doesn't lead to a post-quantum Gloam address.");
    return { kind: "short", tag, short: s };
  }
  if (gloam.isPostQuantumReceiveTag(s)) return { kind: "address", tag: s };
  if (gloam.isReceiveTag(s)) throw new Error("That's a classic Gloam address (gloamr1). Cloak pays post-quantum ones only. Ask for their gloamr2 address, a short one, or their @name.");
  throw new Error("Enter a Gloam address (gloamr2 or a short gloamr3) or a Gloam @name.");
}

/**
 * What writes this address's keys on Base so its short form pays: one call, from any wallet, holding no funds. `part`
 * has code once it's written. Null unless `tag` is a whole gloamr2 address (with or without `cloak:`).
 */
export function shortAddressWrite(tag: string): { chainId: number; to: Address; data: Hex; part: Address; short: string } | null {
  const t = tag.trim().replace(/^cloak:/, "");
  return gloam.isPostQuantumReceiveTag(t) ? gloam.shortReceiveTagStageCall(t) : null;
}

/**
 * This account's own short address, ready to be paid: as it is when its keys are already on Base, else after asking a
 * Cloak relay to write them (seconds, once per account). Base is read again before it's returned, so the relay's word
 * is never taken for it. Null when it can't be made payable now: share the full address then, it pays the same account.
 *
 * Call it when the person asks for their address, not when they deposit: the write is public, and one that always came
 * right after a deposit would tie the address to the wallet that made it.
 */
export async function ensureShortAddress(tag: string, opts: { relayUrl?: string; short?: gloam.ResolveReceiveTagOptions; fetchImpl?: typeof fetch; waitMs?: number } = {}): Promise<string | null> {
  const t = tag.trim().replace(/^cloak:/, "");
  const w = shortAddressWrite(t);
  if (!w) return null;
  const written = () => gloam.shortReceiveTagWritten(w.short, { ...opts.short, tag: t });
  if (await written()) return w.short;
  if (!opts.relayUrl) return null;
  try {
    const r = await (opts.fetchImpl ?? fetch)(`${opts.relayUrl.replace(/\/+$/, "")}/short-address`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: t }),
      signal: AbortSignal.timeout(75_000),
    });
    if (!r.ok) return null;
  } catch {
    return null;
  }
  // the Base node read here can be a block or two behind the relay's
  for (let i = 0; i < 6; i++) {
    if (await written()) return w.short;
    await new Promise((x) => setTimeout(x, opts.waitMs ?? 1_500));
  }
  return null;
}

/** The short form of this post-quantum address (36 characters), and whether its keys are written so it pays now. */
export async function shortAddressOf(tag: string, opts: gloam.ResolveReceiveTagOptions = {}): Promise<{ short: string; written: boolean } | null> {
  const short = gloam.shortReceiveTag(tag);
  if (!short) return null;
  return { short, written: await gloam.shortReceiveTagWritten(short, { ...opts, tag }) };
}
