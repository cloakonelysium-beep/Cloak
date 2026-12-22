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
import { createPublicClient, http, parseAbi, toBytes, zeroAddress, type Address, type Hex } from "viem";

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
