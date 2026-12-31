/**
 * GloamPrivate: Cloak's private account on Gloam, with the same methods and return shapes the site's pages already call
 * on CloakPrivate, so the site keeps its pages and only its backend changes (one setting, `core: "gloam"`).
 *
 * Underneath are two GloamCores made from the same one wallet signature, so one private address (gloamr2., or its classic gloamr1. form) receives in
 * both vaults:
 *   - Gloam's vault, the big shared crowd (HYPE, USDC and what Gloam lists);
 *   - Cloak's launch vault (CloakLaunchVault, Gloam's code and keys), where launch tokens trade from the moment their
 *     launch settles.
 * Balances add up across both. A deposit goes to the launch vault when it takes the asset (so it can trade), else to
 * Gloam's. A send or a cash out draws from Gloam's vault first, then the launch vault.
 *
 * Pages pass a market's `pool` to the money methods. Here a market's pool is its asset (address 0 for HYPE): there is
 * no pool per token, so the pool id just names what to spend.
 *
 * What Gloam's design changes for the pages (shown by the same UI, with different numbers):
 *   - relayFee() is 0: Cloak's relay pays gas (from the launch vault's fee and its own budget);
 *   - afterFee() takes the vault's cash-out fee (0.5% on Elysium);
 *   - a payment received is "pending" until the next sync sweeps it into this account's own note.
 */
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, toBytes, toHex, zeroAddress, type Address, type Hex, type PublicClient, type WalletClient } from "viem";
import * as gloam from "@gloamtrade/sdk";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { ACCOUNT_TYPED_DATA } from "../private/crypto.js";
import { SIGNATURE_FORMS, UnstableSignatureError, canonicalSignature, sameSigner, signatureForms, signatureInForm, type SignatureForm, type SignatureFormStore } from "./sigForms.js";
import { secureRandom, splitAmount, type ScheduledPiece, type Status } from "../private/common.js";
import { GloamCore, gloamKeysFromSignature, type GloamAccountKeys, type GloamCoreConfig, type OwnedGloamNote } from "./gloam.js";
import { announce, finishPending, hasPockets, hypeCoreOf, launchRoute, launchRouteV4, launchSwap, type LaunchRecord } from "./launchVault.js";
import { resolvePayee } from "./gloamNames.js";
import { notesFor, type HolderProver } from "./gloamProofs.js";
import { quoteV4ExactOut, routeV5CL, routeV5V4, vaultForV5 } from "./routerV5.js";
import type { GovChoice, GovRecord } from "./gloamGovern.js";
import { gloamFundsContext, type FundsProof } from "../private/funds.js";

export interface GloamPrivateConfig {
  publicClient: PublicClient;
  chainId: number;
  /** Gloam's vault (or omit it until Gloam's vault is live on this chain). */
  /** Gloam's vault. `pq` and `provers` for a post-quantum vault (its own provers; the base `provers` stay Groth16
   *  for the old vaults). */
  gloamVault?: { pool: Address; poolBlock: bigint; pq?: boolean; provers?: GloamCoreConfig["provers"] };
  /**
   * Old vaults whose money moves into the post-quantum vault (docs/POSTQUANTUM-MIGRATION.md section 3), each
   * with its move router (Gloam's GloamVaultMigrate, old vault to `gloamVault`). Read only to list and move what's in
   * them: never deposited into or spent from any other way. Their provers are the base `provers` unless given. `pq`: the
   * vault checks post-quantum proofs too (a later set of contracts replaced it); without it, Groth16.
   */
  legacyVaults?: { pool: Address; poolBlock: bigint; router: Address; pq?: boolean; provers?: GloamCoreConfig["provers"] }[];
  /** Cloak's launch vault (`pq` on the post-quantum baseline, where it checks post-quantum proofs). */
  launchVault?: { pool: Address; poolBlock: bigint; pq?: boolean };
  /** Cloak's ecosystem vault (CloakEcosystemVault): admitted outside tokens such as KNTQ, traded through `router`. */
  ecosystemVault?: { pool: Address; poolBlock: bigint; pq?: boolean };
  payMemo: Address;
  provers: GloamCoreConfig["provers"];
  submit: GloamCoreConfig["submit"];
  /** WHYPE: the token the pages use for HYPE (hypeMarket.token). */
  whype: Address;
  /** CloakLaunchSwap and the Uniswap V2 factory it trades through. */
  launchSwap?: Address;
  /**
   * CloakLaunchSwapV4: private swaps through Cloak launches' own Uniswap v4 pools (their CloakV4Market). When set, a
   * launch token's market is its auction's market, quoted and routed through it; launchSwap (V2) is the fallback.
   */
  launchSwapV4?: Address;
  /**
   * CloakRouterV4: when set, HYPE lives in Gloam's vault and launch tokens in the launch vault. A buy spends HYPE from
   * Gloam's vault and lands the token in the launch vault; a sell does the reverse.
   */
  router?: Address;
  /**
   * Uniswap v4's PoolManager: plain pools' prices are read from it (USDC's HYPE pool, outside tokens' pools). Without
   * it they're read through the ecosystem vault's poolState().
   */
  poolManager?: Address;
  /** CloakGloamBatcher on the launch vault (rounds through Uniswap V2 pairs). */
  batcher?: Address;
  /** CloakGloamBatcherV4 on the launch vault: rounds through launches' own v4 pools (their CloakV4Market). */
  batcherV4?: Address;
  /** CloakGloamReceive: receive addresses anyone can pay, moved into the private balance by the app. */
  receive?: Address;
  /** CloakGloamBids on the launch vault: sealed bids paid from the private balance. */
  bids?: Address;
  /** CloakGloamBids on launch vault 2, for premium launches (their tokens are admitted there). */
  premiumBids?: Address;
  /**
   * CloakRouterV5: when set, every private trade goes through it, and the vault an asset trades from is the one the
   * router names (vaultFor). Its two new vaults are opened as accounts too, so what lands there shows in the balance.
   */
  routerV5?: Address;
  /** The launch hooks whose pools launch vault 2's tokens trade in (the premium launch hook), read with keyFor. */
  launchHooks?: Address[];
  /**
   * Launches into Ramses (docs/specs/RAMSES-LAUNCHES.md): the CloakRamsesSeeders whose launches' tokens trade in their
   * 2% Ramses pools (read with launchOf), Ramses' QuoterV2, and the WHYPE Ramses pools pair with (Elysium's, not Cloak's).
   */
  ramsesSeeders?: Address[];
  ramsesQuoter?: Address;
  ramsesWhype?: Address;
  /** CloakLaunchVault2 (premium launches) and CloakEcosystemVault2, read with routerV5. */
  launchVault2?: { pool: Address; poolBlock: bigint; pq?: boolean };
  ecosystemVault2?: { pool: Address; poolBlock: bigint; pq?: boolean };
  /** Sweep received payments on every sync (default true). Tools that read without sending turn it off and sweep with syncAll({ sweep: true }). */
  /** See GloamCoreConfig.memoInBackground: post sealed memos after the action returns (the site turns it on). */
  memoInBackground?: boolean;
  /** See GloamCoreConfig.spendFreshMs: spend from notes held when the last full sync is this recent (default 60 s). */
  spendFreshMs?: number;
  autoSweep?: boolean;
  /** A claim link's account: spend received payments directly, never sweep them (see GloamCoreConfig). */
  spendReceived?: boolean;
  /**
   * Where this device keeps, per vault, notes made but not yet seen in the vault and memos not yet posted (no secrets,
   * see GloamCoreConfig.pendingStore). Without it they're kept for this session only.
   */
  pendingStore?: (vault: Address) => { load(): string | null; save(s: string): void };
  /** Where the app keeps per-action records for finishPending (a swap's leftover, a bid, a batch order). */
  records?: { load(): LaunchRecord[]; save(r: LaunchRecord[]): void };
  /** Where the app keeps this account's governance actions (votes, proposals, deposits), to change or bring them back. */
  govRecords?: { load(): GovRecord[]; save(r: GovRecord[]): void };
  logChunk?: bigint;
}

/** The market shape the pages read (CloakPrivate's PrivateMarket). */
export interface GloamMarket {
  token: Address;
  pool: Address;
  pair: Address | null;
  symbol?: string;
  decimals?: number;
  /** traded through its launch's Uniswap v4 pool (pair is the CloakV4Market) */
  v4?: boolean;
  /** an outside token in the ecosystem vault, traded through this plain native-HYPE v4 pool (via the router) */
  ecoKey?: PoolKeyV4;
  /** an asset in Gloam's vault (USDC) with a plain native-HYPE v4 pool, traded through the router */
  hypeKey?: PoolKeyV4;
  /** a launch token in launch vault 2 (premium launches), traded through its launch's v4 pool via router V5 */
  v4Key?: PoolKeyV4;
  /** a launch token in launch vault 2 whose launch settled into Ramses: its 2% Ramses pool, traded via router V5 (kind 2) */
  clPool?: Address;
  clSpacing?: number;
}

/** A Uniswap v4 pool key. */
export type PoolKeyV4 = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

const RAMSES_SEEDER = parseAbi(["function launchOf(address token) view returns ((address pool, uint256 tokenId, address feeTo, uint64 listedAt))"]);
const CL_POOL = parseAbi(["function tickSpacing() view returns (int24)"]);
const POOL_ID_OF = parseAbi(["function poolIdOf(address token) view returns (bytes32)"]);
/** Ramses' QuoterV2: Uniswap's, with a pool's tick spacing where Uniswap has its fee. */
const RAMSES_QUOTER = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const EXTSLOAD = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const POOL_KEY_TYPE = [{ type: "tuple", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] }] as const;

const ECO = parseAbi([
  "function ecosystemTokensCount() view returns (uint256)",
  "function ecosystemTokens(uint256) view returns (address)",
  "function poolKeyOf(address) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))",
  "function poolState((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key) view returns (uint160 sqrtPriceX96, uint128 liquidity)",
]);

const ERC20 = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);
const VAULT = parseAbi(["function withdrawFeeBps() view returns (uint16)", "function launchTokensCount() view returns (uint256)", "function launchTokens(uint256) view returns (address)"]);
const V2 = parseAbi(["function factory() view returns (address)", "function getPair(address, address) view returns (address)", "function token0() view returns (address)", "function getReserves() view returns (uint112, uint112, uint32)"]);
/** The router's fee on the input of a swap out of Gloam's vault, taken before it runs. Routers before Dec 23 have none. */
const INPUT_FEE = [{ type: "function", name: "inputFee", stateMutability: "view", inputs: [{ name: "assetIn", type: "address" }, { name: "assetOut", type: "address" }, { name: "available", type: "uint256" }], outputs: [{ name: "fee", type: "uint256" }, { name: "to", type: "address" }] }] as const;
/** The router's fee on top of a note of `amountOut` (0 where the input pays instead, and on earlier routers' buys). */
const TRADE_FEE = [{ type: "function", name: "tradeFee", stateMutability: "view", inputs: [{ name: "assetIn", type: "address" }, { name: "assetOut", type: "address" }, { name: "amountOut", type: "uint256" }], outputs: [{ name: "fee", type: "uint256" }, { name: "to", type: "address" }] }] as const;

const V4MARKET = parseAbi([
  "function reserveHype() view returns (uint256)",
  "function reserveToken() view returns (uint256)",
  "function getAmountOut(uint256 amountIn, uint256 rIn, uint256 rOut) view returns (uint256)",
  "function key() view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))",
]);
const RECEIVE = parseAbi([
  "function boxOf(address ownerKey, uint256 n) view returns (address)",
  "function shieldDigest(address box, address vault, address asset, uint256 amount, bytes32 commitment) view returns (bytes32)",
  "function shield(address ownerKey, uint256 n, address vault, address asset, uint256 amount, bytes32 commitment, bytes proof, bytes signature)",
]);
const BATCH = parseAbi([
  "function place((bytes proof, bytes32 root, bytes32 nullifier, address asset, uint256 amount) s, (bytes32 nullifier, address token, bool buy, uint128 size, address ownerKey, address fallbackTo) k) returns (bytes32)",
  "function escrowFor((bytes32 nullifier, address token, bool buy, uint128 size, address ownerKey, address fallbackTo) k) view returns (address)",
  "function currentRound() view returns (uint64)",
  "function roundSecs() view returns (uint256)",
  "function marketOf(address) view returns (address)",
  "function orders(bytes32) view returns (address token, uint64 round, bool buy, bool paid, uint128 net)",
  "function batches(address, uint64) view returns (uint128 buyHype, uint128 sellTokens, uint128 tokensForBuyers, uint128 hypeForSellers, uint256 spotStart, uint64 settledAt, bool settled, bool cancelled, uint256 cumStart, uint64 tStart)",
]);

const UNSHIELD = parseAbi(["function unshield(bytes proof, bytes32 root, bytes32 nullifier, address asset, address to, uint256 amount)"]);

const lc = (a: string) => a.toLowerCase();
/** A v4 pool key's fee with this bit set is dynamic: the hook sets it (v4-core LPFeeLibrary.DYNAMIC_FEE_FLAG). */
const DYNAMIC_FEE_FLAG = 0x800000;
const NOT_YET = "This part of Cloak isn't on the new private layer yet. It's coming soon.";

/** 1, 2 or 5 times a power of ten, largest first, at most `max` of them, adding up to at most `amount`. */
function standardSizes(amount: bigint, max: number): { sizes: bigint[]; rest: bigint } {
  const sizes: bigint[] = [];
  let rest = amount;
  while (sizes.length < max && rest > 0n) {
    let p = 1n;
    while (p * 10n <= rest) p *= 10n;
    const s = rest >= 5n * p ? 5n * p : rest >= 2n * p ? 2n * p : p;
    sizes.push(s);
    rest -= s;
  }
  return { sizes, rest };
}

/**
 * Standard sizes that the notes actually held can pay, one note per order (Gloam spends one note in). Each order is
 * the largest standard size that fits both what's left to place and the largest note, and the notes are then used the
 * way GloamCore.exactNote uses them (an exact note if there is one, else split from the largest). So an amount spread
 * over many notes still goes in, as more, smaller orders.
 */
/** The smallest batch order the batcher takes (its MIN_SIZE): smaller standard sizes stay in the balance. */
export const BATCH_MIN_SIZE = 10n ** 12n;

export function standardSizesFor(amount: bigint, notes: bigint[], max: number, min: bigint = BATCH_MIN_SIZE): { sizes: bigint[]; rest: bigint } {
  const caps = notes.filter((n) => n > 0n).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const sizes: bigint[] = [];
  let rest = amount;
  while (sizes.length < max && rest > 0n && caps.length) {
    const target = rest < caps[0] ? rest : caps[0];
    const sz = standardSizes(target, 1).sizes[0];
    if (!sz || sz < min) break;
    const exact = caps.indexOf(sz);
    if (exact >= 0) caps.splice(exact, 1);
    else {
      caps[0] -= sz; // split from the largest; the change stays a note
      caps.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    }
    sizes.push(sz);
    rest -= sz;
  }
  return { sizes, rest };
}

/**
 * The batch orders for `amount` when one side of the round still takes `room` (null: not known yet). An amount over a
 * quarter of it goes as one order that fits: orders take about 25 s each, so several spill into the next rounds, and
 * those are refunded once this one has moved the pool's price more than 2%, which takes about a quarter of a round's
 * 4% (live testnet, Dec 22: 6 orders of a round's last 0.00017, 1 filled).
 */
export function batchOrdersFor(amount: bigint, room: bigint | null, notes: bigint[], maxOrders = 6): { sizes: bigint[]; rest: bigint; capped: boolean } {
  const capped = room !== null && room < amount * 4n;
  const { sizes } = standardSizesFor(capped && room < amount ? room : amount, notes, capped ? 1 : maxOrders);
  return { sizes, rest: amount - sizes.reduce((a, s) => a + s, 0n), capped };
}

/** Receive address numbers from here up are fallbacks, one per auction, drop or proposal (GloamPrivate.fallbackIndex). */
export const FALLBACK_INDEX_BASE = 2 ** 40;
/** The fallback tag for a new proposal made on the UTC day of `unixSecs` (its number isn't known when it's made). */
export const fallbackDayTag = (unixSecs: number): bigint => (1n << 64n) + BigInt(Math.floor(unixSecs / 86_400));

/**
 * Price impact in basis points from two quotes: `out` for `amountIn` and `probeOut` for `probe` (a thousandth of it),
 * fees in both so they cancel. The rate ratio is scaled by 10,000 before comparing (the first version compared it
 * unscaled and read 0 for nearly every trade, second pass F-22). Null when the probe's output is too small to measure
 * against (under 10,000 units).
 */
export function impactFromQuotes(out: bigint, probeOut: bigint, amountIn: bigint, probe: bigint): number | null {
  if (probe <= 0n || amountIn <= 0n || probeOut < 10_000n) return null;
  const ratio = (out * probe * 10_000n) / (probeOut * amountIn);
  return ratio >= 10_000n ? 0 : Number(10_000n - ratio);
}

/**
 * No price-impact limit by default (10,000 = off, Bob Dec 12): the app shows the impact and the person decides. A
 * caller that wants a limit passes `maxImpactBps`; `priceImpactBps` measures it either way.
 */
export const DEFAULT_MAX_IMPACT_BPS = 10_000;

/**
 * Loads the code that private actions use (the prover, bids, drops, governance) ahead of time. Call it once an account
 * is unlocked: an app that fetches these parts on first use and was updated in the meantime would otherwise find them
 * gone in the middle of an action. Failures are ignored, and the parts load on use as before.
 */
export async function warmPrivateCode(): Promise<void> {
  await Promise.allSettled([import("snarkjs"), import("../cloak.js"), import("./gloamBids.js"), import("../drops.js"), import("./gloamGovern.js")]);
}

/** The most notes one trade spends on a router with pockets: each is a proof and a transaction of its own. */
export const MAX_TRADE_NOTES = 8;

/**
 * The pieces of a trade on a router with pockets: whole notes, the largest first, added up into as few swaps as the
 * output's cap (`capIn` of input each) and MAX_TRADE_NOTES allow. `spends` counts the notes over all of them.
 */
export function joinNotes(notes: readonly bigint[], amountIn: bigint, capIn: bigint, maxNotes = MAX_TRADE_NOTES): { parts: bigint[]; spends: number } {
  const parts: bigint[] = [];
  let left = amountIn;
  let piece = 0n;
  let used = 0;
  let spends = 0;
  const close = () => {
    if (piece > 0n) parts.push(piece);
    piece = 0n;
    used = 0;
  };
  if (capIn <= 0n) return { parts: [amountIn], spends: 1 };
  for (const note of notes) {
    for (let room = note; room > 0n && left > 0n; ) {
      const p = [room, capIn - piece, left].reduce((a, b) => (b < a ? b : a));
      piece += p;
      room -= p;
      left -= p;
      used++;
      spends++;
      if (piece === capIn || used === maxNotes) close();
    }
    if (left === 0n) break;
  }
  close();
  return { parts, spends };
}

/** What tells one saved record from another. */
const recordKey = (r: LaunchRecord) => `${r.kind} ${JSON.stringify("id" in r ? r.id : r, (_k, v) => (typeof v === "bigint" ? `${v}` : v))}`.toLowerCase();

export class GloamPrivate {
  readonly kind = "gloam" as const;
  /** Gloam's vault core, then the launch vault core (whichever are configured). */
  readonly cores: GloamCore[];
  /** The old vaults, for moving out only (cfg.legacyVaults). Not in `cores`: no balance, send or deposit uses them. */
  readonly legacy: { core: GloamCore; router: Address }[];
  markets: GloamMarket[] = [];
  private feeBps = new Map<string, bigint>();

  /**
   * Device-cache keys, in CloakKeys' shape (encPub names the account, encPriv keys its encrypted cache on this device),
   * derived from the account seed. Not a vault key: nothing on chain uses them.
   */
  readonly keys: { encPub: Uint8Array; encPriv: Uint8Array };

  /** From the wallet's account signature, or from keys (a claim link's account: `gloamLinkKeys`). */
  constructor(readonly cfg: GloamPrivateConfig, sigOrKeys: Hex | GloamAccountKeys) {
    const keys = typeof sigOrKeys === "string" ? gloamKeysFromSignature(sigOrKeys) : sigOrKeys;
    const encPriv = toBytes(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }], ["cloak-gloam-device-v1", keys.noteSeed])));
    this.keys = { encPriv, encPub: toBytes(keccak256(encPriv)) };
    const base = { publicClient: cfg.publicClient, chainId: cfg.chainId, payMemo: cfg.payMemo, provers: cfg.provers, submit: cfg.submit, logChunk: cfg.logChunk, spendReceived: cfg.spendReceived, autoSweep: cfg.autoSweep, memoInBackground: cfg.memoInBackground, spendFreshMs: cfg.spendFreshMs };
    // each vault opened once (the baseline's router names one launch vault and one ecosystem vault)
    const vaults = [cfg.gloamVault, cfg.launchVault, cfg.ecosystemVault, cfg.launchVault2, cfg.ecosystemVault2].filter((v): v is { pool: Address; poolBlock: bigint; pq?: boolean; provers?: GloamCoreConfig["provers"] } => !!v);
    this.cores = vaults.filter((v, i) => vaults.findIndex((w) => lc(w.pool) === lc(v.pool)) === i).map((v) => new GloamCore({ ...base, pool: v.pool, poolBlock: v.poolBlock, pq: v.pq, provers: v.provers ?? base.provers, pendingStore: cfg.pendingStore?.(v.pool) }, keys));
    if (!this.cores.length) throw new Error("No vault configured.");
    this.legacy = (cfg.legacyVaults ?? []).map((v) => ({ router: v.router, core: new GloamCore({ ...base, pool: v.pool, poolBlock: v.poolBlock, pq: v.pq ?? false, provers: v.provers ?? base.provers, pendingStore: cfg.pendingStore?.(v.pool) }, keys) }));
  }

  /** What this account still holds in each old vault, per asset (synced now). */
  async legacyBalances(onStatus: Status = () => {}): Promise<{ vault: Address; asset: Address; amount: bigint; notes: number }[]> {
    const out: { vault: Address; asset: Address; amount: bigint; notes: number }[] = [];
    await Promise.all(this.legacy.map(({ core }) => core.sync(onStatus)));
    for (const { core } of this.legacy) {
      const by = new Map<string, { asset: Address; amount: bigint; notes: number }>();
      for (const n of core.ownNotes()) {
        const k = n.asset.toLowerCase();
        const x = by.get(k) ?? { asset: n.asset, amount: 0n, notes: 0 };
        x.amount += n.amount;
        x.notes++;
        by.set(k, x);
      }
      for (const x of by.values()) out.push({ vault: core.config.pool, ...x });
    }
    return out;
  }

  /**
   * Move everything this account holds in the old vaults into the post-quantum vault, one note per transaction, through
   * each old vault's move router: the old note's unshield and a new note's deposit (post-quantum) in one call,
   * so either both happen or neither. The old vault's cash-out fee comes off on the way (Gloam's moveAmount). The new
   * note is one of this account's own (found again from the seed on any device) and its memo is posted. Notes the new
   * vault doesn't list stay where they are (`unlisted`), and can still be cashed out of the old vault.
   */
  async moveToPostQuantum(onStatus: Status = () => {}, opts: { vault?: Address } = {}): Promise<{ moved: { vault: Address; asset: Address; amountIn: bigint; amountOut: bigint; txHash: Hex }[]; unlisted: { vault: Address; asset: Address; amount: bigint }[] }> {
    if (!this.cores.some((c) => c.isPq())) throw new Error("No post-quantum vault configured.");
    const pub = this.cfg.publicClient;
    const ROUTER = gloam.VAULT_MOVE_ROUTER_ABI;
    const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function withdrawFeeBps() view returns (uint16)"]);
    const moved: { vault: Address; asset: Address; amountIn: bigint; amountOut: bigint; txHash: Hex }[] = [];
    const unlisted: { vault: Address; asset: Address; amount: bigint }[] = [];
    for (const { core, router } of this.legacy) {
      if (opts.vault && core.config.pool.toLowerCase() !== opts.vault.toLowerCase()) continue;
      const to = (await pub.readContract({ address: router, abi: ROUTER, functionName: "to" })) as Address;
      const from = (await pub.readContract({ address: router, abi: ROUTER, functionName: "from" })) as Address;
      // each old vault moves into its own new vault (Gloam's old vault into Gloam's post-quantum vault, Cloak's old
      // launch vault into the new launch vault): the router names it, and it must be one of this account's post-quantum vaults
      const target = this.cores.find((c) => c.isPq() && c.config.pool.toLowerCase() === to.toLowerCase());
      if (!target || from.toLowerCase() !== core.config.pool.toLowerCase()) throw new Error(`The move router ${router} doesn't go from ${core.config.pool} to one of this account's post-quantum vaults.`);
      await target.sync(onStatus);
      await core.sync(onStatus);
      const feeBps = Number(await pub.readContract({ address: core.config.pool, abi: LIMIT, functionName: "withdrawFeeBps" }));
      const per = new Map<string, bigint>();
      for (const n of core.ownNotes()) {
        const k = n.asset.toLowerCase();
        if (!per.has(k)) per.set(k, (await pub.readContract({ address: target.config.pool, abi: LIMIT, functionName: "depositLimit", args: [n.asset] }))[0]);
      }
      const plan = gloam.planVaultMove(core.ownNotes(), (asset) => (per.get(asset.toLowerCase()) ?? 0n) > 0n, feeBps);
      for (const n of plan.unlisted) unlisted.push({ vault: core.config.pool, asset: n.asset, amount: n.amount });
      for (const n of plan.move) {
        const amountOut = gloam.moveAmount(n.amount, feeBps);
        if (amountOut > (per.get(n.asset.toLowerCase()) ?? 0n)) {
          unlisted.push({ vault: core.config.pool, asset: n.asset, amount: n.amount }); // over the new vault's per-deposit limit
          continue;
        }
        // the new note first, remembered before anything is sent: whatever happens to the call, a sync finds it
        const fresh = await target.freshOwn(n.asset, amountOut);
        target.remember(fresh);
        onStatus("Proving the move");
        const path = await core.pathOf(n.commitment);
        const mv = await gloam.buildVaultMove({
          router,
          secretHex: toHex(n.secret, { size: 32 }),
          amount: n.amount,
          asset: n.asset,
          path,
          feeBps,
          escrowFor: (k) => pub.readContract({ address: router, abi: ROUTER, functionName: "escrowFor", args: [k.nullifier, k.asset, k.amountIn, k.commitment, k.amountOut] }) as Promise<Address>,
          proveUnshield: core.config.provers.unshield as never,
          proveShield: target.config.provers.shield as never,
          newSecret: fresh.secret,
        });
        if (BigInt(mv.newNote.commitment) !== fresh.commitment || mv.newNote.amount !== amountOut) throw new Error("The move's new note isn't the one this account made; nothing was sent.");
        onStatus("Moving to the new vault");
        const txHash = await this.cfg.submit({ kind: "escrow", to: router, data: mv.call.data });
        target.track({ commitment: fresh.commitment, asset: fresh.asset, amount: fresh.amount, secret: fresh.secret });
        await target.postSafe(fresh.commitment, [await target.selfTicket(fresh)], onStatus);
        moved.push({ vault: core.config.pool, asset: n.asset, amountIn: n.amount, amountOut, txHash });
      }
    }
    return { moved, unlisted };
  }

  /**
   * Opens the account from the wallet's account signature (the same request Cloak's own account uses), on every vault.
   *
   * A wallet can write the same signature in more than one form, and each form would make a different account
   * (`sigForms.ts`). So, the first time on a device (nothing in `opts.forms`):
   *   1. it asks for the signature twice and refuses a wallet that signs differently each time
   *      (`UnstableSignatureError`), before anything is made from it;
   *   2. it opens the account under each form of the signature and keeps the first that has something in it, so an
   *      existing account is found whatever form made it;
   *   3. an account with nothing anywhere is made from the standard form (low s, v 27/28), so later sign-ins agree;
   *   4. the form found is kept in `opts.forms`, and later sign-ins on the device ask once and use it directly.
   * `opts.checkStable: false` skips step 1 (one prompt), `opts.search: false` skips step 2 (the signature as given).
   * `standard`: for a wallet known to write one standard signature (an embedded one, such as Google sign-in's), opens
   * that form's account without searching the others.
   */
  static async unlock(wallet: WalletClient, cfg: GloamPrivateConfig, opts: { forms?: SignatureFormStore; checkStable?: boolean; search?: boolean; standard?: boolean; onStatus?: Status } = {}): Promise<GloamPrivate> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sign = async () => (await wallet.signTypedData({ account: wallet.account!, ...ACCOUNT_TYPED_DATA(cfg.chainId) } as any)) as Hex;
    const sig = await sign();
    let remembered: SignatureForm | null | undefined = null;
    try {
      remembered = opts.forms?.get();
    } catch {
      /* no storage: search again */
    }
    if (remembered && SIGNATURE_FORMS.includes(remembered)) return new GloamPrivate(cfg, signatureInForm(sig, remembered));
    if (opts.checkStable !== false && !sameSigner(sig, await sign())) throw new UnstableSignatureError();
    const found: { account: GloamPrivate; form: SignatureForm; sure?: boolean } = opts.standard ? { account: new GloamPrivate(cfg, canonicalSignature(sig)), form: "low-s/27" } : opts.search === false ? { account: new GloamPrivate(cfg, sig), form: "as-signed" } : await GloamPrivate.findAccount(cfg, sig, opts.onStatus);
    try {
      if (found.sure !== false) opts.forms?.set(found.form);
    } catch {
      /* no storage: search again next time */
    }
    return found.account;
  }

  /**
   * The account a signature opens, whatever form made it: the first form whose account has something in a vault
   * (notes, or payments waiting), else a new account from the standard form. The account returned is already synced.
   * `sure` is false when nothing was found but some form couldn't be read (a network failure): the account may be under
   * that form, so the form isn't remembered and the next sign-in looks again.
   */
  static async findAccount(cfg: GloamPrivateConfig, sig: Hex, onStatus: Status = () => {}): Promise<{ account: GloamPrivate; form: SignatureForm; sure: boolean }> {
    const forms = signatureForms(sig);
    const standard = canonicalSignature(sig).toLowerCase();
    let fresh: { account: GloamPrivate; form: SignatureForm } | null = null;
    onStatus("Finding your account");
    // every form at once (each was about 5 s of reads, one after another: 22 s on mainnet, Dec 13); the first form in
    // order that has something wins, as before
    const accounts = forms.map((f) => new GloamPrivate(cfg, f.sig));
    let sure = true;
    const active = await Promise.all(
      accounts.map((a) =>
        a.hasActivity().catch(() => {
          sure = false;
          return false;
        }),
      ),
    );
    for (const [i, f] of forms.entries()) {
      if (active[i]) return { account: accounts[i], form: f.form, sure: true };
      if (f.sig.toLowerCase() === standard) fresh = { account: accounts[i], form: f.form };
    }
    return { ...(fresh ?? { account: new GloamPrivate(cfg, canonicalSignature(sig)), form: "low-s/27" as const }), sure };
  }

  /** True when this account has anything in any vault: unspent notes, or payments waiting to be collected. */
  async hasActivity(): Promise<boolean> {
    await this.syncAll(() => {}, { sweep: false });
    for (const c of this.cores) {
      for (const v of (await c.balances()).values()) if (v > 0n) return true;
      for (const v of (await c.pending()).values()) if (v > 0n) return true;
    }
    return false;
  }

  private get launchCore(): GloamCore | undefined {
    return this.cfg.launchVault ? this.cores.find((c) => lc(c.config.pool) === lc(this.cfg.launchVault!.pool)) : undefined;
  }

  /** The asset a token or pool id names (HYPE's WHYPE and address 0 both mean native HYPE). */
  assetOf(tokenOrPool: Address): Address {
    return lc(tokenOrPool) === lc(this.cfg.whype) ? zeroAddress : tokenOrPool;
  }

  // ── markets ────────────────────────────────────────────────────────────

  async loadMarkets(): Promise<GloamMarket[]> {
    // each vault's tokens side by side (one by one took 3 s on mainnet, Dec 30), listed in the vault's order
    const indices = (n: bigint) => Array.from({ length: Number(n) }, (_, i) => BigInt(i));
    const pub = this.cfg.publicClient;
    const out: GloamMarket[] = [{ token: this.cfg.whype, pool: zeroAddress, pair: null, symbol: "HYPE", decimals: 18 }];
    const lv = this.cfg.launchVault?.pool;
    // the baseline's launch vault is the router's (launchVault2 names it too): its tokens are read below, with their pools
    if (lv && !(this.cfg.launchVault2 && lc(this.cfg.launchVault2.pool) === lc(lv))) {
      const n = await pub.readContract({ address: lv, abi: VAULT, functionName: "launchTokensCount" }).catch(() => 0n);
      let factory: Address | null = null;
      if (this.cfg.launchSwap) factory = await pub.readContract({ address: this.cfg.launchSwap, abi: V2, functionName: "factory" }).catch(() => null);
      // v4: each launch token's market is its auction's CloakV4Market
      const v4Markets = this.cfg.launchSwapV4 ? await this.launchMarkets(lv) : new Map<string, Address>();
      const read = async (i: bigint): Promise<GloamMarket> => {
        const token = await pub.readContract({ address: lv, abi: VAULT, functionName: "launchTokens", args: [i] });
        const [symbol, decimals] = await Promise.all([pub.readContract({ address: token, abi: ERC20, functionName: "symbol" }).catch(() => "token"), pub.readContract({ address: token, abi: ERC20, functionName: "decimals" }).catch(() => 18)]);
        const v4 = v4Markets.get(lc(token));
        const pair = v4 ?? (factory ? await pub.readContract({ address: factory, abi: V2, functionName: "getPair", args: [this.cfg.whype, token] }).catch(() => null) : null);
        return { token, pool: token, pair: pair && pair !== zeroAddress ? pair : null, symbol, decimals: Number(decimals), v4: !!v4 };
      };
      out.push(...(await Promise.all(indices(n).map(read))));
    }
    // outside tokens admitted to the ecosystem vault, each with its plain HYPE pool
    const ev = this.cfg.ecosystemVault?.pool;
    if (ev && (this.cfg.router || this.cfg.routerV5)) {
      const n = await pub.readContract({ address: ev, abi: ECO, functionName: "ecosystemTokensCount" }).catch(() => 0n);
      const read = async (i: bigint): Promise<GloamMarket> => {
        const token = await pub.readContract({ address: ev, abi: ECO, functionName: "ecosystemTokens", args: [i] });
        const [symbol, decimals, ecoKey] = await Promise.all([
          pub.readContract({ address: token, abi: ERC20, functionName: "symbol" }).catch(() => "token"),
          pub.readContract({ address: token, abi: ERC20, functionName: "decimals" }).catch(() => 18),
          pub.readContract({ address: ev, abi: ECO, functionName: "poolKeyOf", args: [token] }),
        ]);
        return { token, pool: token, pair: null, symbol, decimals: Number(decimals), v4: true, ecoKey };
      };
      out.push(...(await Promise.all(indices(n).map(read))));
    }
    // launch vault 2 (premium launches, through router V5): each token's pool from its launch hook
    const lv2 = this.cfg.launchVault2?.pool;
    if (lv2 && this.cfg.routerV5 && this.cfg.launchHooks?.length) {
      const KEY = parseAbi(["function keyFor(address token) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))"]);
      const n = await pub.readContract({ address: lv2, abi: VAULT, functionName: "launchTokensCount" }).catch(() => 0n);
      const read = async (i: bigint): Promise<GloamMarket> => {
        const token = await pub.readContract({ address: lv2, abi: VAULT, functionName: "launchTokens", args: [i] });
        // a launch that settled into Ramses first: the seeder that opened its pool knows it
        let cl: { clPool: Address; clSpacing: number } | undefined;
        for (const sd of this.cfg.ramsesSeeders ?? []) {
          const l = (await pub.readContract({ address: sd, abi: RAMSES_SEEDER, functionName: "launchOf", args: [token] }).catch(() => null)) as { pool: Address } | null;
          if (l && l.pool !== zeroAddress) {
            cl = { clPool: l.pool, clSpacing: Number(await pub.readContract({ address: l.pool, abi: CL_POOL, functionName: "tickSpacing" })) };
            break;
          }
        }
        // else its launch hook's pool, from a hook that listed it (keyFor builds a key for any token, listed or not)
        let v4Key: PoolKeyV4 | undefined;
        for (const h of cl ? [] : this.cfg.launchHooks ?? []) {
          const id = (await pub.readContract({ address: h, abi: POOL_ID_OF, functionName: "poolIdOf", args: [token] }).catch(() => null)) as Hex | null;
          if (!id || BigInt(id) === 0n) continue;
          const k = (await pub.readContract({ address: h, abi: KEY, functionName: "keyFor", args: [token] }).catch(() => null)) as PoolKeyV4 | null;
          if (k && lc(k.hooks) === lc(h) && (lc(k.currency1) === lc(token) || lc(k.currency0) === lc(token))) {
            v4Key = k;
            break;
          }
        }
        const [symbol, decimals] = await Promise.all([pub.readContract({ address: token, abi: ERC20, functionName: "symbol" }).catch(() => "token"), pub.readContract({ address: token, abi: ERC20, functionName: "decimals" }).catch(() => 18)]);
        return { token, pool: token, pair: null, symbol, decimals: Number(decimals), v4: !cl, ...(v4Key ? { v4Key } : {}), ...(cl ?? {}) };
      };
      out.push(...(await Promise.all(indices(n).map(read))));
    }
    for (const m of this.markets) if (!out.some((x) => lc(x.token) === lc(m.token))) out.push(m);
    this.markets = out;
    return out;
  }

  /** Token -> its launch's market (auction.pair()), for every launch of the launch vault's factory. */
  private async launchMarkets(lv: Address): Promise<Map<string, Address>> {
    const pub = this.cfg.publicClient;
    const LAUNCH = parseAbi([
      "function factory() view returns (address)",
      "function launchesCount() view returns (uint256)",
      "function launches(uint256) view returns (address auction, address token, address creator, address launchpad, uint256 creatorAlloc, address vesting)",
      "function pair() view returns (address)",
    ]);
    const out = new Map<string, Address>();
    const factory = await pub.readContract({ address: lv, abi: LAUNCH, functionName: "factory" }).catch(() => null);
    if (!factory) return out;
    const n = await pub.readContract({ address: factory, abi: LAUNCH, functionName: "launchesCount" }).catch(() => 0n);
    for (let i = 0n; i < n; i++) {
      const [auction, token] = await pub.readContract({ address: factory, abi: LAUNCH, functionName: "launches", args: [i] });
      const market = await pub.readContract({ address: auction, abi: LAUNCH, functionName: "pair" }).catch(() => zeroAddress);
      if (market !== zeroAddress) out.set(lc(token), market);
    }
    return out;
  }

  get hypeMarket(): GloamMarket {
    return this.markets[0] ?? { token: this.cfg.whype, pool: zeroAddress, pair: null, symbol: "HYPE", decimals: 18 };
  }

  market(token: Address): GloamMarket {
    const m = this.markets.find((x) => lc(x.token) === lc(token) || lc(x.pool) === lc(token));
    if (!m) throw new Error("This token has no private balance on Cloak yet.");
    return m;
  }

  /**
   * An asset with no launch market (USDC): its pool id is its token. With `pool` (its native-HYPE v4 pool) and the
   * router set, it trades privately against HYPE and, through HYPE, against every other market. A pool behind a hook
   * (`pool.hooks`, $CLOAK's Montra pool on mainnet) trades only through router V5, once its settings approve the hook.
   */
  addAsset(a: { symbol: string; token: Address; decimals: number; pool?: { fee: number; tickSpacing: number; hooks?: Address } }): GloamMarket {
    const hooked = !!a.pool?.hooks && lc(a.pool.hooks) !== lc(zeroAddress);
    const router = hooked ? this.cfg.routerV5 : (this.cfg.router ?? this.cfg.routerV5);
    const hypeKey = a.pool && router ? { currency0: zeroAddress, currency1: a.token, fee: a.pool.fee, tickSpacing: a.pool.tickSpacing, hooks: hooked ? a.pool.hooks! : zeroAddress } : undefined;
    const m: GloamMarket = { token: a.token, pool: a.token, pair: null, symbol: a.symbol, decimals: a.decimals, v4: !!hypeKey, hypeKey };
    const i = this.markets.findIndex((x) => lc(x.token) === lc(a.token));
    if (i < 0) this.markets.push(m);
    else if (hypeKey) this.markets[i] = { ...this.markets[i], ...m };
    return m;
  }

  // ── balances ───────────────────────────────────────────────────────────

  /**
   * This account's private address in the site's format: `cloak:` then Gloam's post-quantum receive tag (`gloamr2.…`).
   * Gloam apps from SDK 0.12 pay the part after `cloak:`. The classic `gloamr1.` form is retired: still received on,
   * never shown or shared.
   */
  async address(): Promise<string> {
    return `cloak:${await this.cores[0].address()}`;
  }

  /**
   * The same account's classic address (`cloak:gloamr1.…`).
   * @deprecated Retired since post-quantum addresses (docs/specs/POSTQUANTUM.md): don't show or share it. The account
   * keeps receiving on it, so anything already sent to it arrives. Share address() instead.
   */
  async classicAddress(): Promise<string> {
    return `cloak:${await this.cores[0].address({ classic: true })}`;
  }

  /** A recipient as GloamCore takes it: the gloamr1. or gloamr2. tag, with or without Cloak's `cloak:` in front. */
  static tagOf(to: string): string {
    return /^cloak:gloamr[123]\./.test(to) ? to.slice("cloak:".length) : to;
  }

  /** Reads both vaults; received payments are swept into own notes (GloamCore's autoSweep). */
  async syncAll(onStatus: Status = () => {}, opts: { sweep?: boolean } = {}): Promise<void> {
    // the vaults are independent: side by side, not one after another
    await Promise.all(this.cores.map((c) => c.sync(onStatus, opts)));
  }

  async balance(pool: Address): Promise<bigint> {
    const asset = this.assetOf(pool);
    let sum = 0n;
    // one sync serves every balance asked for at once (the site asks for each asset together)
    await Promise.all(this.cores.map((c) => c.syncFresh()));
    for (const c of this.cores) sum += c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
    return sum;
  }

  /** FAST: the spendable balance of a vault's asset from the notes held now, with no sync (to show at once). */
  heldBalance(pool: Address): bigint {
    const asset = this.assetOf(pool);
    return this.cores.reduce((s, c) => s + c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n), 0n);
  }

  /** FAST: received but not swept yet, of a vault's asset, from the notes held now (no sync): shown as arriving. */
  async arriving(pool: Address): Promise<bigint> {
    const asset = this.assetOf(pool).toLowerCase();
    let sum = 0n;
    for (const c of this.cores) for (const [a, v] of await c.pending()) if (a.toLowerCase() === asset) sum += v;
    return sum;
  }

  /** Received but not yet swept, per asset, across both vaults. */
  async pending(): Promise<Map<Address, bigint>> {
    const out = new Map<Address, bigint>();
    for (const c of this.cores) for (const [a, v] of await c.pending()) out.set(a, (out.get(a) ?? 0n) + v);
    return out;
  }

  /**
   * This account's notes in `pool`, both vaults: unspent ones, then the spent ones this session saw (Gloam keeps no
   * history on chain for an account, so a fresh session sees a note as spent only if it saw it before or it was spent
   * after the account's first sync, which is how a claim link's account reads its claims).
   */
  async history(pool: Address): Promise<(OwnedGloamNote & { spent: boolean; vault: Address })[]> {
    const asset = this.assetOf(pool);
    const out: (OwnedGloamNote & { spent: boolean; vault: Address })[] = [];
    for (const c of this.cores) {
      await c.syncFresh();
      for (const n of c.ownNotes(asset)) out.push({ ...n, spent: false, vault: c.config.pool });
      for (const n of c.spentNoteList(asset)) out.push({ ...n, spent: true, vault: c.config.pool });
    }
    return out;
  }

  /**
   * Where this account's spent notes in `pool` went, from the vault's own events: a cash out names its wallet, a private
   * transfer shows only that it happened.
   */
  async claims(pool: Address, known?: { amount: bigint; nullifier: bigint; vault: Address; spent?: boolean }[]): Promise<{ amount: bigint; to: "private" | Address; at: number; tx: Hex }[]> {
    const pub = this.cfg.publicClient;
    const EV = parseAbi(["event Transferred(bytes32 indexed nullifier, bytes32[2] newCommitments)", "event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);
    const out: { amount: bigint; to: "private" | Address; at: number; tx: Hex }[] = [];
    // `known`: the notes a history() just read, so the vault isn't read again
    for (const n of (known ?? (await this.history(pool))).filter((x) => x.spent)) {
      const nullifier = toHex(n.nullifier, { size: 32 });
      const from = this.cores.find((c) => c.config.pool === n.vault)!.config.poolBlock;
      const [tr, un] = await Promise.all([
        pub.getContractEvents({ address: n.vault, abi: EV, eventName: "Transferred", args: { nullifier }, fromBlock: from }),
        pub.getContractEvents({ address: n.vault, abi: EV, eventName: "Unshielded", args: { nullifier }, fromBlock: from }),
      ]);
      const l = un[0] ?? tr[0];
      if (!l) continue;
      const block = await pub.getBlock({ blockNumber: l.blockNumber! });
      out.push({ amount: n.amount, to: un[0] ? (un[0].args.to as Address) : "private", at: Number(block.timestamp) * 1000, tx: l.transactionHash! });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  /** No relayer fee comes out of the balance: the most one call moves is the whole balance. */
  async maxSpendable(pool: Address): Promise<bigint> {
    return this.balance(pool);
  }

  async relayFee(): Promise<{ relayer: Address; fee: bigint }> {
    return { relayer: zeroAddress, fee: 0n };
  }

  /** What a cash out of `amount` delivers after the vault's fee (the vault it would come from). */
  async afterFee(pool: Address, amount: bigint): Promise<bigint> {
    const c = await this.coreFor(this.assetOf(pool), amount).catch(() => this.cores[0]);
    const k = lc(c.config.pool);
    if (!this.feeBps.has(k)) this.feeBps.set(k, BigInt(await this.cfg.publicClient.readContract({ address: c.config.pool, abi: VAULT, functionName: "withdrawFeeBps" })));
    const bps = this.feeBps.get(k)!;
    return amount - ((amount / 10_000n) * bps + ((amount % 10_000n) * bps) / 10_000n);
  }

  /** The vault to spend `amount` of `asset` from: Gloam's first, then the launch vault. */
  private async coreFor(asset: Address, amount: bigint): Promise<GloamCore> {
    // every vault synced side by side, then the first in order that holds enough (as before, without the wait in turn)
    // FAST: without sweeping received payments first, which is a whole private transfer before this one. Only when
    // what's spendable now isn't enough is the sweep done here; otherwise the app's next sync does it
    const pick = () => this.cores.find((c) => c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n) >= amount);
    // FAST: a vault synced a moment ago only reads its tree for this account's own new notes (spendFreshMs)
    await Promise.all(this.cores.map((c) => (c.isFresh() ? c.takeOwnLanded() : c.sync(undefined, { sweep: false }))));
    const now = pick();
    if (now) return now;
    await Promise.all(this.cores.map((c) => c.sync()));
    const swept = pick();
    if (swept) return swept;
    throw new Error("Not enough private balance in one vault for this. Move some first, or send a smaller amount.");
  }

  /**
   * The vault a deposit of `asset` goes into: the vault the asset trades from when that one takes it (with the router,
   * HYPE trades, bids and batch orders spend from Gloam's vault; without it, from the launch vault), since nothing moves
   * privately between vaults. Otherwise the launch vault when it takes the asset, else Gloam's.
   */
  private async depositCore(asset: Address, amount: bigint): Promise<GloamCore> {
    const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function deposited(address) view returns (uint256)"]);
    let first: GloamCore | undefined;
    try {
      first = await this.tradeCore(asset);
    } catch {
      first = undefined; // not a market token: no preference
    }
    const order = [...this.cores].reverse();
    if (first) order.sort((a, b) => (a === first ? -1 : b === first ? 1 : 0));
    for (const c of order) {
      const [per, total] = await this.cfg.publicClient.readContract({ address: c.config.pool, abi: LIMIT, functionName: "depositLimit", args: [asset] });
      const dep = await this.cfg.publicClient.readContract({ address: c.config.pool, abi: LIMIT, functionName: "deposited", args: [asset] });
      if (amount <= per && dep + amount <= total) return c;
    }
    throw new Error("No private vault takes this deposit right now (the asset isn't listed, or its cap is full).");
  }

  /**
   * The most one deposit of `token` (or hypeMarket.token for HYPE) can be right now, in whichever vault takes it: its
   * per-deposit cap, and what's left under its total cap. 0 when no vault takes it.
   */
  /**
   * A vault's caps on `token` as they stand: the most one deposit can be, and what's left under its total, in the vault
   * with the most room. Shields bigger than one deposit go in several (shieldHype / shieldToken split them).
   */
  async depositCaps(token: Address): Promise<{ perDeposit: bigint; left: bigint }> {
    const asset = this.assetOf(token);
    const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function deposited(address) view returns (uint256)"]);
    let best = { perDeposit: 0n, left: 0n };
    for (const c of this.cores) {
      const [per, total] = await this.cfg.publicClient.readContract({ address: c.config.pool, abi: LIMIT, functionName: "depositLimit", args: [asset] }).catch(() => [0n, 0n] as const);
      const dep = await this.cfg.publicClient.readContract({ address: c.config.pool, abi: LIMIT, functionName: "deposited", args: [asset] }).catch(() => 0n);
      const left = total > dep ? total - dep : 0n;
      if (per > 0n && left > best.left) best = { perDeposit: per, left };
    }
    return best;
  }

  async depositRoom(token: Address): Promise<bigint> {
    const asset = this.assetOf(token);
    const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function deposited(address) view returns (uint256)"]);
    let best = 0n;
    for (const c of this.cores) {
      const [per, total] = await this.cfg.publicClient.readContract({ address: c.config.pool, abi: LIMIT, functionName: "depositLimit", args: [asset] }).catch(() => [0n, 0n] as const);
      const dep = await this.cfg.publicClient.readContract({ address: c.config.pool, abi: LIMIT, functionName: "deposited", args: [asset] }).catch(() => 0n);
      const left = total > dep ? total - dep : 0n;
      const room = per < left ? per : left;
      if (room > best) best = room;
    }
    return best;
  }

  // ── in and out ─────────────────────────────────────────────────────────

  /** A vault's per-deposit cap on `asset` (0 when it doesn't take it). */
  private async perDeposit(pool: Address, asset: Address): Promise<bigint> {
    const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);
    const [per] = await this.cfg.publicClient.readContract({ address: pool, abi: LIMIT, functionName: "depositLimit", args: [asset] }).catch(() => [0n, 0n] as const);
    return per;
  }

  /**
   * `amount` as deposits a vault takes: one when it fits its per-deposit cap, else as many as needed (a vault's cap of
   * 12 HYPE per deposit makes a 30 HYPE deposit three: 12, 12, 6). Each is its own transaction from the wallet.
   */
  private async splitShield(wallet: WalletClient, asset: Address, amount: bigint, onStatus: Status): Promise<Hex[]> {
    const fits = await this.depositCore(asset, amount).catch(() => null);
    if (fits) return fits.shield(wallet, asset, amount, onStatus);
    const per = (await Promise.all(this.cores.map((c) => this.perDeposit(c.config.pool, asset)))).reduce((a, b) => (b > a ? b : a), 0n);
    if (per === 0n) throw new Error("No private vault takes this deposit right now (the asset isn't listed, or its cap is full).");
    const out: Hex[] = [];
    for (let left = amount, i = 1, n = (amount + per - 1n) / per; left > 0n; i++) {
      const part = left < per ? left : per;
      onStatus(`Deposit ${i} of ${n} (the vault takes at most ${part === per ? "this much" : "the rest"} at a time)`);
      const c = await this.depositCore(asset, part);
      out.push(...(await c.shield(wallet, asset, part, onStatus)));
      left -= part;
    }
    return out;
  }

  async shieldHype(wallet: WalletClient, amount: bigint, onStatus: Status = () => {}): Promise<Hex> {
    const hs = await this.splitShield(wallet, zeroAddress, amount, onStatus);
    return hs[0];
  }

  async shieldToken(wallet: WalletClient, token: Address, amount: bigint, onStatus: Status = () => {}): Promise<Hex> {
    const hs = await this.splitShield(wallet, token, amount, onStatus);
    return hs[token === zeroAddress ? 0 : 1] ?? hs[0];
  }

  /** Private send to a gloamr2. address, a short gloamr3. one (read from Base and checked first), or a retired gloamr1. Returns the first transaction. */
  async send(token: Address, to: string, amount: bigint, onStatus: Status = () => {}): Promise<Hex> {
    let tag = GloamPrivate.tagOf(to.trim());
    if (tag.startsWith("gloamr3.")) tag = (await resolvePayee(tag)).tag;
    const asset = this.assetOf(token);
    const c = await this.coreFor(asset, amount);
    const r = await c.send(asset, tag, amount, onStatus);
    return r.txHashes[0];
  }

  async unshieldHype(to: Address, amount: bigint, onStatus: Status = () => {}): Promise<Hex> {
    const c = await this.coreFor(zeroAddress, amount);
    const hs = await c.withdraw(zeroAddress, to, amount, onStatus);
    return hs[hs.length - 1];
  }

  async unshieldToken(token: Address, to: Address, amount: bigint, onStatus: Status = () => {}): Promise<Hex> {
    const asset = this.assetOf(token);
    const c = await this.coreFor(asset, amount);
    const hs = await c.withdraw(asset, to, amount, onStatus);
    return hs[hs.length - 1];
  }

  /** Empty this account's balance of `token` to a gloamr1. address (privately) or a 0x address (a cash out). */
  async sweep(token: Address, to: string, onStatus: Status = () => {}, opts: { one?: boolean } = {}): Promise<{ txHash: Hex; amount: bigint; left: bigint }> {
    const asset = this.assetOf(token);
    let txHash: Hex | null = null;
    let amount = 0n;
    for (const c of this.cores) {
      if (opts.one && txHash) break;
      await c.sync(onStatus);
      const notes = c.ownNotes(asset);
      // one share of a split link: the smallest note, so the bigger ones stay for the next people
      const have = opts.one ? (notes.length ? notes[notes.length - 1].amount : 0n) : notes.reduce((a, n) => a + n.amount, 0n);
      if (have === 0n) continue;
      const hs = to.startsWith("0x") ? await c.withdraw(asset, to as Address, opts.one ? have : "max", onStatus) : (await c.send(asset, GloamPrivate.tagOf(to), have, onStatus)).txHashes;
      txHash ??= hs[hs.length - 1];
      amount += have;
    }
    if (!txHash) throw new Error("Nothing to move.");
    return { txHash, amount, left: await this.balance(asset) };
  }

  // ── trading (CloakLaunchSwap on the launch vault) ──────────────────────

  /** The market's HYPE and token depth (the launch's CloakV4Market, or its V2 pair with WHYPE). */
  private async depth(token: Address): Promise<{ rH: bigint; rT: bigint }> {
    const pub = this.cfg.publicClient;
    // the v4 batcher's own record of the launch's market first, then the markets loaded for swaps
    const v4 = this.cfg.batcherV4 ? await pub.readContract({ address: this.cfg.batcherV4, abi: BATCH, functionName: "marketOf", args: [token] }) : zeroAddress;
    const m = v4 !== zeroAddress ? { pair: v4 as Address, v4: true } : this.market(token);
    const pair = m.pair;
    if (!pair) throw new Error("This token has no pool to trade privately against yet.");
    if (m.v4) {
      const [rH, rT] = await Promise.all([pub.readContract({ address: pair, abi: V4MARKET, functionName: "reserveHype" }), pub.readContract({ address: pair, abi: V4MARKET, functionName: "reserveToken" })]);
      return { rH, rT };
    }
    const [r0, r1] = await pub.readContract({ address: pair, abi: V2, functionName: "getReserves" });
    const hypeIs0 = lc(await pub.readContract({ address: pair, abi: V2, functionName: "token0" })) === lc(this.cfg.whype);
    return hypeIs0 ? { rH: BigInt(r0), rT: BigInt(r1) } : { rH: BigInt(r1), rT: BigInt(r0) };
  }

  /**
   * How much more one side of the current round takes: each side holds at most 4% of the market's depth (the
   * batcher's MAX_SIDE_BPS, so the round always settles). Counted on what's already in, and on the order's full size
   * (what lands is less the vault's fee), so an order sized to it fits.
   */
  async batchRoom(token: Address, side: "buy" | "sell"): Promise<bigint> {
    const batcher = await this.batcherFor(token);
    const pub = this.cfg.publicClient;
    const [round, { rH, rT }] = await Promise.all([pub.readContract({ address: batcher, abi: BATCH, functionName: "currentRound" }), this.depth(token)]);
    const b = await pub.readContract({ address: batcher, abi: BATCH, functionName: "batches", args: [token, round] });
    const cap = ((side === "buy" ? rH : rT) * 400n) / 10_000n;
    const used = side === "buy" ? b[0] : b[1];
    return cap > used ? cap - used : 0n;
  }

  private async v2Quote(token: Address, side: "buy" | "sell", amountIn: bigint): Promise<bigint> {
    const m = this.market(token);
    const pub = this.cfg.publicClient;
    if (m.clPool) {
      // a Ramses pool: Ramses' own quoter runs the swap (eth_call), at the pool's current fee, through every tick
      if (!this.cfg.ramsesQuoter || !this.cfg.ramsesWhype) throw new Error("Ramses quotes aren't set up on this deployment.");
      const [tokenIn, tokenOut] = side === "buy" ? [this.cfg.ramsesWhype, token] : [token, this.cfg.ramsesWhype];
      const { result } = await pub.simulateContract({ address: this.cfg.ramsesQuoter, abi: RAMSES_QUOTER, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn, tickSpacing: m.clSpacing ?? 200, sqrtPriceLimitX96: 0n }] });
      return result[0];
    }
    const plain = m.ecoKey ?? m.hypeKey ?? m.v4Key;
    if (plain && lc(plain.hooks) !== lc(zeroAddress) && (plain.fee & DYNAMIC_FEE_FLAG) !== 0 && !(m.v4Key && !m.ecoKey && !m.hypeKey)) {
      // another launchpad's pool behind its own hook with a dynamic fee ($CLOAK on Montra): its fee and any cut the hook
      // takes are known only by running the swap, so ask the pool, through the quoter router V5 quotes with
      return this.hookedQuote(plain, side, amountIn);
    }
    if (plain) {
      // a plain v4 pool: its in-range reserves (L / sqrtP HYPE, L * sqrtP token) and its fee; exact for a trade that
      // stays in the current range, and the swap's slippage allowance covers the rest (a short output reverts whole)
      const [sqrtP, liq] = await this.poolState(plain);
      if (sqrtP === 0n || liq === 0n) throw new Error("This token's pool has no liquidity right now.");
      const rH = (liq << 96n) / sqrtP;
      const rT = (liq * sqrtP) >> 96n;
      // a launch hook's pool has a dynamic fee (the key carries only the flag): the hook says what it charges now
      const fee = m.v4Key && !m.ecoKey && !m.hypeKey ? Number(await pub.readContract({ address: plain.hooks, abi: parseAbi(["function currentFee(address token) view returns (uint24)"]), functionName: "currentFee", args: [token] })) : plain.fee;
      const x = (amountIn * BigInt(1_000_000 - fee)) / 1_000_000n;
      const [rIn, rOut] = side === "buy" ? [rH, rT] : [rT, rH];
      return (x * rOut) / (rIn + x);
    }
    const pair = m.pair;
    if (!pair) throw new Error("This token has no pool to trade privately against yet.");
    if (m.v4) {
      // the launch's CloakV4Market quotes its pool at its current fee
      const [rH, rT] = await Promise.all([pub.readContract({ address: pair, abi: V4MARKET, functionName: "reserveHype" }), pub.readContract({ address: pair, abi: V4MARKET, functionName: "reserveToken" })]);
      return pub.readContract({ address: pair, abi: V4MARKET, functionName: "getAmountOut", args: side === "buy" ? [amountIn, rH, rT] : [amountIn, rT, rH] });
    }
    const [r0, r1] = await pub.readContract({ address: pair, abi: V2, functionName: "getReserves" });
    const t0 = await pub.readContract({ address: pair, abi: V2, functionName: "token0" });
    const hypeIs0 = lc(t0) === lc(this.cfg.whype);
    const [rIn, rOut] = side === "buy" ? (hypeIs0 ? [r0, r1] : [r1, r0]) : hypeIs0 ? [r1, r0] : [r0, r1];
    const x = amountIn * 997n;
    return (x * BigInt(rOut)) / (BigInt(rIn) * 1000n + x);
  }

  /**
   * Exact input on a hooked pool, from exact-output quotes of the real swap (CloakQuoterV5, run with eth_call): a first
   * guess from the pool's reserves at a 3% fee, then scaled until the input it needs is just within `amountIn`. Rounded
   * down, so the trade's exact output always fits what the note brings; the input it didn't need comes back as a note.
   */
  private async hookedQuote(key: PoolKeyV4, side: "buy" | "sell", amountIn: bigint): Promise<bigint> {
    const pub = this.cfg.publicClient;
    if (!this.cfg.poolManager) throw new Error("No pool reader configured (poolManager).");
    const [sqrtP, liq] = await this.poolState(key);
    if (sqrtP === 0n || liq === 0n) throw new Error("This token's pool has no liquidity right now.");
    const rH = (liq << 96n) / sqrtP;
    const rT = (liq * sqrtP) >> 96n;
    const [rIn, rOut] = side === "buy" ? [rH, rT] : [rT, rH];
    const x = (amountIn * 970n) / 1000n;
    let out = (x * rOut) / (rIn + x);
    const [assetIn, assetOut] = side === "buy" ? [zeroAddress, key.currency1] : [key.currency1, zeroAddress];
    const need = (o: bigint) => quoteV4ExactOut(pub, { poolManager: this.cfg.poolManager!, weth: this.cfg.whype, keys: [key], assetIn, assetOut, amountOut: o });
    for (let i = 0; i < 4 && out > 0n; i++) {
      const n = await need(out);
      if (n <= amountIn && n * 1000n >= amountIn * 998n) return out;
      out = (out * amountIn * 999n) / (n * 1000n);
    }
    while (out > 0n && (await need(out)) > amountIn) out = (out * 99n) / 100n;
    return out;
  }

  /** A plain v4 pool's price and in-range liquidity, read from the PoolManager (or the ecosystem vault). */
  private async poolState(key: PoolKeyV4): Promise<[bigint, bigint]> {
    const pub = this.cfg.publicClient;
    if (this.cfg.poolManager) {
      // v4-core StateLibrary: pools is mapping slot 6; slot0 (sqrtPriceX96 in its low 160 bits) first, liquidity fourth
      const id = keccak256(encodeAbiParameters(POOL_KEY_TYPE, [key]));
      const slot = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, 6n])));
      const [s0, l] = await Promise.all([0n, 3n].map((o) => pub.readContract({ address: this.cfg.poolManager!, abi: EXTSLOAD, functionName: "extsload", args: [toHex(slot + o, { size: 32 })] })));
      return [BigInt(s0) & ((1n << 160n) - 1n), BigInt(l) & ((1n << 128n) - 1n)];
    }
    if (!this.cfg.ecosystemVault) throw new Error("No pool reader configured (poolManager).");
    const [sqrtP, liq] = await pub.readContract({ address: this.cfg.ecosystemVault.pool, abi: ECO, functionName: "poolState", args: [key] });
    return [sqrtP, liq];
  }

  async quote(token: Address, side: "buy" | "sell", amountIn: bigint): Promise<bigint> {
    return this.v2Quote(token, side, amountIn);
  }

  /**
   * What the trader gets for `amountIn` of `tokenIn` in `tokenOut` (before the vault's fee on the input), through HYPE
   * when neither side is HYPE: USDC to a launch token is USDC to HYPE, then HYPE to the token. Net of Cloak's trade fee,
   * which the router takes from what a swap into HYPE or a sale out of Cloak's vaults brings, and from the input of any
   * other swap out of Gloam's vault.
   */
  async quoteTrade(tokenIn: Address, tokenOut: Address, amountIn: bigint): Promise<bigint> {
    const [a, b] = [this.assetOf(tokenIn), this.assetOf(tokenOut)];
    if (a === b) throw new Error("Pick two different tokens.");
    const swapped = amountIn - (await this.inputFeeOn(a, b, amountIn));
    const hype = a === zeroAddress ? swapped : await this.v2Quote(a, "sell", swapped);
    const gross = b === zeroAddress ? hype : await this.v2Quote(b, "buy", hype);
    return gross - (await this.tradeFeeOn(a, b, gross));
  }

  /** Cloak's trade fee out of the `amount` a swap brings in: the router's own reading, 0 when none applies. */
  async inputFeeOn(assetIn: Address, assetOut: Address, amount: bigint): Promise<bigint> {
    const router = this.cfg.routerV5;
    if (!router || !this.cfg.gloamVault || amount === 0n) return 0n;
    const [fee] = await this.cfg.publicClient.readContract({ address: router, abi: INPUT_FEE, functionName: "inputFee", args: [assetIn, assetOut, amount] }).catch(() => [0n, zeroAddress] as const);
    return fee;
  }

  /** Cloak's trade fee on a swap whose output is `gross` in all: the router's own reading, 0 when none applies. */
  async tradeFeeOn(assetIn: Address, assetOut: Address, gross: bigint): Promise<bigint> {
    const router = this.cfg.routerV5 ?? this.cfg.router;
    if (!router || !this.cfg.gloamVault || gross === 0n) return 0n;
    const pub = this.cfg.publicClient;
    // the fee the router adds to a note of `gross`: a note of gross - fee then needs gross - fee + (a fee no larger),
    // which fits in `gross`
    const [fee] = await pub.readContract({ address: router, abi: TRADE_FEE, functionName: "tradeFee", args: [assetIn, assetOut, gross] }).catch(() => [0n, zeroAddress] as const);
    return fee;
  }

  /**
   * How far a trade of `amountIn` moves the price, in basis points: its rate against the rate of a trade a thousandth
   * its size, fees included in both so they cancel. Null when the small trade can't be quoted (too small to measure).
   */
  async priceImpactBps(assetIn: Address, assetOut: Address, amountIn: bigint, quoted?: bigint): Promise<number | null> {
    const probe = amountIn / 1000n;
    if (probe === 0n) return null;
    const [q, qs] = await Promise.all([quoted ?? this.quoteTrade(assetIn, assetOut, amountIn), this.quoteTrade(assetIn, assetOut, probe).catch(() => 0n)]);
    return impactFromQuotes(q, qs, amountIn, probe);
  }

  buy(token: Address, hypeIn: bigint, opts: { slippageBps?: number; maxImpactBps?: number; onStatus?: Status } = {}) {
    return this.trade(zeroAddress, token, hypeIn, opts);
  }

  sell(token: Address, tokensIn: bigint, opts: { slippageBps?: number; maxImpactBps?: number; onStatus?: Status } = {}) {
    return this.trade(token, zeroAddress, tokensIn, opts);
  }

  /** The vault that holds `asset` for trading: with the router, HYPE and USDC in Gloam's, outside tokens in the ecosystem vault, launch tokens in the launch vault. */
  private v5Vaults = new Map<string, Address | null>();
  private async tradeCore(asset: Address): Promise<GloamCore | undefined> {
    const find = (v?: { pool: Address }) => (v ? this.cores.find((c) => lc(c.config.pool) === lc(v.pool)) : undefined);
    if (this.cfg.routerV5) {
      // the router's own answer: the first vault that lists the asset (Cloak's launch and ecosystem vaults, then Gloam's)
      if (!this.v5Vaults.has(lc(asset))) this.v5Vaults.set(lc(asset), await vaultForV5(this.cfg.publicClient, this.cfg.routerV5, asset));
      const v = this.v5Vaults.get(lc(asset));
      return v ? find({ pool: v }) : undefined;
    }
    if (!this.cfg.router) return this.launchCore;
    if (asset === zeroAddress || this.market(asset).hypeKey) return find(this.cfg.gloamVault);
    if (this.market(asset).ecoKey) return find(this.cfg.ecosystemVault);
    return this.launchCore;
  }

  /** The Ramses pool between `asset` and HYPE, or undefined for an asset that doesn't trade on Ramses. */
  private clPoolOf(asset: Address): Address | undefined {
    return asset === zeroAddress ? undefined : this.market(asset).clPool;
  }

  /** The pool between `asset` and HYPE, as a route hop. */
  private async hopOf(asset: Address): Promise<PoolKeyV4> {
    const m = this.market(asset);
    const k = m.ecoKey ?? m.hypeKey ?? m.v4Key;
    if (k) return k;
    if (m.v4 && m.pair) return this.cfg.publicClient.readContract({ address: m.pair, abi: V4MARKET, functionName: "key" });
    throw new Error(`${m.symbol ?? "This token"} has no pool the router can trade yet.`);
  }

  /**
   * How a trade of `amountIn` goes in: one piece, or several one after another. Two limits split it:
   * - the input: a router with pockets takes several notes in one trade (up to MAX_TRADE_NOTES). An older one spends one
   *   note per trade, and notes can't be merged, so there 30 HYPE held as 12 + 12 + 6 trades as three;
   * - the output: it lands as one deposit in its vault, so it must fit that vault's per-deposit cap (Gloam's vault
   *   takes 12 HYPE at a time for now).
   * The app shows the count before a trade ("3 trades"); trade() follows the same plan.
   */
  async tradePlan(tokenIn: Address, tokenOut: Address, amountIn: bigint, onStatus?: Status): Promise<bigint[]> {
    return (await this.tradePlanWhy(tokenIn, tokenOut, amountIn, onStatus)).parts;
  }

  /**
   * tradePlan, and why it splits: `notes` when it takes more notes than one trade can spend (one on an older router,
   * MAX_TRADE_NOTES on one with pockets), `cap` when the output would be over the destination vault's per-deposit cap,
   * `both`, or `one` when it doesn't. `spends` is how many notes the whole trade uses.
   */
  async tradePlanWhy(tokenIn: Address, tokenOut: Address, amountIn: bigint, onStatus?: Status): Promise<{ parts: bigint[]; why: "one" | "notes" | "cap" | "both"; notes: number; spends: number; largestNote: bigint; perDeposit: bigint }> {
    const [assetIn, assetOut] = [this.assetOf(tokenIn), this.assetOf(tokenOut)];
    const src = await this.tradeCore(assetIn);
    const dest = await this.tradeCore(assetOut);
    const none = { parts: [amountIn], why: "one" as const, notes: 0, spends: 1, largestNote: 0n, perDeposit: 0n };
    if (!src || !dest || amountIn <= 0n) return none;
    await src.sync(onStatus ?? (() => {}));
    const notes = src.ownNotes(assetIn).map((n) => n.amount).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
    const per = await this.perDeposit(dest.config.pool, assetOut);
    const out = per > 0n ? await this.quoteTrade(assetIn, assetOut, amountIn).catch(() => 0n) : 0n;
    // the most one piece may spend so its output stays under about 95% of the cap
    const capIn = per > 0n && out > 0n ? (amountIn * per * 95n) / (out * 100n) : amountIn;
    const info = { notes: notes.length, spends: 1, largestNote: notes[0] ?? 0n, perDeposit: per };
    if (!notes.length || (amountIn <= notes[0] && amountIn <= capIn)) return { ...info, parts: [amountIn], why: "one" };
    const why = amountIn > notes[0] && amountIn > capIn ? "both" : amountIn > notes[0] ? "notes" : "cap";
    if (notes.reduce((a, b) => a + b, 0n) < amountIn) throw new Error("insufficient private balance in the trading vault (deposits made for trading land there)");
    const router = this.cfg.routerV5 && this.cfg.gloamVault ? this.cfg.routerV5 : undefined;
    if (router && (await hasPockets(src, router))) {
      const { parts, spends } = joinNotes(notes, amountIn, capIn);
      if (parts.length > 50) throw new Error(`This trade would take ${parts.length} pieces (your balance is in ${notes.length} notes). Trade a smaller amount.`);
      return { ...info, parts, spends, why: parts.length === 1 ? "one" : amountIn > capIn ? (parts.length > Number((amountIn + capIn - 1n) / capIn) ? "both" : "cap") : "notes" };
    }
    const parts: bigint[] = [];
    let left = amountIn;
    for (const note of notes) {
      for (let room = note; room > 0n && left > 0n; ) {
        const p = [room, capIn, left].reduce((a, b) => (b < a ? b : a));
        if (p === 0n) break;
        parts.push(p);
        room -= p;
        left -= p;
      }
      if (left === 0n) break;
    }
    if (parts.length > 50) throw new Error(`This trade would take ${parts.length} pieces (your balance is in ${notes.length} notes). Trade a smaller amount.`);
    return { ...info, parts, spends: parts.length, why };
  }

  /** How many sealed bids a private bid paying `deposit` becomes: one per note it needs (notes are never merged). */
  async bidPieces(deposit: bigint): Promise<number> {
    const launch = this.launchCore;
    if (!launch || !this.cfg.bids) return 1;
    const core = await hypeCoreOf(this.cfg.bids, launch, this.cores);
    await core.sync(() => {});
    const notes = core.ownNotes(zeroAddress).map((n) => (n.amount * 995n) / 1000n).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
    let n = 0;
    for (let left = deposit, i = 0; left > 0n && i < notes.length; i++, n++) left -= notes[i] < left ? notes[i] : left;
    return Math.max(1, n);
  }

  /**
   * Trade `amountIn` of `tokenIn` from the private balance for `tokenOut`, landing as a new note in `tokenOut`'s vault.
   * HYPE to a token, a token to HYPE, or (through the router) any two markets through HYPE in one swap, such as USDC
   * to a launch token. Exact input, exact output: the output is the quote on what the vault releases, less the slippage
   * allowance, and whatever the swap didn't need comes back as a note (finishPending).
   */
  async trade(tokenIn: Address, tokenOut: Address, amountIn: bigint, opts: { slippageBps?: number; maxImpactBps?: number; onStatus?: Status; whole?: boolean } = {}): Promise<{ txHash: Hex; amountOut: bigint; expectedOut: bigint; minOut: bigint; relayerFee: bigint; pieces?: number }> {
    const [assetIn, assetOut] = [this.assetOf(tokenIn), this.assetOf(tokenOut)];
    if (assetIn === assetOut) throw new Error("Pick two different tokens.");
    if (!opts.whole) {
      const parts = await this.tradePlan(tokenIn, tokenOut, amountIn, opts.onStatus);
      if (parts.length > 1) {
        // the limit is on the whole trade: each piece alone moves the price less than all of them together, so ten
        // pieces could each pass while the trade moved it 50% (third pass)
        const maxImpact = opts.maxImpactBps ?? DEFAULT_MAX_IMPACT_BPS;
        if (maxImpact < 10_000) {
          const whole = await this.priceImpactBps(assetIn, assetOut, amountIn);
          if (whole === null) throw new Error("This trade's price impact couldn't be measured. Try again, or trade a larger amount.");
          if (whole > maxImpact) throw new Error(`This trade moves the price ${(whole / 100).toFixed(1)}%, over the ${(maxImpact / 100).toFixed(0)}% limit. Trade less, or raise the limit.`);
        }
        let total = 0n;
        let last: { txHash: Hex; amountOut: bigint; expectedOut: bigint; minOut: bigint; relayerFee: bigint } | undefined;
        for (let i = 0; i < parts.length; i++) {
          (opts.onStatus ?? (() => {}))(`Trade ${i + 1} of ${parts.length}`);
          last = await this.trade(tokenIn, tokenOut, parts[i], { ...opts, whole: true });
          total += last.amountOut;
        }
        return { ...last!, amountOut: total, expectedOut: total, minOut: total, pieces: parts.length };
      }
    }
    const viaRouter = !!((this.cfg.routerV5 || this.cfg.router) && this.cfg.gloamVault);
    let router: Address | undefined;
    let route: Hex;
    if (this.cfg.routerV5 && this.cfg.gloamVault) {
      // router V5: the same pools through HYPE, with the route's kind byte (v4 pools)
      router = this.cfg.routerV5;
      const [clIn, clOut] = [this.clPoolOf(assetIn), this.clPoolOf(assetOut)];
      if (clIn || clOut) {
        // a Ramses-launched token: Ramses pools only, one kind per route (the router doesn't mix kinds in one swap).
        // HYPE to the token is one pool; two Ramses tokens are two pools through Ramses' WHYPE
        if ((assetIn !== zeroAddress && !clIn) || (assetOut !== zeroAddress && !clOut)) {
          throw new Error("This pair trades in two steps: trade one token for HYPE, then HYPE for the other.");
        }
        route = routeV5CL([clIn, clOut].filter((p): p is Address => !!p));
      } else {
        const hops: PoolKeyV4[] = [];
        if (assetIn !== zeroAddress) hops.push(await this.hopOf(assetIn));
        if (assetOut !== zeroAddress) hops.push(await this.hopOf(assetOut));
        route = routeV5V4(hops);
      }
    } else if (viaRouter) {
      router = this.cfg.router;
      const hops: PoolKeyV4[] = [];
      if (assetIn !== zeroAddress) hops.push(await this.hopOf(assetIn));
      if (assetOut !== zeroAddress) hops.push(await this.hopOf(assetOut));
      route = launchRouteV4(hops);
    } else {
      // before the router: HYPE and launch tokens both in the launch vault, one pool between them
      const token = assetIn === zeroAddress ? assetOut : assetIn;
      if (assetIn !== zeroAddress && assetOut !== zeroAddress) throw new Error("Trading between two tokens needs the router, which isn't set up here.");
      const m = this.market(token);
      if (m.ecoKey || m.hypeKey) throw new Error("This token trades through the router, which isn't set up here.");
      router = m.v4 ? this.cfg.launchSwapV4 : this.cfg.launchSwap;
      // V2: the path through WHYPE. v4: the launch's own pool key (native HYPE, behind Cloak's hook)
      route = m.v4 ? launchRouteV4([await this.hopOf(token)]) : launchRoute(assetIn === zeroAddress ? [this.cfg.whype, token] : [token, this.cfg.whype]);
    }
    const from = await this.tradeCore(assetIn);
    const to = await this.tradeCore(assetOut);
    if (!from || !to || !router) throw new Error("Private trading isn't set up on this deployment yet.");
    const onStatus = opts.onStatus ?? (() => {});
    await from.sync(onStatus);
    if (from.ownNotes(assetIn).reduce((a, n) => a + n.amount, 0n) < amountIn) throw new Error("insufficient private balance in the trading vault (deposits made for trading land there)");
    const bps = await this.feeBpsOf(from);
    const released = amountIn - ((amountIn / 10_000n) * bps + ((amountIn % 10_000n) * bps) / 10_000n);
    const expected = await this.quoteTrade(assetIn, assetOut, released);
    // price impact against a quote a thousandth the size: a thin or pushed pool is refused, not traded into (review
    // U-2, S-12). The minimum below only guards against moves after this quote, not against the quote itself
    const impact = await this.priceImpactBps(assetIn, assetOut, released, expected);
    const maxImpact = opts.maxImpactBps ?? DEFAULT_MAX_IMPACT_BPS;
    // not measurable (a quote failed, or the trade is too small to measure) counts as unsafe unless the check is off
    if (impact === null && maxImpact < 10_000) throw new Error("This trade's price impact couldn't be measured. Try again, or trade a larger amount.");
    if (impact !== null && impact > maxImpact) throw new Error(`This trade moves the price ${(impact / 100).toFixed(1)}%, over the ${(maxImpact / 100).toFixed(0)}% limit. Trade less, or raise the limit.`);
    // two pools: the allowance covers both
    const slip = BigInt(opts.slippageBps ?? (assetIn !== zeroAddress && assetOut !== zeroAddress ? 150 : 100));
    const amountOut = (expected * (10_000n - slip)) / 10_000n;
    if (amountOut === 0n) throw new Error("amount too small to trade");
    // the chain's clock, not this device's: the contract checks the deadline against block time
    const deadline = (await this.cfg.publicClient.getBlock()).timestamp + 600n;
    // the record is saved before the swap is sent, so its buffer is taken back even if the answer is lost
    let rec: LaunchRecord;
    let last: LaunchRecord | undefined;
    try {
      rec = await launchSwap(from, { router, route, assetIn, amountIn, assetOut, amountOut, deadline, to: viaRouter ? to : undefined }, onStatus, (r, several) => {
        last = r;
        this.remember(r);
        // Several notes wait at the trade's own address until it runs, and only this record leads back to them. Checked
        // before each one goes out: a browser that doesn't keep it (storage full or blocked) trades one note at a time
        if (several && this.cfg.records && "id" in r && !this.cfg.records.load().some((x) => "id" in x && x.id === r.id)) {
          throw new Error("Turn on site storage to trade this much.");
        }
      });
    } catch (e) {
      // what already went out comes back now rather than on the next open (twice if a note lands during the first)
      if (this.cfg.records) for (let i = 0; i < 2 && (i === 0 || (last && "id" in last && this.cfg.records.load().some((x) => "id" in x && x.id === (last as { id: Hex }).id))); i++) await this.finishPending(onStatus).catch(() => {});
      else if (last && this.launchCore) await finishPending(this.launchCore, [last], { cores: this.cores }, onStatus).catch(() => {});
      throw e;
    }
    if ("id" in rec) this.updateRecord(rec.id, { txHash: rec.txHash });
    // take the buffer back at once when it can be; otherwise the next open does
    await this.finishPending(onStatus).catch(() => {});
    return { txHash: rec.txHash, amountOut, expectedOut: amountOut, minOut: amountOut, relayerFee: 0n };
  }

  // ── follow-ups (finishPending) ─────────────────────────────────────────

  private remember(r: LaunchRecord) {
    if (!this.cfg.records) return;
    // a swap is saved again as each of its notes goes out: the newest copy replaces the last
    const id = "id" in r ? r.id : undefined;
    this.cfg.records.save([...this.cfg.records.load().filter((x) => !id || !("id" in x) || x.id !== id), r]);
  }

  /** Run on every app open: swap leftovers, bids and batch payouts back as notes. */
  async finishPending(onStatus: Status = () => {}) {
    // one at a time: a second caller waits for the run under way, then looks again (it may have saved a record since)
    while (this.finishing) await this.finishing.catch(() => {});
    const run = this.finishPendingNow(onStatus);
    this.finishing = run;
    return run.finally(() => (this.finishing = null));
  }
  private finishing: Promise<unknown> | null = null;

  /**
   * Trades of this account whose notes went out but that didn't run: their money is on its way back, at once when the
   * trade is known to have stopped, or after `until` (unix seconds) when a closed tab left it half way.
   */
  stoppedTrades(now = Math.floor(Date.now() / 1000)): { id: Hex; asset: Address; notes: number; until: number; back: boolean }[] {
    return (this.cfg.records?.load() ?? []).flatMap((r) =>
      r.kind === "launchSwap" && r.txHash === "0x" && r.tried?.length ? [{ id: r.id, asset: r.key.assetIn, notes: r.tried.length, until: Number(r.key.deadline), back: !!r.state || now > Number(r.key.deadline) }] : [],
    );
  }

  private async finishPendingNow(onStatus: Status) {
    const core = this.launchCore;
    if (!core || !this.cfg.records) return { waiting: [], done: [], errors: [] };
    const res = await finishPending(core, this.cfg.records.load(), { cores: this.cores }, onStatus);
    // only what finished comes off: a record saved while this ran (a trade started meanwhile, another tab) stays
    const done = new Set(res.done.map((d) => recordKey(d.record)));
    this.cfg.records.save(this.cfg.records.load().filter((r) => !done.has(recordKey(r))));
    return res;
  }

  // ── batch rounds (CloakGloamBatcher on the launch vault) ───────────────

  /**
   * The batcher that runs rounds for a token: the v4 one once the token's launch market is registered there (the keeper
   * registers every settled launch), else the V2 one. Without a token: the v4 one if set.
   */
  async batcherFor(token?: Address): Promise<Address> {
    const { batcher, batcherV4 } = this.cfg;
    if (batcherV4) {
      if (!token) return batcherV4;
      const m = await this.cfg.publicClient.readContract({ address: batcherV4, abi: BATCH, functionName: "marketOf", args: [token] });
      if (m !== zeroAddress || !batcher) return batcherV4;
    }
    if (!batcher) throw new Error("no batcher configured");
    return batcher;
  }

  async roundInfo(token?: Address): Promise<{ round: bigint; endsAt: number; roundSecs: number }> {
    const b = await this.batcherFor(token);
    const pub = this.cfg.publicClient;
    const [round, roundSecs] = await Promise.all([pub.readContract({ address: b, abi: BATCH, functionName: "currentRound" }), pub.readContract({ address: b, abi: BATCH, functionName: "roundSecs" })]);
    return { round, roundSecs: Number(roundSecs), endsAt: Number((round + 1n) * roundSecs) };
  }

  /**
   * Batched private buy or sell: standard-size orders (1, 2, 5 x 10^n), each a whole note spent into the batcher.
   * The remainder that isn't a standard size stays in the balance. Each order is recorded, and its payout comes back
   * as a note on a later open (finishPending), once the round settles.
   */
  async batch(token: Address, side: "buy" | "sell", amount: bigint, opts: { maxOrders?: number; onStatus?: Status } = {}) {
    const launch = this.launchCore;
    if (!launch) throw new Error("no batcher configured");
    const batcher = await this.batcherFor(token);
    // a buy spends HYPE from the batcher's HYPE vault (Gloam's, on a batcher built for it); a sell, tokens from the launch vault
    const core = side === "buy" ? await hypeCoreOf(batcher, launch, this.cores) : launch;
    const onStatus = opts.onStatus ?? (() => {});
    const asset = side === "buy" ? zeroAddress : token;
    await core.sync(onStatus);
    // a round's side holds at most 4% of the pool: what doesn't fit stays in the balance for a later round
    const room = await this.batchRoom(token, side);
    const { sizes, rest } = batchOrdersFor(amount, room, core.ownNotes(asset).map((n) => n.amount), opts.maxOrders ?? 6);
    if (!sizes.length) throw new Error(room === 0n ? "This batch round is full. Try the next round, or swap instantly." : "amount too small for a standard-size order");
    const orders: { id: bigint; size: bigint; round: bigint; txHash: Hex }[] = [];
    const pub = this.cfg.publicClient;
    for (let i = 0; i < sizes.length; i++) {
      onStatus(`Order ${i + 1}/${sizes.length}: preparing…`);
      const note = await core.exactNote(asset, sizes[i], onStatus);
      const nullifier = toHex(note.nullifier, { size: 32 });
      const owner = privateKeyToAccount(core.exitKeyFor(nullifier)).address;
      const k = { nullifier, token, buy: side === "buy", size: sizes[i], ownerKey: owner, fallbackTo: owner };
      const escrow = await pub.readContract({ address: batcher, abi: BATCH, functionName: "escrowFor", args: [k] });
      const s = await core.spendProof(note, escrow, onStatus);
      onStatus(`Order ${i + 1}/${sizes.length}: relaying…`);
      const round = await pub.readContract({ address: batcher, abi: BATCH, functionName: "currentRound" });
      const id = keccak256(encodeAbiParameters([{ type: "tuple", components: [{ name: "nullifier", type: "bytes32" }, { name: "token", type: "address" }, { name: "buy", type: "bool" }, { name: "size", type: "uint128" }, { name: "ownerKey", type: "address" }, { name: "fallbackTo", type: "address" }] }], [k]));
      // recorded before it's sent, so a payout is never forgotten if the page closes mid-send
      this.addRecord({ kind: "batchOrder", batcher, id, key: k, round, txHash: "0x" });
      const txHash = await this.cfg.submit({ kind: "escrow", to: batcher, data: encodeFunctionData({ abi: BATCH, functionName: "place", args: [s, k] }) });
      // the round it actually landed in (the clock may have turned over while it was proved and sent)
      const landed = (await pub.readContract({ address: batcher, abi: BATCH, functionName: "orders", args: [id] }))[1];
      this.updateRecord(id, { txHash, round: landed || round });
      orders.push({ id: BigInt(id), size: sizes[i], round: landed || round, txHash });
    }
    return { orders, rest };
  }

  private addRecord(r: LaunchRecord) {
    if (!this.cfg.records) return;
    this.cfg.records.save([...this.cfg.records.load(), r]);
  }

  private updateRecord(id: Hex, patch: { txHash: Hex; round?: bigint }) {
    if (!this.cfg.records) return;
    this.cfg.records.save(this.cfg.records.load().map((r) => ("id" in r && r.id === id ? { ...r, ...patch } : r)));
  }

  // ── proof of funds (off chain, for a named reader) ─────────────────────

  /**
   * A proof of funds for a named reader, in the site's shareable format (FundsProof version 2: Gloam's funds circuit on
   * its final keys, up to 4 notes). verifyFundsProof checks it.
   */
  async proveFunds(token: Address, threshold: bigint, o: { label: string; expiresAt: number; prover: HolderProver; symbol?: string; decimals?: number; onStatus?: Status }): Promise<FundsProof> {
    const asset = this.assetOf(token);
    const core = await this.coreFor(asset, threshold).catch(() => this.cores[0]);
    const notes = notesFor(core, asset, threshold);
    const context = gloamFundsContext(this.cfg.chainId, core.config.pool, o.label, o.expiresAt);
    const inputs = [];
    for (const n of notes) inputs.push({ secretHex: toHex(n.secret, { size: 32 }), amount: n.amount, path: await core.pathOf(n.commitment) });
    const block = await this.cfg.publicClient.getBlockNumber();
    const w = await gloam.buildFundsWitness({ asset, threshold, context, notes: inputs });
    if (w.blocker) throw new Error(w.blocker);
    o.onStatus?.("Proving your balance (it stays private)");
    const { proof } = await o.prover(w.circomInput);
    return {
      v: 2,
      chainId: this.cfg.chainId,
      pool: core.config.pool,
      token,
      symbol: o.symbol ?? "HYPE",
      decimals: o.decimals ?? 18,
      threshold: threshold.toString(),
      label: o.label,
      expiresAt: o.expiresAt,
      block: block.toString(),
      root: w.publicInputs.root.toString(),
      context: context.toString(),
      nullifiers: w.publicInputs.nullifiers.map(String),
      asset: BigInt(asset).toString(),
      proof: proof as unknown as FundsProof["proof"],
    };
  }

  // ── on Cloak's own vaults, not built on Gloam yet (they throw a friendly message) ──

  // ── sealed bids from the private balance (CloakGloamBids on the launch vault) ──

  /** No bid wallet holds gas here: the relay sends the bid, so nothing is set aside. */
  async bidGasReserve(): Promise<bigint> {
    return 0n;
  }

  /** The bid accounts this device placed in `auction` (as the launch page lists one-time bid wallets). */
  async bidWallets(auction: Address): Promise<{ n: number; address: Address; wallet: WalletClient }[]> {
    const recs = (this.cfg.records?.load() ?? []).filter((r): r is Extract<LaunchRecord, { kind: "bid" }> => r.kind === "bid" && lc(r.key.auction) === lc(auction));
    return recs.map((r, n) => ({ n, address: r.account, wallet: undefined as unknown as WalletClient }));
  }

  /**
   * A sealed bid paid from the private HYPE balance: one note of the deposit (plus the vault's fee) leaves the launch
   * vault to a one-time bid account the auction sees as the bidder, sent by the relay. After settlement the won tokens
   * and the refund come back into the vault as notes (finishPending, or finishPrivateBids). If nobody finishes it, its
   * timeout exit goes to this account's receive address, which moves back in on the next open.
   */
  async bidPrivately(auction: Address, opts: { maxPrice: bigint; quantity: bigint; deposit?: bigint; single?: boolean; holder?: boolean; prover?: HolderProver }, onStatus: Status = () => {}): Promise<{ secret: { auction: Address; bidder: Address; tick: number; quantity: bigint; salt: Hex; id: bigint; deposit: bigint; commitment: Hex; txHash: Hex }; bidWallet: Address; n: number; fundTx: Hex; bids?: number; secrets?: { auction: Address; bidder: Address; tick: number; quantity: bigint; salt: Hex; id: bigint; deposit: bigint; commitment: Hex; txHash: Hex }[] }> {
    const launch = this.launchCore;
    const { Cloak } = await import("../cloak.js");
    const reader = new Cloak(this.cfg.publicClient as never);
    // a premium launch's tokens go into launch vault 2, so its bids go through the bids contract bound to that vault
    const bids = (await reader.isPremium(auction)) ? this.cfg.premiumBids : this.cfg.bids;
    if (!launch || !bids) throw new Error(NOT_YET);
    // the bid's HYPE comes from the bids contract's HYPE vault (Gloam's, on one built for it)
    const core = await hypeCoreOf(bids, launch, this.cores);
    const s = await reader.getAuction(auction);
    // a $CLOAK holder's bid (premium launches): one bid account, one gate entry. The gate never lets the same notes
    // back two accounts in one sale, so a holder bid can't be split over several HYPE notes the way a plain one is.
    const terms = opts.holder ? await reader.holderTerms(auction) : undefined;
    if (opts.holder && !terms) throw new Error("This launch has no $CLOAK holder bids.");
    if (opts.holder && !opts.prover) throw new Error("A holder bid needs the funds prover.");
    if (s.phase !== "commit") throw new Error("commit phase is over");
    const q = reader.quoteBid(s, opts.maxPrice, opts.quantity);
    const deposit = opts.deposit ?? q.deposit;
    if (deposit < q.cost) throw new Error("deposit is below the bid's cost");
    // what arrives at the bid account is the note less the vault's fee: send enough that the deposit lands in full
    const bps = await this.feeBpsOf(core);
    const gross = (d: bigint) => (d * 10_000n + (10_000n - bps) - 1n) / (10_000n - bps);
    const amount = gross(deposit);
    // A bid is paid from one note, and a vault's notes are never bigger than its per-deposit cap (Gloam's vault takes
    // 12 HYPE at a time for now). A bid bigger than the biggest note goes in as several sealed bids at the same price,
    // one note each: with one clearing price, that's the same as one bid for the total.
    if (opts.holder) {
      await core.sync(onStatus);
      const largest = core.ownNotes(zeroAddress).reduce((m, n) => (n.amount > m ? n.amount : m), 0n);
      if (amount > largest) throw new Error("A holder bid is paid from one private HYPE note, and your largest is smaller than this bid. Bid a little less, or bid without the holder boost.");
    }
    if (!opts.single && !opts.holder) {
      await core.sync(onStatus);
      const notes = core.ownNotes(zeroAddress).map((n) => n.amount).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
      if (notes.length && amount > notes[0]) {
        // each part leaves a little of its note for the fee and rounding: ask for 1% of room overall
        if (notes.reduce((a, b) => a + b, 0n) * 100n < amount * 101n) throw new Error("Not enough private HYPE for this bid (a bid paid from several notes needs about 1% of room).");
        let qLeft = opts.quantity;
        let first: Awaited<ReturnType<GloamPrivate["bidPrivately"]>> | undefined;
        let count = 0;
        const secrets: NonNullable<Awaited<ReturnType<GloamPrivate["bidPrivately"]>>["secrets"]> = [];
        for (const note of notes) {
          if (qLeft === 0n) break;
          // the most of the bid this note pays for, a little under the note so its fee and rounding fit
          let qi = (opts.quantity * ((note * 995n) / 1000n)) / amount;
          if (qi > qLeft) qi = qLeft;
          if (qi === 0n) continue;
          onStatus(`Bid ${count + 1}: one private note pays for each part`);
          const r = await this.bidPrivately(auction, { maxPrice: opts.maxPrice, quantity: qi, deposit: opts.deposit === undefined ? undefined : (opts.deposit * qi) / opts.quantity, single: true }, onStatus);
          first ??= r;
          secrets.push(r.secret);
          count++;
          qLeft -= qi;
        }
        if (!first || qLeft > 0n) throw new Error("Not enough private HYPE in your notes for this bid.");
        return { ...first, bids: count, secrets };
      }
    }
    const fallbackTo = await this.fallbackAddress(auction, 0n);
    const { gloamBid, gloamHolderBid } = await import("./gloamBids.js");
    const base = { bids, auction, tick: q.tick, quantity: opts.quantity, tlockRound: s.tlockRound, amount, deposit, fallbackTo, exitAfter: BigInt(s.revealEnd) + 30n * 86_400n };
    const rec = terms
      ? await gloamHolderBid(core, { ...base, prover: opts.prover!, holderCore: await this.holderCoreFor(terms.gate, terms.gateId, onStatus) }, onStatus)
      : await gloamBid(core, base, onStatus);
    this.remember({ kind: "bid", ...rec });
    const secret = { auction, bidder: rec.account, tick: rec.tick, quantity: rec.quantity, salt: rec.salt, id: 0n, deposit, commitment: "0x" as Hex, txHash: rec.txHash };
    return { secret, bidWallet: rec.account, n: 0, fundTx: rec.txHash };
  }

  /**
   * A sealed bid on an NFT drop, paid from the private HYPE balance through a one-time bid account (as bidPrivately).
   * `holder` makes it a $CLOAK holder's bid on a premium drop: the bid account first enters the drop's holder gate with a
   * funds proof from this account's private $CLOAK (the holding stays private, and is linked to this bid only). Keep
   * that $CLOAK unspent until the bid is opened, or it counts as a public bid. Won NFTs go to `nftTo` (a vault holds no
   * NFTs), and the refund comes back as a note, both on a later open (finishPending). On an OTC token sale the lots go to
   * `nftTo` the same way. `deposit` may be more than the bid needs: the deposit is public until bids open, so extra HYPE
   * hides the bid's size, and it comes back with the refund.
   */
  async bidDropPrivately(drop: Address, o: { price: bigint; quantity: number; nftTo: Address; holder?: boolean; prover?: HolderProver; deposit?: bigint }, onStatus: Status = () => {}): Promise<{ bidAccount: Address; txHash: Hex; gateTx?: Hex }> {
    const launch = this.launchCore;
    if (!launch || !this.cfg.bids) throw new Error(NOT_YET);
    const core = await hypeCoreOf(this.cfg.bids, launch, this.cores);
    const { CloakDrops } = await import("../drops.js");
    const reader = new CloakDrops(this.cfg.publicClient as never, undefined as never, zeroAddress);
    const s = await reader.get(drop);
    if (s.phase !== "bidding") throw new Error(s.phase === "gtd" ? "Bidding opens when the GTD window closes." : "Bidding has closed.");
    if (!Number.isInteger(o.quantity) || o.quantity < 1 || o.quantity > s.maxPerBid) throw new Error(`Bid for 1 to ${s.maxPerBid} NFTs.`);
    const tick = CloakDrops.tickFor(s, o.price);
    const cost = CloakDrops.priceAt(s, tick) * BigInt(o.quantity);
    const bps = await this.feeBpsOf(core);
    const deposit = o.deposit ?? cost;
    if (deposit < cost) throw new Error("The deposit must cover the bid.");
    const amount = (deposit * 10_000n + (10_000n - bps) - 1n) / (10_000n - bps);
    const fallbackTo = await this.fallbackAddress(drop, 0n);
    const p = { bids: this.cfg.bids, auction: drop, tick, quantity: BigInt(o.quantity), tlockRound: s.tlockRound, amount, deposit, fallbackTo, exitAfter: BigInt(s.revealEnd) + 30n * 86_400n };
    const { dropBidCall, gloamBid, gloamHolderDropBid } = await import("./gloamBids.js");
    let rec;
    let gateTx: Hex | undefined;
    if (o.holder) {
      if (!s.holder) throw new Error("This drop has no $CLOAK holder bids.");
      if (!o.prover) throw new Error("A holder bid needs the funds prover.");
      const holderCore = await this.holderCoreFor(s.holder.gate, s.holder.gateId, onStatus);
      rec = await gloamHolderDropBid(core, { ...p, prover: o.prover, holderCore }, onStatus);
      gateTx = rec.gateTx;
    } else rec = await gloamBid(core, { ...p, bidCall: dropBidCall }, onStatus);
    this.remember({ kind: "dropBid", nftTo: o.nftTo, ...(o.holder ? { holder: true } : {}), ...rec });
    return { bidAccount: rec.account, txHash: rec.txHash, ...(gateTx ? { gateTx } : {}) };
  }

  /** The vault holding enough of this account's private $CLOAK for a holder gate: one of the two vaults the gate reads. */
  private async holderCoreFor(gate: Address, gateId: bigint, onStatus: Status): Promise<GloamCore> {
    const G = parseAbi(["function vaultA() view returns (address)", "function vaultB() view returns (address)", "function gates(uint256) view returns (address creator, address asset, uint128 threshold, uint64 closesAt, uint32 joined, uint32 confirmed)"]);
    const [va, vb, g] = await Promise.all([
      this.cfg.publicClient.readContract({ address: gate, abi: G, functionName: "vaultA" }),
      this.cfg.publicClient.readContract({ address: gate, abi: G, functionName: "vaultB" }),
      this.cfg.publicClient.readContract({ address: gate, abi: G, functionName: "gates", args: [gateId] }),
    ]);
    let why = "You don't hold enough $CLOAK privately for a holder bid.";
    for (const c of this.cores.filter((c) => lc(c.config.pool) === lc(va) || lc(c.config.pool) === lc(vb))) {
      await c.sync(onStatus);
      try {
        if (notesFor(c, g[1], g[2]).length) return c;
      } catch (e) {
        if (/four largest/.test((e as Error).message)) why = (e as Error).message; // enough, but in too many notes
      }
    }
    throw new Error(why);
  }

  /** This device's private bids on a drop. */
  dropBids(drop: Address): Extract<LaunchRecord, { kind: "dropBid" }>[] {
    return (this.cfg.records?.load() ?? []).filter((r): r is Extract<LaunchRecord, { kind: "dropBid" }> => r.kind === "dropBid" && lc(r.key.auction) === lc(drop));
  }

  // ── private governance (CloakGovernor, $CLOAK from Gloam's vault) ─────

  /** Gloam's vault: where private $CLOAK lives. */
  private get mainCore(): GloamCore {
    const c = this.cfg.gloamVault ? this.cores.find((x) => lc(x.config.pool) === lc(this.cfg.gloamVault!.pool)) : undefined;
    if (!c) throw new Error(NOT_YET);
    return c;
  }

  /**
   * If the app is lost, a governance action's $CLOAK can go to a receive address of this account after 400 days: one
   * per proposal (a vote or a decision deposit), or per day for a new proposal, whose number isn't known yet.
   */
  private async govFallback(governor: Address, id?: bigint): Promise<{ fallbackTo: Address; exitAfter: bigint }> {
    const now = Math.floor(Date.now() / 1000);
    const fallbackTo = await this.fallbackAddress(governor, id ?? fallbackDayTag(now));
    return { fallbackTo, exitAfter: BigInt(now) + 400n * 86_400n };
  }

  /**
   * The receive address number a bid's or a governance action's fallback goes to (review S-2): made from the account's
   * seed and the auction or proposal, so it says nothing about the account, differs for every auction and proposal,
   * and can be found again from public lists after this device's records are gone (`collectFallbacks`). Bids and
   * votes made before this used receive address 0.
   */
  fallbackIndex(scope: Address, tag: bigint): number {
    const h = BigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }], ["cloak-fallback-v1", this.cores[0].keys.noteSeed, scope, tag])));
    return FALLBACK_INDEX_BASE + Number(h & 0xffffffffn);
  }

  /** Where a fallback for `scope` (an auction, a drop or the governor) and `tag` goes. */
  async fallbackAddress(scope: Address, tag: bigint): Promise<Address> {
    const n = this.fallbackIndex(scope, tag);
    return this.cfg.receive ? this.receiveAddress(n) : this.receiveKey(n).address;
  }

  /**
   * Moves into the private balance whatever a fallback paid out: for each auction or drop this account may have bid on
   * (tag 0n), each proposal it may have voted on (its id), and each day it may have proposed on (`fallbackDayTag`).
   * Only addresses holding something are collected, so a long list costs reads, not transactions.
   */
  async collectFallbacks(items: { scope: Address; tag: bigint }[], onStatus: Status = () => {}): Promise<{ asset: Address; amount: bigint; txHash: Hex }[]> {
    if (!this.cfg.receive) return [];
    const out: { asset: Address; amount: bigint; txHash: Hex }[] = [];
    for (const it of items) out.push(...(await this.collectReceived(this.fallbackIndex(it.scope, it.tag), onStatus)));
    return out;
  }

  private rememberGov(r: GovRecord) {
    if (this.cfg.govRecords) this.cfg.govRecords.save([...this.cfg.govRecords.load(), r]);
  }

  /** This account's governance actions on `governor` (kept on this device). */
  govMine(governor: Address): GovRecord[] {
    return (this.cfg.govRecords?.load() ?? []).filter((r) => lc(r.governor) === lc(governor));
  }

  /**
   * Finds this account's governance actions made on another device, or before this one's storage was cleared, and
   * remembers them here (`govFind`). Returns how many were new.
   */
  async govRestore(governor: Address, fromBlock: bigint): Promise<number> {
    const { govFind } = await import("./gloamGovern.js");
    await this.mainCore.sync();
    const found = await govFind(this.mainCore, governor, fromBlock, new Set(this.govMine(governor).map((r) => lc(r.account))));
    // looked at again: one made here while the search ran is already kept
    const have = new Set(this.govMine(governor).map((r) => lc(r.account)));
    const fresh = found.filter((r) => !have.has(lc(r.account)));
    if (fresh.length && this.cfg.govRecords) this.cfg.govRecords.save([...this.cfg.govRecords.load(), ...fresh]);
    return fresh.length;
  }

  /** The key this account signs comments with (one per account, the same on every device). */
  commentKey(): Hex {
    return this.mainCore.commentKey();
  }

  /** Vote on a proposal with `amount` of private $CLOAK (the governor counts it less the vault's cash-out fee). */
  async govVote(governor: Address, id: bigint, choice: GovChoice, conviction: number, amount: bigint, onStatus: Status = () => {}): Promise<GovRecord> {
    const { govVote } = await import("./gloamGovern.js");
    const rec = await govVote(this.mainCore, { governor, amount, id, choice, conviction, ...(await this.govFallback(governor, id)) }, onStatus);
    this.rememberGov(rec);
    return rec;
  }

  /** Open a proposal with a submission deposit of `amount` private $CLOAK. */
  async govPropose(governor: Address, text: string, uri: string, amount: bigint, onStatus: Status = () => {}): Promise<GovRecord> {
    const { govPropose } = await import("./gloamGovern.js");
    const rec = await govPropose(this.mainCore, { governor, amount, text, uri, ...(await this.govFallback(governor)) }, onStatus);
    this.rememberGov(rec);
    return rec;
  }

  /** Place a proposal's decision deposit of `amount` private $CLOAK. */
  async govDecide(governor: Address, id: bigint, amount: bigint, onStatus: Status = () => {}): Promise<GovRecord> {
    const { govDecide } = await import("./gloamGovern.js");
    const rec = await govDecide(this.mainCore, { governor, amount, id, ...(await this.govFallback(governor, id)) }, onStatus);
    this.rememberGov(rec);
    return rec;
  }

  async govRevote(rec: GovRecord, choice: GovChoice, conviction: number): Promise<Hex> {
    const { govRevote } = await import("./gloamGovern.js");
    return govRevote(this.mainCore, rec, choice, conviction);
  }

  async govRemoveVote(rec: GovRecord): Promise<Hex> {
    const { govRemoveVote } = await import("./gloamGovern.js");
    return govRemoveVote(this.mainCore, rec);
  }

  /** Bring a free action's $CLOAK back into the private balance, and forget the action. */
  async govRelease(rec: GovRecord, onStatus: Status = () => {}): Promise<Hex[]> {
    const { govRelease } = await import("./gloamGovern.js");
    const out = await govRelease(this.mainCore, rec, onStatus);
    if (this.cfg.govRecords) this.cfg.govRecords.save(this.cfg.govRecords.load().filter((r) => lc(r.account) !== lc(rec.account)));
    return out;
  }

  private async feeBpsOf(c: GloamCore): Promise<bigint> {
    const k = lc(c.config.pool);
    if (!this.feeBps.has(k)) this.feeBps.set(k, BigInt(await this.cfg.publicClient.readContract({ address: c.config.pool, abi: VAULT, functionName: "withdrawFeeBps" })));
    return this.feeBps.get(k)!;
  }

  /** After settlement: every private bid in `auction` back into the vault (tokens and refund as notes). */
  async finishPrivateBids(auction: Address, onStatus: Status = () => {}): Promise<{ claimed: number; movedHype: bigint; movedTokens: bigint }> {
    const core = this.launchCore;
    if (!core || !this.cfg.records) return { claimed: 0, movedHype: 0n, movedTokens: 0n };
    const all = this.cfg.records.load();
    const mine = all.filter((r) => r.kind === "bid" && lc(r.key.auction) === lc(auction));
    const res = await finishPending(core, mine, { cores: this.cores }, onStatus);
    // only what finished comes off, as in finishPending: a trade recorded meanwhile stays
    const done = new Set(res.done.map((d) => recordKey(d.record)));
    this.cfg.records.save(this.cfg.records.load().filter((r) => !done.has(recordKey(r))));
    return { claimed: res.done.length, movedHype: 0n, movedTokens: 0n };
  }

  /**
   * A bid placed from a wallet, its tokens moved into the private balance (the deposit is public). An auction that has
   * claimPrivate (audit L-05) claims straight into the launch vault in one transaction, so the tokens never sit in the
   * wallet; an older auction, or an allocation bigger than one deposit into the launch vault, claims to the wallet and
   * the tokens are then deposited (in several notes when needed).
   */
  async claimPrivately(wallet: WalletClient, auction: Address, bidId: bigint): Promise<{ txHash: Hex; tokens: bigint }> {
    const A = parseAbi([
      "function claim(uint256 bidId)",
      "function claimPrivate(uint256 id, bytes32 commitment, bytes proof)",
      "function allocationOf(uint256) view returns (uint256 tokens, uint256 refund)",
      "function token() view returns (address)",
      "function config() view returns (address)",
      "function LAUNCH_VAULT() view returns (bytes32)",
      "function current(bytes32 kind) view returns (address)",
    ]);
    const pub = this.cfg.publicClient;
    const [tokens] = await pub.readContract({ address: auction, abi: A, functionName: "allocationOf", args: [bidId] });
    if (tokens === 0n) throw new Error("this bid won no tokens");
    const token = await pub.readContract({ address: auction, abi: A, functionName: "token" });
    // the vault the auction shields into: only an auction with claimPrivate answers LAUNCH_VAULT
    const vault = await (async () => {
      try {
        const kind = await pub.readContract({ address: auction, abi: A, functionName: "LAUNCH_VAULT" });
        const cfg = await pub.readContract({ address: auction, abi: A, functionName: "config" });
        return await pub.readContract({ address: cfg, abi: A, functionName: "current", args: [kind] });
      } catch {
        return zeroAddress;
      }
    })();
    const found = vault === zeroAddress ? undefined : this.cores.find((c) => lc(c.config.pool) === lc(vault));
    // claimPrivate shields the whole allocation as one note, and a vault refuses a deposit over its per-deposit cap
    // (audit fix review L-06). Above it, the tokens are claimed to the wallet and deposited in several notes instead
    const cap = found ? await this.perDeposit(found.config.pool, token) : 0n;
    const core = found && tokens <= cap ? found : undefined;
    if (core) {
      const hs = await core.shield(wallet, token, tokens, () => {}, (commitment, proof) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        wallet.writeContract({ account: wallet.account!, chain: wallet.chain, address: auction, abi: A, functionName: "claimPrivate", args: [bidId, commitment, proof] } as any),
      );
      return { txHash: hs[0], tokens };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const h = await wallet.writeContract({ account: wallet.account!, chain: wallet.chain, address: auction, abi: A, functionName: "claim", args: [bidId] } as any);
    await pub.waitForTransactionReceipt({ hash: h });
    const txHash = await this.shieldToken(wallet, token, tokens);
    return { txHash, tokens };
  }

  /**
   * A withdrawal sent later in 2 to 4 pieces of different sizes, so the amount coming out doesn't match anything that
   * went in. Done now, on this device:
   *   1. private self-sends split the balance into one exact note per piece (one relayed send per piece that needs it),
   *   2. each piece's cash out is proved, its recipient and amount fixed by the proof.
   * Hand the pieces to the relayer with `scheduleRelay`: it can only send each one (after `notBefore`) or refuse it,
   * never change where it goes. Gloam's vault keeps every root valid, so a proof made now still works later. Spending
   * a piece's note before it goes out cancels that piece.
   * `token` is a launch token or asset, or hypeMarket.token for HYPE.
   */
  async planSplitWithdraw(token: Address, to: Address, amount: bigint, o: { pieces?: number; windowSecs?: number; onStatus?: Status } = {}): Promise<ScheduledPiece[]> {
    const onStatus = o.onStatus ?? (() => {});
    const k = Math.min(4, Math.max(2, o.pieces ?? 3));
    const windowSecs = Math.max(600, o.windowSecs ?? 3600);
    const asset = this.assetOf(token);
    const core = await this.coreFor(asset, amount);
    const amounts = splitAmount(amount, k);
    const notes: OwnedGloamNote[] = [];
    for (let i = 0; i < amounts.length; i++) {
      onStatus(`Splitting your balance privately (${i + 1} of ${amounts.length})…`);
      // a note already set aside for an earlier piece is never used again
      notes.push(await core.exactNote(asset, amounts[i], onStatus, new Set(notes.map((n) => n.commitment))));
    }
    // times are spread over the window by the chain's clock, not the device's
    const now = Number((await this.cfg.publicClient.getBlock()).timestamp);
    const times = Array.from({ length: notes.length }, () => now + 60 + Math.floor(secureRandom() * (windowSecs - 60))).sort((a, b) => a - b);
    const out: ScheduledPiece[] = [];
    for (let i = 0; i < notes.length; i++) {
      onStatus(`Proving withdrawal ${i + 1} of ${notes.length}…`);
      const s = await core.spendProof(notes[i], to, onStatus);
      const data = encodeFunctionData({ abi: UNSHIELD, functionName: "unshield", args: [s.proof, s.root, s.nullifier, s.asset, to, s.amount] });
      out.push({ call: { kind: "gloamUnshield", to: core.config.pool, data, nullifier: s.nullifier }, notBefore: times[i], amount: s.amount, to });
    }
    return out;
  }

  // ── names (gloamNames.ts) ─────────────────────────────────────────────

  /**
   * Who holds this account's @names in Gloam's registry: a key made from the account's seed, the same on every device,
   * that says nothing about the wallet. Whoever holds a name can point it elsewhere or give it away.
   */
  nameHolder(): PrivateKeyAccount {
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const k = BigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }], ["cloak-names-holder-v1", this.cores[0].keys.noteSeed])));
    return privateKeyToAccount(toHex((k % (N - 1n)) + 1n, { size: 32 }));
  }

  /** Cash out enough HYPE that `to` receives at least `amount` after the vault's fee. */
  async payHypeOut(to: Address, amount: bigint, onStatus: Status = () => {}): Promise<Hex> {
    const c = await this.coreFor(zeroAddress, amount);
    const bps = await this.feeBpsOf(c);
    // rounded up, and a few wei over: a payout from several notes rounds the fee once per note
    const gross = (amount * 10_000n) / (10_000n - bps) + 100n;
    return this.unshieldHype(to, gross, onStatus);
  }

  // ── receive addresses (CloakGloamReceive) ─────────────────────────────

  /** The owner key of receive address `n`: made from the account's seed, so it says nothing about the account. */
  private receiveKey(n: number) {
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const k = BigInt(keccak256(encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "uint256" }], ["cloak-gloam-receive-v1", this.cores[0].keys.noteSeed, BigInt(n)])));
    return privateKeyToAccount(toHex((k % (N - 1n)) + 1n, { size: 32 }));
  }

  /**
   * Receive address `n` (0, 1, 2, … give unlinkable addresses): a public address anyone can pay HYPE or a listed
   * token, whose money collectReceived() moves into this account's private balance.
   */
  async receiveAddress(n = 0): Promise<Address> {
    if (!this.cfg.receive) throw new Error("Receive addresses aren't set up on this deployment yet.");
    return this.cfg.publicClient.readContract({ address: this.cfg.receive, abi: RECEIVE, functionName: "boxOf", args: [this.receiveKey(n).address, BigInt(n)] });
  }

  /**
   * Auto-shield (option 1): this account's receive addresses, found from its keys alone, so any device finds them,
   * not only the one that handed them out (docs/specs/BROWSER-RECOVERY.md, option B). Checks indices from 0 in batches
   * and stops after `gap` in a row that were never used: no money waiting and never collected (a box is made on its
   * first collection, so a used one has code). Balances are read for HYPE and `tokens` in one multicall per batch where
   * the chain has one. Returns every used index, each with whether money is waiting there now.
   */
  async findReceived(o: { known?: number[]; gap?: number; tokens?: Address[]; max?: number } = {}): Promise<{ n: number; address: Address; waiting: boolean }[]> {
    const rx = this.cfg.receive;
    if (!rx) return [];
    const pub = this.cfg.publicClient;
    const gap = o.gap ?? 50;
    const max = o.max ?? 1000;
    const tokens = (o.tokens ?? []).filter((t) => lc(t) !== lc(zeroAddress));
    const MC = parseAbi(["function getEthBalance(address) view returns (uint256)"]);
    const ERC = parseAbi(["function balanceOf(address) view returns (uint256)"]);
    const mc = pub.chain?.contracts?.multicall3?.address as Address | undefined;
    const known = new Set(o.known ?? []);
    const out: { n: number; address: Address; waiting: boolean }[] = [];
    // used: the last index found used (known to this device, money waiting, or collected before)
    let lastUsed = Math.max(-1, ...known);
    for (let from = 0; from <= lastUsed + gap && from < max; from += gap) {
      const ns = Array.from({ length: Math.min(gap, max - from) }, (_, i) => from + i);
      const boxes = await Promise.all(ns.map((n) => pub.readContract({ address: rx, abi: RECEIVE, functionName: "boxOf", args: [this.receiveKey(n).address, BigInt(n)] })));
      const hype = await Promise.all(boxes.map((b) => (mc ? pub.readContract({ address: mc, abi: MC, functionName: "getEthBalance", args: [b] }) : pub.getBalance({ address: b })).catch(() => 0n)));
      const held = await Promise.all(boxes.map((b) => Promise.all(tokens.map((t) => pub.readContract({ address: t, abi: ERC, functionName: "balanceOf", args: [b] }).catch(() => 0n)))));
      const code = await Promise.all(boxes.map((b) => pub.getCode({ address: b }).then((c) => !!c && c !== "0x", () => false)));
      ns.forEach((n, i) => {
        const waiting = hype[i] > 0n || held[i].some((x) => x > 0n);
        if (waiting || code[i] || known.has(n)) {
          out.push({ n, address: boxes[i], waiting });
          if (n > lastUsed) lastUsed = n;
        }
      });
    }
    return out;
  }

  /**
   * Move what waits at receive address `n` into the private balance: one deposit per vault cap's worth, each a note of
   * exactly that amount, proved here, signed by the address's owner key, and sent by the relay. Run it on every open.
   * What a vault can't take now (not listed, cap full) stays at the address for next time.
   */
  async collectReceived(n = 0, onStatus: Status = () => {}): Promise<{ asset: Address; amount: bigint; txHash: Hex }[]> {
    const rx = this.cfg.receive;
    if (!rx) return [];
    const pub = this.cfg.publicClient;
    const key = this.receiveKey(n);
    const box = await this.receiveAddress(n);
    const ERC = parseAbi(["function balanceOf(address) view returns (uint256)"]);
    const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function deposited(address) view returns (uint256)"]);
    const assets = [zeroAddress as Address, ...this.markets.filter((m) => lc(m.pool) !== lc(zeroAddress)).map((m) => m.pool)];
    const done: { asset: Address; amount: bigint; txHash: Hex }[] = [];
    for (const asset of assets) {
      let left = asset === zeroAddress ? await pub.getBalance({ address: box }) : await pub.readContract({ address: asset, abi: ERC, functionName: "balanceOf", args: [box] }).catch(() => 0n);
      for (const c of [...this.cores].reverse()) {
        while (left > 0n) {
          const [per, total] = await pub.readContract({ address: c.config.pool, abi: LIMIT, functionName: "depositLimit", args: [asset] });
          const dep = await pub.readContract({ address: c.config.pool, abi: LIMIT, functionName: "deposited", args: [asset] });
          const room = total > dep ? total - dep : 0n;
          let amount = left < per ? left : per;
          if (amount > room) amount = room;
          if (amount === 0n) break; // this vault can't take it now: try the next one, or leave it for later
          onStatus("Moving a payment into your private balance");
          const m = await c.depositFor(asset, amount);
          const digest = await pub.readContract({ address: rx, abi: RECEIVE, functionName: "shieldDigest", args: [box, c.config.pool, asset, amount, m.deposit.commitment] });
          const signature = await key.sign({ hash: digest });
          const txHash = await this.cfg.submit({ kind: "escrow", to: rx, data: encodeFunctionData({ abi: RECEIVE, functionName: "shield", args: [key.address, BigInt(n), c.config.pool, asset, amount, m.deposit.commitment, m.deposit.proof, signature] }) });
          c.track({ commitment: m.note.commitment, asset, amount, secret: m.note.secret });
          await announce(c, m.deposit.commitment, m.ticket, onStatus);
          done.push({ asset, amount, txHash });
          left -= amount;
        }
      }
    }
    return done;
  }

  // ── sync state kept on the device ──────────────────────────────────────

  /** Both vaults' sync state, for `importSync` after a reload (store it encrypted: it lists notes and their secrets). */
  exportSync(): string {
    // the old vaults too: their history is the longest, so a reload that starts them from the top costs the most
    return JSON.stringify({ v: 1, cores: [...this.cores, ...this.legacy.map((l) => l.core)].map((c) => c.exportState()) });
  }

  /** Loads `exportSync` output before the first sync, so only new blocks are read. */
  async importSync(data: string): Promise<boolean> {
    try {
      const o = JSON.parse(data) as { v?: number; cores?: Record<string, unknown>[] };
      if (o.v !== 1 || !Array.isArray(o.cores)) return false;
      const ok = await Promise.all([...this.cores, ...this.legacy.map((l) => l.core)].map((c) => {
        const st = o.cores!.find((x) => x?.pool === c.config.pool.toLowerCase());
        return st ? c.importState(st) : Promise.resolve(false);
      }));
      return ok.some(Boolean);
    } catch {
      return false;
    }
  }

  /** Starts a vault's tree from the keeper's public leaf list (checked against a root the vault knows). */
  async seedLeaves(pool: Address, src: { block: bigint; leaves: { index: number; commitment: bigint }[] }): Promise<boolean> {
    const c = [...this.cores, ...this.legacy.map((l) => l.core)].find((x) => lc(x.config.pool) === lc(pool));
    return c ? c.seedLeaves(src) : false;
  }

  /** The vaults this account reads, the old ones included (for the keeper's leaf list). */
  vaults(): Address[] {
    return [...this.cores, ...this.legacy.map((l) => l.core)].map((c) => c.config.pool);
  }
}

/** What lands in the post-quantum vault when `amount` moves out of an old vault charging `feeBps` (Gloam's moveAmount). */
export const moveAmountOf = (amount: bigint, feeBps: number): bigint => gloam.moveAmount(amount, feeBps);
