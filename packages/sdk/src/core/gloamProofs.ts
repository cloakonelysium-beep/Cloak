/**
 * Cloak's post-quantum holder proofs (core/cloakPq.ts) from a GloamCore balance, checked on chain by Cloak's contracts:
 *   - joinFundsGate(): enter a launch's allocation gate (CloakFundsGate) by proving a private balance of at least the
 *     gate's threshold, bound to one wallet, without showing the balance or the notes. One proof covers one note, so a
 *     balance in several notes goes in as up to four proofs, each signed by the entry's key;
 *   - proveReceipt(): a private receipt for a payment this account sent (or holds), checked by CloakReceiptCheck.
 *
 * The prover is passed in (cloakHolderProver("funds") / ("receipt")), like GloamCore's own.
 */
import { encodeFunctionData, keccak256, encodeAbiParameters, parseAbi, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as gloam from "@gloamtrade/sdk";
import type { Status } from "../private/common.js";
import type { GloamCore, OwnedGloamNote, SentPayment } from "./gloam.js";
import { buildOneNoteFundsWitness, type CloakPqProof, type CloakPqProver } from "./cloakPq.js";

/** snarkjs groth16.fullProve on Gloam's funds circuit (final keys), for the shareable proof of funds only. */
export type GrothFundsProver = (input: Record<string, unknown>) => Promise<{ proof: { pi_a: string[]; pi_b: string[][]; pi_c: string[] }; publicSignals: string[] }>;

/** A post-quantum holder prover: cloakHolderProver("funds") or ("receipt"). */
export type HolderProver = CloakPqProver;
export type { CloakPqProof };

export const CLOAK_FUNDS_GATE_ABI = parseAbi([
  "function createGate(address asset, uint128 threshold, uint64 closesAt) returns (uint256)",
  "function gates(uint256) view returns (address creator, address asset, uint128 threshold, uint64 closesAt, uint32 entered, uint32 confirmed)",
  "function verifierString(uint256 gateId, address wallet, address key) view returns (string)",
  "function contextFor(uint256 gateId, address vault, address wallet, address key) view returns (uint256)",
  "function noteDigest(uint256 gateId, address vault, address wallet, bytes32 nullifier) view returns (bytes32)",
  "function enter(uint256 gateId, address vault, address wallet, address key, bytes proof, uint256[5] pub, bytes sig)",
  "function entryOf(uint256 gateId, address wallet) view returns (address vault, address key, bool complete, bool confirmed, uint256 proven, bytes32[] nullifiers)",
  "function nullifierUsed(uint256 gateId, address vault, bytes32 nullifier) view returns (bool)",
  "function isEligible(uint256 gateId, address wallet) view returns (bool)",
  "function isConfirmed(uint256 gateId, address wallet) view returns (bool)",
  "function confirm(uint256 gateId, address wallet)",
  "function wallets(uint256 gateId, uint256 start, uint256 count) view returns (address[])",
  "function MAX_NOTES() view returns (uint256)",
]);

export const CLOAK_RECEIPT_CHECK_ABI = parseAbi([
  "function contextFor(address vault, uint64 expiresAt, string verifierName) view returns (uint256)",
  "function check(address vault, bytes proof, uint256[7] pub, address asset, uint256 minAmount, uint64 expiresAt, string verifierName) view returns (bool ok, uint256 amount, bytes32 commitment)",
]);

/** The most notes one gate entry may use (CloakFundsGate.MAX_NOTES). */
export const GATE_MAX_NOTES = 4;

/**
 * The fewest of this account's notes (largest first, at most `slots`) that reach `threshold`, leaving out `skip`
 * (nullifiers already used).
 */
export function notesFor(core: GloamCore, asset: Address, threshold: bigint, slots = GATE_MAX_NOTES, skip: ReadonlySet<bigint> = new Set()): OwnedGloamNote[] {
  const notes = [...core.ownNotes(asset)].filter((n) => !skip.has(n.nullifier)).sort((x, y) => (y.amount > x.amount ? 1 : y.amount < x.amount ? -1 : 0));
  const out: OwnedGloamNote[] = [];
  let sum = 0n;
  for (const n of notes) {
    if (sum >= threshold || out.length === slots) break;
    out.push(n);
    sum += n.amount;
  }
  if (sum < threshold) {
    // Gloam's sends take one note in, so notes can't be merged privately: the only way to combine is public
    throw new Error(
      out.length === slots
        ? `A proof can use your ${slots === 1 ? "largest private balance" : `${slots} largest private balances`}, and they don't reach this amount. To combine balances, cash a few out and add them back as one deposit. That step is public.`
        : "Not enough private balance for this.",
    );
  }
  return out;
}

/**
 * The part of `need` each note proves, smallest note first: each gives at most its amount and at most an even share of
 * what's left, so the parts show the threshold split, not the notes' amounts (a note smaller than its share shows
 * that it holds at least its own amount).
 */
export function gateParts(amounts: readonly bigint[], need: bigint): bigint[] {
  const order = amounts.map((a, i) => [a, i] as const).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const parts = new Array<bigint>(amounts.length).fill(0n);
  let left = need;
  order.forEach(([a, i], k) => {
    const share = (left + BigInt(order.length - k) - 1n) / BigInt(order.length - k);
    const part = a < share ? a : share;
    parts[i] = part;
    left -= part;
  });
  if (left > 0n) throw new Error("These notes don't reach the amount.");
  return parts;
}

/** The entry key for (gate, gateId, wallet): made from this account's seed, so an unfinished entry resumes anywhere. */
export function gateEntryKey(core: GloamCore, gate: Address, gateId: bigint, wallet: Address): Hex {
  return core.exitKeyFor(keccak256(encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "uint256" }, { type: "address" }], ["cloak-gate-entry", gate, gateId, wallet])));
}

/**
 * Enter `wallet` in an allocation gate by proving at least the gate's threshold, from this account's balance in
 * core's vault: one proof per note (largest notes first, at most four), each signed by this entry's key and sent by the
 * relay. An entry left unfinished (a closed page) picks up where it stopped. The notes must stay unspent until the gate
 * closes, or the wallet drops out.
 */
export async function joinFundsGate(
  core: GloamCore,
  p: { gate: Address; gateId: bigint; wallet: Address; prover: HolderProver },
  onStatus: Status = () => {},
): Promise<{ txHash: Hex; txHashes: Hex[]; nullifiers: bigint[] }> {
  const pub = core.config.publicClient;
  const vault = core.config.pool;
  await core.sync(onStatus);
  const read = <T>(functionName: string, args: readonly unknown[]) => pub.readContract({ address: p.gate, abi: CLOAK_FUNDS_GATE_ABI, functionName: functionName as never, args: args as never }) as Promise<T>;
  const [, asset, threshold, closesAt] = await read<readonly [Address, Address, bigint, bigint, number, number]>("gates", [p.gateId]);
  const keyPk = gateEntryKey(core, p.gate, p.gateId, p.wallet);
  const key = privateKeyToAccount(keyPk);
  const [eVault, eKey, complete, , proven, used] = await read<readonly [Address, Address, boolean, boolean, bigint, readonly Hex[]]>("entryOf", [p.gateId, p.wallet]);
  if (complete) return { txHash: "0x", txHashes: [], nullifiers: used.map((x) => BigInt(x)) };
  if (used.length > 0 && (eKey.toLowerCase() !== key.address.toLowerCase() || eVault.toLowerCase() !== vault.toLowerCase())) {
    throw new Error("This wallet's gate entry was started by someone else, so it can't be finished here.");
  }
  const verifier = await read<string>("verifierString", [p.gateId, p.wallet, key.address]);
  const context = gloam.proofContext({ kind: "funds", chainId: core.config.chainId, pool: vault, verifier, expiresAt: Number(closesAt) });
  const onChain = await read<bigint>("contextFor", [p.gateId, vault, p.wallet, key.address]);
  if (onChain !== context) throw new Error("This gate computes its proof context differently from Gloam's SDK; not proving.");
  // notes another entry in this gate already used can't count again
  const own = core.ownNotes(asset);
  const usedHere = await Promise.all(own.map((n) => read<boolean>("nullifierUsed", [p.gateId, vault, toHex(n.nullifier, { size: 32 })])));
  const skip = new Set(own.filter((_, i) => usedHere[i]).map((n) => n.nullifier));
  const need = threshold - proven;
  const notes = notesFor(core, asset, need, GATE_MAX_NOTES - used.length, skip);
  const parts = gateParts(notes.map((n) => n.amount), need);
  const txHashes: Hex[] = [];
  for (const [i, n] of notes.entries()) {
    const w = await buildOneNoteFundsWitness({ asset, threshold: parts[i]!, context, note: { secretHex: toHex(n.secret, { size: 32 }), amount: n.amount, path: await core.pathOf(n.commitment) } });
    if (w.blocker) throw new Error(w.blocker);
    onStatus(notes.length > 1 ? `Proving your balance, part ${i + 1} of ${notes.length} (it stays private)` : "Proving your balance (it stays private)");
    const { proof, publicInputs } = await p.prover(w.circomInput);
    const nullifier = toHex(publicInputs[4]!, { size: 32 });
    const digest = await read<Hex>("noteDigest", [p.gateId, vault, p.wallet, nullifier]);
    const sig = await key.signMessage({ message: { raw: digest } });
    onStatus(notes.length > 1 ? `Joining the gate, part ${i + 1} of ${notes.length}` : "Joining the gate");
    const data = encodeFunctionData({
      abi: CLOAK_FUNDS_GATE_ABI,
      functionName: "enter",
      args: [p.gateId, vault, p.wallet, key.address, proof, publicInputs as unknown as readonly [bigint, bigint, bigint, bigint, bigint], sig],
    });
    const txHash = await core.config.submit({ kind: "escrow", to: p.gate, data });
    await pub.waitForTransactionReceipt({ hash: txHash });
    txHashes.push(txHash);
  }
  return { txHash: txHashes[txHashes.length - 1] ?? "0x", txHashes, nullifiers: [...used.map((x) => BigInt(x)), ...notes.map((n) => n.nullifier)] };
}

/**
 * A private receipt for `payment` (from core.sentPayments(), or a note this account holds), for `verifierName` until
 * `expiresAt`. With reveal, the exact amount shows; without, only that it was at least `minAmount`. The receipt is the
 * proof plus these fields: hand them to the reader, who checks them with CloakReceiptCheck.check (or off chain).
 */
export async function proveReceipt(
  core: GloamCore,
  payment: Pick<SentPayment, "commitment" | "secret" | "asset" | "amount">,
  p: { verifierName: string; expiresAt: number; reveal: boolean; minAmount?: bigint; prover: HolderProver },
): Promise<{ vault: Address; asset: Address; minAmount: bigint; expiresAt: number; verifierName: string; proof: CloakPqProof }> {
  const context = gloam.proofContext({ kind: "payment", chainId: core.config.chainId, pool: core.config.pool, verifier: p.verifierName, expiresAt: p.expiresAt });
  const w = await gloam.buildReceiptWitness({
    secretHex: toHex(payment.secret, { size: 32 }),
    amount: payment.amount,
    asset: payment.asset,
    path: await core.pathOf(payment.commitment),
    reveal: p.reveal,
    minAmount: p.minAmount,
    context,
  });
  if (w.blocker) throw new Error(w.blocker);
  const proof = await p.prover(w.circomInput);
  return { vault: core.config.pool, asset: payment.asset, minAmount: w.publicInputs.minAmount, expiresAt: p.expiresAt, verifierName: p.verifierName, proof };
}
