import { LOGO_BY_ADDRESS } from "./tokenLogos";
import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useRoute } from "./router";
import { useApp, type Theme } from "./state";
import { addElysium } from "./wallet";
import { EXPLORER, IS_MAINNET, chain } from "./config";
import { shows } from "./features";
import { useGoogleEmail } from "./googleEmail";

/** The explorer for this network (from the chain), re-exported for pages that link to it. */
export { EXPLORER };
import { useTokenMeta } from "./tokenMeta";
import { FAUCET_URL } from "./walletModal";
import { Who } from "./who";

/** The hood monogram. `size` is its height; it takes the ink color (or the light one on dark panels). */
export function Logo({ size = 28, inverse }: { size?: number; inverse?: boolean }) {
  return (
    <svg viewBox="0 0 279 322" height={size} width={Math.round((size * 279) / 322)} aria-hidden className="logo-mark">
      <path d="M149.671 0C119.989 12.7135 73.3456 40.2595 58.5046 74.1622C41.5434 118.659 37.3031 192.822 3.38073 266.984C-2.97971 279.697 -0.859564 288.173 13.9815 294.53C62.7449 317.838 117.869 326.314 160.272 319.957C209.035 315.719 247.198 298.768 279 275.459L232.357 209.773C213.275 230.962 187.834 243.676 160.272 245.795C117.869 250.032 86.0665 226.724 86.0665 186.465C86.0665 137.73 115.749 93.2324 149.671 69.9243C172.993 84.7568 194.194 108.065 206.915 133.492L257.799 103.827C234.477 57.2108 189.954 19.0703 149.671 0Z" fill={inverse ? "var(--on-deep)" : "var(--brand-ink)"} />
    </svg>
  );
}

/** Coin icon: the official HYPE mark, the Cloak hood for $CLOAK, letters for other launch tokens. */
/** A token's icon; `chain` (a logo URL) adds the network's mark in the corner, for coins on other chains. */
export function TokenIcon({ symbol, size = 28, token, chain }: { symbol: string; size?: number; token?: string; chain?: string }) {
  const meta = useTokenMeta(token);
  const builtin = (token ? LOGO_BY_ADDRESS[token.toLowerCase()] : undefined)
    ?? ({ HYPE: "/tokens/hype.svg", WHYPE: "/tokens/hype.svg", CLOAK: "/tokens/cloak.svg" } as Record<string, string>)[symbol.toUpperCase()]
    // the USDC mark only for Cloak's USDC vault (passed without a launch token), never for a launch that calls itself USDC
    ?? (!token && symbol.toUpperCase() === "USDC" ? "/tokens/usdc.svg" : undefined)
    // the bridge's coins on other chains (cryptocurrency-icons, CC0), likewise never for a launch token of the same name
    ?? (!token ? ({ ETH: "/tokens/eth.svg", USDT: "/tokens/usdt.svg", USDT0: "/tokens/usdt.svg", BNB: "/tokens/bnb.svg", TRX: "/tokens/trx.svg", SOL: "/tokens/sol.svg", BTC: "/tokens/btc.svg", MON: "/tokens/mon.png", KNTQ: "/tokens/kntq.png" } as Record<string, string>)[symbol.toUpperCase()] : undefined);
  // HYPE always uses its official mark; launch tokens use the image uploaded at launch, if any
  const src = builtin === "/tokens/hype.svg" ? builtin : meta?.image ?? builtin;
  const icon = src ? <img key={src} className="token-icon" src={src} alt={symbol} width={size} height={size} style={{ objectFit: "cover" }} /> : <span className="token-icon token-letters" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}>{symbol.slice(0, 2)}</span>;
  if (!chain) return icon;
  const b = Math.max(12, Math.round(size * 0.46));
  return <span className="token-icon-wrap" style={{ width: size, height: size }}>{icon}<img className="chain-badge" src={chain} alt="" width={b} height={b} /></span>;
}

const P = (d: string) => (props: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={props.size ?? 18} height={props.size ?? 18} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
export const Icon = {
  launch: P("M12 3c3 2 5 5.5 5 9.5L15 17H9l-2-4.5C7 8.5 9 5 12 3zM9 17l-1.5 4M15 17l1.5 4M12 10.5h.01"),
  swap: P("M7 7h12l-3-3M17 17H5l3 3"),
  wallet: P("M3 7.5A2.5 2.5 0 0 1 5.5 5h12A1.5 1.5 0 0 1 19 6.5V8M3 7.5v9A2.5 2.5 0 0 0 5.5 19h13a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 18.5 8H5.5A2.5 2.5 0 0 1 3 7.5zM16 13.5h.01"),
  plus: P("M12 5v14M5 12h14"),
  book: P("M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15zM4 20.5A2.5 2.5 0 0 0 6.5 23"),
  code: P("M8 7l-5 5 5 5M16 7l5 5-5 5"),
  lock: P("M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3"),
  eye: P("M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"),
  send: P("M4 12l16-8-6 16-2.5-6.5L4 12z"),
  layers: P("M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5"),
  ballot: P("M3 13h18M4 13v7h16v-7M8 13V4h8v9M10 8.5l1.5 1.5L14.5 7"),
  at: P("M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-3.5 7.1"),
  users: P("M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18.5 20a6.5 6.5 0 0 0-3-5.5"),
  rocket: P("M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M14 4c3.5 0 6 2.5 6 6l-7.5 7.5-6-6L14 4zM15 9h.01"),
  shield: P("M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"),
  sun: P("M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"),
  moon: P("M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"),
  menu: P("M4 7h16M4 12h16M4 17h16"),
  github: P("M9 19c-4 1.5-4-2-6-2.5M15 21v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"),
  chev: P("M6 9l6 6 6-6"),
  search: P("M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4"),
  arrowDown: P("M12 5v14M6 13l6 6 6-6"),
  check: P("M5 12.5l4.5 4.5L19 7"),
  copy: P("M9 9h11v11H9zM5 15H4V4h11v1"),
  bridge: P("M3 17h18M5 17v-4a7 7 0 0 1 14 0v4M9 17v-3M15 17v-3"),
  link: P("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"),
};

/** A longer explanation folded behind its title: the page keeps one line, the detail is one tap away. */
export function More({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="more" open={open}>
      <summary>{title}</summary>
      <div className="more-body">{children}</div>
    </details>
  );
}

/** The public source repository: VITE_GITHUB_URL once v2's code is public (Cloak v1's repository until then). */
export const GITHUB: string = import.meta.env.VITE_GITHUB_URL ?? "https://github.com/cloakonelysium-beep/Cloak";
export const TELEGRAM = "https://t.me/cloakdesk";
export const X_URL = "https://x.com/cloakonelysium";
export const LINKEDIN = "https://www.linkedin.com/company/oncloak";
export const FOMO = "https://fomo.family/profile/cloakonelysium";
/** The team's inbox: questions, partnerships and private security reports (Bob, Dec 13). */
export const EMAIL = "team@oncloak.xyz";

/** Brand marks for the social links: Telegram's paper plane in its circle, X's logo, and LinkedIn's "in". */
export const SocialIcon = {
  github: ({ size = 18 }: { size?: number }) => (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  ),
  telegram: ({ size = 18 }: { size?: number }) => (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      {/* the plane is cut out of the circle, so it shows whatever is behind it in any theme */}
      <path
        fillRule="evenodd"
        fill="currentColor"
        d="M12 1a11 11 0 1 1 0 22 11 11 0 0 1 0-22zM5.6 11.7c-.7.2-.7.6-.1.8l2.7.9 6.4-4c.3-.2.5-.1.3.1l-5.2 4.7-.2 2.9c.3 0 .4-.1.6-.3l1.4-1.3 2.8 2.1c.5.3.9.1 1-.5l1.9-8.8c.1-.7-.3-1-.8-.8z"
      />
    </svg>
  ),
  x: ({ size = 16 }: { size?: number }) => (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path d="M17.8 3h3.1l-6.8 7.7 8 10.3h-6.2l-4.9-6.3L5.4 21H2.3l7.2-8.3L1.8 3h6.4l4.4 5.8L17.8 3zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5z" fill="currentColor" />
    </svg>
  ),
  /** FOMO's mark: two rounded shapes, cut out so it shows the background in any theme. Traced from FOMO's logo. */
  fomo: ({ size = 18 }: { size?: number }) => (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path fillRule="evenodd" fill="currentColor" d="M7.68 5.15L9.09 5.12L10.41 5.46L11.72 6.29L12.38 7.02L12.69 7.54L14.42 6.15L16.01 5.39L17.26 5.12L19.06 5.19L19.61 5.32L20.51 5.74L21.41 6.43L22.2 7.43L22.69 8.47L22.97 9.65L22.97 11.45L22.69 12.76L22.34 13.73L21.79 14.84L20.89 16.08L19.89 17.08L18.85 17.85L17.95 18.33L16.98 18.68L15.87 18.88L14.77 18.88L14.01 18.75L12.69 18.19L12.03 17.67L11.55 17.19L11.03 16.39L9.72 17.57L8.96 18.05L8.06 18.47L6.4 18.88L4.81 18.81L3.84 18.54L2.59 17.78L1.8 16.91L1.1 15.6L1.07 15.29L5.84 15.29L6.08 15.04L7.81 8.82L7.64 8.64L2.35 8.61L2.97 7.78L3.77 6.98L4.67 6.29L6.12 5.53L6.95 5.25ZM11.83 8.68L17.67 8.64L17.85 8.75L17.78 9.37L16.12 15.04L15.94 15.29L10.62 15.29L10.51 15.18L10.31 14.14L10.31 12.69L10.51 11.52L11 10.13Z" />
    </svg>
  ),
  linkedin: ({ size = 17 }: { size?: number }) => (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      {/* the "in" is cut out of the rounded square, like Telegram's plane */}
      <path
        fillRule="evenodd"
        fill="currentColor"
        d="M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm1.6 7.4V19h3.1V9.4H5.6zM7.15 4.6a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM10.6 9.4V19h3v-4.8c0-1.3.3-2.5 1.9-2.5s1.6 1.5 1.6 2.6V19h3.1v-5.3c0-2.6-.6-4.6-3.6-4.6-1.5 0-2.4.8-2.9 1.6V9.4h-3.1z"
      />
    </svg>
  ),
};

export function ThemeToggle() {
  const { theme, setTheme } = useApp();
  const dark = document.documentElement.dataset.theme === "dark";
  return (
    <button className="icon-btn" title="Toggle theme" onClick={() => setTheme(dark ? "light" : "dark")} aria-label="Toggle theme">
      {dark ? <Icon.sun /> : <Icon.moon />}
      <span hidden>{theme}</span>
    </button>
  );
}

/** Light or dark, as a line in the account menu. */
function ThemeRow() {
  const { setTheme } = useApp();
  const dark = document.documentElement.dataset.theme === "dark";
  return <button onClick={() => setTheme(dark ? "light" : "dark")}>{dark ? <Icon.sun size={15} /> : <Icon.moon size={15} />}{dark ? "Light mode" : "Dark mode"}</button>;
}

export function WalletButton({ up, next }: { up?: boolean; /** in the new design's top bar: shows the Google email, and the theme lives in this menu */ next?: boolean }) {
  const email = useGoogleEmail();
  const { wallet, walletInfo, connect, disconnect, provider, wrongChain, switchNetwork, toast, accountKind, unlock, unlocking } = useApp();
  const [open, setOpen] = useState(false);
  // a passkey account has no public wallet: it shows as the passkey, with a way to add a wallet for public actions
  if (!wallet && accountKind === "passkey")
    return (
      <div className={`wallet-menu ${up ? "up" : ""}`}>
        <button className="btn btn-ghost btn-sm wallet-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="dot" />
          <span className="wallet-label">Passkey account</span>
          <Icon.chev size={13} />
        </button>
        {open && (
          <>
            <div className="menu-scrim" onClick={() => setOpen(false)} />
            <div className="menu wallet-dd" onClick={() => setOpen(false)}>
              <div className="wallet-dd-head"><span className="xs mute">Signed in with a passkey. Quantum-safe, and only you hold it.</span></div>
              <button onClick={() => connect()}><Icon.wallet size={15} />Use a wallet for public actions</button>
              {next && <ThemeRow />}
              <button onClick={disconnect}><Icon.arrowDown size={15} />Sign out</button>
            </div>
          </>
        )}
      </div>
    );
  if (!wallet) return <button className="btn btn-ink btn-sm" disabled={unlocking} onClick={() => void unlock()}>{unlocking ? "Signing in…" : "Sign in"}</button>;
  if (wrongChain) return <button className="btn btn-sm wrong-net" onClick={switchNetwork}>Switch to Elysium</button>;
  const addr = wallet.account.address;
  // a wallet added to a passkey account: the private account is still the passkey's
  const byPasskey = accountKind === "passkey";
  const byEmail = next && walletInfo?.name === "Google" ? email : "";
  return (
    <div className={`wallet-menu ${up ? "up" : ""}`}>
      <button className="btn btn-ghost btn-sm wallet-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        {walletInfo?.icon && !byPasskey ? <img src={walletInfo.icon} alt="" width={18} height={18} /> : <span className="dot" />}
        <span className="wallet-label">{byPasskey ? "Passkey account" : byEmail || <Who address={addr} />}</span>
        <Icon.chev size={13} />
      </button>
      {open && (
        <>
          <div className="menu-scrim" onClick={() => setOpen(false)} />
          <div className="menu wallet-dd" onClick={() => setOpen(false)}>
            <div className="wallet-dd-head"><span className="xs mute">{byPasskey ? `Signed in with a passkey. ${walletInfo?.name ?? "This wallet"} is for public actions.` : `Signed in with ${walletInfo?.name ?? "a wallet"}`}</span>{byEmail && <b className="small">{byEmail}</b>}<span className="small"><Who address={addr} /></span></div>
            <button onClick={() => { navigator.clipboard?.writeText(addr).catch(() => {}); toast("Address copied"); }}><Icon.copy size={15} />Copy address</button>
            {EXPLORER && <a href={`${EXPLORER}/address/${addr}`} target="_blank" rel="noreferrer"><Icon.eye size={15} />View on explorer</a>}
            {provider && <button onClick={() => addElysium(provider).then(() => toast(`${chain.name} added to your wallet`)).catch(() => toast("Your wallet didn't add the network"))}><Icon.plus size={15} />Add {chain.name}</button>}
            {!IS_MAINNET && <a href={FAUCET_URL} target="_blank" rel="noreferrer"><Icon.wallet size={15} />Get testnet HYPE</a>}
            {next && <ThemeRow />}
            <button onClick={disconnect}><Icon.arrowDown size={15} />Sign out</button>
          </div>
        </>
      )}
    </div>
  );
}

export function Announce() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem("cloak.announce") !== "0";
    } catch {
      return true;
    }
  });
  if (!open) return null;
  return (
    <div className="announce">
      <span className="dot live" style={{ marginRight: 10, verticalAlign: 1 }} />
      <b>Live on Elysium.</b> <span style={{ opacity: 0.75 }}>Sealed launches, private balances and batch trading, all on-chain.</span>
      <Link to="/app" className="arrow">Try it</Link>
      <button className="x" aria-label="Dismiss" onClick={() => { setOpen(false); try { localStorage.setItem("cloak.announce", "0"); } catch {} }}>×</button>
    </div>
  );
}

const LINKS = [
  { to: "/app/launches", label: "Launches", match: (p: string) => p.startsWith("/app/launch") },
  { to: "/app/trade", label: "Private trading", match: (p: string) => p.startsWith("/app/trade") },
  { to: "/app/volume", label: "Volume", match: (p: string) => p.startsWith("/app/volume") },
  { to: "/sdk", label: "Developers", match: (p: string) => p.startsWith("/sdk") },
  { to: "/docs", label: "Docs", match: (p: string) => p.startsWith("/docs") },
  { to: "/token", label: "$CLOAK", match: (p: string) => p === "/token", cls: "nav-cloak" },
];

/** Open/close state for a full-screen mobile sheet: Escape closes it and the page behind stops scrolling. */
export function useSheet() {
  const [open, setOpen] = useState(false);
  const { path } = useRoute();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return [open, setOpen] as const;
}

/**
 * The full-screen menu itself. It renders into <body> so a blurred header can't trap it, and starts
 * right under the header it belongs to (which sits lower when the announcement bar is showing).
 */
export function Sheet({ anchor, className = "", children }: { anchor: React.RefObject<HTMLElement>; className?: string; children: ReactNode }) {
  const [top, setTop] = useState(64);
  useLayoutEffect(() => {
    const at = () => anchor.current && setTop(Math.max(0, anchor.current.getBoundingClientRect().bottom));
    at();
    window.addEventListener("resize", at);
    return () => window.removeEventListener("resize", at);
  }, [anchor]);
  return createPortal(<div className={`sheet ${className}`} style={{ top }}>{children}</div>, document.body);
}

export function MenuButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button className="icon-btn burger" onClick={onClick} aria-expanded={open} aria-label={open ? "Close menu" : "Open menu"}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d={open ? "M6 6l12 12M18 6L6 18" : "M4 8h16M4 16h16"} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </button>
  );
}

/** Light / dark / auto, as a segmented control. */
export function ThemeSeg() {
  const { theme, setTheme } = useApp();
  return (
    <div className="seg" role="group" aria-label="Appearance">
      {(["light", "dark", "auto"] as Theme[]).map((t) => (
        <button key={t} className={theme === t ? "on" : ""} onClick={() => setTheme(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
      ))}
    </div>
  );
}

/** Site nav for the landing, docs, SDK and pitch pages. The app has its own sidebar. */
export function Nav() {
  const { path } = useRoute();
  const [open, setOpen] = useSheet();
  const [scrolled, setScrolled] = useState(false);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header ref={bar} className={`nav ${scrolled || open ? "solid" : ""}`}>
      <div className="wrap nav-in">
        <Link to="/" className="brand"><Logo />Cloak</Link>
        <nav className="nav-links" aria-label="Primary">
          {LINKS.map((l) => (
            <Link key={l.to} to={l.to} className={`${l.match(path) ? "on" : ""} ${"cls" in l ? l.cls : ""}`.trim() || undefined}>{l.label}</Link>
          ))}
        </nav>
        <div className="nav-right">
          <span className="hide-m"><ThemeToggle /></span>
          <Link to="/docs" className="btn btn-ink btn-sm hide-m">Read the docs</Link>
          <Link to="/app" className="btn btn-signal btn-sm">Open app ↗</Link>
          <MenuButton open={open} onClick={() => setOpen(!open)} />
        </div>
      </div>
      {open && (
        <Sheet anchor={bar}>
          <nav aria-label="Mobile">
            {LINKS.map((l) => <Link key={l.to} to={l.to} className={`sheet-link ${"cls" in l ? "sheet-cloak" : ""}`}>{"cls" in l ? <span className="nav-cloak">{l.label}</span> : l.label}</Link>)}
            <Link to="/pitch" className="sheet-link">Pitch</Link>
          </nav>
          <div className="sheet-row"><span className="small mute">Appearance</span><ThemeSeg /></div>
          <div className="sheet-cta">
            <Link to="/app" className="btn btn-ink btn-lg">Open app</Link>
            <Link to="/docs" className="btn btn-ghost btn-lg">Read the docs</Link>
          </div>
        </Sheet>
      )}
    </header>
  );
}

export function Footer() {
  const { theme, setTheme } = useApp();
  const T: Theme[] = ["light", "dark", "auto"];
  return (
    <footer className="footer">
      <div className="footer-card">
      <div className="footer-in">
        <div className="footer-grid">
          <div>
            <div className="brand"><Logo inverse />Cloak</div>
            <p className="tag">Private launches and trades on a public chain.</p>
            <div className="row-flex" style={{ gap: 6 }}>
              <a className="icon-btn" href={GITHUB} target="_blank" rel="noreferrer" aria-label="GitHub"><Icon.github /></a>
              <a className="icon-btn" href={X_URL} target="_blank" rel="noreferrer" aria-label="Cloak on X"><SocialIcon.x /></a>
              <a className="icon-btn" href={TELEGRAM} target="_blank" rel="noreferrer" aria-label="Cloak's Telegram channel"><SocialIcon.telegram /></a>
              <a className="icon-btn" href={LINKEDIN} target="_blank" rel="noreferrer" aria-label="Cloak on LinkedIn"><SocialIcon.linkedin /></a>
              <a className="icon-btn" href={FOMO} target="_blank" rel="noreferrer" aria-label="Cloak on FOMO"><SocialIcon.fomo size={20} /></a>
              <a className="icon-btn" href={`mailto:${EMAIL}`} aria-label={`Email ${EMAIL}`}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg></a>
              <Link to="/app" className="btn btn-primary btn-sm">Open app</Link>
            </div>
          </div>
          <div>
            <h4>Product</h4>
            <ul>
              <li><Link to="/app/portfolio">Portfolio</Link></li>
              <li><Link to="/app/trade">Private trade</Link></li>
              <li><Link to="/app/links">Payment links</Link></li>
              <li><Link to="/app/launches">Launches</Link></li>
              <li><Link to="/app/drops">NFT drops</Link></li>
              {shows("otc") && <li><Link to="/app/otc">OTC</Link></li>}
              {shows("governance") && <li><Link to="/app/govern">Governance</Link></li>}
              <li><Link to="/token">$CLOAK</Link></li>
              <li><Link to="/app/volume">Volume</Link></li>
            </ul>
          </div>
          <div>
            <h4>Developers</h4>
            <ul>
              <li><Link to="/sdk">SDK</Link></li>
              <li><Link to="/docs">Docs</Link></li>
              <li><Link to="/docs#contracts">Contracts</Link></li>
              <li><Link to="/agents">Agents</Link></li>
              <li><Link to="/security">Security</Link></li>
              <li><a href={GITHUB} target="_blank" rel="noreferrer">GitHub</a></li>
              <li><a href={TELEGRAM} target="_blank" rel="noreferrer">Telegram</a></li>
              <li><a href={LINKEDIN} target="_blank" rel="noreferrer">LinkedIn</a></li>
              <li><a href={FOMO} target="_blank" rel="noreferrer">FOMO</a></li>
              <li><a href={`mailto:${EMAIL}`}>{EMAIL}</a></li>
            </ul>
          </div>
          <div>
            <h4>Learn</h4>
            <ul>
              <li><Link to="/docs#sealed-launches">Sealed launches</Link></li>
              <li><Link to="/docs#private-trading">Private trading</Link></li>
              <li><Link to="/docs#batch-auctions">Batch auctions</Link></li>
              <li><Link to="/docs#what-stays-private">What stays private</Link></li>
              <li><Link to="/pitch">Pitch</Link></li>
              <li><a href="/roadmap">Roadmap</a></li>
              <li><a href="/brand">Brand kit</a></li>
              <li><a href="/legal">Terms and risks</a></li>
              <li><a href="/legal#privacy">Privacy</a></li>
            </ul>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© 2026 Cloak. Not investment advice. Built by Bob Labs on Elysium.</span>
          <div className="theme-seg">
            {T.map((t) => (
              <button key={t} className={theme === t ? "on" : ""} onClick={() => setTheme(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="footer-art">
        <img src="/hero/crowd.webp" alt="A piazza at dusk full of identical hooded figures; one of them turns back to look at you" width={2000} height={800} loading="lazy" />
      </div>
      </div>
    </footer>
  );
}

export function Section({ id, children, className = "" }: { id?: string; children: ReactNode; className?: string }) {
  return <section id={id} className={`wrap section ${className}`}>{children}</section>;
}

/** "Powered by …": who runs a deposit route (Cloak doesn't), with their logo. */
export function Powered({ by, logo, extra }: { by: string; logo?: string; extra?: string }) {
  return <p className="by" style={{ margin: "14px 0 0" }}>{logo && <img src={logo} alt="" />}Powered by {by}{extra ? ` · ${extra}` : ""}</p>;
}

type SelectOption = { value: string; label: ReactNode; icon?: string; disabled?: boolean };

/**
 * The site's dropdown, in place of the browser's own: the same props as a <select> (value, onChange, and <option>
 * children), so a page swaps one for the other and keeps its handler. An option can carry a logo with `data-icon`.
 * Keyboard: Enter or Space opens, the arrows move, Enter picks, Escape closes.
 */
export function Select({ value, onChange, children, className = "", "aria-label": ariaLabel }: { value: string | number; onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void; children: ReactNode; className?: string; "aria-label"?: string }) {
  const opts: SelectOption[] = [];
  Children.toArray(children).forEach((c) => {
    if (!isValidElement(c)) return;
    const p = c.props as { value?: string | number; children?: ReactNode; disabled?: boolean; "data-icon"?: string };
    opts.push({ value: String(p.value ?? ""), label: p.children, icon: p["data-icon"], disabled: p.disabled });
  });
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [up, setUp] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** Open, upwards when the list wouldn't fit below the field on screen. */
  const show = () => {
    const r = box.current?.getBoundingClientRect();
    const want = Math.min(280, opts.length * 42 + 14);
    setUp(!!r && window.innerHeight - r.bottom < want + 12 && r.top > window.innerHeight - r.bottom);
    setHi(Math.max(0, opts.indexOf(cur)));
    setOpen(true);
  };
  const cur = opts.find((o) => o.value === String(value)) ?? opts[0];
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  const pick = (o: SelectOption) => {
    if (o.disabled) return;
    setOpen(false);
    // pages read only e.target.value, as from a <select>
    if (o.value !== String(value)) onChange({ target: { value: o.value }, currentTarget: { value: o.value } } as unknown as React.ChangeEvent<HTMLSelectElement>);
  };
  const move = (d: number) => {
    let i = hi;
    for (let n = 0; n < opts.length; n++) {
      i = (i + d + opts.length) % opts.length;
      if (!opts[i].disabled) return setHi(i);
    }
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return setOpen(false);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      return move(e.key === "ArrowDown" ? 1 : -1);
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open && opts[hi]) pick(opts[hi]);
      else show();
    }
  };
  return (
    <div className={`sel ${open ? "open" : ""} ${up ? "up" : ""} ${className}`} ref={box}>
      <button type="button" className="input sel-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} onClick={() => (open ? setOpen(false) : show())} onKeyDown={key}>
        {cur?.icon && <img className="sel-icon" src={cur.icon} alt="" />}
        <span className="sel-label">{cur?.label}</span>
        <svg className="sel-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <ul className="sel-menu" role="listbox">
          {opts.map((o, i) => (
            <li key={o.value} role="option" aria-selected={o.value === cur?.value} aria-disabled={o.disabled} className={`${o.value === cur?.value ? "on" : ""} ${i === hi ? "hi" : ""} ${o.disabled ? "off" : ""}`} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>
              {o.icon && <img className="sel-icon" src={o.icon} alt="" />}
              <span className="sel-label">{o.label}</span>
              {o.value === cur?.value && <svg className="sel-tick" width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M2.5 6.5 5 9l4.5-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
