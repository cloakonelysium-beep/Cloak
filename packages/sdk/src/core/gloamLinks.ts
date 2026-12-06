/**
 * Claim links on Cloak v2 on Gloam, in the same shape as Cloak's own: a link's secret (and passcode, if locked) opens a
 * small Gloam account, the sender pays its receive tag (one payment per share), and whoever opens the link sweeps it
 * to a wallet or into their own private balance. The link format (`buildClaimLink`) is unchanged, so locks, riddles,
 * shares and the sender taking a link back all work as before.
 *
 * Gloam's notes are bearer notes, which is what a link wants: the link carries what is needed to spend. The account
 * spends what it received directly (`spendReceived`), without first sweeping it into its own note.
 */
import { scryptAsync } from "@noble/hashes/scrypt";
import * as gloam from "@gloamtrade/sdk";
import { concat, keccak256, parseAbi, toBytes, toHex, type Address, type Hex, type PublicClient } from "viem";
import { LINK_V2_SEED_BYTES, normalizePasscode, passcodeVariants, WrongPasscodeError, type ClaimLink } from "../private/links.js";
import { gloamKeysFromBytes, type GloamAccountKeys } from "./gloam.js";

/** The Gloam account a link opens. Without a passcode, from the secret alone; with one, scrypt(passcode, secret). */
export async function gloamLinkKeys(secret: Uint8Array, passcode?: string): Promise<GloamAccountKeys> {
  if (secret.length !== 32) throw new Error("bad link secret");
  if (passcode === undefined) return gloamKeysFromBytes(toBytes(keccak256(concat([toBytes("cloak-gloam-link-v1"), secret]))));
  const code = normalizePasscode(passcode);
  if (!code) throw new Error("enter the passcode");
  return gloamKeysFromBytes(await scryptAsync(toBytes(code), concat([toBytes("cloak-gloam-link-lock-v1"), secret]), { N: 2 ** 15, r: 8, p: 1, dkLen: 32 }));
}

/** Where a link's money is sent: the account's receive tag, in Cloak's `cloak:` form. */
export function gloamLinkAddress(keys: GloamAccountKeys): string {
  return `cloak:${keys.receiveTag}`;
}

/** The 8-hex-digit check a locked link carries, so a wrong passcode is caught before any network call. */
export function gloamLinkCheck(keys: GloamAccountKeys): string {
  return keccak256(concat([toBytes("cloak-gloam-link-check-v1"), toBytes(gloamLinkAddress(keys))])).slice(2, 10);
}

/** Open a link's account, trying the passcode's usual spellings against the link's check. */
export async function openGloamLinkKeys(l: ClaimLink, passcode?: string): Promise<GloamAccountKeys> {
  if (!l.locked) return gloamLinkKeys(l.secret);
  if (!passcode || !normalizePasscode(passcode)) throw new Error(l.hint ? "Type the answer." : "Enter the passcode.");
  if (!l.check) return gloamLinkKeys(l.secret, passcode);
  for (const v of passcodeVariants(passcode)) {
    const k = await gloamLinkKeys(l.secret, v);
    if (gloamLinkCheck(k) === l.check) return k;
  }
  throw new WrongPasscodeError(!!l.hint);
}

// ── v2 links: the link names its notes (docs/specs/PAYMENT-LINKS-V2.md) ──────────────────────────────

/**
 * A v2 link's base: from the seed alone, or with a passcode, scrypt(passcode, seed) (the same cost per guess as v1).
 * Every share's note secret, the passcode check and the throwaway account's keys come from it.
 */
export async function linkV2Base(seed: Uint8Array, passcode?: string): Promise<Uint8Array> {
  if (seed.length !== LINK_V2_SEED_BYTES) throw new Error("bad link seed");
  if (passcode === undefined) return toBytes(keccak256(concat([toBytes("cloak-link-v2"), seed])));
  const code = normalizePasscode(passcode);
  if (!code) throw new Error("enter the passcode");
  return scryptAsync(toBytes(code), concat([toBytes("cloak-link-v2-lock"), seed]), { N: 2 ** 15, r: 8, p: 1, dkLen: 32 });
}

/** The 8-hex-digit check a locked v2 link carries, so a wrong passcode is caught before any network call. */
export function linkV2Check(base: Uint8Array): string {
  return keccak256(concat([toBytes("cloak-link-v2-check"), base])).slice(2, 10);
}

/** Share `i`'s note secret, a field element worked out from the base. */
export function linkV2Secret(base: Uint8Array, i: number): bigint {
  return BigInt(keccak256(concat([toBytes("cloak-link-v2-note"), base, new Uint8Array([i])]))) % gloam.FIELD_PRIME;
}

/** One share of a v2 link: a Gloam bearer note. */
export interface LinkV2Note {
  index: number;
  asset: Address;
  amount: bigint;
  secret: bigint;
  commitment: bigint;
  nullifier: bigint;
}

/** Every share's note: secret, commitment Poseidon(secret, amount, asset), nullifier Poseidon(secret, commitment). */
export async function linkV2Notes(base: Uint8Array, shares: number, each: bigint, asset: Address): Promise<LinkV2Note[]> {
  const out: LinkV2Note[] = [];
  for (let i = 0; i < shares; i++) {
    const secret = linkV2Secret(base, i);
    const commitment = await gloam.noteCommitmentPoseidon(secret, each, asset);
    out.push({ index: i, asset, amount: each, secret, commitment, nullifier: await gloam.noteNullifierPoseidon(secret, commitment) });
  }
  return out;
}

/** Open a v2 link's base, trying the passcode's usual spellings against the link's check. */
export async function openLinkV2(l: ClaimLink, passcode?: string): Promise<Uint8Array> {
  if (l.version !== 2) throw new Error("not a v2 link");
  if (!l.locked) return linkV2Base(l.secret);
  if (!passcode || !normalizePasscode(passcode)) throw new Error(l.hint ? "Type the answer." : "Enter the passcode.");
  if (!l.check) return linkV2Base(l.secret, passcode);
  for (const v of passcodeVariants(passcode)) {
    const b = await linkV2Base(l.secret, v);
    if (linkV2Check(b) === l.check) return b;
  }
  throw new WrongPasscodeError(!!l.hint);
}

/** Keys for the throwaway account that spends a v2 link's notes (its change notes are always empty). */
export function linkV2Keys(base: Uint8Array): GloamAccountKeys {
  return gloamKeysFromBytes(toBytes(keccak256(concat([toBytes("cloak-link-v2-account"), base]))));
}

const STATE_ABI = parseAbi(["function isSpent(bytes32) view returns (bool)", "function commitmentSeen(bytes32) view returns (bool)"]);
const h32 = (x: bigint): Hex => toHex(x, { size: 32 });

/** Where each share stands: spent (claimed or taken back), waiting (in the vault, not spent), or not paid yet. */
export type LinkV2ShareState = "spent" | "waiting" | "unfunded";

/**
 * Every share's state from the vault in one round of reads (a multicall where the client batches them): isSpent and
 * commitmentSeen per share. No history is read. Throws on network trouble rather than reading as empty.
 */
export async function linkV2State(publicClient: PublicClient, vault: Address, notes: LinkV2Note[]): Promise<LinkV2ShareState[]> {
  const reads = await Promise.all(
    notes.flatMap((n) => [
      publicClient.readContract({ address: vault, abi: STATE_ABI, functionName: "isSpent", args: [h32(n.nullifier)] }),
      publicClient.readContract({ address: vault, abi: STATE_ABI, functionName: "commitmentSeen", args: [h32(n.commitment)] }),
    ]),
  );
  return notes.map((_, i) => (reads[2 * i] ? "spent" : reads[2 * i + 1] ? "waiting" : "unfunded"));
}
