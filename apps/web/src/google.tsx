/**
 * "Continue with Google": Cloak's own Privy app (path C1 of the Dec 8 login spec). Google signs the user in, Privy makes
 * them an embedded Ethereum wallet, and that wallet is handed to the site like any other wallet: it signs the usual
 * account message, so the same Google account opens the same private account on every device.
 *
 * Who holds it, said plainly on the button: the user and Privy. Privy can't see what the private account holds or
 * does, and keeps no readable log of the account signature (Privy's answer, Dec 18). Not quantum-safe: that's the
 * passkey.
 *
 * Loaded only when someone picks Google (or comes back having used it), so Privy's code never weighs on other visits.
 * Privy's wallet runs inside its provider, so the provider is mounted once in its own hidden root and stays mounted.
 *
 * One tap: the button goes straight to Google (`useLoginWithOAuth`), without Privy's own window in between (Bob, Dec 30).
 * Privy doesn't make the wallet by itself this way, so `Bridge` makes it at the first sign-in.
 *
 * Google's sign-in leaves the page and comes back to it with a code in the address (`googleReturning`, googleReturn.ts).
 * The page that asked is gone by then, so the fresh one has to mount Privy and wait for it: `googleFinish`.
 */
import { createRoot } from "react-dom/client";
import { useEffect, useRef } from "react";
import { PrivyProvider, useCreateWallet, useLoginWithOAuth, usePrivy, useWallets } from "@privy-io/react-auth";
import { PRIVY_APP_ID, chain } from "./config";
import type { Eip1193 } from "./wallet";
import { setGoogleEmail } from "./googleEmail";

const UNFINISHED = "Google sign-in didn't finish. Try again.";

type Want = { login: boolean; asked?: boolean; returning?: boolean; resolve: (p: Eip1193 | null) => void; reject: (e: unknown) => void };
let want: Want | null = null;
let poke: (() => void) | null = null;
let mounted = false;
let logoutNow: (() => Promise<void>) | null = null;

function Bridge() {
  const { ready, authenticated, logout, user } = usePrivy();
  useEffect(() => {
    logoutNow = logout;
  }, [logout]);
  useEffect(() => setGoogleEmail(authenticated ? user?.google?.email ?? "" : ""), [authenticated, user]);
  const fail = (message: string) => {
    const w = want;
    want = null;
    w?.reject(new Error(message));
  };
  // back from Google with a refusal, or a sign-in that failed: the picker or the page hears it at once
  const { initOAuth } = useLoginWithOAuth({ onError: () => fail(UNFINISHED) });
  // pressing Back on Google's page can bring this page back as it was, still waiting
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) fail("Google sign-in was closed.");
    };
    addEventListener("pageshow", back);
    return () => removeEventListener("pageshow", back);
  }, []);
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const creating = useRef(false);
  // somebody who has signed in before has a wallet on their Privy account, listed a moment before it can be used
  const hasWallet = !!user?.linkedAccounts.some((a) => a.type === "wallet" && a.walletClientType === "privy" && a.chainType === "ethereum");

  useEffect(() => {
    poke = () => {
      const w = want;
      if (!w || !ready) return;
      if (!authenticated) {
        // on the way to Google: this runs again whenever Privy's wallet list changes, and must not give up then
        if (w.asked) return;
        if (w.returning) return; // back from Google: Privy is trading the code for a session, or onError answers
        if (!w.login) {
          want = null;
          w.resolve(null); // a quiet reconnect, and nobody is signed in: nothing to do
          return;
        }
        w.asked = true;
        initOAuth({ provider: "google" }).catch(() => fail(UNFINISHED));
        return;
      }
      if (!walletsReady) return;
      const embedded = wallets.find((x) => x.walletClientType === "privy");
      if (!embedded) {
        // the first sign-in: make the wallet, and this runs again when it appears
        if (!hasWallet && !creating.current) {
          creating.current = true;
          createWallet()
            .catch(() => fail(UNFINISHED))
            .finally(() => (creating.current = false));
        }
        return;
      }
      want = null;
      embedded
        .getEthereumProvider()
        .then((p) => w.resolve(p as unknown as Eip1193))
        .catch(w.reject);
    };
    poke();
  }, [ready, authenticated, walletsReady, wallets, hasWallet, initOAuth, createWallet]);
  return null;
}

function mount() {
  if (mounted) return;
  mounted = true;
  const el = document.createElement("div");
  el.id = "cloak-google";
  document.body.appendChild(el);
  createRoot(el).render(
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        loginMethods: ["google"],
        // no "Sign" windows from Privy: signing in is one tap, and Cloak's own button is the yes for a public payment
        embeddedWallets: { ethereum: { createOnLogin: "off" }, showWalletUIs: false },
        supportedChains: [chain],
        defaultChain: chain,
        appearance: { theme: document.documentElement.dataset.theme === "light" ? "light" : "dark" },
      }}
    >
      <Bridge />
    </PrivyProvider>,
  );
}

function ask(login: boolean, returning = false): Promise<Eip1193 | null> {
  mount();
  return new Promise((resolve, reject) => {
    want?.resolve(null); // a newer request replaces an older one
    want = { login, returning, resolve, reject };
    // give up after a while rather than hang the picker
    const w = want;
    setTimeout(() => {
      if (want === w) {
        want = null;
        reject(new Error(UNFINISHED));
      }
    }, login ? 5 * 60_000 : returning ? 60_000 : 20_000);
    poke?.();
  });
}

/** Signs in with Google (Privy's window) and returns the embedded wallet's provider. */
export const googleProvider = async (): Promise<Eip1193> => {
  const p = await ask(true);
  if (!p) throw new Error(UNFINISHED);
  return p;
};

/** Finishes a sign-in on the page Google came back to, and returns the embedded wallet's provider. */
export const googleFinish = (): Promise<Eip1193 | null> => ask(false, true);

/** The embedded wallet of a Google session that's still signed in, without any window. Null when there's none. */
export const googleReconnect = (): Promise<Eip1193 | null> => ask(false);

/** Signs the Google session out of Privy too, so "Disconnect" really ends it on this device. */
export const googleLogout = async (): Promise<void> => {
  await logoutNow?.().catch(() => {});
};
