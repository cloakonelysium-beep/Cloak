/**
 * One wallet, more than one valid signature (docs/research/22-SIGNATURE-FORMS.md on the research branch).
 *
 * The private account is made from the raw bytes of one wallet signature. The same key and message can give the same
 * ECDSA signature in more than one valid form: `s` low or high (its twin n - s), and `v` written as 27/28 or 0/1. A
 * form that differs from the one an account was made from opens a different, empty account. And some wallets (smart
 * and MPC wallets, passkey-backed ones) sign differently every time, so each visit would open a new account.
 *
 * What the SDK does about it:
 *   - never changes the bytes an existing account was made from (a found form is used as is);
 *   - knows every form of a signature (`signatureForms`), so an account made from any of them can be found;
 *   - makes brand-new accounts from one standard form (`canonicalSignature`: low `s`, `v` 27/28), so every later
 *     sign-in agrees whatever form the wallet writes;
 *   - tells a wallet that signs differently each time apart (`sameSigner`), so it can be refused before any account is
 *     made from it.
 */
import { bytesToHex, hexToBytes, type Hex } from "viem";

/** secp256k1's group order. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const HALF_N = N >> 1n;

/** The forms a signature can take, by name. Stored on a device to reopen the same account (not a secret). */
export type SignatureForm = "as-signed" | "low-s/27" | "low-s/0" | "high-s/27" | "high-s/0";
export const SIGNATURE_FORMS: readonly SignatureForm[] = ["as-signed", "low-s/27", "low-s/0", "high-s/27", "high-s/0"];

interface Parts {
  r: Uint8Array;
  s: bigint;
  /** the recovery bit, 0 or 1 */
  y: number;
}

function parts(sig: Hex): Parts | null {
  const b = hexToBytes(sig);
  if (b.length !== 65) return null;
  const s = BigInt(bytesToHex(b.slice(32, 64)));
  const v = b[64];
  const y = v >= 27 ? v - 27 : v;
  if (s === 0n || s >= N || (y !== 0 && y !== 1)) return null;
  return { r: b.slice(0, 32), s, y };
}

function build(p: Parts, lowS: boolean, v27: boolean): Hex {
  const isLow = p.s <= HALF_N;
  // flipping s to its twin flips the recovery bit
  const s = isLow === lowS ? p.s : N - p.s;
  const y = isLow === lowS ? p.y : 1 - p.y;
  const out = new Uint8Array(65);
  out.set(p.r, 0);
  out.set(hexToBytes(`0x${s.toString(16).padStart(64, "0")}`), 32);
  out[64] = v27 ? 27 + y : y;
  return bytesToHex(out);
}

/** The signature in the named form. A signature that isn't a 65-byte ECDSA signature has only one form: itself. */
export function signatureInForm(sig: Hex, form: SignatureForm): Hex {
  const p = parts(sig);
  if (!p || form === "as-signed") return sig;
  const [side, v] = form.split("/");
  return build(p, side === "low-s", v === "27");
}

/** The standard form: low `s`, `v` 27/28 (what most wallets write). New accounts are made from it. */
export function canonicalSignature(sig: Hex): Hex {
  return signatureInForm(sig, "low-s/27");
}

/** Every distinct form of a signature, named, the one as signed first and the standard one second. */
export function signatureForms(sig: Hex): { form: SignatureForm; sig: Hex }[] {
  const seen = new Set<string>();
  const out: { form: SignatureForm; sig: Hex }[] = [];
  for (const form of ["as-signed", "low-s/27", "low-s/0", "high-s/27", "high-s/0"] as SignatureForm[]) {
    const s = signatureInForm(sig, form);
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ form, sig: s });
  }
  return out;
}

/**
 * True when two signatures of the same message are the same signature in any form. False means the wallet signs
 * differently each time (a random `r`): no account can be kept from it.
 */
export function sameSigner(a: Hex, b: Hex): boolean {
  return canonicalSignature(a).toLowerCase() === canonicalSignature(b).toLowerCase();
}

/** Thrown by unlock for a wallet whose two signatures of the same message differ. Nothing was derived from them. */
export class UnstableSignatureError extends Error {
  constructor() {
    super("This wallet signs differently each time, so it can't hold a Cloak private account. Use another wallet.");
    this.name = "UnstableSignatureError";
  }
}

/** Where a device keeps which form opened this wallet's account, so it isn't searched for again. */
export interface SignatureFormStore {
  get(): SignatureForm | null | undefined;
  set(form: SignatureForm): void;
}
