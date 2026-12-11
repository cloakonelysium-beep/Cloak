import { GloamPrivate, LINK_TOKEN_DECIMALS, LINK_TOKENS, gloamLinkAddress, gloamLinkCheck, gloamLinkKeys, gloamRelaySubmitter, linkV2Keys, linkV2Notes, linkV2State, openGloamLinkKeys, openLinkV2, type ClaimLink, type LinkToken, type LinkV2Note, type LinkV2ShareState } from "@cloakely/sdk";
import { keccak256, concat, toBytes, formatUnits, parseAbi, toHex, zeroAddress, type Address, type Hex } from "viem";
import { ASSETS, BASELINE, GLOAM, RELAYER_URL, chain } from "./config";
import { cloakAsset, cloakAssetReady, cloakVault } from "./cloakAsset";
import { gloamPqProvers, gloamProvers } from "./gloam";

/** A link's account proves for the vaults it spends from: post-quantum on the baseline, Groth16 before it. */
const linkProvers = () => (BASELINE ? gloamPqProvers() : gloamProvers());
const pq = BASELINE ? { pq: true } : {};
import type { Priv } from "./state";
import { publicClient } from "./wallet";
import { Hint } from "./errors";

export const TOKEN_DECIMALS = LINK_TOKEN_DECIMALS;


/** A link token's place in this deployment's vaults: $CLOAK once a vault lists it, the others by their asset entry. */
function tokenAsset(t: LinkToken) {
  return t === "CLOAK" ? cloakAsset() : ASSETS.find((x) => x.symbol.toUpperCase() === t);
}
const missing = (t: LinkToken) => new Hint(t === "CLOAK" ? "$CLOAK isn't held privately on this deployment yet." : `${t} isn't available on this deployment.`);

/** The link tokens this deployment can carry right now: HYPE, and USDC, $CLOAK and KNTQ wherever a vault lists them. */
export async function linkTokens(): Promise<LinkToken[]> {
  await cloakAssetReady();
  return LINK_TOKENS.filter((t) => t === "HYPE" || !!tokenAsset(t));
}

/**
 * The private client of the account a claim link opens. No wallet: the relayer submits, so claiming needs no gas.
 * A locked link with a check throws WrongPasscodeError for a wrong code before anything touches the network.
 */
export async function openLinkAccount(link: ClaimLink, passcode?: string): Promise<Priv> {
  return gloamLinkAccount(await openGloamLinkKeys(link, passcode));
}

/**
 * A claim link's account, spending what it received directly, through the relay. Only the vaults a link's money can be
 * in: Gloam's (HYPE, USDC, and $CLOAK where Gloam lists it), and the ecosystem vault only where that's the one listing
 * $CLOAK. Never the launch vault: no link token is there, and reading its history cost every visitor about 8 seconds
 * (docs/specs/PAYMENT-LINKS-V2.md).
 */
async function gloamLinkAccount(keys: Awaited<ReturnType<typeof gloamLinkKeys>>): Promise<GloamPrivate> {
  if (!GLOAM || !RELAYER_URL) throw new Hint("Payment links aren't available on this deployment yet.");
  await cloakAssetReady();
  const eco = GLOAM.ecosystemVault && cloakVault()?.toLowerCase() === GLOAM.ecosystemVault.toLowerCase();
  const p = new GloamPrivate(
    {
      publicClient,
      chainId: chain.id,
      gloamVault: { pool: GLOAM.gloamVault, poolBlock: GLOAM.block, ...pq },
      ecosystemVault: eco ? { pool: GLOAM.ecosystemVault!, poolBlock: GLOAM.ecosystemVaultBlock ?? GLOAM.block, ...pq } : undefined,
      payMemo: GLOAM.memoBoard,
      provers: linkProvers(),
      submit: gloamRelaySubmitter(RELAYER_URL),
      whype: GLOAM.whype,
      spendReceived: true,
      logChunk: 1_000_000n, // the public RPCs cap logs per call, not ranges: 1M blocks answer in under a second
    },
    keys,
  );
  await p.loadMarkets();
  ASSETS.forEach((a) => p.addAsset({ ...a, pool: a.hop }));
  return p;
}

/** A new link's account: where the sender pays and, if locked, the check a wrong passcode fails. */
export async function newLinkTarget(secret: Uint8Array, passcode?: string): Promise<{ address: string; check?: string }> {
  const k = await gloamLinkKeys(secret, passcode);
  return { address: gloamLinkAddress(k), check: passcode !== undefined ? gloamLinkCheck(k) : undefined };
}

/** The token address a private client uses for a link token. */
export function tokenOf(p: Priv, t: LinkToken): Address {
  if (t === "HYPE") return p.hypeMarket.token;
  const a = tokenAsset(t);
  if (!a) throw missing(t);
  return a.token;
}

/** What a link's account holds of one token: what's waiting, and how many notes came in and were spent. */
export interface LinkHolding {
  waiting: bigint;
  /** notes still waiting to be claimed */
  open: number;
  /** notes already claimed (or taken back) */
  spent: number;
  /** the account's notes in the link's token (shape depends on the backend) */
  notes: { amount: bigint; spent?: boolean; nullifier?: unknown; vault?: Address }[];
}
export type LinkState = Record<LinkToken, LinkHolding>;

/**
 * A link account's state, per token. `only` limits it to the link's own token (half the reading). Network trouble
 * throws: an unreadable vault must never look like an empty link.
 */
export async function linkState(p: Priv, only?: LinkToken): Promise<LinkState> {
  const empty = (): LinkHolding => ({ waiting: 0n, open: 0, spent: 0, notes: [] });
  const out = Object.fromEntries(LINK_TOKENS.map((t) => [t, empty()])) as LinkState;
  const tokens = only ? [only] : [...LINK_TOKENS];
  await Promise.all(
    tokens.map(async (t) => {
      let pool: Address;
      try {
        pool = p.market(tokenOf(p, t)).pool;
      } catch {
        return; // this deployment has no vault for it
      }
      const notes: LinkHolding["notes"] = await withRetry<LinkHolding["notes"]>(() => p.history(pool));
      const open = notes.filter((n) => !n.spent);
      out[t] = { waiting: open.reduce((a, n) => a + n.amount, 0n), open: open.length, spent: notes.length - open.length, notes };
    }),
  );
  return out;
}

/** Balances a link account holds, per token. Throws on network trouble rather than reading as zero. */
export async function linkBalances(p: Priv, only?: LinkToken): Promise<Record<LinkToken, bigint>> {
  const s = await linkState(p, only);
  return Object.fromEntries(LINK_TOKENS.map((t) => [t, s[t].waiting])) as Record<LinkToken, bigint>;
}

/** Phones drop requests; one retry after a short pause covers most of it. */
async function withRetry<T>(f: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
}

/** One claim of a link, as the chain shows it. */
export interface LinkClaim {
  token: LinkToken;
  /** the share's amount, before the relayer's fee */
  amount: string;
  /** "private" when it went into someone's private balance (nobody can see whose), else the wallet it went to */
  to: "private" | Address;
  at: number;
  tx: Hex;
}

/**
 * Who claimed a link, as far as the chain says: when, how much, and where it went. A claim into a private balance
 * shows only that it happened; a claim to a wallet shows the wallet, like any withdrawal.
 */
export async function linkClaims(p: Priv, state: LinkState): Promise<LinkClaim[]> {
  const out: LinkClaim[] = [];
  for (const t of LINK_TOKENS) {
    if (!state[t].notes.some((n) => n.spent)) continue;
    // the notes the first read found: no second read of the vault
    const known = state[t].notes.filter((n): n is typeof n & { nullifier: bigint; vault: Address } => typeof n.nullifier === "bigint" && !!n.vault);
    for (const c of await withRetry(() => p.claims(p.market(tokenOf(p, t)).pool, known))) {
      out.push({ token: t, amount: formatUnits(c.amount, TOKEN_DECIMALS[t]), to: c.to, at: c.at, tx: c.tx });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

// ── your links: kept in this browser, encrypted with a key from your private account ──

export interface SentLink {
  id: string;
  kind: "claim";
  url: string;
  token: LinkToken;
  amount: string;
  message?: string;
  passcode?: string;
  hint?: string;
  created: number;
  /** Last status seen: funding (being sent), open (money waiting), partly (some shares claimed), claimed (all gone),
   *  back (you took it back), unfunded (no money ever reached it). */
  status?: "funding" | "open" | "partly" | "claimed" | "back" | "unfunded";
  /** Claims seen on chain, newest first. */
  claims?: LinkClaim[];
  /** Transactions that took money back to you, so they aren't shown as someone's claim. */
  backTx?: Hex[];
  /** When the link was last checked. */
  checked?: number;
}
export interface SentRequest {
  id: string;
  kind: "request";
  url: string;
  token: LinkToken;
  amount?: string;
  note?: string;
  to: string;
  created: number;
}
export type LinkRecord = SentLink | SentRequest;

/** What the link list's encrypted store needs from an account (GloamPrivate's device keys). */
type StoreKeys = Pick<GloamPrivate["keys"], "encPub" | "encPriv">;
const storeKey = (fp: string) => `cloak.links.v1.${fp}`;
async function aesKey(keys: StoreKeys) {
  const raw = toBytes(keccak256(concat([toBytes("cloak-links-store-v1"), keys.encPriv])));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
const fingerprint = (keys: StoreKeys) => keccak256(concat([toBytes("cloak-links-id-v1"), keys.encPub])).slice(2, 18);

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };

async function decryptList(keys: StoreKeys, raw: string): Promise<LinkRecord[]> {
  const { iv, ct } = JSON.parse(raw) as { iv: string; ct: string };
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(keys), unb64(ct));
  const list = JSON.parse(new TextDecoder().decode(pt));
  if (!Array.isArray(list)) throw new Error("bad link store");
  return list;
}

export async function loadLinks(keys: StoreKeys): Promise<LinkRecord[]> {
  try {
    const raw = localStorage.getItem(storeKey(fingerprint(keys)));
    return raw ? await decryptList(keys, raw) : [];
  } catch {
    return [];
  }
}

export async function saveLinks(keys: StoreKeys, list: LinkRecord[]) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(keys), new TextEncoder().encode(JSON.stringify(list))));
  try {
    localStorage.setItem(storeKey(fingerprint(keys)), JSON.stringify({ iv: b64(iv), ct: b64(ct) }));
  } catch {
    throw new Hint("This browser wouldn't save the link list (its storage is full, or blocked in private mode). Free some space or use a normal window, then try again.");
  }
}

// Every change to the list is read, changed and written as one step, one after another. Two changes at once (a new
// link being saved while an older one is being re-checked) used to be able to write over each other and lose a link.
let queue: Promise<unknown> = Promise.resolve();
function change(keys: StoreKeys, f: (list: LinkRecord[]) => LinkRecord[]): Promise<void> {
  const run = async () => {
    const k = storeKey(fingerprint(keys));
    let list: LinkRecord[] = [];
    const raw = (() => { try { return localStorage.getItem(k); } catch { return null; } })();
    if (raw) {
      try {
        list = await decryptList(keys, raw);
      } catch {
        // a list that can't be read is set aside, never written over
        try { localStorage.setItem(`${k}.unreadable.${Date.now()}`, raw); } catch {}
      }
    }
    await saveLinks(keys, f(list));
  };
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

/** How many links are kept. Old finished ones drop off the end first; a link with money waiting is never dropped. */
const KEEP = 500;
const isLive = (x: LinkRecord) => x.kind === "claim" && !["claimed", "back", "unfunded"].includes(x.status ?? "");

export function addLink(keys: StoreKeys, rec: LinkRecord) {
  return change(keys, (list) => {
    const all = [rec, ...list.filter((x) => x.id !== rec.id)];
    if (all.length <= KEEP) return all;
    let drop = all.length - KEEP;
    return all.reverse().filter((x) => !(drop > 0 && !isLive(x) && drop--)).reverse();
  });
}

export function updateLink(keys: StoreKeys, id: string, patch: Partial<SentLink>) {
  return change(keys, (list) => list.map((x) => (x.id === id ? ({ ...x, ...patch } as LinkRecord) : x)));
}

export function removeLink(keys: StoreKeys, id: string) {
  return change(keys, (list) => list.filter((x) => x.id !== id));
}

/** The list as a backup file's text: still encrypted, readable only by this private account. */
export async function exportLinks(keys: StoreKeys): Promise<string> {
  const list = await loadLinks(keys);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(keys), new TextEncoder().encode(JSON.stringify(list))));
  return JSON.stringify({ cloakLinks: 1, iv: b64(iv), ct: b64(ct) });
}

/** Adds a backup's links to the list. Returns how many were new. */
export async function importLinks(keys: StoreKeys, text: string): Promise<number> {
  let got: LinkRecord[];
  try {
    got = await decryptList(keys, text);
  } catch {
    throw new Hint("That file isn't a backup of this account's links. A backup only opens with the wallet that made it.");
  }
  let added = 0;
  await change(keys, (list) => {
    const have = new Set(list.map((x) => x.id));
    const fresh = got.filter((x) => x && typeof x.id === "string" && typeof x.url === "string" && !have.has(x.id));
    added = fresh.length;
    return [...list, ...fresh].sort((a, b) => b.created - a.created);
  });
  return added;
}

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Share targets for a link. `text` goes before the link. */
export function shareTargets(url: string, text: string) {
  const t = encodeURIComponent(text);
  const u = encodeURIComponent(url);
  return [
    { name: "X", href: `https://x.com/intent/post?text=${t}&url=${u}` },
    { name: "Telegram", href: `https://t.me/share/url?url=${u}&text=${t}` },
    { name: "WhatsApp", href: `https://wa.me/?text=${t}%20${u}` },
    { name: "Email", href: `mailto:?subject=${t}&body=${u}` },
  ];
}

// ── v2 links: the link names its notes (docs/specs/PAYMENT-LINKS-V2.md) ──────────────────────────────

/** The vault a v2 link's token lives in: Gloam's, or for $CLOAK the vault that lists it. */
export function linkVault(t: LinkToken): { pool: Address; poolBlock: bigint } {
  if (!GLOAM) throw new Hint("Payment links aren't available on this deployment yet.");
  const v = t === "CLOAK" ? cloakVault() : undefined;
  if (v && GLOAM.ecosystemVault && v.toLowerCase() === GLOAM.ecosystemVault.toLowerCase()) return { pool: v, poolBlock: GLOAM.ecosystemVaultBlock ?? GLOAM.block };
  return { pool: GLOAM.gloamVault, poolBlock: GLOAM.block };
}

/** A link token's asset in the vault: the native asset for HYPE, the token for the others. */
export function linkAsset(t: LinkToken): Address {
  if (t === "HYPE") return zeroAddress;
  const a = tokenAsset(t);
  if (!a) throw missing(t);
  return a.token;
}

/** A v2 link, opened: its shares' notes, its vault, and an account that can spend them (no history is ever read). */
export interface LinkV2 {
  notes: LinkV2Note[];
  vault: Address;
  asset: Address;
  /** spends a share: no markets are loaded, so nothing but the vault's tree is read, and only on a claim */
  acct: Priv;
}

/** Open a v2 link (with its passcode if locked). A wrong passcode throws WrongPasscodeError before any network call. */
export async function openLinkV2Account(link: ClaimLink, passcode?: string): Promise<LinkV2> {
  if (!GLOAM || !RELAYER_URL) throw new Hint("Payment links aren't available on this deployment yet.");
  if (link.version !== 2 || !link.token || !link.each) throw new Error("not a v2 link");
  const base = await openLinkV2(link, passcode);
  await cloakAssetReady();
  const vault = linkVault(link.token);
  const asset = linkAsset(link.token);
  const acct = new GloamPrivate(
    { publicClient, chainId: chain.id, gloamVault: { ...vault, ...pq }, payMemo: GLOAM.memoBoard, provers: linkProvers(), submit: gloamRelaySubmitter(RELAYER_URL), whype: GLOAM.whype, spendReceived: true, logChunk: 1_000_000n },
    linkV2Keys(base),
  );
  return { notes: await linkV2Notes(base, link.shares ?? 1, link.each, asset), vault: vault.pool, asset, acct };
}

/** Every share's state, in one round of reads. */
export function linkV2States(l: LinkV2): Promise<LinkV2ShareState[]> {
  return withRetry(() => linkV2State(publicClient, l.vault, l.notes));
}

const CLAIM_EVENTS = parseAbi(["event Transferred(bytes32 indexed nullifier, bytes32[2] newCommitments)", "event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);

/** Who claimed a v2 link's spent shares: the vault's events, looked up by each share's nullifier (no history scan). */
export async function linkV2Claims(t: LinkToken, l: LinkV2, states: LinkV2ShareState[]): Promise<LinkClaim[]> {
  const from = linkVault(t).poolBlock;
  const out: LinkClaim[] = [];
  for (const n of l.notes.filter((_, i) => states[i] === "spent")) {
    const nullifier = toHex(n.nullifier, { size: 32 });
    const [tr, un] = await Promise.all([
      publicClient.getContractEvents({ address: l.vault, abi: CLAIM_EVENTS, eventName: "Transferred", args: { nullifier }, fromBlock: from }),
      publicClient.getContractEvents({ address: l.vault, abi: CLAIM_EVENTS, eventName: "Unshielded", args: { nullifier }, fromBlock: from }),
    ]);
    const e = un[0] ?? tr[0];
    if (!e) continue;
    const b = await publicClient.getBlock({ blockNumber: e.blockNumber! });
    out.push({ token: t, amount: formatUnits(n.amount, TOKEN_DECIMALS[t]), to: un[0] ? (un[0].args.to as Address) : "private", at: Number(b.timestamp) * 1000, tx: e.transactionHash! });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** The core of `p` for a vault (a v2 link's account has only that one; a sender's private account has every vault). */
export function coreForVault(p: Priv, vault: Address) {
  const c = p.cores.find((x) => x.config.pool.toLowerCase() === vault.toLowerCase());
  if (!c) throw new Hint("This deployment can't reach the vault this link uses.");
  return c;
}
