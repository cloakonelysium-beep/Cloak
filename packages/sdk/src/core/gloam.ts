/**
 * GloamCore: Cloak's private balance on Gloam's shared vault (ShieldPoolPayments), through @gloamtrade/sdk.
 *
 * Gloam's notes are bearer notes, commitment = Poseidon(secret, amount, asset), with sends of one note in and two out.
 * Cloak's account model is mapped on top like this:
 *
 * - One signature (Cloak's own EIP-712 account request) derives two things with HKDF: a note seed and a P-256 receive
 *   key, so the same wallet gets the same Gloam account on every device.
 * - Notes this account makes for itself (deposits, change, swept payments) take secret = Poseidon(noteSeed, nonce)
 *   with a random nonce. Only this account knows noteSeed, so a note whose secret checks out is provably its own and
 *   nobody else can spend it.
 * - Each such note is announced on Gloam's payment-memo board as a ticket sealed to this account's own receive tag
 *   (nonce, amount, asset). Restoring on another device is a scan of the board with the receive key.
 * - A payment someone else sent is not safe yet (its payer made the secret). sync() moves each one into a fresh note
 *   of this account (a sweep, one 1-in 2-out transfer) before it counts as balance; until then it shows in pending().
 *
 * Every transaction goes through the injected submitter: a relayer by default, so the user's address never appears
 * next to a private action.
 */
import { logsSplitting, readToHead } from "../head.js";
import { p256 } from "@noble/curves/p256";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes } from "@noble/hashes/utils";
import { poseidon2 as poseidonHash2 } from "poseidon-lite/poseidon2";
import { encodeAbiParameters, encodeFunctionData, hexToBytes, keccak256, parseAbi, toHex, zeroAddress, type Address, type Hex, type PublicClient, type WalletClient } from "viem";
import * as gloam from "@gloamtrade/sdk";
import { ACCOUNT_TYPED_DATA } from "../private/crypto.js";
import { GloamTree } from "./gloamTree.js";
import type { CoreSubmitter, PrivateCore, SendResult } from "./types.js";
import type { Status } from "../private/common.js";

// what tells one spend of a nullifier from another (landedAnyway)
const LANDED_ABI = parseAbi(["function commitmentSeen(bytes32) view returns (bool)", "event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);

export const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const HKDF_INFO = "cloak-gloam-account-v1";
/** A label of its own, so the ML-KEM seed shares no bytes with the note seed or the P-256 key (HKDF_INFO). */
export const PQ_HKDF_INFO = "cloak-mlkem-seed-v1";
const SELF_PREFIX = "cloakself1.";
const LINK_PREFIX = "cloaklink1.";
const P256_SPKI_HEADER = "3059301306072a8648ce3d020106082a8648ce3d03010703420004";

export const GLOAM_POOL_ABI = parseAbi([
  "function shieldBound(address asset, uint256 amount, bytes32 commitment, bytes proof) payable",
  "function transfer(bytes proof, bytes32 root, bytes32 nullifier, bytes32[2] newCommitments)",
  "function unshield(bytes proof, bytes32 root, bytes32 nullifier, address asset, address to, uint256 amount)",
  "function isSpent(bytes32) view returns (bool)",
  "function withdrawFeeBps() view returns (uint16)",
]);
export const GLOAM_MEMO_ABI = parseAbi([
  "function postMemo(bytes32 paymentCommitment, bytes memo)",
  "event PaymentMemo(bytes32 indexed paymentCommitment, bytes memo)",
]);
const ERC20_APPROVE = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);

/**
 * A fixed gas limit for a deposit on Elysium (testnet and mainnet), as Gloam's app sets since Nov 10. A token deposit
 * goes out right after its approval lands, and Elysium makes a block every 100 ms: a wallet that estimates gas on a node
 * that hasn't seen the approval yet gets a revert on the token pull and shows an RPC error before anything is sent.
 * With the limit given the wallet skips its estimate. shieldBound uses about 1.15M; 1.9M is Gloam's limit.
 */
export function depositGas(chainId: number | undefined, pq = false): bigint | undefined {
  if (chainId !== 99801 && chainId !== 99901) return undefined;
  // a post-quantum vault checks a hash-based proof: Gloam's app adds 16M to the limit (lib/pqVaults PQ_VERIFY_GAS),
  // under Elysium's 32M per transaction. A wallet pays only for the gas used (about 5.6M, Gloam's fork measure).
  return pq ? 1_900_000n + PQ_VERIFY_GAS : 1_900_000n;
}

/** What a post-quantum proof check adds to a deposit's gas limit, as Gloam's app has it. */
export const PQ_VERIFY_GAS = 16_000_000n;

/** A Groth16 prover for one circuit: circuit input in, packed proof bytes out (Gloam's Prover shape). */
export type GloamProver = (input: Record<string, string | string[]>) => Promise<{ proofBytes: Hex }>;

export interface GloamCoreConfig {
  publicClient: PublicClient;
  chainId: number;
  pool: Address;
  poolBlock: bigint;
  /** The vault checks post-quantum proofs (provers must be the post-quantum ones). Read from Gloam's vault table when
   *  unset; Cloak's testnet copy of Gloam's stack isn't in it, so it's set there. */
  pq?: boolean;
  payMemo: Address;
  /** Provers on the keys the vault's verifiers hold (the ceremony's final keys on Elysium). */
  provers: { shield: GloamProver; transfer: GloamProver; unshield: GloamProver };
  submit: CoreSubmitter;
  /** Move received payments into this account's own notes during sync (default true). */
  autoSweep?: boolean;
  /**
   * Post a payment's sealed memo after the action returns, not before (FAST: about 3 s off every send and deposit).
   * The memo is saved as still to post before it goes, so a closed page or a failed post is retried on the next sync,
   * as a refused one already is. Default false: the action waits for its memo, and returns its hash.
   */
  memoInBackground?: boolean;
  /**
   * FAST: a payment or cash out spends from the notes held, without a full sync first, when the last full sync is
   * at most this many ms old (default 60,000; 0 always syncs first). The vault still refuses a note spent elsewhere
   * or an unknown tree, and the action then syncs and tries once more, before anything went out.
   */
  spendFreshMs?: number;
  /**
   * Spend received payments directly, as if they were own notes, and never sweep them (a claim link's account: whoever
   * holds the link holds the account, so a sweep into it first would only cost a transaction).
   */
  spendReceived?: boolean;
  /** getLogs range per call (Elysium's public RPCs cap results, not ranges). */
  logChunk?: bigint;
  /**
   * Where this device keeps notes made but not yet seen in the vault, and memos not yet posted, so a dropped relay
   * answer, a refused memo or a closed page never loses a note. Holds no secrets: an own note is kept as its nonce,
   * which is worthless without the account's seed, and a memo is already sealed. One store per account and vault.
   */
  pendingStore?: { load(): string | null; save(s: string): void };
}

/** At most this many received payments are swept per sync; candidates kept waiting for the tree at most. */
const MAX_SWEEPS_PER_SYNC = 5;
const MAX_CANDIDATES = 1000;
/** How long a note made but never seen in the vault is kept trying, and an unposted memo retried. */
const PENDING_TTL_MS = 3 * 24 * 3600 * 1000;

/** What this account derives from its one signature. */
export interface GloamAccountKeys {
  noteSeed: bigint;
  /**
   * The classic address (gloamr1.): the P-256 key alone. Unchanged since the first version, and it keeps its jobs:
   * old links and @names pay it, a v1 link's passcode check and the account's saved state are keyed by it.
   */
  receiveTag: string;
  receiveJwk: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string; ext: true; key_ops: ["deriveBits"] };
  /**
   * The post-quantum address (gloamr2.): the same P-256 key plus an ML-KEM-768 key whose seed comes from the same
   * signature (PQ_HKDF_INFO), so nothing new needs a backup and every device shows the same address. Payments to it are
   * sealed with both keys ("post-quantum sealing"; only as strong as the wallet that signs, docs/research note 14).
   */
  pqReceiveTag: string;
  /** The whole receive key, ML-KEM seed included: opens tickets sealed to either address. */
  receiveKey: gloam.ReceiveKey;
}

/** A payment this account sent: what a receipt for it needs. */
export interface SentPayment {
  commitment: bigint;
  secret: bigint;
  asset: Address;
  amount: bigint;
  txHash: Hex;
}

export interface OwnedGloamNote {
  asset: Address;
  amount: bigint;
  secret: bigint;
  commitment: bigint;
  nullifier: bigint;
  /** true: secret from this account's seed (safe). false: a received payment not yet swept. */
  own: boolean;
}

const b64url = (b: Uint8Array) => {
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const field = (b: Uint8Array) => BigInt(toHex(b)) % FIELD;
const h32 = (x: bigint) => toHex(x, { size: 32 });
const assetField = (a: Address) => BigInt(a);

/** Keys from the 65-byte account signature. Deterministic: the same signature gives the same account. */
export function gloamKeysFromSignature(sig: Hex): GloamAccountKeys {
  return gloamKeysFromBytes(hexToBytes(sig));
}

/** Keys from any secret bytes (a signature, or a claim link's seed). Deterministic. */
export function gloamKeysFromBytes(ikm: Uint8Array): GloamAccountKeys {
  const okm = hkdf(sha256, ikm, new Uint8Array(0), HKDF_INFO, 64);
  const noteSeed = field(okm.slice(0, 32));
  const n = p256.CURVE.n;
  const d = (BigInt(toHex(okm.slice(32, 64))) % (n - 1n)) + 1n;
  const dBytes = hexToBytes(toHex(d, { size: 32 }));
  const pub = p256.getPublicKey(dBytes, false); // 04 || x || y
  const x = pub.slice(1, 33);
  const y = pub.slice(33, 65);
  const spki = new Uint8Array([...hexToBytes(`0x${P256_SPKI_HEADER}`), ...x, ...y]);
  const receiveJwk: GloamAccountKeys["receiveJwk"] = { kty: "EC", crv: "P-256", x: b64url(x), y: b64url(y), d: b64url(dBytes), ext: true, key_ops: ["deriveBits"] };
  const jwk = receiveJwk as unknown as gloam.ReceiveKeyJwk;
  // the ML-KEM-768 half: 64 seed bytes from the same secret under its own label (not generateReceiveKey's random seed,
  // which would need a backup)
  const mlkemSeed = b64url(hkdf(sha256, ikm, new Uint8Array(0), PQ_HKDF_INFO, 64));
  const pqReceiveTag = gloam.receiveKeyTag({ privateJwk: jwk, mlkemSeed });
  return {
    noteSeed,
    receiveTag: gloam.RECEIVE_TAG_PREFIX + b64url(spki),
    receiveJwk,
    pqReceiveTag,
    receiveKey: { tag: pqReceiveTag, privateJwk: jwk, mlkemSeed, createdAt: 0 },
  };
}

/** The tickets a failed post() didn't get out (all of them when the error doesn't say). */
const unpostedOf = (e: unknown, all: string[]): string[] => {
  const rest = (e as { unpostedTickets?: unknown })?.unpostedTickets;
  return Array.isArray(rest) && rest.every((t) => typeof t === "string") ? rest : all;
};

/** The memo board's limit (GloamPayMemo.MAX_MEMO). */
export const MEMO_MAX_BYTES = 8192;

/** Tickets grouped so each group, joined by newlines, fits one memo. A ticket alone always fits (at most 3,155 bytes). */
export function memoGroups(tickets: string[], max = MEMO_MAX_BYTES): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const t of tickets) {
    const n = new TextEncoder().encode(t).length;
    if (cur.length && size + 1 + n > max) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    size += (cur.length ? 1 : 0) + n;
    cur.push(t);
  }
  if (cur.length) out.push(cur);
  return out;
}

const noteOut = (n: OwnedGloamNote) => ({ asset: n.asset, amount: n.amount.toString(), secret: n.secret.toString(), commitment: n.commitment.toString(), nullifier: n.nullifier.toString(), own: n.own });
const noteIn = (x: Record<string, unknown>): OwnedGloamNote => ({ asset: x.asset as Address, amount: BigInt(x.amount as string), secret: BigInt(x.secret as string), commitment: BigInt(x.commitment as string), nullifier: BigInt(x.nullifier as string), own: !!x.own });

/** A tree read this recent serves an action's next step (FAST). */
const TREE_FRESH_MS = 3_000;

export class GloamCore implements PrivateCore {
  readonly kind = "gloam" as const;
  private notes = new Map<string, OwnedGloamNote>();
  private memoFrom: bigint;
  private seenMemo = new Set<string>();
  /** Claim links this account made (gloam1. packages), by commitment: claimed or not, see links(). */
  private linkPacks = new Map<string, string>();
  private candidates: { commitment: bigint; asset: Address; amount: bigint; secret: bigint; own: boolean }[] = [];
  /** Own notes made and not yet seen in the vault (by commitment), and memos not yet posted: persisted (pendingStore). */
  private pendingOwn = new Map<string, { nonce: string; asset: Address; amount: string; at: number }>();
  private unposted: { commitment: string; tickets: string[]; at: number }[] = [];
  /** Memos being posted in the background right now (memoInBackground): a sync doesn't post them a second time. */
  private memoInFlight = new Set<string>();
  private pendingLoaded = false;
  private sweeping = false;

  constructor(readonly cfg: GloamCoreConfig, readonly keys: GloamAccountKeys) {
    this.memoFrom = cfg.poolBlock;
    this.tree = new GloamTree(cfg.pool, cfg.poolBlock, cfg.logChunk ?? 1_000_000n);
  }

  /** Unlock from one wallet signature (the same request Cloak's own account uses). */
  static async unlock(wallet: WalletClient, cfg: GloamCoreConfig): Promise<GloamCore> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sig = await wallet.signTypedData({ account: wallet.account!, ...ACCOUNT_TYPED_DATA(cfg.chainId) } as any);
    return new GloamCore(cfg, gloamKeysFromSignature(sig));
  }

  /** This account's address: the post-quantum one (gloamr2.) unless `classic` asks for the gloamr1. form. */
  async address(opts: { classic?: boolean } = {}): Promise<string> {
    return opts.classic ? this.keys.receiveTag : this.keys.pqReceiveTag;
  }

  // ── notes ──────────────────────────────────────────────────────────────

  /** @internal */ ownSecret(nonce: bigint): bigint {
    return poseidonHash2([this.keys.noteSeed, nonce]);
  }

  /** @internal */ async freshOwn(asset: Address, amount: bigint) {
    const nonce = field(randomBytes(31));
    const secret = this.ownSecret(nonce);
    const commitment = await gloam.noteCommitmentPoseidon(secret, amount, asset);
    return { nonce, secret, commitment, asset, amount };
  }

  /**
   * @internal Registers a new own note the moment it is made, before anything is sent: whatever happens to the call
   * that creates it (an error after it landed, a refused memo, a closed page), the next sync finds it in the tree.
   */
  remember(n: { nonce: bigint; secret: bigint; commitment: bigint; asset: Address; amount: bigint }) {
    if (n.amount === 0n) return;
    const k = h32(n.commitment);
    if (!this.candidates.some((c) => c.commitment === n.commitment)) this.candidates.push({ commitment: n.commitment, asset: n.asset, amount: n.amount, secret: n.secret, own: true });
    if (!this.pendingOwn.has(k)) {
      this.pendingOwn.set(k, { nonce: n.nonce.toString(), asset: n.asset, amount: n.amount.toString(), at: Date.now() });
      this.savePending();
    }
  }

  private savePending() {
    this.cfg.pendingStore?.save(JSON.stringify({ v: 1, own: [...this.pendingOwn.entries()], memos: this.unposted }));
  }

  private async loadPending() {
    if (this.pendingLoaded) return;
    this.pendingLoaded = true;
    const raw = this.cfg.pendingStore?.load();
    if (!raw) return;
    try {
      const j = JSON.parse(raw) as { own?: [string, { nonce: string; asset: Address; amount: string; at: number }][]; memos?: { commitment: string; tickets: string[]; at: number }[] };
      for (const [k, e] of j.own ?? []) {
        const secret = this.ownSecret(BigInt(e.nonce));
        const commitment = await gloam.noteCommitmentPoseidon(secret, BigInt(e.amount), e.asset);
        if (h32(commitment) !== k) continue; // not this account's (another seed), or corrupted
        this.pendingOwn.set(k, e);
        if (!this.candidates.some((c) => c.commitment === commitment)) this.candidates.push({ commitment, asset: e.asset, amount: BigInt(e.amount), secret, own: true });
      }
      for (const m of j.memos ?? []) if (typeof m?.commitment === "string" && Array.isArray(m.tickets)) this.unposted.push(m);
    } catch {
      /* a corrupted store is ignored: the vault and the memo board still have everything that landed */
    }
  }

  /**
   * Posts a payment's memo, best effort: a refused or failed memo is kept and retried on later syncs, and never fails
   * the action whose transaction already landed.
   */
  /** @internal */ async postSafe(commitment: bigint, tickets: string[], onStatus: Status): Promise<Hex | null> {
    const k = h32(commitment);
    if (this.cfg.memoInBackground && !this.memoInFlight.has(k)) {
      // kept first, so it survives a closed page; posted after the action returns; dropped from the list once it's out
      this.unposted = this.unposted.filter((m) => m.commitment !== k).concat({ commitment: k, tickets, at: Date.now() });
      this.savePending();
      this.memoInFlight.add(k);
      void this.postNow(k, commitment, tickets).finally(() => this.memoInFlight.delete(k));
      return null;
    }
    return this.postNow(k, commitment, tickets, onStatus);
  }

  private async postNow(k: string, commitment: bigint, tickets: string[], onStatus: Status = () => {}): Promise<Hex | null> {
    try {
      const h = await this.post(commitment, tickets, onStatus);
      if (this.unposted.some((m) => m.commitment === k)) {
        this.unposted = this.unposted.filter((m) => m.commitment !== k);
        this.savePending();
      }
      return h;
    } catch (e) {
      onStatus("It went through. Its sealed memo will be posted on the next open");
      const rest = unpostedOf(e, tickets);
      this.unposted = this.unposted.filter((m) => m.commitment !== k).concat({ commitment: k, tickets: rest, at: Date.now() });
      this.savePending();
      return null;
    }
  }

  /**
   * @internal After a call that spends `nullifier` failed: whether THIS call landed anyway (a lost answer, not a
   * failure). A spent nullifier alone isn't enough: a link's share or a shared note can be spent by someone else who
   * holds the same secret, and then this call lost the race. `mine` names what only this call makes: a new commitment
   * (a transfer's change note, random per call) or an unshield's recipient.
   */
  async landedAnyway(nullifier: bigint, mine?: { commitment?: bigint; to?: Address }): Promise<boolean> {
    for (let i = 0; i < 4; i++) {
      const spent = await this.cfg.publicClient.readContract({ address: this.cfg.pool, abi: GLOAM_POOL_ABI, functionName: "isSpent", args: [h32(nullifier)] }).catch(() => false);
      if (spent) return mine ? this.spentByMe(nullifier, mine) : true;
      await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
  }

  private async spentByMe(nullifier: bigint, mine: { commitment?: bigint; to?: Address }): Promise<boolean> {
    const pub = this.cfg.publicClient;
    if (mine.commitment !== undefined) {
      return (await pub.readContract({ address: this.cfg.pool, abi: LANDED_ABI, functionName: "commitmentSeen", args: [h32(mine.commitment)] }).catch(() => false)) as boolean;
    }
    if (mine.to) {
      const head = await pub.getBlockNumber();
      const logs = await pub.getContractEvents({ address: this.cfg.pool, abi: LANDED_ABI, eventName: "Unshielded", args: { nullifier: h32(nullifier) }, fromBlock: head > 5000n ? head - 5000n : 0n }).catch(() => []);
      return logs.some((l) => (l.args.to ?? "").toLowerCase() === mine.to!.toLowerCase());
    }
    return true;
  }

  /** @internal */ async selfTicket(n: { nonce: bigint; asset: Address; amount: bigint }): Promise<string> {
    const body = SELF_PREFIX + JSON.stringify({ v: 1, n: n.nonce.toString(), a: n.asset, w: n.amount.toString(), ch: this.cfg.chainId });
    // sealed post-quantum: an own copy carries a note's secret, its spend authority
    return gloam.sealToReceiveTag(body, this.keys.pqReceiveTag);
  }

  /**
   * @internal Posts `tickets` for `commitment`: in one memo when they fit the board's 8,192 bytes, else in as many as
   * needed (the board takes any number per commitment, and the scan opens every ticket it finds). A post-quantum ticket
   * is about 2.3 KB, so a bid or a governance release that returns many notes (split at a vault's per-deposit cap)
   * would otherwise go over and be refused. Returns the first memo's transaction.
   */
  async post(commitment: bigint, tickets: string[], onStatus: Status): Promise<Hex | null> {
    if (!tickets.length) return null;
    onStatus("Posting the sealed note");
    let first: Hex | null = null;
    const groups = memoGroups(tickets);
    for (let i = 0; i < groups.length; i++) {
      const memo = toHex(new TextEncoder().encode(groups[i].join("\n")));
      try {
        const h = await this.cfg.submit({ kind: "memo", to: this.cfg.payMemo, data: encodeFunctionData({ abi: GLOAM_MEMO_ABI, functionName: "postMemo", args: [h32(commitment), memo] }) });
        first ??= h;
      } catch (e) {
        // this exact memo went out before (a retry): on to the next. Anything else stops here, and the error carries
        // the tickets still to post, so a retry posts only those and none is ever dropped
        if (/already relayed/i.test(String((e as Error)?.message))) continue;
        throw Object.assign(e instanceof Error ? e : new Error(String(e)), { unpostedTickets: groups.slice(i).flat() });
      }
    }
    return first;
  }

  // ── sync ───────────────────────────────────────────────────────────────

  /** The vault's tree, read incrementally: each sync reads only new blocks (see gloamTree.ts). */
  private tree: GloamTree;
  private syncing: Promise<void> | null = null;
  private syncedAt = 0;
  private treeAt = 0;

  /** The vault's tree brought up to date, unless it was read within `maxAgeMs` (FAST: one read per action, not three). */
  private async readTree(maxAgeMs = 0): Promise<void> {
    if (maxAgeMs > 0 && Date.now() - this.treeAt <= maxAgeMs) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await this.tree.update(this.cfg.publicClient as any);
    this.treeAt = Date.now();
  }

  /** @param opts.sweep sweep received payments now (default: the config's autoSweep) */
  async sync(onStatus: Status = () => {}, opts: { sweep?: boolean } = {}): Promise<void> {
    const run = this.syncNow(onStatus, opts);
    if (!this.syncing) this.syncing = run.finally(() => (this.syncing = null)).catch(() => {});
    await run;
    this.syncedAt = Date.now();
  }

  /**
   * A sync, sharing one that is already running: for reads (balances) that many callers make at once, so one sync
   * serves them all instead of one each. A read that starts after a sync finished runs a new one, so it always sees
   * the result of an action that came before it.
   */
  async syncFresh(): Promise<void> {
    if (this.syncing) return this.syncing;
    return this.sync();
  }

  /**
   * What sync has learned, to keep on this device and hand to `importState` next time, so a reload reads only new
   * blocks. It lists this account's notes with their secrets: store it encrypted (the site seals it with the account's
   * key). The tree part is public and left out once it's too big for browser storage.
   */
  exportState(): Record<string, unknown> {
    return {
      v: 1,
      pool: this.cfg.pool.toLowerCase(),
      who: this.who(),
      tree: this.tree.export(),
      memoFrom: this.memoFrom.toString(),
      notes: [...this.notes.values()].map(noteOut),
      spent: [...this.spentNotes.values()].map(noteOut),
      candidates: this.candidates.map((c) => ({ ...c, commitment: c.commitment.toString(), amount: c.amount.toString(), secret: c.secret.toString() })),
      links: [...this.linkPacks.entries()],
    };
  }

  /** Which account a saved state belongs to (a hash of its public receive tag). */
  private who(): string {
    return keccak256(toHex(this.keys.receiveTag)).slice(0, 18);
  }

  /** Loads `exportState` output into a core that hasn't synced yet. Notes whose commitment doesn't match are dropped. */
  async importState(o: Record<string, unknown>): Promise<boolean> {
    if (this.syncedAt || this.notes.size || o?.v !== 1 || o.pool !== this.cfg.pool.toLowerCase() || o.who !== this.who()) return false;
    try {
      const t = o.tree as { next: string; c: string } | null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (t) await this.tree.load(GloamTree.unpack(t.c), BigInt(t.next), this.cfg.publicClient as any).catch(() => false);
      const check = async (n: OwnedGloamNote) => h32(await gloam.noteCommitmentPoseidon(n.secret, n.amount, n.asset)) === h32(n.commitment);
      for (const x of (o.notes as Record<string, string>[]) ?? []) {
        const n = noteIn(x);
        if (await check(n)) this.notes.set(h32(n.commitment), n);
      }
      for (const x of (o.spent as Record<string, string>[]) ?? []) {
        const n = noteIn(x);
        if (await check(n)) this.spentNotes.set(h32(n.commitment), n);
      }
      for (const c of (o.candidates as Record<string, string>[]) ?? []) {
        const n = { commitment: BigInt(c.commitment), asset: c.asset as Address, amount: BigInt(c.amount), secret: BigInt(c.secret), own: !!c.own };
        if (!this.candidates.some((x) => x.commitment === n.commitment)) this.candidates.push(n);
      }
      for (const [k, v] of (o.links as [string, string][]) ?? []) this.linkPacks.set(k, v);
      const m = BigInt(o.memoFrom as string);
      if (m > this.memoFrom) this.memoFrom = m;
      return true;
    } catch {
      return false;
    }
  }

  /** Starts the tree from the keeper's public leaf list (GET /leaves), used only if the vault knows its root. */
  async seedLeaves(src: { block: bigint; leaves: { index: number; commitment: bigint }[] }): Promise<boolean> {
    const list = [...src.leaves].sort((a, b) => a.index - b.index);
    if (list.some((l, i) => l.index !== i)) return false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return this.tree.load(list.map((l) => h32(l.commitment)), src.block + 1n, this.cfg.publicClient as any).catch(() => false);
  }

  private async syncNow(onStatus: Status, opts: { sweep?: boolean }): Promise<void> {
    const pub = this.cfg.publicClient;
    await this.loadPending();
    onStatus("Reading the vault");
    await this.readTree();
    onStatus("Reading sealed notes");
    // up to the block the tree just read (one head lookup per sync), a few back if a lagging node refuses the range
    const treeHead = this.tree.scannedTo - 1n;
    const { to: head, value: logs } = await readToHead({ getBlockNumber: async () => treeHead }, (to) => this.memoLogs(this.memoFrom, to));
    for (const log of logs) {
      const key = `${log.transactionHash}:${log.logIndex}`;
      if (this.seenMemo.has(key)) continue;
      this.seenMemo.add(key);
      // anyone can post anything to the board: an unreadable memo or ticket is skipped, never stops the scan
      let text: string;
      try {
        text = new TextDecoder().decode(hexToBytes(log.args.memo as Hex));
      } catch {
        continue;
      }
      for (const t of text.split("\n")) await this.tryTicket(t).catch(() => {});
    }
    if (head + 1n > this.memoFrom) this.memoFrom = head + 1n; // only forward (a lagging head never re-reads or skips)
    // Keep what is in the tree and unspent.
    await this.takeLanded();
    // pending own notes: done once in the tree; given up on after PENDING_TTL_MS (the call that would make them failed)
    let changed = false;
    for (const [k, e] of this.pendingOwn) {
      if (this.tree.indexByCommitment.has(k.toLowerCase()) || Date.now() - e.at > PENDING_TTL_MS) {
        this.pendingOwn.delete(k);
        changed = true;
        if (!this.tree.indexByCommitment.has(k.toLowerCase())) this.candidates = this.candidates.filter((c) => h32(c.commitment) !== k);
      }
    }
    // memos that didn't go out: once their note is in the vault, try again (best effort, kept until they go or expire)
    if (this.unposted.length) {
      const before = [...this.unposted];
      const keep: typeof this.unposted = [];
      for (const m of before) {
        if (Date.now() - m.at > PENDING_TTL_MS) continue;
        if (this.memoInFlight.has(m.commitment)) {
          keep.push(m); // being posted in the background right now
          continue;
        }
        if (!this.tree.indexByCommitment.has(m.commitment.toLowerCase())) {
          keep.push(m);
          continue;
        }
        try {
          await this.post(BigInt(m.commitment), m.tickets, onStatus);
        } catch (e) {
          keep.push({ ...m, tickets: unpostedOf(e, m.tickets) }); // only what's still to go
        }
      }
      // what was added while this ran (a payment's memo, posted in the background) stays
      const added = this.unposted.filter((m) => !before.includes(m));
      if (keep.length !== before.length) changed = true;
      // and what was taken off meanwhile (a background post that finished) isn't put back
      this.unposted = [...keep.filter((m) => !before.includes(m) || this.unposted.includes(m)), ...added];
    }
    if (changed) this.savePending();
    // every note's spent flag at once (one round trip, not one per note: review O-14)
    const entries = [...this.notes.entries()];
    const flags = await Promise.all(entries.map(([, n]) => pub.readContract({ address: this.cfg.pool, abi: GLOAM_POOL_ABI, functionName: "isSpent", args: [h32(n.nullifier)] })));
    entries.forEach(([k, n], i) => {
      if (flags[i]) {
        this.spentNotes.set(k, n);
        this.notes.delete(k);
      }
    });
    if ((opts.sweep ?? this.cfg.autoSweep !== false) && !this.cfg.spendReceived && !this.sweeping) {
      // received payments become own notes. Never more than a few per sync, never a zero payment, and a sweep that
      // fails (the relay busy, a payer spending it back first) leaves it pending for later instead of failing the sync,
      // so a stranger's flood of tiny payments can't stop this account from seeing or spending its balance (O-08)
      const received = [...this.notes.values()].filter((x) => !x.own && x.amount > 0n).sort((a, b) => (a.amount < b.amount ? 1 : -1)).slice(0, MAX_SWEEPS_PER_SYNC);
      let swept = 0;
      this.sweeping = true;
      try {
        for (const n of received) {
          if (!this.notes.has(h32(n.commitment))) continue;
          onStatus("Securing a received payment");
          try {
            await this.transferOne(n, n.amount, undefined, onStatus);
            swept++;
          } catch {
            /* left pending: tried again on a later sync */
          }
        }
      } finally {
        this.sweeping = false;
      }
      if (swept) await this.sync(onStatus, opts); // picks up the swept notes, which are this account's own
    }
    // tickets for notes that never show up (anyone can post to a public tag) don't pile up (O-13)
    if (this.candidates.length > MAX_CANDIDATES) this.candidates = this.candidates.slice(-MAX_CANDIDATES);
  }

  private async memoLogs(from: bigint, to: bigint) {
    const step = this.cfg.logChunk ?? 1_000_000n;
    const out = [];
    for (let a = from; a <= to; a += step) {
      const b = a + step - 1n < to ? a + step - 1n : to;
      // split in halves when the RPC caps the answer (head.ts)
      out.push(...(await logsSplitting((x, y) => this.cfg.publicClient.getContractEvents({ address: this.cfg.payMemo, abi: GLOAM_MEMO_ABI, eventName: "PaymentMemo", fromBlock: x, toBlock: y }), a, b)));
    }
    return out;
  }

  /** Opens one sealed ticket if it is for this account. Anyone can post to a tag, so every claim is checked. */
  private async tryTicket(t: string) {
    if (!gloam.isSealedTicket(t)) return;
    let plain: string;
    try {
      plain = await gloam.openSealedTicket(t, this.keys.receiveKey);
    } catch {
      return; // not ours
    }
    try {
      if (plain.startsWith(LINK_PREFIX)) {
        const pack = gloam.decodeNotePackage(plain.slice(LINK_PREFIX.length));
        if (pack.pool.toLowerCase() === this.cfg.pool.toLowerCase()) this.linkPacks.set(pack.commitment.toLowerCase(), plain.slice(LINK_PREFIX.length));
      } else if (plain.startsWith(SELF_PREFIX)) {
        const j = JSON.parse(plain.slice(SELF_PREFIX.length));
        if (j.ch !== this.cfg.chainId) return;
        const asset = j.a as Address;
        const amount = BigInt(j.w);
        const secret = this.ownSecret(BigInt(j.n));
        const commitment = await gloam.noteCommitmentPoseidon(secret, amount, asset);
        this.candidates.push({ commitment, asset, amount, secret, own: true });
      } else {
        const pack = gloam.decodeNotePackage(plain);
        if (pack.pool.toLowerCase() !== this.cfg.pool.toLowerCase()) return;
        if (pack.chainId !== undefined && pack.chainId !== this.cfg.chainId) return;
        const secret = BigInt(pack.secret);
        const amount = BigInt(pack.amountWei);
        const commitment = await gloam.noteCommitmentPoseidon(secret, amount, pack.asset);
        if (commitment !== BigInt(pack.commitment)) return; // lies about its own note
        this.candidates.push({ commitment, asset: pack.asset, amount, secret, own: false });
      }
    } catch {
      /* malformed */
    }
  }

  async balances(): Promise<Map<Address, bigint>> {
    return this.sum((n) => n.own || !!this.cfg.spendReceived);
  }

  async pending(): Promise<Map<Address, bigint>> {
    return this.sum((n) => !n.own);
  }

  /** Every spendable note, largest first. */
  ownNotes(asset?: Address): OwnedGloamNote[] {
    return [...this.notes.values()].filter((n) => (n.own || this.cfg.spendReceived) && (!asset || n.asset.toLowerCase() === asset.toLowerCase())).sort((a, b) => (a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0));
  }

  /** Notes this account held that have since been spent (seen in this session's syncs). */
  private spentNotes = new Map<string, OwnedGloamNote>();

  /** Spent notes this session saw: a claim link's account uses them to show who claimed and where it went. */
  spentNoteList(asset?: Address): OwnedGloamNote[] {
    return [...this.spentNotes.values()].filter((n) => !asset || n.asset.toLowerCase() === asset.toLowerCase());
  }

  private sum(pick: (n: OwnedGloamNote) => boolean) {
    const m = new Map<Address, bigint>();
    for (const n of this.notes.values()) if (pick(n) && n.amount > 0n) m.set(n.asset, (m.get(n.asset) ?? 0n) + n.amount);
    return m;
  }

  // ── actions ────────────────────────────────────────────────────────────

  /**
   * `deposit`, when given, makes the deposit itself from the note's commitment and proof (an auction's claimPrivate,
   * which shields a winner's tokens into this vault in the claim): no approve or shieldBound is sent here.
   */
  async shield(wallet: WalletClient, asset: Address, amount: bigint, onStatus: Status = () => {}, deposit?: (commitment: Hex, proof: Hex) => Promise<Hex>): Promise<Hex[]> {
    const pub = this.cfg.publicClient;
    const n = await this.freshOwn(asset, amount);
    this.remember(n); // before the deposit: found on the next sync whatever happens after it lands
    onStatus("Proving the deposit");
    const { proofBytes } = await this.cfg.provers.shield({ commitment: n.commitment.toString(), amount: amount.toString(), asset: assetField(asset).toString(), secret: n.secret.toString() });
    const hashes: Hex[] = [];
    const send = async (to: Address, data: Hex, value = 0n, gas?: bigint) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const h = await wallet.sendTransaction({ account: wallet.account!, chain: wallet.chain, to, data, value, ...(gas ? { gas } : {}) } as any);
      const r = await pub.waitForTransactionReceipt({ hash: h });
      if (r.status !== "success") throw new Error(`deposit step reverted (${h})`);
      hashes.push(h);
    };
    if (deposit) {
      onStatus("Depositing");
      const h = await deposit(h32(n.commitment), proofBytes as Hex);
      const r = await pub.waitForTransactionReceipt({ hash: h });
      if (r.status !== "success") throw new Error(`deposit step reverted (${h})`);
      hashes.push(h);
    } else {
      if (asset !== zeroAddress) {
        onStatus("Approving the vault");
        await send(asset, encodeFunctionData({ abi: ERC20_APPROVE, functionName: "approve", args: [this.cfg.pool, amount] }));
      }
      onStatus("Depositing");
      // The deposit itself is public (it comes from the wallet); the memo goes through the relayer like everything else.
      await send(this.cfg.pool, encodeFunctionData({ abi: GLOAM_POOL_ABI, functionName: "shieldBound", args: [asset, amount, h32(n.commitment), proofBytes] }), asset === zeroAddress ? amount : 0n, depositGas(wallet.chain?.id, this.isPq()));
    }
    const tickets = [await this.selfTicket(n)];
    let memo: Hex | null = null;
    try {
      memo = await this.post(n.commitment, tickets, onStatus);
    } catch {
      // the relay refused (its memo budget is shared by everyone): the wallet that paid the deposit posts it instead
      try {
        onStatus("Posting the sealed note from your wallet");
        await send(this.cfg.payMemo, encodeFunctionData({ abi: GLOAM_MEMO_ABI, functionName: "postMemo", args: [h32(n.commitment), toHex(new TextEncoder().encode(tickets.join("\n")))] }));
      } catch {
        memo = await this.postSafe(n.commitment, tickets, onStatus); // queued for a later sync
      }
    }
    if (memo) hashes.push(memo);
    return hashes;
  }

  /**
   * One 1-in 2-out transfer. `pay` goes to `payTo`: a receive tag, this account (undefined), or a claim link's note
   * ({ secret }: the link carries the secret; a copy sealed to this account lets any of its devices take it back).
   */
  private async transferOne(n: OwnedGloamNote, pay: bigint, payTo: string | { secret: bigint } | undefined, onStatus: Status): Promise<Hex[]> {
    const path = await this.pathOf(n.commitment);
    const change = await this.freshOwn(n.asset, n.amount - pay);
    let paySecret: bigint;
    let payCommitment: bigint;
    let payTicket: string;
    let mine: Awaited<ReturnType<GloamCore["freshOwn"]>> | null = null;
    if (payTo && typeof payTo === "object") {
      paySecret = payTo.secret;
      payCommitment = await gloam.noteCommitmentPoseidon(paySecret, pay, n.asset);
      const pack = gloam.encodeNotePackage({ pool: this.cfg.pool, asset: n.asset, amountWei: pay.toString(), secret: h32(paySecret), commitment: h32(payCommitment), chainId: this.cfg.chainId });
      payTicket = await gloam.sealToReceiveTag(LINK_PREFIX + pack, this.keys.pqReceiveTag);
    } else if (payTo) {
      paySecret = await gloam.randomSecretField();
      payCommitment = await gloam.noteCommitmentPoseidon(paySecret, pay, n.asset);
      const pack = gloam.encodeNotePackage({ pool: this.cfg.pool, asset: n.asset, amountWei: pay.toString(), secret: h32(paySecret), commitment: h32(payCommitment), chainId: this.cfg.chainId });
      payTicket = await gloam.sealToReceiveTag(pack, payTo);
    } else {
      mine = await this.freshOwn(n.asset, pay);
      paySecret = mine.secret;
      payCommitment = mine.commitment;
      payTicket = await this.selfTicket(mine);
    }
    onStatus("Proving the private send");
    const { proofBytes } = await this.cfg.provers.transfer({
      root: path.root.toString(),
      nullifier: n.nullifier.toString(),
      newCommitment0: payCommitment.toString(),
      newCommitment1: change.commitment.toString(),
      secretIn: n.secret.toString(),
      amountIn: n.amount.toString(),
      asset: assetField(n.asset).toString(),
      pathElements: path.pathElements.map((x: bigint) => x.toString()),
      pathIndices: path.pathIndices.map(String),
      secretPay: paySecret.toString(),
      amountPay: pay.toString(),
      secretChange: change.secret.toString(),
      amountChange: (n.amount - pay).toString(),
    });
    // the new own notes are known before anything is sent, so they're found even if the answer never comes back
    if (mine) this.remember(mine);
    this.remember(change);
    onStatus("Sending");
    let tx: Hex | null = null;
    try {
      tx = await this.cfg.submit({
        kind: "transfer",
        to: this.cfg.pool,
        data: encodeFunctionData({ abi: GLOAM_POOL_ABI, functionName: "transfer", args: [proofBytes, h32(path.root), h32(n.nullifier), [h32(payCommitment), h32(change.commitment)]] }),
      });
    } catch (e) {
      if (!(await this.landedAnyway(n.nullifier, { commitment: change.commitment }))) throw e;
      onStatus("It went through, though the relay's answer was lost");
    }
    this.notes.delete(h32(n.commitment));
    const tickets = [payTicket];
    if (change.amount > 0n) tickets.push(await this.selfTicket(change));
    const memo = await this.postSafe(payCommitment, tickets, onStatus);
    // the payer knows the payment note's secret: kept so it can prove the payment later (a receipt), never sent anywhere
    if (!mine) this.sent.push({ commitment: payCommitment, secret: paySecret, asset: n.asset, amount: pay, txHash: tx ?? "0x" });
    return [tx, memo].filter((x): x is Hex => !!x);
  }

  private sent: SentPayment[] = [];

  /**
   * Payments this account sent in this session, with each payment note's secret, so the app can store them and prove a
   * payment later (proveReceipt). Whoever holds a secret can spend that payment until the payee sweeps it, so store
   * them as carefully as the account itself.
   */
  sentPayments(): SentPayment[] {
    return [...this.sent];
  }

  /** @internal */ async pathOf(commitment: bigint) {
    // FAST: the tree read a moment ago serves (its root is one the vault still knows); read again only for a new note
    await this.readTree(TREE_FRESH_MS);
    let p = await this.tree.pathForCommitment(h32(commitment));
    if (!p) {
      await this.readTree();
      p = await this.tree.pathForCommitment(h32(commitment));
    }
    if (!p) throw new Error("That note is not in the vault yet. Sync and try again.");
    return p;
  }

  /** Picks notes for `amount`: one note if one is big enough, else the largest ones (one piece each). */
  plan(asset: Address, amount: bigint): { note: OwnedGloamNote; take: bigint }[] {
    const notes = this.ownNotes(asset);
    const one = [...notes].reverse().find((n) => n.amount >= amount);
    if (one) return [{ note: one, take: amount }];
    const out: { note: OwnedGloamNote; take: bigint }[] = [];
    let left = amount;
    for (const n of notes) {
      if (left === 0n) break;
      const take = n.amount < left ? n.amount : left;
      out.push({ note: n, take });
      left -= take;
    }
    if (left > 0n) throw new Error("Not enough private balance.");
    return out;
  }

  // ── escrow building blocks (swaps, bids, batch orders, drop bids) ─────

  /** Remembers a note this account made, until sync finds it in the tree. */
  track(c: { commitment: bigint; asset: Address; amount: bigint; secret: bigint }) {
    if (!this.candidates.some((x) => x.commitment === c.commitment)) this.candidates.push({ ...c, own: true });
  }

  /** One own note of exactly `amount`, splitting a larger one first when none matches (one extra transfer). */
  /** @param exclude commitments of notes not to use (already set aside for something else) */
  async exactNote(asset: Address, amount: bigint, onStatus: Status = () => {}, exclude: Set<bigint> = new Set()): Promise<OwnedGloamNote> {
    await this.sync(onStatus);
    const free = () => this.ownNotes(asset).filter((n) => !exclude.has(n.commitment));
    const hit = free().find((n) => n.amount === amount);
    if (hit) return hit;
    const big = [...free()].reverse().find((n) => n.amount > amount);
    if (!big) throw new Error("Not enough private balance in one note for this.");
    await this.transferOne(big, amount, undefined, onStatus);
    // the split has landed (transferOne waited for it), but a read can come back a little behind under load (a node
    // answering from a block back, a count that doesn't match yet): read again a few times before giving up
    for (let i = 0; i < 6; i++) {
      await this.sync(onStatus);
      const n = free().find((x) => x.amount === amount);
      if (n) return n;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
    throw new Error(`split did not land: the vault shows ${this.tree.leafCount} notes read up to block ${this.tree.scannedTo - 1n}, and none of yours is ${amount}`);
  }

  /**
   * Own notes that add up to exactly `amount`, the largest first: one when a single note holds it (split first if it's
   * bigger), else as many whole notes as it takes, the last one split to fit.
   */
  async notesFor(asset: Address, amount: bigint, onStatus: Status = () => {}): Promise<OwnedGloamNote[]> {
    await this.sync(onStatus);
    const plan = this.plan(asset, amount);
    const whole = plan.filter((p) => p.take === p.note.amount).map((p) => p.note);
    const part = plan.find((p) => p.take < p.note.amount);
    if (!part) return whole;
    return [...whole, await this.exactNote(asset, part.take, onStatus, new Set(whole.map((n) => n.commitment)))];
  }

  /** The unshield proof that spends `note` (whole) to `to`, without sending it. An escrow call carries it. */
  async spendProof(note: OwnedGloamNote, to: Address, onStatus: Status = () => {}) {
    const path = await this.pathOf(note.commitment);
    onStatus("Proving the spend");
    const { proofBytes } = await this.cfg.provers.unshield({
      root: path.root.toString(),
      nullifier: note.nullifier.toString(),
      asset: assetField(note.asset).toString(),
      amount: note.amount.toString(),
      recipient: BigInt(to).toString(),
      secret: note.secret.toString(),
      pathElements: path.pathElements.map((x: bigint) => x.toString()),
      pathIndices: path.pathIndices.map(String),
    });
    return { proof: proofBytes, root: h32(path.root), nullifier: h32(note.nullifier), asset: note.asset, amount: note.amount };
  }

  /** @internal Pays `note` (whole) to an escrow's address in its own transaction: one of several notes for one swap. */
  async payEscrow(note: OwnedGloamNote, to: Address, onStatus: Status = () => {}): Promise<Hex | null> {
    const s = await this.spendProof(note, to, onStatus);
    try {
      return await this.cfg.submit({ kind: "unshield", to: this.cfg.pool, data: encodeFunctionData({ abi: GLOAM_POOL_ABI, functionName: "unshield", args: [s.proof as Hex, s.root, s.nullifier, note.asset, to, note.amount] }) });
    } catch (e) {
      if (!(await this.landedAnyway(note.nullifier, { to }))) throw e;
      return null;
    }
  }

  /**
   * @internal Moves an unspent note of this account into a fresh one of the same amount (a private send to itself).
   * Null when the note is spent or not this account's.
   */
  async renewNote(nullifier: Hex, onStatus: Status = () => {}): Promise<Hex[] | null> {
    await this.sync(onStatus);
    const spent = await this.cfg.publicClient.readContract({ address: this.cfg.pool, abi: GLOAM_POOL_ABI, functionName: "isSpent", args: [nullifier] });
    if (spent) return null;
    const note = [...this.notes.values()].find((n) => h32(n.nullifier).toLowerCase() === nullifier.toLowerCase());
    if (!note) return null;
    onStatus("Refreshing the note of a trade that didn't finish");
    const hashes = await this.transferOne(note, note.amount, undefined, onStatus);
    await this.sync(onStatus);
    return hashes;
  }

  /** A note of exactly `amount` of `asset` for this account, with its shield proof, for an escrow to deposit. */
  async depositFor(asset: Address, amount: bigint) {
    const n = await this.freshOwn(asset, amount);
    this.remember(n); // an escrow may deposit it whenever its call lands: found on the next sync whatever the answer was
    const { proofBytes } = await this.cfg.provers.shield({ commitment: n.commitment.toString(), amount: amount.toString(), asset: assetField(asset).toString(), secret: n.secret.toString() });
    const ticket = await this.selfTicket(n);
    // its memo waits until the note is in the vault (announce posts it then; otherwise a later sync does)
    this.unposted.push({ commitment: h32(n.commitment), tickets: [ticket], at: Date.now() });
    this.savePending();
    return { deposit: { proof: proofBytes, commitment: h32(n.commitment), asset, amount }, note: n, ticket };
  }

  /**
   * A one-time key for one escrow action, made from this account's seed and the note it spends, so it says nothing
   * about the account and any device that holds the signature can make it again.
   */
  exitKeyFor(nullifier: Hex): Hex {
    const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const k = BigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "bytes32" }], ["cloak-gloam-exit-v1", this.keys.noteSeed, nullifier])));
    return toHex((k % (n - 1n)) + 1n, { size: 32 });
  }

  /**
   * This account's key for signing comments: the same on every device and every proposal, so a commenter keeps one
   * name, and made from the seed alone, so it says nothing about the wallet or the notes.
   */
  commentKey(): Hex {
    const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const k = BigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }], ["cloak-comments-v1", this.keys.noteSeed])));
    return toHex((k % (n - 1n)) + 1n, { size: 32 });
  }

  get config() {
    return this.cfg;
  }

  /** Whether this vault checks post-quantum proofs. */
  isPq(): boolean {
    if (this.cfg.pq !== undefined) return this.cfg.pq;
    try {
      return gloam.proofSystemOf(this.cfg.chainId, this.cfg.pool) === "pq";
    } catch {
      return false;
    }
  }

  // ── claim links ────────────────────────────────────────────────────────

  /**
   * A claim link: `amount` moves into a note whose secret the link carries (Gloam's gloam1. note package, which
   * Gloam's own app opens too). Whoever opens the link first takes it; until then this account can take it back.
   */
  async createClaimLink(asset: Address, amount: bigint, onStatus: Status = () => {}): Promise<{ link: string; commitment: Hex; txHashes: Hex[] }> {
    await this.sync(onStatus);
    const [p] = this.plan(asset, amount);
    if (p.take !== amount) throw new Error("A claim link is paid from one note: not enough in a single note.");
    const secret = await gloam.randomSecretField();
    const commitment = await gloam.noteCommitmentPoseidon(secret, amount, asset);
    const txHashes = await this.transferOne(p.note, amount, { secret }, onStatus);
    const link = gloam.encodeNotePackage({ pool: this.cfg.pool, asset, amountWei: amount.toString(), secret: h32(secret), commitment: h32(commitment), chainId: this.cfg.chainId });
    this.linkPacks.set(h32(commitment).toLowerCase(), link);
    return { link, commitment: h32(commitment), txHashes };
  }

  /**
   * Pay `amount` into a note whose secret the caller chose (a v2 link's share: docs/specs/PAYMENT-LINKS-V2.md). A copy
   * of the note is sealed to this account, so any of its devices can take it back. The vault refuses a commitment it
   * has seen, so paying the same share twice fails instead of paying twice.
   */
  async payToSecret(asset: Address, amount: bigint, secret: bigint, onStatus: Status = () => {}): Promise<{ commitment: Hex; txHashes: Hex[] }> {
    await this.sync(onStatus);
    const [p] = this.plan(asset, amount);
    if (!p || p.take !== amount) throw new Error("Each share is paid from one note: not enough in a single note. Make the shares smaller or send fewer at once.");
    const txHashes = await this.transferOne(p.note, amount, { secret }, onStatus);
    return { commitment: h32(await gloam.noteCommitmentPoseidon(secret, amount, asset)), txHashes };
  }

  /**
   * Spend one known bearer note (a v2 link's share) in full: to a wallet (`0x…`, an unshield) or into a private
   * account (a receive tag). No sync: only the vault's tree is read, for the proof. Throws if it's already spent.
   */
  async spendBearer(note: { asset: Address; amount: bigint; secret: bigint }, to: string, onStatus: Status = () => {}): Promise<Hex[]> {
    const commitment = await gloam.noteCommitmentPoseidon(note.secret, note.amount, note.asset);
    const nullifier = await gloam.noteNullifierPoseidon(note.secret, commitment);
    const spent = await this.cfg.publicClient.readContract({ address: this.cfg.pool, abi: GLOAM_POOL_ABI, functionName: "isSpent", args: [h32(nullifier)] });
    if (spent) throw new Error("already spent");
    const n: OwnedGloamNote = { asset: note.asset, amount: note.amount, secret: note.secret, commitment, nullifier, own: false };
    if (!to.startsWith("0x")) {
      gloam.assertReceiveTag(to, "recipient");
      return this.transferOne(n, note.amount, to, onStatus);
    }
    const path = await this.pathOf(commitment);
    onStatus("Proving the withdrawal");
    const { proofBytes } = await this.cfg.provers.unshield({
      root: path.root.toString(),
      nullifier: nullifier.toString(),
      asset: assetField(note.asset).toString(),
      amount: note.amount.toString(),
      recipient: BigInt(to).toString(),
      secret: note.secret.toString(),
      pathElements: path.pathElements.map((x: bigint) => x.toString()),
      pathIndices: path.pathIndices.map(String),
    });
    onStatus("Withdrawing");
    try {
      return [await this.cfg.submit({ kind: "unshield", to: this.cfg.pool, data: encodeFunctionData({ abi: GLOAM_POOL_ABI, functionName: "unshield", args: [proofBytes, h32(path.root), h32(nullifier), note.asset, to as Address, note.amount] }) })];
    } catch (e) {
      if (!(await this.landedAnyway(nullifier, { to: to as Address }))) throw e;
      onStatus("It went through, though the relay's answer was lost");
      return [];
    }
  }

  /** Take a claim link into this account (a sweep). The same call takes back an unclaimed link of one's own. */
  async claimLink(link: string, onStatus: Status = () => {}): Promise<{ amount: bigint; asset: Address; txHashes: Hex[] }> {
    const pack = gloam.decodeNotePackage(link.slice(link.indexOf(gloam.NOTE_PACKAGE_PREFIX)));
    if (pack.pool.toLowerCase() !== this.cfg.pool.toLowerCase()) throw new Error("That link is for another vault.");
    const secret = BigInt(pack.secret);
    const amount = BigInt(pack.amountWei);
    const commitment = await gloam.noteCommitmentPoseidon(secret, amount, pack.asset);
    if (commitment !== BigInt(pack.commitment)) throw new Error("That link is damaged.");
    const nullifier = await gloam.noteNullifierPoseidon(secret, commitment);
    const spent = await this.cfg.publicClient.readContract({ address: this.cfg.pool, abi: GLOAM_POOL_ABI, functionName: "isSpent", args: [h32(nullifier)] });
    if (spent) throw new Error("That link has already been claimed.");
    onStatus("Claiming");
    const txHashes = await this.transferOne({ asset: pack.asset, amount, secret, commitment, nullifier, own: false }, amount, undefined, onStatus);
    await this.sync(onStatus);
    return { amount, asset: pack.asset, txHashes };
  }

  /** Claim links this account made, with whether each is still open. */
  async links(): Promise<{ link: string; commitment: Hex; amount: bigint; asset: Address; open: boolean }[]> {
    const out = [];
    for (const [c, link] of this.linkPacks) {
      const pack = gloam.decodeNotePackage(link);
      const nullifier = await gloam.noteNullifierPoseidon(BigInt(pack.secret), BigInt(pack.commitment));
      const spent = await this.cfg.publicClient.readContract({ address: this.cfg.pool, abi: GLOAM_POOL_ABI, functionName: "isSpent", args: [h32(nullifier)] });
      out.push({ link, commitment: c as Hex, amount: BigInt(pack.amountWei), asset: pack.asset, open: !spent });
    }
    return out;
  }

  /**
   * FAST: the sync before a spend. Received payments are swept first only when what's spendable now isn't enough (or
   * for "max", which spends them too): a sweep is a whole private transfer before this one. Otherwise the next plain
   * sync sweeps them, as it always has.
   */
  private async syncToSpend(asset: Address, amount: bigint | "max", onStatus: Status, full = false): Promise<boolean> {
    if (amount === "max") {
      await this.sync(onStatus);
      return false;
    }
    const enough = () => this.ownNotes(asset).reduce((a, n) => a + n.amount, 0n) >= amount;
    // FAST: synced a moment ago: the notes held are right but for this account's own new notes, which a tree read finds
    if (!full && this.isFresh()) {
      await this.takeOwnLanded();
      if (enough()) return true;
    }
    await this.sync(onStatus, { sweep: false });
    if (!enough()) await this.sync(onStatus);
    return false;
  }

  /** The last full sync is recent enough to spend from what's held (`spendFreshMs`). */
  isFresh(): boolean {
    const ms = this.cfg.spendFreshMs ?? 60_000;
    return ms > 0 && this.syncedAt > 0 && Date.now() - this.syncedAt <= ms;
  }

  /**
   * FAST: the light part of a sync, after this account's own transfer landed: the tree read and the notes now in it
   * kept. No memo scan and no spent reads (the next full sync does those).
   */
  async takeOwnLanded(): Promise<void> {
    await this.readTree(TREE_FRESH_MS);
    await this.takeLanded();
  }

  /**
   * Candidates now in the tree become notes. Only those are taken off the list, at the end: a sync or a ticket running
   * alongside (the background sweep and a payment, say) can add candidates meanwhile, and none of them is dropped.
   */
  private async takeLanded(): Promise<void> {
    const landed = new Set<(typeof this.candidates)[number]>();
    for (const c of [...this.candidates]) {
      if (!this.tree.indexByCommitment.has(h32(c.commitment).toLowerCase())) continue;
      this.notes.set(h32(c.commitment), { ...c, nullifier: await gloam.noteNullifierPoseidon(c.secret, c.commitment) });
      landed.add(c);
    }
    if (landed.size) this.candidates = this.candidates.filter((c) => !landed.has(c));
  }

  /** The vault refused a spend because what was held was out of date (spent elsewhere, or an old tree). */
  private static stale(e: unknown): boolean {
    const m = String((e as { message?: string })?.message ?? e);
    return /already spent|tree isn't one this vault knows|unknown root|isKnownRoot/i.test(m);
  }

  async send(asset: Address, to: string, amount: bigint, onStatus: Status = () => {}): Promise<SendResult> {
    gloam.assertReceiveTag(to, "recipient");
    if (amount <= 0n) throw new Error("Amount must be positive.");
    let skipped = await this.syncToSpend(asset, amount, onStatus);
    for (;;) {
      const plan = this.plan(asset, amount);
      const txHashes: Hex[] = [];
      try {
        for (const p of plan) txHashes.push(...(await this.transferOne(p.note, p.take, to, onStatus)));
      } catch (e) {
        // spent from notes held without a sync, and they were out of date: sync and try once more, if nothing went out
        if (!skipped || txHashes.length || !GloamCore.stale(e)) throw e;
        skipped = await this.syncToSpend(asset, amount, onStatus, true);
        continue;
      }
      await this.takeOwnLanded(); // FAST: the change note at once, instead of a full sync
      return { txHashes, pieces: plan.length };
    }
  }

  /** Cashes out `amount` to `to` (an exact amount needs a split first when no note matches it). */
  async withdraw(asset: Address, to: Address, amount: bigint | "max", onStatus: Status = () => {}): Promise<Hex[]> {
    return this.exit(asset, to, amount, onStatus);
  }

  async spendTo(asset: Address, escrow: Address, amount: bigint, onStatus: Status = () => {}): Promise<Hex[]> {
    return this.exit(asset, escrow, amount, onStatus);
  }

  private async exit(asset: Address, to: Address, amount: bigint | "max", onStatus: Status): Promise<Hex[]> {
    const skipped = await this.syncToSpend(asset, amount, onStatus);
    try {
      return await this.exitFromHeld(asset, to, amount, onStatus);
    } catch (e) {
      // as send: held notes out of date and nothing sent yet (exitFromHeld marks what went out on the error)
      if (!skipped || (e as { sent?: boolean }).sent || !GloamCore.stale(e)) throw e;
      await this.syncToSpend(asset, amount, onStatus, true);
      return this.exitFromHeld(asset, to, amount, onStatus);
    }
  }

  private async exitFromHeld(asset: Address, to: Address, amount: bigint | "max", onStatus: Status): Promise<Hex[]> {
    const want = amount === "max" ? this.ownNotes(asset).reduce((s, n) => s + n.amount, 0n) : amount;
    if (want <= 0n) throw new Error("Nothing to withdraw.");
    const out: Hex[] = [];
    for (const p of this.plan(asset, want)) {
      let note = p.note;
      if (p.take < note.amount) {
        // split: the exact amount into a fresh note of this account, the rest stays as change
        out.push(...(await this.transferOne(note, p.take, undefined, onStatus).catch((e) => Promise.reject(Object.assign(e, { sent: out.length > 0 })))));
        await this.takeOwnLanded(); // FAST: the split note at once, instead of a full sync
        const split = () => this.ownNotes(asset).find((n) => n.amount === p.take);
        if (!split()) await this.sync(onStatus, { sweep: false }); // a node answering a block behind
        note = split()!;
      }
      const path = await this.pathOf(note.commitment);
      onStatus("Proving the withdrawal");
      const { proofBytes } = await this.cfg.provers.unshield({
        root: path.root.toString(),
        nullifier: note.nullifier.toString(),
        asset: assetField(asset).toString(),
        amount: note.amount.toString(),
        recipient: BigInt(to).toString(),
        secret: note.secret.toString(),
        pathElements: path.pathElements.map((x: bigint) => x.toString()),
        pathIndices: path.pathIndices.map(String),
      });
      onStatus("Withdrawing");
      try {
        out.push(await this.cfg.submit({ kind: "unshield", to: this.cfg.pool, data: encodeFunctionData({ abi: GLOAM_POOL_ABI, functionName: "unshield", args: [proofBytes, h32(path.root), h32(note.nullifier), asset, to, note.amount] }) }));
      } catch (e) {
        if (!(await this.landedAnyway(note.nullifier, { to }))) throw Object.assign(e as object, { sent: out.length > 0 });
        onStatus("It went through, though the relay's answer was lost");
      }
      this.notes.delete(h32(note.commitment));
    }
    return out;
  }
}
