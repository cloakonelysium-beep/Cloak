import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { INSTEAD_OF_PASSKEY, shows } from "./features";
import { watchActivity } from "./activity";
import { googleLeaving, googleReturning, googleWasForPrivate } from "./googleReturn";
import { GloamPrivate, warmPrivateCode, gloamRelaySubmitter, passkeyAccountKeys, privateConfigFor, walletCoreSubmitter, type GloamPrivateConfig, type SignatureForm, type SignatureFormStore, type Wallet } from "@cloakely/sdk";
import { keccak256, toHex } from "viem";
import { ASSETS, BASELINE, DEPLOYMENT, RELAYER_URL, chain, GLOAM } from "./config";
import { cloakAssetReady } from "./cloakAsset";
import { setSdkQuote } from "./pages/markets";
import { autoCollect, collectOnUnlock, gloamProvers, gloamPqProvers, warmPqProvers, govRecords, launchRecords, gloamPending } from "./gloam";
import { friendly, Hint } from "./errors";
import { WalletModal } from "./walletModal";
import { connectProvider, ensureElysium, installedWallets, publicClient, silentReconnect, walletConnectProvider, walletFor, type Eip1193, type WalletOption } from "./wallet";

/**
 * Which form of the wallet's signature opened its private account on this device (sigForms.ts in the SDK). Not a
 * secret: it only spares a second signature and the search next time. Lost storage means asking twice again.
 */
function signatureFormStore(chainId: number, address: string): SignatureFormStore {
  const key = `cloak.sigForm.${chainId}.${address.toLowerCase()}`;
  return {
    get: () => {
      try {
        return localStorage.getItem(key) as SignatureForm | null;
      } catch {
        return null;
      }
    },
    set: (f) => {
      try {
        localStorage.setItem(key, f);
      } catch {
        /* blocked storage: ask again next time */
      }
    },
  };
}

/** The private account the pages use: Cloak v2 on Gloam (one signature opens Gloam's vault and Cloak's launch vault). */
export type Priv = GloamPrivate;

export type Theme = "light" | "dark" | "auto";

export type PasskeyResult = { ok: Priv } | { none: true } | { error: string };

interface AppState {
  wallet: Wallet | null;
  connect: () => Promise<Wallet | null>;
  disconnect: () => void;
  walletInfo: { name: string; icon?: string } | null;
  provider: Eip1193 | null;
  wrongChain: boolean;
  switchNetwork: () => Promise<void>;
  priv: Priv | null;
  privAddress: string;
  /** `given`: a wallet that was just connected, before React state has caught up with it. */
  unlock: (given?: Wallet) => Promise<Priv | null>;
  unlocking: boolean;
  /** What unlocking is doing right now, for the unlock buttons ("" when idle). */
  unlockStep: string;
  /** Opens the private account with a passkey, no wallet (the quantum-safe door): "create" makes a new passkey. */
  unlockPasskey: (mode: "create" | "signin") => Promise<Priv | null>;
  /** As unlockPasskey, but says why it didn't open: "none" (no passkey here, or the window was closed) or a message. */
  passkeyAttempt: (mode: "create" | "signin") => Promise<PasskeyResult>;
  /** How the open private account was opened: a passkey account has no public wallet. */
  accountKind: "wallet" | "passkey" | null;
  /** A passkey that opened an account with nothing in it: maybe the user meant another passkey. */
  passkeyEmpty: boolean;
  /** The open passkey account's passkey isn't backed up: it lives only on this device. */
  passkeyLocal: boolean;
  error: string;
  setError: (e: string) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
  toast: (m: string) => void;
}

const Ctx = createContext<AppState>(null as never);
export const useApp = () => useContext(Ctx);

function applyTheme(t: Theme) {
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** How a Google sign-in shows where the wallet name goes (Privy's embedded wallet). */
const GOOGLE_INFO = { name: "Google" };
const NO_PASSKEYS = `This browser can't use passkeys. Use ${INSTEAD_OF_PASSKEY}.`;

export function AppProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [priv, setPriv] = useState<Priv | null>(null);
  const [privAddress, setPrivAddress] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockStep, setUnlockStep] = useState("");
  const [accountKind, setAccountKind] = useState<"wallet" | "passkey" | null>(null);
  const [passkeyEmpty, setPasskeyEmpty] = useState(false);
  const [passkeyLocal, setPasskeyLocal] = useState(false);
  // a passkey sign-in picked in the wallet picker answers the unlock that opened the picker
  const passkeyDone = useRef<Priv | null>(null);
  // a passkey account doesn't come from a wallet, so connecting or switching a public wallet leaves it open (spec 7)
  const passkeyOpen = useRef(false);
  const [error, setError] = useState("");
  const [toastMsg, setToast] = useState("");
  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      return (localStorage.getItem("cloak.theme") as Theme) || (shows("newApp") ? "dark" : "auto");
    } catch {
      return shows("newApp") ? "dark" : "auto";
    }
  });

  useEffect(() => {
    applyTheme(theme);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const l = () => theme === "auto" && applyTheme("auto");
    mq.addEventListener("change", l);
    return () => mq.removeEventListener("change", l);
  }, [theme]);

  const setTheme = (t: Theme) => {
    setThemeState(t);
    try {
      localStorage.setItem("cloak.theme", t);
    } catch {}
  };

  const toast = useCallback((m: string) => {
    setToast(m);
    setTimeout(() => setToast(""), 2600);
  }, []);

  // ── wallet: a modal lists every installed wallet (EIP-6963) plus WalletConnect ──
  const [walletInfo, setWalletInfo] = useState<{ name: string; icon?: string } | null>(null);
  const [provider, setProvider] = useState<Eip1193 | null>(null);
  const [wrongChain, setWrongChain] = useState(false);
  const [modal, setModal] = useState(false);
  const pending = useRef<((w: Wallet | null) => void) | null>(null);
  // bumped whenever the wallet changes (connect, switch account, disconnect): an unlock that started before the change
  // finishes into nothing, so one account's private balance never shows under another
  const walletGen = useRef(0);
  const account = useRef("");
  // a Google wallet signs without asking, so opening the account must not say "sign in your wallet"
  const byGoogle = useRef(false);

  const attach = useCallback((eth: Eip1193, w: Wallet, info: { name: string; icon?: string }, id: string) => {
    const addr = w.account.address.toLowerCase();
    if (addr !== account.current && !passkeyOpen.current) {
      walletGen.current++;
      setPriv(null);
      setSdkQuote(null);
      setPrivAddress("");
    }
    account.current = addr;
    byGoogle.current = id === "google";
    setProvider(eth);
    setWallet(w);
    setWalletInfo(info);
    setWrongChain(false);
    setError("");
    // a wallet added to a passkey account isn't kept for the next visit: it would come back alone, and unlocking would
    // open the wallet's own private account instead of the passkey's
    if (passkeyOpen.current) return;
    try {
      localStorage.setItem("cloak.wallet", id);
    } catch {}
  }, []);

  const disconnect = useCallback(() => {
    provider?.disconnect?.().catch(() => {});
    let was: string | null = null;
    try {
      was = localStorage.getItem("cloak.wallet");
    } catch {}
    if (was === "google") import("./google").then((m) => m.googleLogout()).catch(() => {});
    walletGen.current++;
    account.current = "";
    setProvider(null);
    setWallet(null);
    setWalletInfo(null);
    setPriv(null);
    setSdkQuote(null);
    setPrivAddress("");
    setAccountKind(null);
    setPasskeyEmpty(false);
    setPasskeyLocal(false);
    passkeyOpen.current = false;
    setWrongChain(false);
    try {
      localStorage.removeItem("cloak.wallet");
    } catch {}
  }, [provider]);

  // follow the wallet when the user switches account or network in it
  useEffect(() => {
    if (!provider?.on) return;
    const onAccounts = (accs: string[]) => {
      if (!accs?.length && passkeyOpen.current) {
        // the wallet locked or left: the passkey account doesn't depend on it, so only the wallet goes
        account.current = "";
        setProvider(null);
        setWallet(null);
        setWalletInfo(null);
        return;
      }
      if (!accs?.length) return disconnect();
      if (accs[0].toLowerCase() === account.current) return; // some wallets repeat the same account: nothing changed
      walletGen.current++;
      account.current = accs[0].toLowerCase();
      setWallet(walletFor(provider, accs[0] as `0x${string}`));
      if (passkeyOpen.current) return; // the passkey account doesn't depend on the wallet
      setPriv(null); // private keys come from the wallet, so a new account means a new private account
      setSdkQuote(null);
      setPrivAddress("");
    };
    const onChain = (id: string) => setWrongChain(Number(id) !== chain.id);
    provider.on("accountsChanged", onAccounts as never);
    provider.on("chainChanged", onChain as never);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts as never);
      provider.removeListener?.("chainChanged", onChain as never);
    };
  }, [provider, disconnect]);

  // the unlock below, for the return from Google above it
  const unlockNow = useRef<((w: Wallet) => Promise<Priv | null>) | null>(null);

  // reconnect without a popup to the wallet used last time
  useEffect(() => {
    if (googleReturning()) {
      // back from Google: the page that asked is gone, so this one finishes the sign-in and carries on with it
      const forPrivate = googleWasForPrivate();
      if (forPrivate) warmHistory.current();
      setUnlocking(true);
      setUnlockStep("Signing in with Google");
      import("./google")
        .then((m) => m.googleFinish())
        .then(async (eth) => {
          if (!eth) return;
          const w = await connectProvider(eth);
          attach(eth, w, GOOGLE_INFO, "google");
          if (forPrivate) await unlockNow.current?.(w);
        })
        .catch((e) => setError(friendly(e)))
        .finally(() => {
          setUnlocking(false);
          setUnlockStep("");
        });
      return;
    }
    let id: string | null = null;
    try {
      id = localStorage.getItem("cloak.wallet");
    } catch {}
    if (!id || id === "walletconnect") return;
    if (id === "google") {
      // a Google session still signed in with Privy comes back without any window
      import("./google")
        .then((m) => m.googleReconnect())
        .then(async (eth) => {
          const w = eth ? await silentReconnect(eth).catch(() => null) : null;
          if (eth && w) attach(eth, w, GOOGLE_INFO, "google");
        })
        .catch(() => {});
      return;
    }
    const t = setTimeout(async () => {
      const opt = installedWallets().find((o) => o.id === id);
      if (!opt) return;
      const w = await silentReconnect(opt.provider).catch(() => null);
      if (w) attach(opt.provider, w, { name: opt.name, icon: opt.icon }, opt.id);
    }, 350);
    return () => clearTimeout(t);
  }, [attach]);

  /**
   * A head start: the vaults' history is the same for everybody, so it's read while the person is still choosing how to
   * sign in, by an account made up on the spot. Wallet.ts keeps what was read, and the real account finds it there.
   */
  const warmed = useRef(false);
  const warmHistory = useRef(() => {
    if (warmed.current || !GLOAM) return;
    warmed.current = true;
    // the reads only: their answers go to the cache, and nobody's copy sees an empty chain, so it does no work on them
    const readOnly = {
      ...publicClient,
      getLogs: async (a: never) => (await publicClient.getLogs(a), []),
      getContractEvents: async (a: never) => (await publicClient.getContractEvents(a), []),
    } as unknown as typeof publicClient;
    const nobody = new GloamPrivate({ ...privConfig("nobody"), publicClient: readOnly, pendingStore: undefined, records: undefined, govRecords: undefined }, passkeyAccountKeys(crypto.getRandomValues(new Uint8Array(32))));
    nobody.hasActivity().catch(() => {});
  });

  // the picker offers the passkey only when it opens to sign in privately (a public action needs a real wallet)
  const [pickerPasskey, setPickerPasskey] = useState(false);
  const openPicker = useCallback(async (withPasskey: boolean) => {
    return new Promise<Wallet | null>((res) => {
      pending.current = res;
      if (withPasskey) warmHistory.current();
      setPickerPasskey(withPasskey);
      setModal(true);
    });
  }, []);
  const connect = useCallback(() => openPicker(false), [openPicker]);

  const pick = useCallback(async (opt: WalletOption | "walletconnect" | "google") => {
    if (opt === "google") googleLeaving(pickerPasskey);
    const eth = opt === "google" ? await (await import("./google")).googleProvider() : opt === "walletconnect" ? await walletConnectProvider() : opt.provider;
    const w = await connectProvider(eth);
    const info = opt === "google" ? GOOGLE_INFO : opt === "walletconnect" ? { name: "WalletConnect" } : { name: opt.name, icon: opt.icon };
    attach(eth, w, info, typeof opt === "string" ? opt : opt.id);
    setModal(false);
    pending.current?.(w);
    pending.current = null;
  }, [attach, pickerPasskey]);

  const closeModal = useCallback(() => {
    setModal(false);
    pending.current?.(null);
    pending.current = null;
  }, []);

  const switchNetwork = useCallback(async () => {
    if (!provider) return;
    try {
      await ensureElysium(provider);
      setWrongChain(false);
    } catch (e) {
      setError(friendly(e));
    }
  }, [provider]);

  /**
   * The private account's settings. `id` keys what this device keeps for the account (pending bids, governance
   * records, notes in flight): the wallet's address, or for a passkey account an id made from its keys. A passkey
   * account has no wallet, so everything it sends goes through Cloak's relay.
   */
  const privConfig = (id: string, w?: Wallet): GloamPrivateConfig => ({
    ...privateConfigFor(DEPLOYMENT!, { legacyProvers: gloamProvers() }),
    publicClient,
    chainId: chain.id,
    provers: BASELINE ? gloamPqProvers() : gloamProvers(),
    submit: RELAYER_URL ? gloamRelaySubmitter(RELAYER_URL) : walletCoreSubmitter(publicClient, w!),
    records: launchRecords(id),
    govRecords: govRecords(id),
    pendingStore: gloamPending(id),
    logChunk: 1_000_000n, // the public RPCs cap logs per call, not ranges: 1M blocks answer in under a second
    memoInBackground: true, // FAST: a send or deposit shows done without waiting about 3 s for its sealed memo
  }) as GloamPrivateConfig;

  /** Loads markets and balances, then makes `g` the open account. False when the session changed meanwhile. */
  const opened = async (g: Priv, gen: number): Promise<boolean> => {
    setUnlockStep("Reading your private balance");
    // side by side: neither needs the other ($CLOAK joins the assets once a vault lists it)
    await Promise.all([g.loadMarkets(), cloakAssetReady()]);
    ASSETS.forEach((a) => g.addAsset({ ...a, pool: a.hop }));
    const addr = await g.address();
    if (gen !== walletGen.current) return false;
    setPrivAddress(addr);
    if (shows("newApp")) watchActivity(g); // the Transactions page: kept encrypted on this device
    setPriv(g);
    setSdkQuote((a, b, x) => g.quoteTrade(a, b, x)); // $CLOAK's Montra pool is quoted by running the swap
    warmPrivateCode().catch(() => {}); // so a deploy can't pull the prover out from under the first private action
    if (BASELINE) warmPqProvers(); // FAST: the prover's files ready before the first payment
    g.finishPending().catch(() => {}); // a swap's buffer, a bid, a batch payout: whatever can finish now
    // auto-shield: payments waiting at this account's receive addresses (any device's), now and once a minute after
    collectOnUnlock(g).catch(() => {}).finally(() => autoCollect(g, () => gen === walletGen.current));
    return true;
  };

  const passkeyAttempt = useCallback(async (mode: "create" | "signin"): Promise<PasskeyResult> => {
    if (!GLOAM) return { error: "Private trading isn't available on this deployment yet." };
    if (!RELAYER_URL) return { error: "A passkey account needs Cloak's relay, which isn't set up on this deployment." };
    const gen = ++walletGen.current;
    setUnlocking(true);
    setUnlockStep(mode === "create" ? "Make your passkey" : "Use your passkey");
    let failure: ((e: unknown) => "none" | "unsupported" | "other") | null = null;
    try {
      const { createPasskey, passkeySecret, passkeyFailure, passkeysSupported } = await import("./passkey");
      if (!passkeysSupported()) return { error: NO_PASSKEYS };
      failure = passkeyFailure;
      const { prf, backedUp } = mode === "create" ? await createPasskey(chain.id) : await passkeySecret(chain.id);
      const keys = passkeyAccountKeys(prf);
      prf.fill(0);
      // a passkey on this device only is lost with the device: say so (the user can still go on)
      setPasskeyLocal(!backedUp);
      // what this device keeps for the account, keyed by an id that names nothing outside this browser
      const id = `passkey-${keccak256(toHex(`cloak-passkey-store|${keys.noteSeed}`)).slice(2, 42)}`;
      const g = new GloamPrivate(privConfig(id), keys);
      setUnlockStep("Finding your account");
      const active = await g.hasActivity().catch(() => true);
      if (!(await opened(g, gen))) return { error: "Signed out while opening. Try again." };
      // there's no record to compare with, by design: an empty account after "Sign in" may mean another passkey
      setPasskeyEmpty(mode === "signin" && !active);
      setAccountKind("passkey");
      passkeyOpen.current = true;
      try {
        localStorage.removeItem("cloak.wallet"); // the next visit asks how to sign in, so the passkey is offered
      } catch {}
      passkeyDone.current = g;
      return { ok: g };
    } catch (e) {
      const kind = failure ? failure(e) : "other";
      if (kind === "none") return { none: true };
      if (kind === "unsupported") return { error: NO_PASSKEYS };
      return { error: friendly(e) };
    } finally {
      setUnlocking(false);
      setUnlockStep("");
    }
  }, []);

  const unlockPasskey = useCallback(async (mode: "create" | "signin") => {
    const r = await passkeyAttempt(mode);
    if ("ok" in r) return r.ok;
    if ("error" in r) setError(r.error);
    return null;
  }, [passkeyAttempt]);

  const unlock = useCallback(async (given?: Wallet) => {
    if (priv) return priv;
    // also used directly as a click handler, so ignore anything that isn't a wallet (such as the click event)
    const fresh = given && typeof given === "object" && "account" in given && given.account ? given : undefined;
    if (!GLOAM) {
      setError("Private trading isn't available on this deployment yet.");
      return null;
    }
    passkeyDone.current = null;
    const w = fresh ?? wallet ?? (await openPicker(!!RELAYER_URL));
    if (!w) return passkeyDone.current;
    const gen = walletGen.current;
    setUnlocking(true);
    let firstTime = true;
    try {
      firstTime = !signatureFormStore(chain.id, w.account.address).get();
    } catch {
      /* no storage: treat as the first time */
    }
    setUnlockStep(byGoogle.current ? "Opening your private account" : firstTime ? "Sign in your wallet. The first time on this device it asks twice, to check it signs the same way each time" : "Sign in your wallet");
    try {
      // one signature opens both vaults (Gloam's and Cloak's launch vault)
      // the record's vaults, routers and escrows (the post-quantum baseline, or the layout before it), Gloam's
      // post-quantum provers on the baseline (Groth16 final keys before it and for legacy vaults' moves)
      const g = await GloamPrivate.unlock(w, privConfig(w.account.address, w), { forms: signatureFormStore(chain.id, w.account.address), standard: byGoogle.current, onStatus: (m: string) => !byGoogle.current && setUnlockStep(m) });
      // the wallet changed while this unlock ran: its private account belongs to the old wallet, so drop it
      if (!(await opened(g, gen))) return null;
      setAccountKind("wallet");
      return g;
    } catch (e) {
      setError(friendly(e));
      return null;
    } finally {
      setUnlocking(false);
      setUnlockStep("");
    }
  }, [priv, wallet, openPicker]);
  unlockNow.current = unlock;

  return (
    <Ctx.Provider value={{ wallet, connect, disconnect, walletInfo, provider, wrongChain, switchNetwork, priv, privAddress, unlock, unlocking, unlockStep, unlockPasskey, passkeyAttempt, accountKind, passkeyEmpty, passkeyLocal, error, setError, theme, setTheme, toast }}>
      {children}
      {modal && (
        <WalletModal
          onPick={pick}
          onClose={closeModal}
          onPasskey={
            pickerPasskey
              ? async (mode) => {
                  const r = await passkeyAttempt(mode);
                  if (!("ok" in r)) return r; // the picker stays open: it offers to create one, or shows the error
                  setModal(false);
                  pending.current?.(null); // the unlock that opened the picker returns the passkey account (passkeyDone)
                  pending.current = null;
                  return r;
                }
              : undefined
          }
        />
      )}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </Ctx.Provider>
  );
}
