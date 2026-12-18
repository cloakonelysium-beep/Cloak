import { useEffect, useState } from "react";
import { IS_MAINNET, chain } from "./config";
import { friendly } from "./errors";
import { addElysium, installedWallets, onWalletsChanged, WC_PROJECT_ID, type WalletOption } from "./wallet";

export const FAUCET_URL = "https://elysium.kinetiq.xyz/testnet-faucet";

const INSTALL = [
  { name: "MetaMask", url: "https://metamask.io/download/" },
  { name: "Rabby", url: "https://rabby.io/" },
];

function WcIcon() {
  return (
    <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden>
      <rect width="32" height="32" rx="9" fill="#3B99FC" />
      <path d="M9.6 12.6c3.5-3.4 9.3-3.4 12.8 0l.4.4c.2.2.2.5 0 .6l-1.5 1.4a.2.2 0 0 1-.3 0l-.6-.6c-2.5-2.4-6.4-2.4-8.9 0l-.6.6a.2.2 0 0 1-.3 0l-1.5-1.4a.4.4 0 0 1 0-.6l.5-.4zm15.8 2.9 1.3 1.3c.2.2.2.5 0 .6l-6 5.8c-.2.2-.5.2-.7 0l-4.2-4.1h-.2l-4.2 4.1c-.2.2-.5.2-.7 0l-6-5.8a.4.4 0 0 1 0-.6l1.3-1.3c.2-.2.5-.2.7 0l4.2 4.1h.2l4.2-4.1c.2-.2.5-.2.7 0l4.2 4.1h.2l4.2-4.1c.2-.2.5-.2.6 0z" fill="#fff" />
    </svg>
  );
}

function PasskeyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21c0-3.9 3.1-7 7-7 1.4 0 2.7.4 3.8 1.1" />
      <circle cx="18" cy="15" r="2.5" />
      <path d="M18 17.5V22M18 20h2" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" width="28" height="28" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function WalletModal({ onPick, onClose, onPasskey }: { onPick: (o: WalletOption | "walletconnect" | "google") => Promise<void>; onClose: () => void; onPasskey?: (mode: "create" | "signin") => Promise<void> }) {
  const [wallets, setWallets] = useState<WalletOption[]>(installedWallets);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => onWalletsChanged(() => setWallets(installedWallets())), []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [busy, onClose]);

  async function choose(o: WalletOption | "walletconnect" | "google") {
    setErr("");
    setNote("");
    setBusy(o === "walletconnect" ? "WalletConnect" : o === "google" ? "Google" : o.name);
    try {
      await onPick(o);
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  }

  async function addNetwork() {
    setErr("");
    setNote("");
    const w = wallets[0];
    if (!w) return setErr(`Install a browser wallet first, then you can add ${chain.name} to it.`);
    try {
      await addElysium(w.provider);
      setNote(`${chain.name} is now in ${w.name}.`);
    } catch (e) {
      setErr(friendly(e));
    }
  }

  return (
    <div className="modal-bg" onClick={() => !busy && onClose()}>
      <div className="modal wallet-modal" role="dialog" aria-label="Connect a wallet" onClick={(e) => e.stopPropagation()}>
        <div className="wm-head">
          <div>
            <h2>{onPasskey ? "Sign in" : "Connect a wallet"}</h2>
            <p className="mute small">Cloak runs on {chain.name}. Use test funds only.</p>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose} disabled={!!busy}>✕</button>
        </div>

        <div className="wm-list">
          {onPasskey && (
            <>
              <div className="eyebrow">Quantum-safe</div>
              <button className="wm-item" disabled={!!busy} onClick={() => onPasskey("signin")}>
                <PasskeyIcon />
                <span className="wm-name">Sign in with passkey</span>
                <span className="wm-tag">Face ID or fingerprint</span>
              </button>
              <button className="wm-item" disabled={!!busy} onClick={() => onPasskey("create")}>
                <PasskeyIcon />
                <span className="wm-name">Create a passkey account</span>
                <span className="wm-tag">New here</span>
              </button>
              <p className="xs mute">Only you hold it. Your passkey is saved encrypted in your Google or Apple account, and that's how you get back in on a new phone. There's no password reset.</p>
              <div className="eyebrow">Easy start</div>
            </>
          )}
          <button className="wm-item" disabled={!!busy} onClick={() => choose("google")}>
            <GoogleIcon />
            <span className="wm-name">Continue with Google</span>
            <span className="wm-tag">{busy === "Google" ? "Finish in Google's window…" : "No wallet app needed"}</span>
          </button>
          <p className="xs mute">You and Privy hold this account. Privy can't see what it holds or does. For an account only you hold, use a passkey or your own wallet.</p>
          {onPasskey && <div className="eyebrow">Wallet</div>}
          {wallets.map((w) => (
            <button key={w.id} className="wm-item" disabled={!!busy} onClick={() => choose(w)}>
              {w.icon ? <img src={w.icon} alt="" width={28} height={28} /> : <span className="wm-blank" />}
              <span className="wm-name">{w.name}</span>
              <span className="wm-tag">{busy === w.name ? "Check your wallet…" : "Installed"}</span>
            </button>
          ))}
          {WC_PROJECT_ID && (
            <button className="wm-item" disabled={!!busy} onClick={() => choose("walletconnect")}>
              <WcIcon />
              <span className="wm-name">WalletConnect</span>
              <span className="wm-tag">{busy === "WalletConnect" ? "Scan the QR code…" : "Mobile wallets"}</span>
            </button>
          )}
          {!wallets.length && (
            <div className="wm-empty">
              <b>No wallet found in this browser.</b>
              <span className="small mute">Install one, then refresh this page{WC_PROJECT_ID ? ", or use WalletConnect with a phone wallet" : ""}.</span>
              <div className="row-flex" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                {INSTALL.map((i) => <a key={i.name} className="btn btn-ghost btn-sm" href={i.url} target="_blank" rel="noreferrer">Get {i.name} ↗</a>)}
              </div>
            </div>
          )}
        </div>

        {busy && <p className="xs mute" style={{ marginTop: 12 }}>Approve the request in {busy}. Cloak will also ask it to switch to {chain.name}.</p>}
        {err && <div className="err">{err}</div>}
        {note && <div className="okmsg">{note}</div>}

        <div className="wm-setup">
          <div className="eyebrow">New to Elysium?</div>
          <div className="wm-steps">
            <button className="btn btn-ghost btn-sm" onClick={addNetwork}>Add {chain.name}</button>
            {IS_MAINNET ? (
              <a className="btn btn-ghost btn-sm" href="/app/deposit/bridge">Bring HYPE or USDC over</a>
            ) : (
              <a className="btn btn-ghost btn-sm" href={FAUCET_URL} target="_blank" rel="noreferrer">Get testnet HYPE ↗</a>
            )}
          </div>
          <p className="xs mute">Network: {chain.name} · Chain ID {chain.id} · Gas token HYPE</p>
        </div>
      </div>
    </div>
  );
}
