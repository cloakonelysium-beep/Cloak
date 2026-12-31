import { useEffect, useState } from "react";
import { friendly } from "./errors";
import { shows } from "./features";
import { useApp, type PasskeyResult } from "./state";
import { installedWallets, onWalletsChanged, WC_PROJECT_ID, type WalletOption } from "./wallet";

export const FAUCET_URL = "https://elysium.kinetiq.xyz/testnet-faucet";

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

export function WalletModal({ onPick, onClose, onPasskey: offered }: { onPick: (o: WalletOption | "walletconnect" | "google") => Promise<void>; onClose: () => void; onPasskey?: (mode: "create" | "signin") => Promise<PasskeyResult> }) {
  const onPasskey = shows("passkey") ? offered : undefined;
  const [wallets, setWallets] = useState<WalletOption[]>(installedWallets);
  const [busy, setBusy] = useState("");
  // what the passkey sign-in is doing right now (making the passkey, finding the account, reading the balance)
  const { unlockStep, accountKind } = useApp();
  // Google's sign-in leaves the page, which would close an open passkey account: that one adds a wallet app instead
  const google = shows("google") && accountKind !== "passkey";
  const [err, setErr] = useState("");
  // one passkey button: it signs in first, and only when there's no passkey here (or the window was closed) does it
  // turn into "Create a passkey"
  const [pkCreate, setPkCreate] = useState(false);

  async function passkey(mode: "create" | "signin") {
    if (!onPasskey) return;
    setErr("");
    setBusy("passkey");
    try {
      const r = await onPasskey(mode);
      if ("none" in r) setPkCreate(true);
      else if ("error" in r) setErr(r.error);
    } finally {
      setBusy("");
    }
  }

  useEffect(() => onWalletsChanged(() => setWallets(installedWallets())), []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [busy, onClose]);

  async function choose(o: WalletOption | "walletconnect" | "google") {
    setErr("");
    setBusy(o === "walletconnect" ? "WalletConnect" : o === "google" ? "Google" : o.name);
    try {
      await onPick(o);
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="modal-bg" onClick={() => !busy && onClose()}>
      <div className="modal wallet-modal" role="dialog" aria-label="Sign in" onClick={(e) => e.stopPropagation()}>
        <div className="wm-head">
          <h2>Sign in</h2>
          {/* no way to close while a sign-in is under way: closing mid-way would leave it half done */}
          {!busy && <button className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>}
        </div>

        <div className="wm-list">
          {onPasskey && (
            <button className={`wm-item${pkCreate ? " wm-on" : ""}`} disabled={!!busy} onClick={() => passkey(pkCreate ? "create" : "signin")}>
              <PasskeyIcon />
              <span className="wm-name">{pkCreate ? "Create a passkey" : "Continue with passkey"}</span>
              {busy === "passkey" ? <span className="wm-tag">{unlockStep && !/passkey/i.test(unlockStep) ? `${unlockStep}…` : "Check your device…"}</span> : <span className="wm-pq">PQ</span>}
            </button>
          )}
          {google && (
            <button className="wm-item" disabled={!!busy} onClick={() => choose("google")}>
              <GoogleIcon />
              <span className="wm-name">Continue with Google</span>
              {busy === "Google" && <span className="wm-tag">Opening…</span>}
            </button>
          )}
          {wallets.map((w) => (
            <button key={w.id} className="wm-item" disabled={!!busy} onClick={() => choose(w)}>
              {w.icon ? <img src={w.icon} alt="" width={28} height={28} /> : <span className="wm-blank" />}
              <span className="wm-name">{w.name}</span>
              {busy === w.name && <span className="wm-tag">Check your wallet…</span>}
            </button>
          ))}
          {WC_PROJECT_ID && (
            <button className="wm-item" disabled={!!busy} onClick={() => choose("walletconnect")}>
              <WcIcon />
              <span className="wm-name">WalletConnect</span>
              {busy === "WalletConnect" && <span className="wm-tag">Scan the QR code…</span>}
            </button>
          )}
        </div>
        {/* with the other sign-ins not shown, somebody without a wallet still needs to know what to do */}
        {!wallets.length && !onPasskey && !google && (
          <p className="small mute" style={{ margin: "12px 0 0" }}>
            No wallet found in this browser. On a computer, install <a className="link" href="https://rabby.io" target="_blank" rel="noreferrer">Rabby</a> or <a className="link" href="https://metamask.io/download" target="_blank" rel="noreferrer">MetaMask</a> and reload. On a phone, open this page in your wallet's own browser.
          </p>
        )}

        {/* on a phone's own browser no wallet shows, and a passkey or Google would open a new, empty account */}
        {!wallets.length && !WC_PROJECT_ID && (onPasskey || google) && (
          <p className="small mute" style={{ margin: "12px 0 0" }}>Used a wallet before? Open Cloak in your wallet's browser.</p>
        )}

        {onPasskey && pkCreate && (
          <button className="btn btn-text btn-sm wm-new" disabled={!!busy} onClick={() => passkey("signin")}>
            Have a passkey? Try again
          </button>
        )}
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  );
}
