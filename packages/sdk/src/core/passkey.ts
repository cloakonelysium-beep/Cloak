/**
 * A private account made from a passkey (Project Afterlight, part three; the Dec 8 login spec, path B).
 *
 * The passkey's PRF output, a 32-byte HMAC computed inside the authenticator, is the account's secret. No public key
 * stands behind it, so a quantum computer has nothing to work back from: this is the only quantum-safe way in. The
 * passkey's own signature is never used and never goes on chain. Nothing is stored anywhere: the same passkey always
 * gives the same account, and the passkey itself syncs through Google Password Manager or iCloud Keychain.
 *
 * Browser-only parts (navigator.credentials) live in the site; these are the pure parts, so they can be tested.
 */
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { gloamKeysFromBytes, type GloamAccountKeys } from "./gloam.js";

/** The relying party every Cloak site uses, so one passkey works on oncloak.xyz and testnet.oncloak.xyz alike. */
export const PASSKEY_RP_ID = "oncloak.xyz";

/**
 * The PRF salt for a chain: one passkey gives a mainnet account and a testnet account, separate, as a wallet's
 * signature does today (its message carries the chain id). The browser adds its own "WebAuthn PRF" prefix.
 */
export function passkeyPrfSalt(chainId: number): Uint8Array {
  return sha256(new TextEncoder().encode(`cloak-account-seed-v1|${chainId}`));
}

/**
 * The account keys from a passkey's 32-byte PRF output. A version label keeps this source apart from wallet
 * signatures and claim-link seeds, so the same bytes could never open the same account two ways. Everything after
 * (note seed, receive keys, the ML-KEM half, exit and bid keys) comes from the usual derivation.
 */
export function passkeyAccountKeys(prf: Uint8Array): GloamAccountKeys {
  if (!(prf instanceof Uint8Array) || prf.length !== 32) throw new Error("A passkey's PRF output is 32 bytes.");
  const ikm = hkdf(sha256, prf, new Uint8Array(0), "cloak-passkey-account-v1", 64);
  return gloamKeysFromBytes(ikm);
}
