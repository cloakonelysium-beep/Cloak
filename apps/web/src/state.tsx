import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { GloamPrivate, warmPrivateCode, gloamRelaySubmitter, privateConfigFor, walletCoreSubmitter, type SignatureForm, type SignatureFormStore, type Wallet } from "@cloakely/sdk";
import { ASSETS, BASELINE, DEPLOYMENT, RELAYER_URL, chain, GLOAM } from "./config";
import { cloakAssetReady } from "./cloakAsset";
import { setSdkQuote } from "./pages/markets";
import { collectOnUnlock, gloamProvers, gloamPqProvers, govRecords, launchRecords, gloamPending } from "./gloam";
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

export function AppProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [priv, setPriv] = useState<Priv | null>(null);
  const [privAddress, setPrivAddress] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockStep, setUnlockStep] = useState("");
  const [error, setError] = useState("");
  const [toastMsg, setToast] = useState("");
  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      return (localStorage.getItem("cloak.theme") as Theme) || "auto";
    } catch {
      return "auto";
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

  const attach = useCallback((eth: Eip1193, w: Wallet, info: { name: string; icon?: string }, id: string) => {
    const addr = w.account.address.toLowerCase();
    if (addr !== account.current) {
      walletGen.current++;
      setPriv(null);
      setSdkQuote(null);
      setPrivAddress("");
    }
    account.current = addr;
    setProvider(eth);
    setWallet(w);
    setWalletInfo(info);
    setWrongChain(false);
    setError("");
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
    setWrongChain(false);
    try {
      localStorage.removeItem("cloak.wallet");
    } catch {}
  }, [provider]);

  // follow the wallet when the user switches account or network in it
  useEffect(() => {
    if (!provider?.on) return;
    const onAccounts = (accs: string[]) => {
      if (!accs?.length) return disconnect();
      if (accs[0].toLowerCase() === account.current) return; // some wallets repeat the same account: nothing changed
      walletGen.current++;
      account.current = accs[0].toLowerCase();
      setWallet(walletFor(provider, accs[0] as `0x${string}`));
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

  // reconnect without a popup to the wallet used last time
  useEffect(() => {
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

  const connect = useCallback(async () => {
    return new Promise<Wallet | null>((res) => {
      pending.current = res;
      setModal(true);
    });
  }, []);

  const pick = useCallback(async (opt: WalletOption | "walletconnect" | "google") => {
    const eth = opt === "google" ? await (await import("./google")).googleProvider() : opt === "walletconnect" ? await walletConnectProvider() : opt.provider;
    const w = await connectProvider(eth);
    const info = opt === "google" ? GOOGLE_INFO : opt === "walletconnect" ? { name: "WalletConnect" } : { name: opt.name, icon: opt.icon };
    attach(eth, w, info, typeof opt === "string" ? opt : opt.id);
    setModal(false);
    pending.current?.(w);
    pending.current = null;
  }, [attach]);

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

  const unlock = useCallback(async (given?: Wallet) => {
    if (priv) return priv;
    // also used directly as a click handler, so ignore anything that isn't a wallet (such as the click event)
    const fresh = given && typeof given === "object" && "account" in given && given.account ? given : undefined;
    if (!GLOAM) {
      setError("Private trading isn't available on this deployment yet.");
      return null;
    }
    const w = fresh ?? wallet ?? (await connect());
    if (!w) return null;
    const gen = walletGen.current;
    setUnlocking(true);
    let firstTime = true;
    try {
      firstTime = !signatureFormStore(chain.id, w.account.address).get();
    } catch {
      /* no storage: treat as the first time */
    }
    setUnlockStep(firstTime ? "Sign in your wallet. The first time on this device it asks twice, to check it signs the same way each time" : "Sign in your wallet");
    try {
      // one signature opens both vaults (Gloam's and Cloak's launch vault)
      // the record's vaults, routers and escrows (the post-quantum baseline, or the layout before it), Gloam's
      // post-quantum provers on the baseline (Groth16 final keys before it and for legacy vaults' moves)
      const g = await GloamPrivate.unlock(w, {
        ...privateConfigFor(DEPLOYMENT!, { legacyProvers: gloamProvers() }),
        publicClient,
        chainId: chain.id,
        provers: BASELINE ? gloamPqProvers() : gloamProvers(),
        submit: RELAYER_URL ? gloamRelaySubmitter(RELAYER_URL) : walletCoreSubmitter(publicClient, w),
        records: launchRecords(w.account.address),
        govRecords: govRecords(w.account.address),
        pendingStore: gloamPending(w.account.address),
        logChunk: 1_000_000n, // the public RPCs cap logs per call, not ranges: 1M blocks answer in under a second
      }, { forms: signatureFormStore(chain.id, w.account.address), onStatus: (m: string) => setUnlockStep(m) });
      setUnlockStep("Reading your private balance");
      // side by side: neither needs the other ($CLOAK joins the assets once a vault lists it)
      await Promise.all([g.loadMarkets(), cloakAssetReady()]);
      ASSETS.forEach((a) => g.addAsset({ ...a, pool: a.hop }));
      const addr = await g.address();
      // the wallet changed while this unlock ran: its private account belongs to the old wallet, so drop it
      if (gen !== walletGen.current) return null;
      setPrivAddress(addr);
      setPriv(g);
      setSdkQuote((a, b, x) => g.quoteTrade(a, b, x)); // $CLOAK's Montra pool is quoted by running the swap
      warmPrivateCode().catch(() => {}); // so a deploy can't pull the prover out from under the first private action
      g.finishPending().catch(() => {}); // a swap's buffer, a bid, a batch payout: whatever can finish now
      collectOnUnlock(g).catch(() => {}); // payments waiting at this account's receive addresses
      return g;
    } catch (e) {
      setError(friendly(e));
      return null;
    } finally {
      setUnlocking(false);
      setUnlockStep("");
    }
  }, [priv, wallet, connect]);

  return (
    <Ctx.Provider value={{ wallet, connect, disconnect, walletInfo, provider, wrongChain, switchNetwork, priv, privAddress, unlock, unlocking, unlockStep, error, setError, theme, setTheme, toast }}>
      {children}
      {modal && <WalletModal onPick={pick} onClose={closeModal} />}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </Ctx.Provider>
  );
}
