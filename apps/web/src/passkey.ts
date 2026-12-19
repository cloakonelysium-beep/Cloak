/**
 * The passkey door (Project Afterlight, part three; the Dec 8 login spec, path B). The passkey's PRF output makes the
 * private account (`passkeyAccountKeys` in the SDK); its signature is never used. Nothing is stored: not the PRF
 * output, not the seed, not a credential list. The passkey syncs through Google Password Manager or iCloud Keychain.
 */
import { PASSKEY_RP_ID, passkeyPrfSalt } from "@cloakely/sdk";

/** oncloak.xyz and its subdomains share one passkey; anywhere else (localhost) uses its own host, for testing. */
const rpId = (): string => {
  const h = location.hostname;
  return h === PASSKEY_RP_ID || h.endsWith(`.${PASSKEY_RP_ID}`) ? PASSKEY_RP_ID : h;
};

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };

/** A passkey's secret, and whether the passkey is backed up (synced to Google Password Manager or iCloud Keychain). */
export type PasskeyOpen = { prf: Uint8Array; backedUp: boolean };

/** The "backed up" bit of the authenticator data's flags (byte 32, bit 4): set for a synced passkey, clear for one that
 *  lives only on this device (Chrome not signed in, Windows Hello, a security key). Tested in Chrome, Dec 18. */
const backedUp = (authData: ArrayBuffer): boolean => (new Uint8Array(authData)[32] & 0x10) !== 0;

/** Whether this browser offers passkeys at all. PRF support only shows when one is made or used. */
export async function passkeysAvailable(): Promise<boolean> {
  if (typeof PublicKeyCredential === "undefined" || !navigator.credentials) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export class NoPrfError extends Error {
  constructor() {
    super("This device's passkeys can't open a Cloak account. Try a recent Chrome, Safari or Edge, or use Google or a wallet.");
  }
}

/**
 * What a failed passkey request means (tested in Chrome, Dec 18). Browsers answer "not allowed" the same way for "no
 * passkey for this site" (a new browser, or passkeys only for other apps, which a site never sees) and "the window
 * was closed": both mean "offer to create one". "Not supported" means this browser can't use passkeys at all.
 */
export function passkeyFailure(e: unknown): "none" | "unsupported" | "other" {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "AbortError") return "none";
  if (name === "NotSupportedError" || name === "SecurityError") return "unsupported";
  return "other";
}

/** Asks the password manager to forget a passkey that can't be used (Chrome's signalUnknownCredential, where offered). */
async function forget(rawId: ArrayBuffer): Promise<void> {
  const signal = (PublicKeyCredential as unknown as { signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void> }).signalUnknownCredential;
  if (!signal) return;
  const b64 = btoa(String.fromCharCode(...new Uint8Array(rawId))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await signal.call(PublicKeyCredential, { rpId: rpId(), credentialId: b64 }).catch(() => {});
}

/** The PRF output of the passkey the user picks (any passkey for this site: none is named, so nothing is remembered). */
export async function passkeySecret(chainId: number, credentialId?: ArrayBuffer): Promise<PasskeyOpen> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: rpId(),
      userVerification: "required",
      allowCredentials: credentialId ? [{ type: "public-key", id: credentialId }] : [],
      extensions: { prf: { eval: { first: passkeyPrfSalt(chainId) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("No passkey was chosen.");
  const first = (cred.getClientExtensionResults() as PrfResults).prf?.results?.first;
  if (!first) throw new NoPrfError();
  return { prf: new Uint8Array(first), backedUp: backedUp((cred.response as AuthenticatorAssertionResponse).authenticatorData) };
}

/**
 * Makes a new passkey and returns its PRF output. Some authenticators give the PRF result at creation and some only
 * on use; when it's missing, the new passkey is used once straight away.
 */
export async function createPasskey(chainId: number): Promise<PasskeyOpen> {
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { id: rpId(), name: "Cloak" },
      // the user id identifies nothing; the name tells passkeys apart in a password manager
      user: { id: random(16), name: "Cloak private account", displayName: `Cloak · created ${date}` },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      attestation: "none",
      extensions: { prf: { eval: { first: passkeyPrfSalt(chainId) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("The passkey wasn't made.");
  const res = cred.getClientExtensionResults() as PrfResults;
  // a passkey that can't give the secret is useless here: the password manager is asked to forget it, so it never
  // shows up later as a Cloak passkey that opens nothing (browsers claim PRF support even where a device lacks it)
  if (res.prf?.enabled === false) {
    await forget(cred.rawId);
    throw new NoPrfError();
  }
  const first = res.prf?.results?.first;
  if (first) return { prf: new Uint8Array(first), backedUp: backedUp((cred.response as AuthenticatorAttestationResponse).getAuthenticatorData()) };
  try {
    return await passkeySecret(chainId, cred.rawId);
  } catch (e) {
    if (e instanceof NoPrfError) await forget(cred.rawId);
    throw e;
  }
}
