/**
 * Cloak's launch vault (CloakLaunchVault, contracts-gloam) from a GloamCore balance: private swaps that give the price
 * buffer back (CloakLaunchSwap), and the follow-ups it needs.
 *
 * A follow-up needs the account's seed (it signs with the one-time key made from the spent note and makes the new
 * note), so the keeper can't do it. The app keeps a record per action and calls finishPending() on every open: a swap's
 * leftover comes back as a note. Records hold no secrets: the keys come back from the account seed.
 */
import { encodeAbiParameters, encodeFunctionData, erc20Abi, keccak256, parseAbi, toHex, zeroAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Status } from "../private/common.js";
import type { GloamCore } from "./gloam.js";
import { neverSent } from "./types.js";
import { gloamBidOwnerCall, gloamFinishBid, type GloamBidRecord } from "./gloamBids.js";

const SPEND_SWAP = "(bytes proof, bytes32 root, bytes32 nullifier, address asset, uint256 amount)";
const DEPOSIT_SWAP = "(bytes proof, bytes32 commitment, address asset, uint256 amount)";
const SWAP_KEY = "(bytes32 nullifier, address assetIn, uint256 amountIn, bytes32 outCommitment, address assetOut, uint256 amountOut, bytes32 routeHash, address ownerKey, uint256 deadline)";
export const CLOAK_LAUNCH_SWAP_ABI = parseAbi([
  `function swap(${SPEND_SWAP} s, ${DEPOSIT_SWAP} d, bytes route, address ownerKey, uint256 deadline) returns (bytes32 id, uint256 leftover)`,
  `function rescue(${SWAP_KEY} k) returns (uint256)`,
  `function claim(bytes32 id, ${DEPOSIT_SWAP} d, bytes signature)`,
  "function exit(bytes32 id, address to, bytes signature)",
  `function escrowFor(${SWAP_KEY} k) view returns (address)`,
  `function idOf(${SWAP_KEY} k) pure returns (bytes32)`,
  "function owed(bytes32) view returns (address asset, address ownerKey, uint256 amount)",
  // the router whose swaps have a pocket: it takes several notes, and gives back whatever lands there
  `function cancel(${SWAP_KEY} k, bytes signature) returns (uint256)`,
  "function cancelDigest(bytes32 id) view returns (bytes32)",
  `function claimMany(bytes32 id, ${DEPOSIT_SWAP}[] ds, bytes signature)`,
  "function claimManyDigest(bytes32 id, bytes32[] commitments) view returns (bytes32)",
  "function closed(bytes32) view returns (bool)",
  "function entries(bytes32) view returns (uint256)",
  "function owedIdOf(bytes32 id, uint256 n) pure returns (bytes32)",
  "function claimDigest(bytes32 id, bytes32 commitment) view returns (bytes32)",
  "function exitDigest(bytes32 id, address to) view returns (bytes32)",
]);

const ORDER_KEY = "(bytes32 nullifier, address token, bool buy, uint128 size, address ownerKey, address fallbackTo)";
export const CLOAK_GLOAM_BATCHER_ABI = parseAbi([
  `function claim(${ORDER_KEY} k, ${DEPOSIT_SWAP} d, bytes signature)`,
  `function claimMany(${ORDER_KEY} k, ${DEPOSIT_SWAP}[] ds, bytes signature)`,
  "function claimManyDigest(bytes32 id, bytes32[] commitments) view returns (bytes32)",
  `function idOf(${ORDER_KEY} k) pure returns (bytes32)`,
  "function owed(bytes32) view returns (address asset, uint256 amount)",
  "function orders(bytes32) view returns (address token, uint64 round, bool buy, bool paid, uint128 net)",
  "function claimDigest(bytes32 id, bytes32 commitment) view returns (bytes32)",
]);

// built from strings, so viem can't type the calls: untyped handles, checked by the e2e runs
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SWAP = CLOAK_LAUNCH_SWAP_ABI as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BATCHER = CLOAK_GLOAM_BATCHER_ABI as any;

export interface LaunchSwapKey {
  nullifier: Hex;
  assetIn: Address;
  amountIn: bigint;
  outCommitment: Hex;
  assetOut: Address;
  amountOut: bigint;
  routeHash: Hex;
  ownerKey: Address;
  deadline: bigint;
}

/** What the app keeps per action until finishPending() reports it done. */
/** A batch order's key (CloakGloamBatcherBase.OrderKey). */
export interface BatchOrderKey {
  nullifier: Hex;
  token: Address;
  buy: boolean;
  size: bigint;
  ownerKey: Address;
  fallbackTo: Address;
}

export type LaunchRecord =
  | { kind: "batchOrder"; batcher: Address; id: Hex; key: BatchOrderKey; round: bigint; txHash: Hex }
  | {
      kind: "launchSwap";
      router: Address;
      id: Hex;
      key: LaunchSwapKey;
      txHash: Hex;
      vaultIn?: Address;
      /** The nullifiers sent for this swap so far (one per note), the key's own included once its call goes out. */
      tried?: Hex[];
      /** How sending ended: `failed` may have gone out, `refused` never did. Missing while it's going out. */
      state?: "failed" | "refused";
    }
  | ({ kind: "bid" } & GloamBidRecord)
  /** A private bid on an NFT drop: won NFTs go to `nftTo` (a vault holds no NFTs), the HYPE refund back as a note. */
  | ({ kind: "dropBid"; nftTo: Address; holder?: boolean } & GloamBidRecord);

/** A Uniswap v4 route as CloakLaunchSwapV4 reads it: abi.encode(PoolKey[]), pools from the input to the output. */
export function launchRouteV4(keys: readonly { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }[]): Hex {
  return encodeAbiParameters(
    [{ type: "tuple[]", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] }],
    [keys.map((k) => ({ currency0: k.currency0, currency1: k.currency1, fee: k.fee, tickSpacing: k.tickSpacing, hooks: k.hooks }))],
  );
}

/** A Uniswap V2 path as the launch swap router reads it: abi.encode(address[]), WHYPE for HYPE. */
export function launchRoute(path: Address[]): Hex {
  return encodeAbiParameters([{ type: "address[]" }], [path]);
}

/**
 * Posts a new note's sealed self-ticket once the note is in a vault (relays refuse memos for notes not there yet). A
 * failed memo doesn't undo the deposit: this device already tracks the note, and only other devices would miss it.
 */
/** @internal */
export async function announce(core: GloamCore, commitment: Hex, ticket: string, onStatus: Status): Promise<Hex | null> {
  // best effort, and kept for a retry on the next sync if it doesn't go out
  return core.postSafe(BigInt(commitment), [ticket], onStatus);
}

const signer = (core: GloamCore, nullifier: Hex) => privateKeyToAccount(core.exitKeyFor(nullifier));

const pocketRouters = new Map<string, boolean>();

/** Whether a router's swaps have a pocket (CloakSwapBase): several notes per swap, cancel, and late notes collected. */
export async function hasPockets(core: GloamCore, router: Address): Promise<boolean> {
  const at = `${core.config.chainId}:${router.toLowerCase()}`;
  const known = pocketRouters.get(at);
  if (known !== undefined) return known;
  let has = true;
  try {
    await core.config.publicClient.readContract({ address: router, abi: SWAP, functionName: "entries", args: [toHex(0, { size: 32 })] });
  } catch (e) {
    // an older router answers with a revert or nothing. Anything else is a read that failed: don't guess
    const walk = (e as { walk?: (f: (x: unknown) => boolean) => unknown }).walk;
    const no = walk?.call(e, (x) => ["ContractFunctionRevertedError", "ContractFunctionZeroDataError", "ExecutionRevertedError"].includes((x as Error).name));
    if (!no) throw e;
    has = false;
  }
  pocketRouters.set(at, has);
  return has;
}

/**
 * Spend exactly `amountIn` of `assetIn` from the launch vault for exactly `amountOut` of `assetOut`. The price buffer
 * (what the swap didn't need, less the vault's fee) stays owed to this swap, and finishPending() takes it back as a note.
 * Through CloakRouterV4 the input and output live in different vaults (launch tokens in the launch vault, HYPE in
 * Gloam's): pass `to`, the core of the output's vault. `core` is always the input's.
 *
 * On a router with pockets, an amount no single note holds goes in as several notes: all but the last are paid to the
 * swap's address first, one call each, and the swap runs with the last. If it can't finish, finishPending() cancels it
 * and brings back everything that got there.
 */
export async function launchSwap(
  core: GloamCore,
  p: { router: Address; route: Hex; assetIn: Address; amountIn: bigint; assetOut: Address; amountOut: bigint; deadline: bigint; to?: GloamCore },
  onStatus: Status = () => {},
  /** called with the record before the swap is sent, so its buffer is never forgotten if the answer is lost */
  onRecord: (r: LaunchRecord, several?: boolean) => void = () => {},
): Promise<LaunchRecord> {
  const pub = core.config.publicClient;
  const to = p.to ?? core;
  const vaultIn = p.to ? core.config.pool : undefined;
  const pockets = await hasPockets(core, p.router);
  const notes = pockets ? await core.notesFor(p.assetIn, p.amountIn, onStatus) : [await core.exactNote(p.assetIn, p.amountIn, onStatus)];
  const note = notes[notes.length - 1];
  const before = notes.slice(0, -1);
  // a relay that would take the notes and then have no gas left for the swap is found out now, with nothing sent
  const full = before.length ? await core.config.submit.room?.(notes.length) : null;
  if (full) throw Object.assign(new Error(full), { neverSent: true });
  // each extra note is proved and sent on its own
  const deadline = p.deadline + 120n * BigInt(before.length);
  onStatus("Proving the new note");
  const out = await to.depositFor(p.assetOut, p.amountOut);
  const nullifier = toHex(note.nullifier, { size: 32 });
  const key: LaunchSwapKey = {
    nullifier,
    assetIn: p.assetIn,
    amountIn: note.amount,
    outCommitment: out.deposit.commitment,
    assetOut: p.assetOut,
    amountOut: p.amountOut,
    routeHash: keccak256(p.route),
    ownerKey: signer(core, nullifier).address,
    deadline,
  };
  const escrow = (await pub.readContract({ address: p.router, abi: SWAP, functionName: "escrowFor", args: [key] })) as Address;
  const id = (await pub.readContract({ address: p.router, abi: SWAP, functionName: "idOf", args: [key] })) as Hex;
  const rec: Extract<LaunchRecord, { kind: "launchSwap" }> = { kind: "launchSwap", router: p.router, id, key, txHash: "0x", vaultIn, tried: [] };
  // saved before each send, with the note it spends, so nothing that went out is ever forgotten
  const sending = (n: Hex) => {
    rec.tried = [...rec.tried!, n];
    onRecord({ ...rec }, before.length > 0);
  };
  let txHash: Hex = "0x";
  try {
    for (let i = 0; i < before.length; i++) {
      const say: Status = (m) => onStatus(`Note ${i + 1} of ${notes.length}: ${m}`);
      say("Sending");
      sending(toHex(before[i].nullifier, { size: 32 }));
      await core.payEscrow(before[i], escrow, say);
    }
    const s = await core.spendProof(note, escrow, onStatus);
    sending(nullifier);
    onStatus("Swapping");
    try {
      txHash = await core.config.submit({ kind: "escrow", to: p.router, data: encodeFunctionData({ abi: SWAP, functionName: "swap", args: [s, out.deposit, p.route, key.ownerKey, deadline] }) });
    } catch (e) {
      const landed = await core.landedAnyway(note.nullifier);
      // on a router with pockets the spend alone isn't the swap: ask the router whether it ran
      const ran = landed && (!pockets || ((await pub.readContract({ address: p.router, abi: SWAP, functionName: "closed", args: [id] }).catch(() => false)) as boolean));
      if (!ran) throw e;
      onStatus("It went through, though the relay's answer was lost");
    }
  } catch (e) {
    if (rec.tried!.length) onRecord({ ...rec, state: neverSent(e) ? "refused" : "failed" });
    throw e;
  }
  // the memo lets the account's other devices find the note; relays take it only once the note is in the vault
  await announce(to, out.deposit.commitment, out.ticket, onStatus);
  return { kind: "launchSwap", router: p.router, id, key, txHash, vaultIn };
}

export interface PendingResult {
  /** Still waiting (a round not over, a swap not landed): keep them. */
  waiting: LaunchRecord[];
  /** Finished, with what happened. */
  done: { record: LaunchRecord; outcome: string; txHashes: Hex[] }[];
  /** Tried and failed this time (kept in `waiting` too), with why. */
  errors: { record: LaunchRecord; error: string }[];
}

/**
 * Run on every app open: finishes every record that can be finished now. Never throws for one record: a failure is
 * reported and the record stays waiting.
 */
export async function finishPending(
  core: GloamCore,
  records: LaunchRecord[],
  opts: { now?: bigint; cores?: GloamCore[] } = {},
  onStatus: Status = () => {},
): Promise<PendingResult> {
  const pub = core.config.publicClient;
  const now = opts.now ?? (await pub.getBlock()).timestamp;
  const out: PendingResult = { waiting: [], done: [], errors: [] };
  for (const r of records) {
    try {
      const res =
        r.kind === "launchSwap"
          ? await finishSwap(r.vaultIn ? coreOf(r.vaultIn, core, opts.cores) : core, r, now, onStatus)
          : r.kind === "bid"
            ? await finishBid(core, r, onStatus, opts.cores)
            : r.kind === "dropBid"
              ? await finishDropBid(core, r, onStatus, opts.cores)
            : r.kind === "batchOrder"
              ? await finishBatchOrder(core, r, onStatus, opts.cores)
              : null; // a record this version doesn't know (an earlier graduation): kept as it is
      if (res) out.done.push({ record: r, ...res });
      else out.waiting.push(r);
    } catch (e) {
      out.errors.push({ record: r, error: (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message });
      out.waiting.push(r);
    }
  }
  return out;
}

/**
 * The core of the vault an escrow keeps HYPE in: its hypeVault() (Gloam's vault, on escrows built for it), or the
 * launch vault (`core`) on escrows without one.
 */
export async function hypeCoreOf(escrow: Address, core: GloamCore, cores: GloamCore[] = []): Promise<GloamCore> {
  const v = (await core.config.publicClient
    .readContract({ address: escrow, abi: parseAbi(["function hypeVault() view returns (address)"]), functionName: "hypeVault" })
    .catch(() => core.config.pool)) as Address;
  return coreOf(v, core, cores);
}

/** The core of a vault: the one passed, or one of `cores`. */
function coreOf(vault: Address, core: GloamCore, cores: GloamCore[] = []): GloamCore {
  const c = [core, ...cores].find((x) => x.config.pool.toLowerCase() === vault.toLowerCase());
  if (!c) throw new Error(`no account open on vault ${vault}`);
  return c;
}

async function finishSwap(core: GloamCore, r: Extract<LaunchRecord, { kind: "launchSwap" }>, now: bigint, onStatus: Status) {
  if (await hasPockets(core, r.router)) return finishPocketSwap(core, r, now, onStatus);
  const pub = core.config.publicClient;
  let [asset, , amount] = (await pub.readContract({ address: r.router, abi: SWAP, functionName: "owed", args: [r.id] })) as [Address, Address, bigint];
  const txHashes: Hex[] = [];
  if (amount === 0n) {
    const escrow = (await pub.readContract({ address: r.router, abi: SWAP, functionName: "escrowFor", args: [r.key] })) as Address;
    const opened = ((await pub.getCode({ address: escrow })) ?? "0x") !== "0x";
    if (opened) return { outcome: "swapped, no leftover", txHashes };
    const spent = (await pub.readContract({ address: core.config.pool, abi: parseAbi(["function isSpent(bytes32) view returns (bool)"]), functionName: "isSpent", args: [r.key.nullifier] })) as boolean;
    if (!spent) return now > r.key.deadline ? { outcome: "expired, the note never left the vault", txHashes } : null;
    // A swap the relay refused leaves its note in the balance, and something else may spend it later (a bid, another
    // trade). Then the note is spent but nothing ever reached this swap's escrow: there is nothing to rescue (the
    // router would refuse with Used), so the record is done. A spend that did land here left its funds at the escrow.
    const atEscrow = r.key.assetIn === zeroAddress
      ? await pub.getBalance({ address: escrow })
      : ((await pub.readContract({ address: r.key.assetIn, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [escrow] })) as bigint);
    if (atEscrow === 0n) return { outcome: "never sent, the note was used for something else", txHashes };
    if (now <= r.key.deadline) return null; // the spend landed alone: the swap may still be sent again
    onStatus("Rescuing a swap that didn't finish");
    txHashes.push(await core.config.submit({ kind: "escrow", to: r.router, data: encodeFunctionData({ abi: SWAP, functionName: "rescue", args: [r.key] }) }));
    [asset, , amount] = (await pub.readContract({ address: r.router, abi: SWAP, functionName: "owed", args: [r.id] })) as [Address, Address, bigint];
    if (amount === 0n) return null;
  }
  onStatus("Taking back the swap's leftover");
  const m = await core.depositFor(asset, amount);
  const digest = (await pub.readContract({ address: r.router, abi: SWAP, functionName: "claimDigest", args: [r.id, m.deposit.commitment] })) as Hex;
  const signature = await signer(core, r.key.nullifier).sign({ hash: digest });
  txHashes.push(await core.config.submit({ kind: "escrow", to: r.router, data: encodeFunctionData({ abi: SWAP, functionName: "claim", args: [r.id, m.deposit, signature] }) }));
  core.track({ commitment: m.note.commitment, asset, amount, secret: m.note.secret });
  const memo = await announce(core, m.deposit.commitment, m.ticket, onStatus);
  if (memo) txHashes.push(memo);
  return { outcome: `leftover of ${amount} back as a note`, txHashes };
}

/** Deposits one claimMany carries: each has its own proof to check, and a transaction has room for about five. */
const CLAIMS_PER_TX = 4;

/**
 * finishSwap on a router with pockets. A swap that ran, or that can't finish any more, gives back everything it holds:
 * whatever is in its pocket is collected (cancelled first if its time isn't up), every entry it is owed comes back as
 * notes, and a note whose send failed moves to a fresh one.
 */
async function finishPocketSwap(core: GloamCore, r: Extract<LaunchRecord, { kind: "launchSwap" }>, now: bigint, onStatus: Status) {
  const pub = core.config.publicClient;
  const read = <T>(functionName: string, args: unknown[]) => pub.readContract({ address: r.router, abi: SWAP, functionName, args }) as Promise<T>;
  const asset = r.key.assetIn;
  const [closed, pocket] = await Promise.all([read<boolean>("closed", [r.id]), read<Address>("escrowFor", [r.key])]);
  // still going out
  if (!closed && !r.state && now <= r.key.deadline) return null;
  const txHashes: Hex[] = [];
  const me = signer(core, r.key.nullifier);
  // amounts too small to pay for their own deposit (dust anyone can send to an address) stay where they are
  const dust = r.key.amountIn / 10_000n;
  const inPocket = async () =>
    asset === zeroAddress ? await pub.getBalance({ address: pocket }) : ((await pub.readContract({ address: asset, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [pocket] })) as bigint);
  if ((await inPocket()) > dust) {
    onStatus("Taking back a trade that didn't finish");
    const data =
      closed || now > r.key.deadline
        ? encodeFunctionData({ abi: SWAP, functionName: "rescue", args: [r.key] })
        : encodeFunctionData({ abi: SWAP, functionName: "cancel", args: [r.key, await me.sign({ hash: await read<Hex>("cancelDigest", [r.id]) })] });
    txHashes.push(await core.config.submit({ kind: "escrow", to: r.router, data }));
  }
  const n = Number(await read<bigint>("entries", [r.id]));
  const [per] = (await pub.readContract({ address: core.config.pool, abi: parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]), functionName: "depositLimit", args: [asset] }).catch(() => [0n, 0n])) as [bigint, bigint];
  let back = 0n;
  let made = 0;
  for (let i = 0; i < n; i++) {
    const oid = await read<Hex>("owedIdOf", [r.id, BigInt(i)]);
    let left = (await read<[Address, Address, bigint]>("owed", [oid]))[2];
    if (left === 0n || (i > 0 && left <= dust)) continue;
    const whole = left;
    onStatus("Taking back the swap's leftover");
    while (left > 0n) {
      const parts: bigint[] = [];
      for (; left > 0n && parts.length < CLAIMS_PER_TX; left -= parts[parts.length - 1]) parts.push(per > 0n && left > per ? per : left);
      const ds = [];
      for (const x of parts) ds.push(await core.depositFor(asset, x));
      const one = ds.length === 1 && left === 0n && whole === parts[0];
      const digest = one ? await read<Hex>("claimDigest", [oid, ds[0].deposit.commitment]) : await read<Hex>("claimManyDigest", [oid, ds.map((x) => x.deposit.commitment)]);
      const signature = await me.sign({ hash: digest });
      const data = one
        ? encodeFunctionData({ abi: SWAP, functionName: "claim", args: [oid, ds[0].deposit, signature] })
        : encodeFunctionData({ abi: SWAP, functionName: "claimMany", args: [oid, ds.map((x) => x.deposit), signature] });
      txHashes.push(await core.config.submit({ kind: "escrow", to: r.router, data }));
      for (const x of ds) {
        core.track({ commitment: x.note.commitment, asset, amount: x.note.amount, secret: x.note.secret });
        const memo = await announce(core, x.deposit.commitment, x.ticket, onStatus);
        if (memo) txHashes.push(memo);
        back += x.note.amount;
        made++;
      }
    }
  }
  // a note of this swap that is still in the vault goes back to the balance as a fresh one, so the finished record
  // leaves nothing behind. A send that was refused before it went out needs nothing
  let moved = 0;
  let unsure = false;
  if (r.state !== "refused") {
    for (const t of r.tried ?? [r.key.nullifier]) {
      const h = await core.renewNote(t, onStatus);
      if (h) {
        txHashes.push(...h);
        moved++;
      } else if (r.state && !(await pub.readContract({ address: core.config.pool, abi: parseAbi(["function isSpent(bytes32) view returns (bool)"]), functionName: "isSpent", args: [t] }))) {
        unsure = true; // still in the vault and not moved: its send may yet land in the pocket
      }
    }
  }
  // A send whose answer was lost can land while all of this runs. The record is the only way back to the pocket, so it
  // goes only once every note is accounted for and the pocket is empty: the next run takes what came late
  if (unsure || (await inPocket()) > dust) return null;
  const outcome = [back ? `${closed && r.state === undefined ? "leftover" : "refund"} of ${back} back as ${made === 1 ? "a note" : `${made} notes`}` : "", moved ? "the note that stayed in the vault is a fresh one now" : ""].filter(Boolean).join(", ");
  return { outcome: outcome || (closed ? "swapped, no leftover" : "expired, the note never left the vault"), txHashes };
}

/**
 * A batch order's payout (or its input back, if the round was cancelled) into the launch vault as one note of exactly
 * what it is owed. Waits while the round is open. An order never placed (the spend didn't land) is dropped once its
 * note is still unspent and the round is over.
 */
async function finishBatchOrder(launchCore: GloamCore, r: Extract<LaunchRecord, { kind: "batchOrder" }>, onStatus: Status, cores: GloamCore[] = []) {
  const pub = launchCore.config.publicClient;
  // HYPE is spent from and paid into the batcher's HYPE vault (Gloam's, on a batcher built for it); tokens the launch vault
  const hypeCore = await hypeCoreOf(r.batcher, launchCore, cores);
  const [token, round, , paid] = (await pub.readContract({ address: r.batcher, abi: BATCHER, functionName: "orders", args: [r.id] })) as [Address, bigint, boolean, boolean, bigint];
  if (paid) return { outcome: "already paid", txHashes: [] as Hex[] };
  if (round === 0n && token === "0x0000000000000000000000000000000000000000") {
    const spentFrom = r.key.buy ? hypeCore : launchCore;
    const spent = (await pub.readContract({ address: spentFrom.config.pool, abi: parseAbi(["function isSpent(bytes32) view returns (bool)"]), functionName: "isSpent", args: [r.key.nullifier] })) as boolean;
    return spent ? null : { outcome: "never placed, the note stayed in the balance", txHashes: [] as Hex[] };
  }
  const [asset, amount] = (await pub.readContract({ address: r.batcher, abi: BATCHER, functionName: "owed", args: [r.id] })) as [Address, bigint];
  if (amount === 0n) return null; // the round hasn't settled (or been cancelled) yet
  const core = asset === "0x0000000000000000000000000000000000000000" ? hypeCore : launchCore;
  onStatus("Bringing a batch order's payout into your private balance");
  // a payout over the vault's per-deposit cap comes back as several notes (claimMany)
  const [perDeposit] = (await pub.readContract({ address: core.config.pool, abi: parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]), functionName: "depositLimit", args: [asset] }).catch(() => [0n, 0n])) as [bigint, bigint];
  if (perDeposit > 0n && amount > perDeposit) {
    const parts: bigint[] = [];
    for (let left = amount; left > 0n; left -= left < perDeposit ? left : perDeposit) parts.push(left < perDeposit ? left : perDeposit);
    const made = [];
    for (const part of parts) made.push(await core.depositFor(asset, part));
    const digest = (await pub.readContract({ address: r.batcher, abi: BATCHER, functionName: "claimManyDigest", args: [r.id, made.map((x) => x.deposit.commitment)] })) as Hex;
    const signature = await signer(core, r.key.nullifier).sign({ hash: digest });
    const txHashes: Hex[] = [await core.config.submit({ kind: "escrow", to: r.batcher, data: encodeFunctionData({ abi: BATCHER, functionName: "claimMany", args: [r.key, made.map((x) => x.deposit), signature] }) })];
    for (const x of made) {
      const memo = await announce(core, x.deposit.commitment, x.ticket, onStatus);
      if (memo) txHashes.push(memo);
    }
    return { outcome: `batch payout of ${amount} back as ${parts.length} notes`, txHashes };
  }
  const m = await core.depositFor(asset, amount);
  const digest = (await pub.readContract({ address: r.batcher, abi: BATCHER, functionName: "claimDigest", args: [r.id, m.deposit.commitment] })) as Hex;
  const signature = await signer(core, r.key.nullifier).sign({ hash: digest });
  const txHashes: Hex[] = [await core.config.submit({ kind: "escrow", to: r.batcher, data: encodeFunctionData({ abi: BATCHER, functionName: "claim", args: [r.key, m.deposit, signature] }) })];
  core.track({ commitment: m.note.commitment, asset, amount, secret: m.note.secret });
  const memo = await announce(core, m.deposit.commitment, m.ticket, onStatus);
  if (memo) txHashes.push(memo);
  return { outcome: `batch payout of ${amount} back as a note`, txHashes };
}

async function finishBid(core: GloamCore, r: Extract<LaunchRecord, { kind: "bid" }>, onStatus: Status, cores: GloamCore[] = []) {
  const pub = core.config.publicClient;
  const A = parseAbi([
    "function settled() view returns (bool)",
    "function failed() view returns (bool)",
    "function allocationOf(uint256) view returns (uint256 tokens, uint256 refund)",
    "function token() view returns (address)",
    "function getBid(uint256) view returns ((address bidder, bytes32 commitment, uint128 quantity, uint64 tick, bool revealed, bool claimed, uint256 deposit))",
  ]);
  const B = parseAbi(["function bidIdPlus1(address) view returns (uint256)", "function closed(address) view returns (bool)"]);
  if (await pub.readContract({ address: r.bids, abi: B, functionName: "closed", args: [r.account] }).catch(() => false)) return { outcome: "already back in the private balance", txHashes: [] as Hex[] };
  const idPlus1 = await pub.readContract({ address: r.bids, abi: B, functionName: "bidIdPlus1", args: [r.account] });
  if (idPlus1 === 0n) return null; // not placed (yet)
  if (!(await pub.readContract({ address: r.key.auction, abi: A, functionName: "settled" }))) return null;
  const [tokens, refund] = await pub.readContract({ address: r.key.auction, abi: A, functionName: "allocationOf", args: [idPlus1 - 1n] });
  const token = await pub.readContract({ address: r.key.auction, abi: A, functionName: "token" });
  // the tokens go back into the launch vault that admitted the launch: the first one, or launch vault 2 (premium
  // launches). Until one has admitted it (the keeper does, right after settlement) there is nowhere to put them: wait.
  const tokenCore = tokens > 0n ? await listingCore(token, core, cores) : core;
  if (!tokenCore) return null;
  onStatus("Bringing the bid back into your private balance");
  // a refund too small to be worth a note (rounding dust) stays in the bid account, where an exit can still take it:
  // a note for it would only add a piece to the balance
  const DUST = 10n ** 12n;
  const back = [{ asset: token, amount: tokens }, { asset: "0x0000000000000000000000000000000000000000" as Address, amount: refund >= DUST ? refund : 0n }];
  const txHashes = await gloamFinishBid(tokenCore, r, back, onStatus, await hypeCoreOf(r.bids, core, cores));
  return { outcome: `${tokens} tokens and ${back[1].amount} wei of HYPE back as notes${refund > back[1].amount ? ` (${refund} wei of dust left in the bid account)` : ""}`, txHashes };
}

/**
 * A private drop bid once the drop is settled (and any tie drawn): the bid account claims, sends each NFT it won to
 * the record's wallet, and its HYPE refund comes back as a note. Each step is checked first, so a run that stopped
 * halfway picks up where it was.
 */
async function finishDropBid(core: GloamCore, r: Extract<LaunchRecord, { kind: "dropBid" }>, onStatus: Status, cores: GloamCore[] = []) {
  const pub = core.config.publicClient;
  const drop = r.key.auction;
  const B = parseAbi(["function bidIdPlus1(address) view returns (uint256)", "function closed(address) view returns (bool)"]);
  const D = parseAbi([
    "function settled() view returns (bool)",
    "function phase() view returns (uint8)",
    "function allocationOf(uint256) view returns (uint32 nfts, uint256 paid, uint256 refund, uint256 penalty)",
    "function claim(uint256 id)",
    "function ownerOf(uint256) view returns (address)",
    "function transferFrom(address from, address to, uint256 tokenId)",
    "event Claimed(uint256 indexed id, address indexed bidder, address to, uint32 nfts, uint256 paid, uint256 refund, uint256 penalty)",
    "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  ]);
  if (await pub.readContract({ address: r.bids, abi: B, functionName: "closed", args: [r.account] }).catch(() => false)) return { outcome: "already back in the private balance", txHashes: [] as Hex[] };
  const idPlus1 = await pub.readContract({ address: r.bids, abi: B, functionName: "bidIdPlus1", args: [r.account] });
  if (idPlus1 === 0n) return null; // not placed (yet)
  const id = idPlus1 - 1n;
  if (!(await pub.readContract({ address: drop, abi: D, functionName: "settled" }))) return null;
  const txHashes: Hex[] = [];
  const from = (await pub.getTransactionReceipt({ hash: r.txHash })).blockNumber;
  const claimed = await pub.getContractEvents({ address: drop, abi: D, eventName: "Claimed", args: { id }, fromBlock: from });
  let refund: bigint;
  if (claimed.length) refund = claimed[0].args.refund!;
  else {
    // tied bids wait for the draw: claim() reverts until then, so wait for the next open
    const ok = await pub.simulateContract({ address: drop, abi: D, functionName: "claim", args: [id], account: r.account }).then(() => true, () => false);
    if (!ok) return null;
    onStatus("Claiming the drop bid");
    const h = await gloamBidOwnerCall(core, r, { target: drop, data: encodeFunctionData({ abi: D, functionName: "claim", args: [id] }) });
    await pub.waitForTransactionReceipt({ hash: h });
    txHashes.push(h);
    refund = (await pub.readContract({ address: drop, abi: D, functionName: "allocationOf", args: [id] }))[2];
  }
  // which tokens the bid won, and on which contract they live: a new drop mints its own (its Transfer events say which);
  // an auction of existing NFTs (an escrow drop) delivers the collection's own tokens, which it names (tokensOf)
  const ESC = parseAbi(["function collection() view returns (address)", "function tokensOf(uint256 id) view returns (uint256[])"]);
  const collection = (await pub.readContract({ address: drop, abi: ESC, functionName: "collection" }).catch(() => null)) as Address | null;
  const nftAt: Address = collection ?? drop;
  const tokenIds: bigint[] = collection
    ? [...((await pub.readContract({ address: drop, abi: ESC, functionName: "tokensOf", args: [id] })) as readonly bigint[])]
    : (await pub.getContractEvents({ address: drop, abi: D, eventName: "Transfer", args: { to: r.account }, fromBlock: from })).map((ev) => ev.args.tokenId!);
  // an OTC token sale delivers tokens, not NFTs (by the claim above, or by the keeper): the whole amount goes to the wallet
  const LOTS = parseAbi(["function lotSize() view returns (uint256)", "function token() view returns (address)"]);
  const isTokenSale = !collection && (await pub.readContract({ address: drop, abi: LOTS, functionName: "lotSize" }).then(() => true, () => false));
  let tokensSent = 0n;
  if (isTokenSale) {
    const token = await pub.readContract({ address: drop, abi: LOTS, functionName: "token" });
    tokensSent = await pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [r.account] });
    if (tokensSent > 0n) {
      onStatus("Sending your tokens to your wallet");
      const h = await gloamBidOwnerCall(core, r, { target: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [r.nftTo, tokensSent] }) });
      await pub.waitForTransactionReceipt({ hash: h });
      txHashes.push(h);
    }
  }
  let sent = 0;
  for (const tokenId of tokenIds) {
    if ((await pub.readContract({ address: nftAt, abi: D, functionName: "ownerOf", args: [tokenId] })).toLowerCase() !== r.account.toLowerCase()) continue;
    onStatus(`Sending NFT #${tokenId} to your wallet`);
    const h = await gloamBidOwnerCall(core, r, { target: nftAt, data: encodeFunctionData({ abi: D, functionName: "transferFrom", args: [r.account, r.nftTo, tokenId] }) });
    await pub.waitForTransactionReceipt({ hash: h });
    txHashes.push(h);
    sent++;
  }
  const DUST = 10n ** 12n;
  const back = [{ asset: "0x0000000000000000000000000000000000000000" as Address, amount: refund >= DUST ? refund : 0n }];
  // a bid that paid its whole deposit has no refund to bring back, and the contract refuses an empty one
  if (back[0].amount > 0n) {
    onStatus("Bringing the refund back into your private balance");
    txHashes.push(...(await gloamFinishBid(core, r, back, onStatus, await hypeCoreOf(r.bids, core, cores))));
  }
  return { outcome: `${isTokenSale ? `${tokensSent} token units` : `${sent} NFTs`} to ${r.nftTo}, ${back[0].amount} wei of HYPE back as a note`, txHashes };
}

/** The core of the launch vault that lists `token` (isLaunchToken), among `core` and `cores`; undefined until one does. */
async function listingCore(token: Address, core: GloamCore, cores: GloamCore[] = []): Promise<GloamCore | undefined> {
  const LT = parseAbi(["function isLaunchToken(address) view returns (bool)"]);
  for (const c of [core, ...cores.filter((x) => x !== core)]) {
    const yes = await c.config.publicClient.readContract({ address: c.config.pool, abi: LT, functionName: "isLaunchToken", args: [token] }).catch(() => false);
    if (yes) return c;
  }
  return undefined;
}
