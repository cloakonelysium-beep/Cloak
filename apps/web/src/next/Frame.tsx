import { useEffect, useRef, useState, type ReactNode } from "react";
import { Suspense } from "react";
import { Bell } from "../bell";
import { ErrorBoundary } from "../boundary";
import { shows } from "../features";
import { STEPS, useGuide } from "../guide";
import { Network, Status } from "../pages/AppShell";
import { Link } from "../router";
import { EMAIL, FOMO, GITHUB, Icon, LINKEDIN, Logo, SocialIcon, TELEGRAM, ThemeToggle, WalletButton, X_URL } from "../ui";
import { setPro, usePro } from "./mode";
import { useUnclaimed } from "./links";

type Item = { to: string; label: string; I: (p: { size?: number }) => JSX.Element; on: (p: string) => boolean };
const starts = (...xs: string[]) => (p: string) => xs.some((x) => p.startsWith(x));

/** What people come to Cloak for besides their own money: a tab of its own, never buried under More (Bob, Jan 2). */
const ECO: (Item & { text: string })[] = [
  { to: "/app/launches", label: "Launches", text: "Sealed bids, one price for everyone", I: Icon.launch, on: starts("/app/launch", "/app/create") },
  { to: "/app/drops", label: "NFT drops", text: "Sealed mints with no gas war", I: Icon.rocket, on: starts("/app/drop") },
  ...(shows("otc") ? [{ to: "/app/otc", label: "OTC", text: "Sell a block without moving the chart", I: Icon.swap, on: starts("/app/otc") }] : []),
  ...(shows("governance") ? [{ to: "/app/govern", label: "Governance", text: "Vote privately with $CLOAK", I: Icon.ballot, on: starts("/app/govern") }] : []),
];
/** The rest, one tap away under More, each on its own page as before. */
const MORE: [string, Item[]][] = [
  ["Private", [
    { to: "/app/transactions?view=links", label: "Payment links", I: Icon.link, on: () => false },
    { to: "/app/portfolio/prove", label: "Prove funds", I: Icon.shield, on: starts("/app/portfolio/prove", "/proof") },
    ...(shows("names") ? [{ to: "/app/names", label: "Names", I: Icon.at, on: starts("/app/names") }] : []),
  ]],
  ["Learn", [
    { to: "/app/volume", label: "Volume", I: Icon.layers, on: starts("/app/volume") },
    { to: "/docs", label: "Docs", I: Icon.book, on: starts("/docs") },
    { to: "/sdk", label: "SDK", I: Icon.code, on: starts("/sdk") },
    { to: "/agents", label: "Agents", I: Icon.users, on: starts("/agents") },
    { to: "/token", label: "$CLOAK", I: ({ size = 18 }) => <Logo size={size} />, on: starts("/token") },
  ]],
];
const MORE_ITEMS = MORE.flatMap(([, xs]) => xs);

const P = (d: string) => () => <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const HomeIcon = P("M4 11l8-7 8 7v9h-5.500v-6h-5v6H4z");
const SwapIcon = P("M7 8h12l-3-3M17 16H5l3 3");
const ListIcon = P("M8 6.500h12M8 12h12M8 17.500h12M4 6.500h.01M4 12h.01M4 17.500h.01");
const EcoIcon = P("M12 3.500l7.500 4.250v8.500L12 20.500l-7.500-4.250v-8.500zM12 12l7.500-4.250M12 12v8.500M12 12L4.500 7.750");
const MoreIcon = P("M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z");

const NAV = [
  { to: "/app", label: "Home", I: HomeIcon, on: (p: string) => p === "/app" || p.startsWith("/app/deposit") || p === "/app/bridge" || p === "/app/links" || (p.startsWith("/app/portfolio") && p !== "/app/portfolio/prove") },
  { to: "/app/trade", label: "Swap", I: SwapIcon, on: starts("/app/trade") },
  { to: "/app/transactions", label: "Transactions", I: ListIcon, on: starts("/app/transactions") },
];

export function ModeSeg() {
  const pro = usePro();
  return (
    <div className="nx-seg" role="group" aria-label="Simple or Pro">
      <button className={pro ? "" : "on"} aria-pressed={!pro} onClick={() => setPro(false)}>Simple</button>
      <button className={pro ? "on" : ""} aria-pressed={pro} onClick={() => setPro(true)}>Pro</button>
    </div>
  );
}

/** How much of Getting started is done. Gone once it's all done, or hidden by the person. */
function Ring({ onOpen }: { onOpen: () => void }) {
  const { done, hidden } = useGuide();
  const n = STEPS.filter((x) => done.includes(x)).length;
  if (hidden || n >= STEPS.length) return null;
  return (
    <button className="nx-ring" onClick={onOpen} title="Getting started" aria-label={`Getting started, ${n} of ${STEPS.length} done`}>
      <svg viewBox="0 0 40 40" width={38} height={38} fill="none" strokeWidth={3} strokeLinecap="round" aria-hidden>
        <circle cx={20} cy={20} r={17} stroke="var(--line)" />
        {n > 0 && <circle cx={20} cy={20} r={17} stroke="var(--signal)" strokeDasharray={`${(106.8 * n) / STEPS.length} 107`} />}
      </svg>
      <span>{n}/{STEPS.length}</span>
    </button>
  );
}

function Groups({ path }: { path: string }) {
  return (
    <>
      {MORE.map(([g, xs]) => (
        <div key={g} className="nx-group">
          <h2>{g}</h2>
          {xs.map((x) => <Link key={x.to} to={x.to} className={x.on(path) ? "on" : ""}><x.I size={18} />{x.label}</Link>)}
        </div>
      ))}
    </>
  );
}

function Menu({ path, label, on, children }: { path: string; label: string; on: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} className="nx-more">
      <button className={on ? "on" : ""} aria-expanded={open} onClick={() => setOpen(!open)}>{label}<Icon.chev size={14} /></button>
      {open && (
        <div className="nx-pop" onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

function EcoList({ path }: { path: string }) {
  return <div className="nx-eco">{ECO.map((x) => <Link key={x.to} to={x.to} className={x.on(path) ? "on" : ""}><span className="nx-dot"><x.I size={20} /></span><span><b>{x.label}</b><i>{x.text}</i></span></Link>)}</div>;
}
/** The Ecosystem tab on a phone. */
export function EcoPage() {
  useEffect(() => { document.title = "Cloak · Ecosystem"; }, []);
  return (
    <div className="nx-col">
      <div className="nx-head"><h1>Ecosystem</h1></div>
      <EcoList path="" />
    </div>
  );
}

/** More on a phone: a page of its own, small enough to see at once. */
export function MorePage() {
  useEffect(() => { document.title = "Cloak · More"; }, []);
  return (
    <div className="nx-col">
      <div className="nx-head"><h1>More</h1><ModeSeg /></div>
      <div className="nx-tiles"><Groups path="" /></div>
    </div>
  );
}

const FOOT: [string, [string, string][]][] = [
  ["Learn", [["/docs", "Docs"], ["/docs#walkthrough", "Walkthrough"], ["/pitch", "Pitch"]]],
  ["Project", [["/security", "Security"], ["/roadmap", "Roadmap"]]],
  ["Legal", [["/legal", "Terms and risks"], ["/legal#privacy", "Privacy"]]],
];
const SOCIAL: [string, string, JSX.Element][] = [
  [GITHUB, "GitHub", <SocialIcon.github size={17} />],
  [X_URL, "X", <SocialIcon.x size={15} />],
  [TELEGRAM, "Telegram", <SocialIcon.telegram size={17} />],
  [LINKEDIN, "LinkedIn", <SocialIcon.linkedin size={16} />],
  [FOMO, "FOMO", <SocialIcon.fomo size={19} />],
];
/** The app's footer (AppFooter's links, every one): a line on desktop, three short columns on a phone. */
function NextFooter() {
  // pages of their own outside the app, and a section of the docs, load as the browser does it
  const plain = (to: string) => to.includes("#") || to === "/roadmap" || to === "/legal";
  return (
    <footer className="nx-foot">
      <nav aria-label="Footer">
        {FOOT.map(([g, xs]) => (
          <div key={g}>
            <h2>{g}</h2>
            {xs.map(([to, t]) => (plain(to) ? <a key={to} href={to}>{t}</a> : <Link key={to} to={to}>{t}</Link>))}
          </div>
        ))}
      </nav>
      <div className="nx-social">{SOCIAL.map(([to, t, icon]) => <a key={t} href={to} target="_blank" rel="noreferrer" aria-label={`Cloak on ${t}`} title={t}>{icon}</a>)}</div>
      <p>Cloak on Elysium. Beta. Not investment advice. <a href="/legal#risks">Risks</a></p>
      <a className="nx-mail" href={`mailto:${EMAIL}`}>{EMAIL}</a>
    </footer>
  );
}

/** The new design's frame: a top bar on desktop, a slim bar and five tabs on a phone, and the footer on every page. */
export function NextFrame({ path, keeper, notices, dialogs, openGuide, children }: { path: string; keeper: "up" | "down" | "?"; notices: ReactNode; dialogs: ReactNode; openGuide: () => void; children: ReactNode }) {
  const unclaimed = useUnclaimed(path);
  // the design's colors reach the sheets and windows that open outside this frame too
  useEffect(() => {
    document.documentElement.dataset.ui = "next";
    return () => void delete document.documentElement.dataset.ui;
  }, []);
  const badge = (to: string) => to === "/app/transactions" && unclaimed > 0 && <span className="nx-badge" title={`${unclaimed} not claimed yet`}>{unclaimed}</span>;
  const eco = path === "/app/ecosystem" || ECO.some((x) => x.on(path));
  const more = path === "/app/more" || MORE_ITEMS.some((x) => x.on(path));
  const at = (x: (typeof NAV)[number]) => ({ to: x.to, className: x.on(path) ? "on" : "", "aria-current": x.on(path) ? ("page" as const) : undefined });
  const top = (x: (typeof NAV)[number]) => <Link key={x.to} {...at(x)}>{x.label}{badge(x.to)}</Link>;
  const tab = (x: (typeof NAV)[number]) => <Link key={x.to} {...at(x)}><x.I />{x.label}{badge(x.to)}</Link>;
  return (
    <div className="nx">
      <header className="nx-bar">
        <div className="nx-left">
          <Link to="/" className="brand" aria-label="Cloak"><Logo size={24} /><span>cloak</span></Link>
          <ModeSeg />
        </div>
        <nav className="nx-nav" aria-label="Main menu">
          {NAV.slice(0, 2).map(top)}
          <Menu path={path} label="Ecosystem" on={eco}><EcoList path={path} /></Menu>
          {NAV.slice(2).map(top)}
          <Menu path={path} label="More" on={more}>
            <div className="nx-groups"><Groups path={path} /></div>
            <div className="nx-state"><Status keeper={keeper} /><ThemeToggle /></div>
          </Menu>
        </nav>
        <div className="nx-right">
          <Network compact />
          <Ring onOpen={openGuide} />
          <Bell />
          <WalletButton next />
        </div>
      </header>
      <main className="main nx-main">
        {notices}
        <ErrorBoundary at={path}><Suspense fallback={<div className="nx-col"><div className="skel" style={{ height: 240, borderRadius: 28 }} aria-busy="true" /></div>}>{children}</Suspense></ErrorBoundary>
        {path === "/app/more" && <div className="nx-col nx-state"><Status keeper={keeper} /><ThemeToggle /></div>}
        <NextFooter />
      </main>
      <nav className="nx-tabs" aria-label="Main menu, phone">
        {NAV.slice(0, 2).map(tab)}
        <Link to="/app/ecosystem" className={eco ? "on" : ""} aria-current={eco ? "page" : undefined}><EcoIcon />Ecosystem</Link>
        {NAV.slice(2).map(tab)}
        <Link to="/app/more" className={more ? "on" : ""} aria-current={more ? "page" : undefined}><MoreIcon />More</Link>
      </nav>
      {dialogs}
    </div>
  );
}
