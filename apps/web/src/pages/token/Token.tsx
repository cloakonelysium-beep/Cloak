import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { CLOAK_TOKEN, CHAIN_ID, addrLink, txLink, type CloakTokenConfig } from "../../config";
import { shows } from "../../features";
import { useApp } from "../../state";
import { Footer, Icon } from "../../ui";
import { publicClient } from "../../wallet";
import { BURNER_ABI, DEAD, readToken, type TokenData } from "./chain";
import { startCoin } from "./coin";
import { startFlames } from "./flames";
import "./token.css";

/**
 * /token: the $CLOAK page (Bob's design, Dec 3). Its own dark stage, no side bar: a back button and section links on
 * top, the 3D coin following the scroll, live numbers from the chain, and the burn. Everything is read from the network
 * this site serves (CLOAK_TOKEN in config), so testnet.oncloak.xyz shows test $CLOAK.
 */

const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const whole = (wei: bigint) => Number(wei / 10n ** 14n) / 1e4;
const compact = (n: number) => (n === 0 ? "0" : n >= 1e9 ? `${fmt(n / 1e9, 3)}B` : n >= 1e6 ? `${fmt(n / 1e6, 1)}M` : n >= 1e3 ? `${fmt(n / 1e3, 1)}K` : fmt(n, n < 10 ? 2 : 0));
const pct = (x: number) => (x === 0 ? "0%" : `${x < 0.1 ? x.toFixed(2) : fmt(x, 1)}%`);
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** A price with many leading zeros, written 0.0₆211 (six zeros, then the digits). */
function Price({ v }: { v: number }) {
  if (!v) return <>…</>;
  if (v >= 0.001) return <>{fmt(v, 4)}</>;
  const zeros = Math.floor(-Math.log10(v)) - 1;
  const digits = Math.round(v * 10 ** (zeros + 4)).toString().slice(0, 3);
  return <span title={`${v.toFixed(zeros + 4)} HYPE`}>0.0<sub>{zeros}</sub>{digits}</span>;
}

/** The GLOAK rings: 72 ticks, the site's own algorithm, ticking in when first seen. */
function Ring({ bps, color, parts, children }: { bps?: number; color?: string; parts?: [number, string][]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lit, setLit] = useState(reduce);
  useEffect(() => {
    if (lit || !ref.current) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setLit(true), { threshold: 0.4 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [lit]);
  const n = 72;
  const total = parts ? parts.reduce((a, [v]) => a + v, 0) : 0;
  const colorAt = (i: number) => {
    if (!parts) return i < Math.round(((bps ?? 0) / 10_000) * n) ? color! : "var(--tk-off)";
    if (total === 0) return "var(--tk-off)";
    let acc = 0;
    const at = ((i * 2 + 1) * total) / (2 * n);
    for (const [v, c] of parts) { acc += v; if (at < acc) return c; }
    return parts[parts.length - 1][1];
  };
  return (
    <div className="tk-ring" ref={ref}>
      <svg viewBox="0 0 150 150" width={150} height={150} aria-hidden>
        {Array.from({ length: n }, (_, i) => {
          const a = (i / n) * 2 * Math.PI - Math.PI / 2, c = colorAt(i), r2 = c === "var(--tk-off)" ? 66 : 70;
          return <line key={i} x1={75 + 56 * Math.cos(a)} y1={75 + 56 * Math.sin(a)} x2={75 + r2 * Math.cos(a)} y2={75 + r2 * Math.sin(a)} stroke={c} strokeWidth="2.4" strokeLinecap="round" style={{ opacity: lit ? 1 : 0, transitionDelay: `${i * 12}ms` }} />;
        })}
      </svg>
      <div className="tk-ring-label">{children}</div>
    </div>
  );
}

/** Words that rise in, one after another, when the element comes into view. */
function Words({ text, as: As = "span", className }: { text: string; as?: "h1" | "h2" | "p" | "span"; className?: string }) {
  return <As className={`tk-words ${className ?? ""}`} aria-label={text}>{text.split(" ").map((w, i) => <span key={i} className="tk-w" style={{ ["--i" as string]: i }} aria-hidden>{w}{" "}</span>)}</As>;
}

/** A number that counts up to its value when it first shows. */
function Count({ to, d = 0, format }: { to: number; d?: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [v, setV] = useState(reduce ? to : 0);
  const from = useRef(0);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let raf = 0;
    const run = () => {
      const a = from.current, t0 = performance.now();
      const f = (now: number) => { const k = reduce ? 1 : ease(clamp((now - t0) / 1600)); setV(a + (to - a) * k); if (k < 1) raf = requestAnimationFrame(f); else from.current = to; };
      raf = requestAnimationFrame(f);
    };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { run(); io.disconnect(); } }, { threshold: 0.3 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to]);
  return <span ref={ref}>{format ? format(v) : fmt(v, d)}</span>;
}

function CopyBtn({ value, label }: { value: string; label: string }) {
  const { toast } = useApp();
  return (
    <button type="button" className="tk-ib" aria-label={label} onClick={() => { navigator.clipboard?.writeText(value).then(() => toast("Address copied"), () => toast(value)); }}>
      <Icon.copy size={15} />
    </button>
  );
}

const Out = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>;
const Arrow = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const Flame = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.6 2.2-4.8.2 1.8 1 2.8 2.3 3.3C11 9 11.2 5.8 12 3z" /></svg>;

const SECTIONS: [string, string][] = [["top", "Overview"], ["thesis", "Thesis"], ["numbers", "Numbers"], ["token", "Token"], ["holders", "Holders"], ["burn", "Burn"], ["utility", "Utility"], ["contracts", "Contracts"]];

export function Token() {
  const cfg = CLOAK_TOKEN;
  const root = useRef<HTMLDivElement>(null);
  const coinCanvas = useRef<HTMLCanvasElement>(null);
  const flameCanvas = useRef<HTMLCanvasElement>(null);
  const fx = useRef<{ burst: () => void; flare: (v: number) => void }>({ burst: () => {}, flare: () => {} });
  const [data, setData] = useState<TokenData | null>(null);
  const [failed, setFailed] = useState(false);
  const [solid, setSolid] = useState(false);
  const [on, setOn] = useState("top");

  // the page's own dark ground, also behind overscroll
  useLayoutEffect(() => {
    const html = document.documentElement, prev = html.style.background;
    html.style.background = "#070b0d";
    document.title = "$CLOAK · Cloak";
    return () => { html.style.background = prev; };
  }, []);

  const load = async () => {
    if (!cfg) return;
    try {
      setData(await readToken(cfg, [cfg.treasury, cfg.burner, ...(cfg.buyback ? [cfg.buyback] : []), ...(cfg.governor ? [cfg.governor] : [])]));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => { load(); const id = setInterval(load, 60_000); return () => clearInterval(id); }, []);

  // the coin and the flames
  useEffect(() => {
    if (!coinCanvas.current || !flameCanvas.current || !root.current) return;
    let coin: ReturnType<typeof startCoin> | null = null;
    try { coin = startCoin(coinCanvas.current, root.current); } catch { coinCanvas.current.style.display = "none"; }
    const flames = startFlames(flameCanvas.current);
    fx.current = { burst: () => coin?.burst(), flare: flames.flare };
    return () => { coin?.stop(); flames.stop(); };
  }, []);

  // reveals, the bar, the section links and the thesis
  useEffect(() => {
    const el = root.current; if (!el) return;
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.15, rootMargin: "0px 0px -8% 0px" });
    const watch = () => el.querySelectorAll(".tk-words:not(.in), .tk-fade:not(.in)").forEach((x) => io.observe(x));
    watch();
    const mo = new MutationObserver(watch); mo.observe(el, { childList: true, subtree: true });
    setTimeout(() => el.querySelectorAll(".tk-hero .tk-words, .tk-hero .tk-fade").forEach((x) => x.classList.add("in")), 120);
    const onScroll = () => {
      setSolid(scrollY > 30);
      let cur = "top";
      for (const [id] of SECTIONS) { const s = document.getElementById(id); if (s && s.getBoundingClientRect().top < innerHeight * 0.4) cur = id; }
      setOn(cur);
    };
    addEventListener("scroll", onScroll, { passive: true }); onScroll();
    // the thesis fills in word by word with the scroll, eased
    let shown = 0, raf = 0;
    const thesis = el.querySelector<HTMLElement>("#thesis"), words = [...el.querySelectorAll<HTMLElement>(".tk-scrub span")];
    const scrub = () => {
      raf = requestAnimationFrame(scrub);
      if (!thesis) return;
      const r = thesis.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) return;
      const want = reduce ? words.length : clamp((innerHeight * 0.8 - r.top) / (innerHeight * 0.7)) * words.length;
      shown += (want - shown) * 0.12;
      words.forEach((s, i) => { s.style.opacity = (0.16 + 0.84 * clamp(shown - i)).toFixed(3); });
    };
    raf = requestAnimationFrame(scrub);
    return () => { io.disconnect(); mo.disconnect(); removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, []);

  // the links bar keeps the current section in view on a phone
  const links = useRef<HTMLElement>(null);
  useEffect(() => {
    const a = links.current?.querySelector<HTMLElement>(`a[href="#${on}"]`);
    if (a && innerWidth < 900) links.current!.scrollTo({ left: a.offsetLeft - 40, behavior: "smooth" });
  }, [on]);

  if (!cfg) return <div className="tk"><div className="tk-wrap tk-empty">$CLOAK isn't on this network.</div></div>;

  const supply = data ? whole(data.supply) : 0;
  const live = data ? whole(data.supply - data.atDead) : 0;
  const burnedAll = data ? whole(data.burned + data.atDead) : 0;
  const parts: [number, string][] = data ? [
    [whole(data.inPool), "var(--tk-pool)"], [whole(data.inVault), "var(--tk-private)"], [whole(data.inCloak), "var(--tk-cloak)"],
    [Math.max(0, live - whole(data.inPool) - whole(data.inVault) - whole(data.inCloak)), "var(--tk-public)"],
  ] : [[1, "var(--tk-off)"]];
  const share = (x: number) => (live > 0 ? (x / live) * 100 : 0);

  return (
    <div className="tk" ref={root}>
      <div className="tk-aura" aria-hidden><span className="tk-flute" /><i /></div>
      <canvas className="tk-coin" ref={coinCanvas} aria-hidden />

      <header className={`tk-bar ${solid ? "solid" : ""}`}>
        <div className="tk-bar-in">
          <a className="tk-back" href="/" onClick={(e) => { if (history.length > 1 && document.referrer.startsWith(location.origin)) { e.preventDefault(); history.back(); } }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>Back
          </a>
          <nav className="tk-links" ref={links} aria-label="Sections">
            {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className={on === id ? "on" : ""} onClick={(e) => { e.preventDefault(); id === "top" ? scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }) : document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth" }); }}>{label}</a>)}
          </nav>
        </div>
      </header>

      <main id="top">
        <section className="tk-hero">
          <p className="tk-line tk-fade tk-over" style={{ ["--d" as string]: "150ms" }}>Powering private, decentralized governance across the Cloak ecosystem</p>
          <Words as="h1" text="$CLOAK" className="tk-h1" />
          <div className="tk-anchor tk-hero-coin" data-coin='{"spin":-20,"tilt":-28}' />
          <div className="tk-acts tk-over">
            <div className="tk-row tk-fade" style={{ ["--d" as string]: "900ms" }}>
              <a className="tk-btn tk-btn-primary" href={`/app/trade?token=${cfg.token}`}>Buy privately</a>
              {cfg.buyUrl && <a className="tk-btn tk-btn-ghost" href={cfg.buyUrl} target="_blank" rel="noreferrer">Buy</a>}
            </div>
            <div className="tk-ca tk-fade" style={{ ["--d" as string]: "1100ms" }}><span>{cfg.token}</span><CopyBtn value={cfg.token} label="Copy the contract address" /></div>
          </div>
        </section>

        <section className="tk-blk tk-over" id="thesis"><div className="tk-wrap">
          <div className="tk-thesis">
            <div className="tk-anchor" data-coin='{"spin":150,"tilt":-10,"roll":6}' />
            <div>
              <span className="tk-label">Thesis</span>
              <p className="tk-scrub">{"$CLOAK is the token of Cloak, the private way to launch, trade and hold on Elysium. It is built for private governance of Cloak and for higher ranked bids in its sealed launches. 60% of what Cloak earns buys $CLOAK in its own pool, and 75% of that is burned. The more Cloak is used, the less $CLOAK there is.".split(" ").map((w, i) => <span key={i}>{w} </span>)}</p>
            </div>
          </div>
          <Flow />
        </div></section>

        <section className="tk-blk tk-over" id="numbers"><div className="tk-wrap">
          <div className="tk-head">
            <div><span className="tk-label">Numbers</span><Words as="h2" text="Live from the chain" /></div>
            <div className="tk-anchor tk-small" data-coin='{"spin":-35,"tilt":-38}' />
          </div>
          {failed && !data && <p className="tk-note">Couldn't reach Elysium just now. Trying again every minute.</p>}
          <div className="tk-stats tk-fade">
            <div><div className="k">Price</div><div className="v"><Price v={data?.price ?? 0} /><small>HYPE</small></div></div>
            <div><div className="k">Market cap</div><div className="v">{data ? <Count to={data.price * live} d={1} /> : "…"}<small>HYPE</small></div></div>
            <div><div className="k">Liquidity</div><div className="v">{data ? <Count to={data.poolHype} d={1} /> : "…"}<small>HYPE</small></div></div>
            <div><div className="k">Holders</div><div className="v">{data ? <Count to={data.holders.length} /> : "…"}</div></div>
            <div><div className="k">Supply</div><div className="v">{data ? compact(supply) : "…"}</div></div>
            <div><div className="k">Burned</div><div className="v">{data ? compact(burnedAll) : "…"}</div></div>
          </div>
          <div className="tk-rings tk-fade">
            <div><h3>Where it is</h3><p>Every $CLOAK in circulation</p>
              <Ring parts={parts}><div className="k">Circulating</div><div className="v">{data ? compact(live) : "…"}</div></Ring>
              {data && <div className="tk-legend">
                <span><span><i style={{ background: "var(--tk-pool)" }} />Pool</span>{pct(share(whole(data.inPool)))}</span>
                <span><span><i style={{ background: "var(--tk-private)" }} />Private</span>{pct(share(whole(data.inVault)))}</span>
                <span><span><i style={{ background: "var(--tk-cloak)" }} />Treasury</span>{pct(share(whole(data.inCloak)))}</span>
                <span><span><i style={{ background: "var(--tk-public)" }} />Wallets</span>{pct(share(parts[3][0]))}</span>
              </div>}
            </div>
            <div><h3>Private</h3><p>Held in {CHAIN_ID === 99901 ? "Gloam's vault" : "the test vault"}</p>
              <Ring bps={data ? Math.round(share(whole(data.inVault)) * 100) : 0} color="var(--tk-private)"><div className="k">Private</div><div className="v">{data ? pct(share(whole(data.inVault))) : "…"}</div></Ring>
            </div>
            <div><h3>Burned</h3><p>Of everything ever made</p>
              <Ring bps={data && supply + burnedAll > 0 ? Math.round((burnedAll / (supply + burnedAll)) * 10_000) : 0} color="var(--tk-burn)"><div className="k">Burned</div><div className="v">{data ? pct(supply + burnedAll > 0 ? (burnedAll / (supply + burnedAll)) * 100 : 0) : "…"}</div></Ring>
            </div>
            <div><h3>Pool</h3><p>{cfg.hook ? "Its base position is locked forever" : "Native HYPE and $CLOAK"}</p>
              <Ring parts={[[1, "var(--tk-pool)"]]}><div className="k">$CLOAK</div><div className="v">{data ? compact(data.poolCloak) : "…"}</div></Ring>
            </div>
          </div>
        </div></section>

        <section className="tk-blk tk-over" id="token"><div className="tk-wrap">
          <div className="tk-token">
            <div>
              <span className="tk-label">Token</span>
              <Words as="p" text={fmt(Number(cfg.launchSupply))} className="tk-supply" />
              <p className="tk-why tk-fade">{CHAIN_ID === 99901 ? <>The supply. Add the ASCII codes of the letters in cloak, 99 + 108 + 111 + 97 + 107, and you get 522. In binary, 522 is <b>1000001010</b>.</> : <>Test $CLOAK, from a faucet. On mainnet the supply is 1,000,001,010.</>}</p>
            </div>
            <div className="tk-anchor" data-coin='{"spin":200,"tilt":-8,"roll":-6}' />
          </div>
          <div className="tk-facts tk-fade">
            <div><span>Chain</span><span>Elysium</span></div>
            <div><span>Launched on</span><span>{CHAIN_ID === 99901 ? "Montra" : "Testnet"}</span></div>
            <div><span>Pair</span><span>Native HYPE, Uniswap v4</span></div>
            <div><span>Decimals</span><span>18</span></div>
            <div><span>Team share and presale</span><span>None</span></div>
            <div><span>Mint, owner, pause</span><span>None</span></div>
            <div><span>Transfer tax</span><span>None</span></div>
            <div><span>Holder rewards</span><span>{CHAIN_ID === 99901 ? "HYPE, from the token's own trading fees" : "None on testnet"}</span></div>
          </div>
        </div></section>

        <section className="tk-blk tk-over" id="holders"><div className="tk-wrap">
          <div className="tk-head"><div><span className="tk-label">Holders</span><h2 className="tk-words-static">{data ? `${fmt(data.holders.length)} holders` : "Holders"}</h2></div></div>
          {data && <Holders data={data} cfg={cfg} live={live} />}
        </div></section>

        <BurnSection cfg={cfg} data={data} reload={load} flameCanvas={flameCanvas} fx={fx} />

        <section className="tk-blk tk-over tk-top" id="utility"><div className="tk-wrap">
          <div className="tk-head"><div><span className="tk-label">Utility</span><Words as="h2" text="What it powers" /></div></div>
          <div className="tk-list tk-fade">
            {([
              shows("governance") ? ["Private governance", "Vote on Cloak's rules without showing who you are.", "Live", "/app/govern"] : ["Private governance", "Vote on Cloak's rules without showing who you are.", "Soon", ""],
              ["Buyback and burn", "Cloak's revenue buys it every week and burns 75% of what it buys.", "Live", "#burn"],
              ["Premium sealed bids", "Holders of 1M or more rank 15% higher in launches, proven privately.", "Live", "/app/launches"],
              ["Drop lists", "Guaranteed and whitelist spots in NFT drops.", "Next", "/app/drops"],
              ["Private trading", "Buy, hold and sell it without showing your wallet.", "Live", `/app/trade?token=${cfg.token}`],
            ] as const).map(([h, p, s, to]) => (
              to ? (
                <a key={h} href={to} onClick={(e) => { if (to.startsWith("#")) { e.preventDefault(); document.getElementById(to.slice(1))?.scrollIntoView({ behavior: "smooth" }); } }}>
                  <h3>{h}</h3><p>{p}</p><span className="tk-go"><span className={`tk-state ${s.includes("ive") ? "live" : ""}`}>{s}</span><Arrow /></span>
                </a>
              ) : (
                <div key={h}><h3>{h}</h3><p>{p}</p><span className="tk-go"><span className="tk-state">{s}</span></span></div>
              )
            ))}
          </div>
        </div></section>

        <section className="tk-blk tk-over tk-top" id="contracts"><div className="tk-wrap">
          <div className="tk-head"><div><span className="tk-label">Contracts</span><Words as="h2" text="Every address" /></div></div>
          <div className="tk-list tk-fade">
            {([
              ["$CLOAK", "The token", cfg.token],
              ["CloakBurner", "Burns what it's sent. No owner", cfg.burner],
              ["Dead address", "The fallback for burns", DEAD],
              ["Treasury", "Cloak's treasury", cfg.treasury],
              ...(cfg.hook ? [["Montra hook", "Holds the pool's base liquidity", cfg.hook] as const] : []),
              ["PoolManager", "Uniswap v4, where the pool lives", cfg.poolManager],
              ["CloakBuyback", "Buys and burns with all revenue", cfg.buyback],
              ["CloakGovernor", "Private voting", shows("governance") ? cfg.governor : undefined],
            ] as [string, string, Address | undefined][]).map(([n, d, a]) => a ? (
              <div key={n}><h3>{n}</h3><p>{d}<span className="tk-addr">{short(a)}</span></p><span className="tk-acts2"><CopyBtn value={a} label={`Copy ${n}'s address`} />{addrLink(a) && <a className="tk-ib" href={addrLink(a)} target="_blank" rel="noreferrer" aria-label={`Open ${n} on the explorer`}><Out /></a>}</span></div>
            ) : (
              <div key={n} className="tk-soon"><h3>{n}</h3><p>{d}</p><span className="tk-state">Soon</span></div>
            ))}
          </div>
        </div></section>
      </main>

      <div className="tk-footer"><Footer /></div>
    </div>
  );
}

function Flow() {
  return (
    <div className="tk-flow tk-fade">
      <svg viewBox="0 0 1000 330" role="img" aria-label="Revenue goes to the buyback. 40 percent runs Cloak. 60 percent buys CLOAK, of which 75 percent is burned and 25 percent goes to the treasury.">
        <defs>
          <linearGradient id="tkft" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#2d7388" stopOpacity=".2" /><stop offset="1" stopColor="#6cb6cb" /></linearGradient>
          <linearGradient id="tkfe" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#6cb6cb" stopOpacity=".3" /><stop offset="1" stopColor="#ff7a2f" /></linearGradient>
          <linearGradient id="tkfc" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#f3f4f1" stopOpacity=".06" /><stop offset="1" stopColor="#f3f4f1" stopOpacity=".4" /></linearGradient>
        </defs>
        <path className="p" pathLength={1} d="M160 165 C 270 165, 290 70, 410 70" fill="none" stroke="url(#tkfc)" strokeWidth="22" />
        <path className="p" pathLength={1} d="M160 165 C 270 165, 290 235, 410 235" fill="none" stroke="url(#tkft)" strokeWidth="33" />
        <path className="p p2" pathLength={1} d="M570 235 C 670 235, 690 190, 790 190" fill="none" stroke="url(#tkfe)" strokeWidth="25" />
        <path className="p p2" pathLength={1} d="M570 235 C 670 235, 690 285, 790 285" fill="none" stroke="url(#tkfc)" strokeWidth="9" />
        <g className="n"><line x1="20" y1="125" x2="160" y2="125" stroke="rgba(243,244,241,.22)" /><text x="20" y="160" fill="#f3f4f1" fontSize="18">All revenue</text><text x="20" y="186" fill="rgba(243,244,241,.5)" fontSize="13">to the buyback</text></g>
        <g className="n n2"><line x1="420" y1="40" x2="570" y2="40" stroke="rgba(243,244,241,.22)" /><text x="420" y="78" fill="#f3f4f1" fontSize="30" fontWeight="300">40%</text><text x="420" y="102" fill="rgba(243,244,241,.5)" fontSize="13">runs Cloak</text></g>
        <g className="n n2"><line x1="420" y1="200" x2="570" y2="200" stroke="rgba(108,182,203,.6)" /><text x="420" y="240" fill="#a9dbe7" fontSize="30" fontWeight="300">60%</text><text x="420" y="264" fill="rgba(243,244,241,.5)" fontSize="13">buys $CLOAK</text></g>
        <g className="n n3"><line x1="800" y1="155" x2="990" y2="155" stroke="rgba(255,122,47,.7)" /><text x="800" y="194" fill="#ffb27a" fontSize="30" fontWeight="300">75% burned</text><text x="800" y="218" fill="rgba(243,244,241,.5)" fontSize="13">gone for good</text></g>
        <g className="n n3"><line x1="800" y1="262" x2="990" y2="262" stroke="rgba(243,244,241,.22)" /><text x="800" y="294" fill="rgba(243,244,241,.75)" fontSize="17">25% to the treasury</text></g>
      </svg>
    </div>
  );
}

function Holders({ data, cfg, live }: { data: TokenData; cfg: CloakTokenConfig; live: number }) {
  const names = useMemo(() => {
    const m: Record<string, string> = { [cfg.poolManager.toLowerCase()]: "Pool", [cfg.treasury.toLowerCase()]: "Treasury", [cfg.burner.toLowerCase()]: "Burner", [cfg.vault.toLowerCase()]: "Private", [DEAD.toLowerCase()]: "Dead address" };
    if (cfg.buyback) m[cfg.buyback.toLowerCase()] = "Buyback";
    if (cfg.governor) m[cfg.governor.toLowerCase()] = "Governor";
    return m;
  }, [cfg]);
  const named = new Set([cfg.poolManager, cfg.treasury, cfg.burner, cfg.vault, DEAD, cfg.buyback, cfg.governor].filter(Boolean).map((a) => a!.toLowerCase()));
  const wallets = data.holders.filter(([a]) => !named.has(a.toLowerCase())).map(([, v]) => whole(v));
  const top10 = wallets.slice(0, 10).reduce((a, b) => a + b, 0), next40 = wallets.slice(10, 50).reduce((a, b) => a + b, 0), rest = wallets.slice(50).reduce((a, b) => a + b, 0);
  const groups: [string, number, string][] = [
    ["Pool", whole(data.inPool), "var(--tk-pool)"], ["Top 10", top10, "var(--tk-signal)"], ["Next 40", next40, "#1d4d5b"],
    ["Everyone else", rest, "rgba(243,244,241,.3)"], ["Treasury", whole(data.inCloak), "var(--tk-paper)"], ["Private", whole(data.inVault), "var(--tk-private)"],
  ].filter(([, v]) => (v as number) > 0) as [string, number, string][];
  const total = groups.reduce((a, [, v]) => a + v, 0) || 1;
  return (
    <>
      <div className="tk-fade">
        <div className="tk-dist" role="img" aria-label={groups.map(([k, v]) => `${k} ${pct((v / total) * 100)}`).join(", ")}>
          {groups.map(([k, v, c], i) => <div key={k} style={{ flex: v, background: c, transitionDelay: `${i * 0.15}s` }} />)}
        </div>
        <div className="tk-dist-key">{groups.map(([k, v, c]) => <span key={k}><i style={{ background: c }} />{k}<b>{pct((v / total) * 100)}</b></span>)}</div>
      </div>
      <div className="tk-tbl tk-fade"><table>
        <thead><tr><th>#</th><th>Holder</th><th className="r">Amount</th><th className="r">Share</th></tr></thead>
        <tbody>{data.holders.slice(0, 10).map(([a, v], i) => (
          <tr key={a}><td>{i + 1}</td><td>{addrLink(a) ? <a className="tk-addr" href={addrLink(a)} target="_blank" rel="noreferrer">{short(a)}</a> : <span className="tk-addr">{short(a)}</span>}{names[a.toLowerCase()] && <span className="tk-tag">{names[a.toLowerCase()]}</span>}</td><td className="r">{fmt(whole(v))}</td><td className="r">{pct(live > 0 ? (whole(v) / live) * 100 : 0)}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}

type Step = -1 | 0 | 1 | 2 | 3;
function BurnSection({ cfg, data, reload, flameCanvas, fx }: { cfg: CloakTokenConfig; data: TokenData | null; reload: () => Promise<void>; flameCanvas: React.RefObject<HTMLCanvasElement>; fx: React.MutableRefObject<{ burst: () => void; flare: (v: number) => void }> }) {
  const { wallet, connect, wrongChain, switchNetwork, toast } = useApp();
  const [step, setStep] = useState<Step>(-1);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  const [fresh, setFresh] = useState<Hex | null>(null);
  const burned = data ? whole(data.burned) : 0;
  const pending = data ? whole(data.pending) : 0;

  // the counter rolls from what it showed to the new total
  const target = useRef(0);
  useEffect(() => {
    if (!data) return;
    const from = shown ?? burned, to = burned, t0 = performance.now();
    target.current = to;
    let raf = 0;
    const f = (now: number) => { const k = reduce || shown === null ? 1 : ease(clamp((now - t0) / 1800)); setShown(from + (to - from) * k); if (k < 1) raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [burned, data === null]);

  const burn = async () => {
    setError("");
    try {
      setStep(0); setNote("check your wallet");
      const w = wallet ?? (await connect());
      if (!w) { setStep(-1); return; }
      if (wrongChain) await switchNetwork();
      setNote(short(w.account.address));
      setStep(1);
      const hash = await w.writeContract({ address: cfg.burner, abi: BURNER_ABI, functionName: "burn", account: w.account, chain: w.chain });
      setStep(2); setNote("");
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("The burn reverted. Nothing was burned.");
      // the burn happened: now the fire
      fx.current.flare(1.25); fx.current.burst();
      setFresh(hash); setStep(3);
      await reload();
      toast("Burned for good");
      setTimeout(() => fx.current.flare(0), 6000);
      setTimeout(() => setStep(-1), 5000);
    } catch (e) {
      const m = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message ?? "";
      setError(/reject|denied|cancel/i.test(m) ? "You cancelled it in your wallet. Nothing was burned." : /Nothing/.test(m) ? "There's nothing in the burner to burn right now." : m.slice(0, 160));
      setStep(-1);
    }
  };
  const busy = step >= 0 && step < 3;

  return (
    <section className="tk-burn tk-top" id="burn">
      <div className="tk-wrap">
        <div className="tk-burn-grid">
          <div>
            <span className="tk-label">Burn</span>
            <p className="tk-counter">{data ? fmt(pending, pending > 0 && pending < 1000 ? 2 : 0) : "0"}<small>$CLOAK in the burn contract, waiting to be burned</small></p>
            <div className="tk-ticks">
              <div><div className="k">Burned so far</div><div className="v">{shown === null ? "…" : fmt(shown, shown > 0 && shown < 1000 ? 2 : 0)}</div></div>
              <div><div className="k">Burns</div><div className="v">{data ? fmt(Number(data.rounds)) : "…"}</div></div>
            </div>
          </div>
          <div className="tk-stage">
            <div className="tk-fluted"><canvas className="tk-flames" ref={flameCanvas} aria-hidden /><div className="tk-pan">
              <p className="tk-pan-lead">Burn everything in the contract</p>
              <button className={`tk-burnbtn ${busy ? "busy" : ""}`} type="button" disabled={busy || !data || data.pending === 0n} onClick={burn}>
                {busy ? <span className="tk-spin" /> : <Flame />}
                <span>{step === 0 ? "Signing in" : step === 1 ? "Confirm in your wallet" : step === 2 ? "Burning" : step === 3 ? "Burned" : data && data.pending === 0n ? "Nothing to burn yet" : "Burn"}</span>
              </button>
              {step >= 0 && (
                <div className="tk-steps">
                  {["Signing in", "Confirm in your wallet", "Burning"].map((t, i) => (
                    <div key={t} className={`tk-step ${step > i ? "done" : step === i ? "now" : ""}`}><span className="dot" /><span>{t}</span><small>{step === i ? note : ""}</small></div>
                  ))}
                </div>
              )}
              {error && <p className="tk-err">{error}</p>}
              <p className="tk-hint">Anyone can press it. It burns everything in the contract, for good.</p>
            </div></div>
          </div>
        </div>
        <div className="tk-send">
          <div><h3>Want to burn yours?</h3><p>Send it here. It waits in the contract until the next burn.</p></div>
          <div className="tk-addr-row"><span className="tk-addr">{cfg.burner}</span><CopyBtn value={cfg.burner} label="Copy the burn address" /></div>
        </div>
        <div className="tk-history">
          <span className="tk-label">History</span>
          {!data ? <div className="tk-empty">…</div> : data.burns.length === 0 ? <div className="tk-empty">The first burn opens the record.</div> : data.burns.slice(0, 12).map((b) => (
            <div key={b.tx} className={`tk-hrow ${b.tx === fresh ? "fresh" : ""}`}>
              <span className="amt">{fmt(whole(b.amount), 2)} $CLOAK</span>
              <span className="tk-addr">{short(b.caller)}</span>
              <span className="x">{b.at ? new Date(b.at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : ""}</span>
              {txLink(b.tx) ? <a className="tk-ib" href={txLink(b.tx)} target="_blank" rel="noreferrer" aria-label="Open the transaction"><Out /></a> : <span />}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
