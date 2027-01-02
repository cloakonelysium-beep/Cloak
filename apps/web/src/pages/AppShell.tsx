import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useRoute } from "../router";
import { every } from "../every";
import { useApp } from "../state";
import { FOMO, GITHUB, Icon, LINKEDIN, Logo, MenuButton, Sheet, SocialIcon, TELEGRAM, ThemeSeg, ThemeToggle, WalletButton, X_URL, useSheet, EMAIL } from "../ui";
import { STEPS, guideShown, hideGuide, markDone, useGuide, type Step } from "../guide";
import { navigate } from "../router";
import { CHAIN_ID, IS_MAINNET, KEEPER_URL, SITE, chain } from "../config";
import { SIGN_INS, shows } from "../features";
import { MAINNET, SITES, TESTNET } from "../../api/_net.js";
import { deployments } from "@cloakely/sdk";
import { Bell } from "../bell";
import { ErrorBoundary } from "../boundary";
import { NextFrame } from "../next/Frame";

// kept for this visit too, so the welcome doesn't come back on a browser that blocks storage
let welcomedThisVisit = false;

function Welcome({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <Logo size={34} />
        <div className="eyebrow" style={{ marginTop: 18 }}>Cloak on Elysium</div>
        <h2>Welcome to Cloak</h2>
        <p className="mute small">Fair launches and private trading on Elysium. Start with small amounts while the vault caps are low.</p>
        <div className="qs">
          <div><span className="n">1</span><span>Sign in with {SIGN_INS}. A wallet gets the <b>{chain.name}</b> network added for you.</span></div>
          {IS_MAINNET ? (
            <div><span className="n">2</span><span>Have some HYPE on Elysium, or <a className="link" href="/app/deposit/bridge">bring HYPE or USDC over</a> from another chain or an exchange.</span></div>
          ) : (
            <div><span className="n">2</span><span>Get testnet HYPE from the <a className="link" href="https://elysium.kinetiq.xyz/testnet-faucet" target="_blank" rel="noreferrer">Elysium faucet</a>.</span></div>
          )}
          <div><span className="n">3</span><span><b>Shield</b> HYPE or USDC and trade launch tokens privately, or <b>bid</b> in a sealed launch.</span></div>
        </div>
        <div className="summary" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <Icon.lock size={16} /><span className="xs mute">Your private account comes from how you sign in. Cloak stores nothing on a server, and signing in the same way always restores it.{shows("passkey") && " A passkey account is quantum-safe and only you hold it."}</span>
        </div>
        <div className="row-flex" style={{ marginTop: 6 }}>
          <button className="btn btn-ink" style={{ flex: 1 }} onClick={onClose}>Enter the app</button>
          <Link to="/docs" className="btn btn-ghost" style={{ flex: 1 }}>Read the docs</Link>
        </div>
      </div>
    </div>
  );
}

type Item = { to: string; label: string; I: (p: { size?: number }) => JSX.Element; on: (p: string) => boolean };
const GROUPS: [string, Item[]][] = [
  ["Private", [
    { to: "/app", label: "Portfolio", I: Icon.wallet, on: (p) => p === "/app" || (p.startsWith("/app/portfolio") && p !== "/app/portfolio/prove" && p !== "/app/portfolio/receive") },
    { to: "/app/deposit", label: "Deposit", I: Icon.arrowDown, on: (p) => p.startsWith("/app/deposit") || p === "/app/bridge" || p === "/app/portfolio/receive" },
    { to: "/app/trade", label: "Trade", I: Icon.swap, on: (p) => p.startsWith("/app/trade") },
    { to: "/app/links", label: "Payment links", I: Icon.link, on: (p) => p === "/app/links" || p === "/claim" || p === "/pay" },
    ...(shows("names") ? [{ to: "/app/names", label: "Names", I: Icon.at, on: (p: string) => p === "/app/names" }] : []),
    { to: "/app/portfolio/prove", label: "Prove funds", I: Icon.shield, on: (p) => p === "/app/portfolio/prove" || p === "/proof" },
  ]],
  ["Ecosystem", [
    // creating one starts from the Launches page's own button (Bob, Dec 22: a lighter nav)
    { to: "/app/launches", label: "Launches", I: Icon.launch, on: (p) => p.startsWith("/app/launch") || p === "/app/create" },
    { to: "/app/drops", label: "NFT drops", I: Icon.rocket, on: (p) => p.startsWith("/app/drop") },
    ...(shows("otc") ? [{ to: "/app/otc", label: "OTC", I: Icon.swap, on: (p: string) => p.startsWith("/app/otc") }] : []),
    ...(shows("governance") ? [{ to: "/app/govern", label: "Governance", I: Icon.ballot, on: (p: string) => p.startsWith("/app/govern") }] : []),
  ]],
];
// Private is your money, Ecosystem is everything happening on Cloak (Bob, Dec 22), Learn is reading and building.
// Security, Pitch, Roadmap and the brand kit live in the footer (Bob, Dec 9); Volume sits right after Getting started.
const LEARN: Item[] = [
  { to: "/app/volume", label: "Volume", I: Icon.layers, on: (p) => p.startsWith("/app/volume") },
  { to: "/docs", label: "Docs", I: Icon.book, on: (p) => p === "/docs" },
  { to: "/sdk", label: "SDK", I: Icon.code, on: (p) => p === "/sdk" },
  { to: "/agents", label: "Agents", I: Icon.users, on: (p) => p === "/agents" },
  { to: "/token", label: "$CLOAK", I: Icon.layers, on: (p) => p === "/token" },
];

const GUIDE: Record<Step, { title: string; text: string; go: string }> = {
  walk: { title: "Watch the walkthrough", text: "See how Cloak works before you move any money.", go: "/docs#walkthrough" },
  unlock: { title: "Open your private account", text: `Sign in with ${SIGN_INS}. Free, no transaction.`, go: "/app" },
  shield: { title: "Add money privately", text: "Shield HYPE, USDC or CLOAK. It moves into your private balance and stops showing in your wallet.", go: "/app/portfolio/shield" },
  swap: { title: "Swap privately", text: "Trade launch tokens from your private balance. Your wallet never appears on the trade.", go: "/app/trade" },
  bid: { title: "Bid in a sealed launch", text: "Nobody can see your price or size until bidding closes.", go: "/app/launches" },
};

/** The "Getting started" checklist: four first steps, ticked off as they happen, with a Go button for the next one. */
function GettingStarted({ onClose }: { onClose: () => void }) {
  const { done } = useGuide();
  const { priv, unlock } = useApp();
  const next = STEPS.find((x) => !done.includes(x));
  const go = (x: Step) => {
    onClose();
    if (x === "unlock" && !priv) unlock();
    if (x === "walk") {
      // the section is drawn after the page loads, so the browser takes the person there
      markDone("walk");
      location.href = GUIDE.walk.go;
      return;
    }
    navigate(GUIDE[x].go);
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal guide" onClick={(e) => e.stopPropagation()}>
        <div className="row-flex" style={{ justifyContent: "space-between" }}>
          <span className="xs mute">{done.length} of {STEPS.length} done</span>
          <button className="btn btn-text xs" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        <h2>Getting started</h2>
        <p className="mute small">A few steps to get going. Each one takes a minute.</p>
        <div className="guide-steps">
          {STEPS.map((x, i) => {
            const isDone = done.includes(x);
            const isNext = x === next;
            return (
              <div key={x} className={`guide-step ${isNext ? "next" : ""} ${isDone ? "done" : ""}`}>
                <span className="n">{isDone ? <Icon.check size={14} /> : i + 1}</span>
                <div>
                  <div className="t">{GUIDE[x].title}</div>
                  {isNext && <div className="xs mute">{GUIDE[x].text}</div>}
                </div>
                {isDone ? <span className="xs signal">Done</span> : isNext ? <button className="btn btn-ink btn-sm" onClick={() => go(x)}>Go</button> : <button className="btn btn-text xs" onClick={() => markDone(x)}>Mark done</button>}
              </div>
            );
          })}
        </div>
        <div className="row-flex" style={{ justifyContent: "space-between" }}>
          <button className="btn btn-text xs" onClick={() => { hideGuide(); onClose(); }}>Don't show again</button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

function GuideLink({ onOpen }: { onOpen: () => void }) {
  const { done, hidden } = useGuide();
  if (hidden || done.length >= STEPS.length) return null;
  return <button className="side-link" onClick={onOpen}><Icon.check />Getting started<span className="spacer" /><span className="xs mute">{done.length}/{STEPS.length}</span></button>;
}

function NavItems({ path }: { path: string }) {
  return (
    <>
      {GROUPS.map(([g, xs]) => (
        <div key={g} className="side-group">
          <div className="eyebrow">{g}</div>
          {xs.map((x) => <Link key={x.to} to={x.to} className={`side-link ${x.on(path) ? "on" : ""}`}><x.I />{x.label}</Link>)}
        </div>
      ))}
    </>
  );
}

const NETWORKS = [
  { id: MAINNET, label: "Elysium Mainnet" },
  { id: TESTNET, label: "Elysium Testnet" },
];

/** The network menu: Elysium Mainnet and Elysium Testnet. Each network is its own address (api/_net.js), so picking the
 *  other one opens that site on the same page; its tab, storage and private account stay apart. */
export function Network({ compact }: { compact?: boolean }) {
  const { wrongChain, switchNetwork } = useApp();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const here = NETWORKS.find((n) => n.id === CHAIN_ID) ?? NETWORKS[1];
  const go = (id: number) => {
    setOpen(false);
    if (id === CHAIN_ID || !SITES[id]) return;
    location.href = `${SITES[id]}${location.pathname}${location.search}`;
  };
  return (
    <div className="side-net-wrap" ref={box}>
      {wrongChain && <button className="side-net bad" onClick={switchNetwork}><span className="dot" />Switch wallet to {here.label}</button>}
      <button className="side-net side-net-pick" aria-haspopup="menu" aria-label={`Network, ${here.label}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <img src="/brand/elysium.svg" alt="" width={18} height={18} className="net-logo" />
        <span>{compact ? here.label.replace("Elysium ", "") : here.label}</span>
        <svg className="net-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="net-menu" role="menu">
          {NETWORKS.filter((n) => n.id === CHAIN_ID || (SITES[n.id] && deployments[n.id])).map((n) => (
            <button key={n.id} role="menuitemradio" aria-checked={n.id === CHAIN_ID} className={`net-item ${n.id === CHAIN_ID ? "on" : ""}`} onClick={() => go(n.id)}>
              <img src="/brand/elysium.svg" alt="" width={18} height={18} className="net-logo" />
              <span>{n.label}</span>
              {n.id === CHAIN_ID && <svg className="net-tick" width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 7.5 6 10.5 11 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Status({ keeper }: { keeper: "up" | "down" | "?" }) {
  const { priv } = useApp();
  return (
    <div className="side-status">
      {KEEPER_URL && <span><span className="dot" style={{ background: keeper === "down" ? "var(--danger)" : keeper === "?" ? "var(--mute)" : undefined }} />Keeper {keeper === "up" ? "online" : keeper === "down" ? "offline" : "checking"}</span>}
      <span><Icon.lock size={11} />{priv ? "Unlocked" : "Locked"}</span>
    </div>
  );
}

/**
 * The app frame: a floating sidebar on desktop with no top bar, and on phones a
 * slim bar with the wallet and a full-screen menu.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { path } = useRoute();
  const { error, setError, priv, passkeyEmpty, passkeyLocal, disconnect, unlockPasskey } = useApp();
  const [emptyOk, setEmptyOk] = useState(false);
  const [localOk, setLocalOk] = useState(false);
  const guide = useGuide();
  const [guideOpen, setGuideOpen] = useState(false);
  const [open, setOpen] = useSheet();
  const bar = useRef<HTMLElement>(null);
  const [keeper, setKeeper] = useState<"up" | "down" | "?">("?");
  // someone opening a claim link, a payment request, a proof, or an OTC deal or sale sent to them came for that: no
  // welcome or checklist on top of it
  const arrival = /^\/(claim|pay|proof|security)$|^\/app\/otc\/(deal\/\d+|sale\/0x)/.test(path);
  const [welcome, setWelcome] = useState(() => {
    if (welcomedThisVisit) return false;
    try {
      return localStorage.getItem("cloak.welcomed") !== "1";
    } catch {
      return false;
    }
  });
  // the checklist opens by itself once, after the welcome; later from the sidebar
  useEffect(() => {
    if (!welcome && !guide.shown && !guide.hidden && !arrival) {
      setGuideOpen(true);
      guideShown();
    }
  }, [welcome, arrival]);
  useEffect(() => {
    if (priv) markDone("unlock");
  }, [priv]);
  useEffect(() => {
    if (!KEEPER_URL) return;
    // look again every minute (and when the tab comes back), so a blip doesn't leave it saying offline
    const check = () => fetch(KEEPER_URL!, { cache: "no-store" }).then((r) => setKeeper(r.ok ? "up" : "down")).catch(() => setKeeper("down"));
    check();
    return every(check, 60_000);
  }, []);
  const notices = (
    <>
      {error && (
        <div className="summary" style={{ background: "var(--danger-soft)", marginBottom: 16, display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span className="err" style={{ margin: 0 }}>{error}</span>
          <button className="btn btn-text xs" onClick={() => setError("")}>Dismiss</button>
        </div>
      )}
      {passkeyLocal && !localOk && (
        <div className="summary" style={{ background: "var(--seal-soft)", marginBottom: 16, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <span>This passkey is only on this device. Lose the device and you lose this account.</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setLocalOk(true)}>I understand</button>
        </div>
      )}
      {passkeyEmpty && !emptyOk && (
        <div className="summary" style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span>This passkey opened a new, empty account. Have you used Cloak with another passkey? Sign in with that one instead.</span>
          <span className="row-flex" style={{ gap: 8 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setEmptyOk(true)}>This is right</button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                disconnect();
                void unlockPasskey("signin");
              }}
            >
              Try another passkey
            </button>
          </span>
        </div>
      )}
    </>
  );
  const dialogs = (
    <>
      {guideOpen && !welcome && <GettingStarted onClose={() => setGuideOpen(false)} />}
      {welcome && !arrival && <Welcome onClose={() => { setWelcome(false); welcomedThisVisit = true; try { localStorage.setItem("cloak.welcomed", "1"); } catch {} }} />}
    </>
  );
  if (shows("newApp")) return <NextFrame path={path} keeper={keeper} notices={notices} dialogs={dialogs} openGuide={() => setGuideOpen(true)}>{children}</NextFrame>;
  return (
    <div className="app">
      <aside className="side" aria-label="App">
        <div className="side-top">
          <Link to="/" className="brand"><Logo size={24} />Cloak</Link>
          <div className="row-flex" style={{ gap: 2 }}><Bell /><ThemeToggle /></div>
        </div>
        <Network />
        {/* the brand, network and wallet stay put; only the links scroll on a short screen */}
        <div className="side-scroll">
          <nav className="side-nav" aria-label="Product"><NavItems path={path} /></nav>
          <div className="side-group side-learn">
            <GuideLink onOpen={() => setGuideOpen(true)} />
            {LEARN.map((x) => <Link key={x.to} to={x.to} className={`side-link ${x.on(path) ? "on" : ""} ${x.to === "/token" ? "side-cloak" : ""}`}><x.I />{x.label}</Link>)}
          </div>
        </div>
        <div className="side-foot">
          <Status keeper={keeper} />
          <div className="side-wallet"><WalletButton up /></div>
        </div>
      </aside>

      <header ref={bar} className="mbar">
        <Link to="/" className="brand"><Logo size={22} /><span>Cloak</span></Link>
        <div className="row-flex" style={{ gap: 6 }}>
          <Bell />
          <WalletButton />
          <MenuButton open={open} onClick={() => setOpen(!open)} />
        </div>
        {open && (
          <Sheet anchor={bar} className="app-sheet">
            <Network />
            <nav className="side-nav" aria-label="Product mobile"><NavItems path={path} /></nav>
            <div className="side-group">
              <div className="eyebrow">Learn</div>
              <GuideLink onOpen={() => { setOpen(false); setGuideOpen(true); }} />
              {LEARN.map((x) => <Link key={x.to} to={x.to} className={`side-link ${x.on(path) ? "on" : ""} ${x.to === "/token" ? "side-cloak" : ""}`}><x.I />{x.label}</Link>)}
            </div>
            <div className="sheet-row"><span className="small mute">Appearance</span><ThemeSeg /></div>
            <Status keeper={keeper} />
            <Link to="/" className="small mute" style={{ display: "block", marginTop: 18 }}>Back to {SITE.replace("https://", "")}</Link>
          </Sheet>
        )}
      </header>

      <main className="main">
        {notices}
        <ErrorBoundary at={path}><Suspense fallback={<div className="skel" style={{ height: 240 }} aria-busy="true" />}>{children}</Suspense></ErrorBoundary>
        <AppFooter />
      </main>
      {dialogs}
    </div>
  );
}

/** The footer on every page of the app. */
export function AppFooter() {
  return (
    <footer className="app-foot">
      <span>Cloak on Elysium. Beta. Not investment advice. <a href="/legal#risks">Risks</a></span>
      <span className="row-flex" style={{ gap: 16 }}>
        <Link to="/docs">Docs</Link>
        <a href="/docs#walkthrough">Walkthrough</a>
        <Link to="/security">Security</Link>
        <a href="/roadmap">Roadmap</a>
        <a href="/legal">Terms and risks</a>
        <a href="/legal#privacy">Privacy</a>
        <Link to="/pitch">Pitch</Link>
        <a href={GITHUB} target="_blank" rel="noreferrer">GitHub</a>
        <a href={X_URL} target="_blank" rel="noreferrer">X</a>
        <a href={TELEGRAM} target="_blank" rel="noreferrer" aria-label="Cloak's Telegram channel" className="row-flex" style={{ gap: 6 }}><SocialIcon.telegram size={14} />Telegram</a>
        <a href={LINKEDIN} target="_blank" rel="noreferrer" aria-label="Cloak on LinkedIn" className="row-flex" style={{ gap: 6 }}><SocialIcon.linkedin size={13} />LinkedIn</a>
        <a href={FOMO} target="_blank" rel="noreferrer" aria-label="Cloak on FOMO" className="row-flex" style={{ gap: 6 }}><SocialIcon.fomo size={16} />FOMO</a>
        <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
      </span>
    </footer>
  );
}
