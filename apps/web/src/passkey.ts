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
    super("This device's passkeys can't make a quantum-safe account. Try another device or browser (a recent Chrome, Safari or Edge), or use a wallet or Google.");
  }
}

/** The PRF output of the passkey the user picks (any passkey for this site: none is named, so nothing is remembered). */
export async function passkeySecret(chainId: number, credentialId?: ArrayBuffer): Promise<Uint8Array> {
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
  return new Uint8Array(first);
}

/**
 * Makes a new passkey and returns its PRF output. Some authenticators give the PRF result at creation and some only
 * on use; when it's missing, the new passkey is used once straight away.
 */
export async function createPasskey(chainId: number): Promise<Uint8Array> {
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
  if (res.prf?.enabled === false) throw new NoPrfError();
  const first = res.prf?.results?.first;
  if (first) return new Uint8Array(first);
  return passkeySecret(chainId, cred.rawId);
}
