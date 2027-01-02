import { Suspense, lazy, useEffect } from "react";
import type { Address } from "viem";
import { Analytics } from "@vercel/analytics/react";
import { IS_MAINNET } from "./config";
import { AppShell } from "./pages/AppShell";
import { Landing } from "./pages/Landing";
import { navigate, useRoute } from "./router";
import { AppProvider } from "./state";
import { Nav } from "./ui";
import { shows } from "./features";

// every page but the landing loads on first visit, so the first download is only what that page needs
const Create = lazy(() => import("./pages/Create").then((m) => ({ default: m.Create })));
const Docs = lazy(() => import("./pages/Docs").then((m) => ({ default: m.Docs })));
const Agents = lazy(() => import("./pages/Agents").then((m) => ({ default: m.Agents })));
const Pitch = lazy(() => import("./pages/Pitch").then((m) => ({ default: m.Pitch })));
const Claim = lazy(() => import("./pages/Claim").then((m) => ({ default: m.Claim })));
const Links = lazy(() => import("./pages/Links").then((m) => ({ default: m.Links })));
const Names = lazy(() => import("./pages/Names").then((m) => ({ default: m.Names })));
const Drop = lazy(() => import("./pages/Drop").then((m) => ({ default: m.Drop })));
const Drops = lazy(() => import("./pages/Drops").then((m) => ({ default: m.Drops })));
const GovernNew = lazy(() => import("./pages/Govern").then((m) => ({ default: m.GovernNew })));
const GovernProposal = lazy(() => import("./pages/Govern").then((m) => ({ default: m.GovernProposal })));
const Otc = lazy(() => import("./pages/Otc").then((m) => ({ default: m.Otc })));
const OtcSale = lazy(() => import("./pages/Otc").then((m) => ({ default: m.OtcSale })));
const OtcDeal = lazy(() => import("./pages/Otc").then((m) => ({ default: m.OtcDeal })));
const OtcSell = lazy(() => import("./pages/Otc").then((m) => ({ default: m.OtcSell })));
const OtcDealNew = lazy(() => import("./pages/Otc").then((m) => ({ default: m.OtcDealNew })));
const OtcWant = lazy(() => import("./pages/Otc").then((m) => ({ default: m.OtcWant })));
const DropCreate = lazy(() => import("./pages/DropCreate").then((m) => ({ default: m.DropCreate })));
const Pay = lazy(() => import("./pages/Pay").then((m) => ({ default: m.Pay })));
const Launch = lazy(() => import("./pages/Launch").then((m) => ({ default: m.Launch })));
const Launches = lazy(() => import("./pages/Launches").then((m) => ({ default: m.Launches })));
const Portfolio = lazy(() => import("./pages/Portfolio").then((m) => ({ default: m.Portfolio })));
const PortfolioAction = lazy(() => import("./pages/Portfolio").then((m) => ({ default: m.PortfolioAction })));
const Receive = lazy(() => import("./pages/Receive").then((m) => ({ default: m.Receive })));
const ProveFunds = lazy(() => import("./pages/Funds").then((m) => ({ default: m.ProveFunds })));
const ProofPage = lazy(() => import("./pages/Funds").then((m) => ({ default: m.ProofPage })));
const Sdk = lazy(() => import("./pages/Sdk").then((m) => ({ default: m.Sdk })));
const Trade = lazy(() => import("./pages/Trade").then((m) => ({ default: m.Trade })));
const Volume = lazy(() => import("./pages/Volume").then((m) => ({ default: m.Volume })));
const Token = lazy(() => import("./pages/token/Token").then((m) => ({ default: m.Token })));
const Security = lazy(() => import("./pages/security/Security").then((m) => ({ default: m.Security })));
const Govern = lazy(() => import("./pages/Govern").then((m) => ({ default: m.Govern })));

// the new design's pages (src/next): the same actions behind a simpler look. Every other page is shared by both designs
const NEXT = shows("newApp");
const nextPage = (pick: (m: typeof import("./next/pages")) => () => JSX.Element) => lazy(() => import("./next/pages").then((m) => ({ default: pick(m) })));
const NEXT_PAGES: Record<string, ReturnType<typeof nextPage>> = {
  "/app": nextPage((m) => m.Home),
  "/app/portfolio": nextPage((m) => m.Home),
  "/app/deposit": nextPage((m) => m.Deposit),
  "/app/deposit/private": nextPage((m) => m.PrivateAddress),
  "/app/deposit/request": nextPage((m) => m.Request),
  "/app/portfolio/shield": nextPage((m) => m.Shield),
  "/app/portfolio/send": nextPage((m) => m.SendPrivate),
  "/app/portfolio/withdraw": nextPage((m) => m.SendWallet),
  "/app/links": nextPage((m) => m.SendLink),
  "/app/transactions": nextPage((m) => m.Transactions),
  "/app/ecosystem": nextPage((m) => m.EcoPage),
  "/app/more": nextPage((m) => m.MorePage),
};

function Routes() {
  const { path, query } = useRoute();
  // old links: /?a=0x… → the launch page
  useEffect(() => {
    const a = query.get("a");
    if (path === "/" && a && /^0x[0-9a-fA-F]{40}$/.test(a)) navigate(`/app/launch/${a}`);
  }, [path]);

  if (path === "/") return <Landing />;
  if (path === "/docs") return <AppShell><Docs /></AppShell>;
  if (path === "/sdk") return <AppShell><Sdk /></AppShell>;
  // GLOAK is hidden (Dec 3): it never launched. Old links go home.
  if (path === "/gloak") {
    location.replace("/");
    return null;
  }
  if (path === "/proof") return <AppShell><ProofPage /></AppShell>;
  if (path === "/agents") return <AppShell><Agents /></AppShell>;
  if (path === "/pitch") return <Pitch />;
  if (path === "/token") return <Token />;
  if (path === "/security") return <Security />;
  // the old demo page: the walkthrough now opens the Docs (vercel.json redirects it too)
  if (path === "/demo") {
    location.replace("/docs#walkthrough");
    return null;
  }
  if (path === "/claim") return <AppShell><Claim /></AppShell>;
  if (path === "/pay") return <AppShell><Pay /></AppShell>;
  const Next = NEXT ? NEXT_PAGES[path] : undefined;
  // pages both designs share that read best in the new one's narrow column
  const narrow = NEXT && /^\/app\/(deposit\/(receive|bridge|card)|portfolio\/(receive|prove)|bridge)$/.test(path);
  if (Next) return <AppShell><Next /></AppShell>;
  if (path.startsWith("/app")) {
    const m = path.match(/^\/app\/launch\/(0x[0-9a-fA-F]{40})$/);
    const dm = path.match(/^\/app\/drop\/(0x[0-9a-fA-F]{40})$/);
    const om = path.match(/^\/app\/otc\/sale\/(0x[0-9a-fA-F]{40})$/);
    const od = path.match(/^\/app\/otc\/deal\/(\d{1,12})$/);
    const gp = path.match(/^\/app\/govern\/(\d{1,9})$/);
    const act = path.match(/^\/app\/portfolio\/(shield|send|withdraw)$/);
    const page = m ? <Launch key={m[1]} auction={m[1] as Address} />
      : dm ? <Drop key={dm[1]} drop={dm[1] as Address} />
      : om ? <OtcSale key={om[1]} sale={om[1] as Address} />
      : od ? <OtcDeal key={od[1]} id={BigInt(od[1])} />
      : path === "/app/otc" ? <Otc />
      : path === "/app/otc/sell" ? <OtcSell />
      : path === "/app/otc/deal/new" ? <OtcDealNew />
      : path === "/app/otc/want" ? <OtcWant />
      : path === "/app/govern/new" ? <GovernNew />
      : gp ? <GovernProposal key={gp[1]} id={BigInt(gp[1])} />
      : path === "/app/drops" ? <Drops />
      : path === "/app/drops/create" ? <DropCreate />
      : path === "/app/deposit" ? <Receive view="menu" />
      : path === "/app/deposit/receive" || path === "/app/portfolio/receive" ? <Receive key="receive" view="receive" />
      : path === "/app/deposit/bridge" || path === "/app/bridge" ? <Receive key="bridge" view="bridge" />
      : path === "/app/deposit/card" ? <Receive key="card" view="card" />
      : path === "/app/portfolio/prove" ? <ProveFunds />
      : act ? <PortfolioAction key={act[1]} kind={act[1] as "shield" | "send" | "withdraw"} />
      : path === "/app/trade" ? <Trade />
      : path === "/app/launches" ? <Launches />
      : path === "/app/create" ? <Create />
      : path === "/app/volume" ? <Volume />
      : path === "/app/govern" ? <Govern />
      : path === "/app/links" ? <Links />
      : path === "/app/names" ? <Names />
      : path === "/app" || path === "/app/portfolio" ? <Portfolio />
      : <div className="nf"><b>404</b><h3>Nothing is hidden here</h3><p className="mute">This page doesn't exist. The link may be old or mistyped.</p><div className="row"><a className="btn btn-ink" href="/app">Go to your portfolio</a></div></div>;
    return <AppShell>{narrow ? <div className="nx-col nx-way-page">{page}</div> : page}</AppShell>;
  }
  return (
    <>
      <Nav />
      <div className="wrap section"><div className="nf"><b>404</b><h3>Nothing is hidden here</h3><p className="mute">This page doesn't exist. The link may be old or mistyped.</p><div className="row"><a className="btn btn-ink" href="/app">Open the app</a><a className="btn btn-ghost" href="/">Back home</a></div></div></div>
    </>
  );
}

export function App() {
  return (
    <AppProvider>
      <Suspense fallback={<div className="boot late" aria-busy="true" />}>
        <Routes />
      </Suspense>
      {/* Vercel Web Analytics (cookieless). Payment links keep their secret after "#" and payment requests theirs after "?",
          so only the page's path is ever sent: never the query or the fragment. */}
      {/* page views on mainnet only: the testnet project has no Web Analytics, and its script would 404 */}
      {IS_MAINNET && <Analytics beforeSend={(e) => { const u = new URL(e.url); return { ...e, url: u.origin + u.pathname }; }} />}
    </AppProvider>
  );
}
