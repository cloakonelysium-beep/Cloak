import { useEffect, useRef, useState, type ReactNode } from "react";
import { CLOAK_TOKEN, GLOAM } from "../config";
import { shows } from "../features";
import { hype } from "../format";
import { Link } from "../router";
import { GITHUB, Icon } from "../ui";
import { publicClient } from "../wallet";
import { readToken, type TokenData } from "./token/chain";
import { startCoin } from "./token/coin";
import { loadStats, type Stats } from "./Volume";
import "./token/token.css";

/**
 * The investor deck (Bob, Dec 11): ten slides, one point each, big numbers. Traction and $CLOAK read live from the
 * chain with the same counts as the Volume and token pages, so the deck never goes stale. Prints one slide a page.
 */
const SLIDES = ["Cloak", "Problem", "What it is", "Product", "Traction", "Why Cloak", "Model", "$CLOAK", "Roadmap", "Team"];

const BOB = {
  name: "Bob",
  handle: "0xnecokizz",
  x: "https://x.com/0xnecokizz",
  github: "https://github.com/NECOKIZZ",
  linkedin: "https://www.linkedin.com/in/nnabugwu-ohuke-emmanuel-chiemerie-387463380",
};

function Slide({ i, dark, children, className = "" }: { i: number; dark?: boolean; children: ReactNode; className?: string }) {
  return (
    <section className={`slide ${dark ? "slide-dark" : ""} ${className}`} id={`s${i + 1}`} data-slide={i}>
      <div className="slide-in">
        <div className="slide-n">{String(i + 1).padStart(2, "0")} / {SLIDES.length} · {SLIDES[i]}</div>
        {children}
      </div>
    </section>
  );
}

function Stat({ v, k }: { v: ReactNode; k: string }) {
  return <div className="pk-stat"><b>{v}</b><span>{k}</span></div>;
}

const whole = (v: bigint) => Number(v / 10n ** 18n);
const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Where Cloak's money comes from and where it goes, drawn like the token page's flow. */
function RevenueFlow() {
  const src: [string, string, number, boolean?][] = [
    ["Token launches", "1.5% of raises · 20% of pool fees", 40],
    ["NFT drops", "1.5% of every sale", 120],
    ["Private trading", "0.5% of token sales · 0.25% of swaps", 200],
    ["Gloam partnership", "Half of Gloam's 0.5% exit fee", 280],
    ...(shows("otc") ? [["OTC", "1% block sales · 0.5% deal links", 360] as [string, string, number]] : []),
  ];
  return (
    <div className="pk-flow2">
      <svg viewBox="0 0 1240 420" role="img" aria-label={`Launches, NFT drops, private trading${shows("otc") ? ", the Gloam partnership and OTC" : " and the Gloam partnership"} all pay Cloak. All revenue goes to the buyback. 40 percent runs Cloak. 60 percent buys CLOAK, of which 75 percent is burned and 25 percent goes to the treasury.`}>
        <defs>
          <linearGradient id="pkfs" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#6cb6cb" stopOpacity=".12" /><stop offset="1" stopColor="#6cb6cb" stopOpacity=".55" /></linearGradient>
          <linearGradient id="pkft" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#2d7388" stopOpacity=".25" /><stop offset="1" stopColor="#6cb6cb" /></linearGradient>
          <linearGradient id="pkfe" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#6cb6cb" stopOpacity=".3" /><stop offset="1" stopColor="#ff7a2f" /></linearGradient>
          <linearGradient id="pkfc" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#f3f4f1" stopOpacity=".06" /><stop offset="1" stopColor="#f3f4f1" stopOpacity=".4" /></linearGradient>
        </defs>
        {src.map(([, , y], i) => <path key={i} className="p" pathLength={1} d={`M300 ${y + 14} C 390 ${y + 14}, 390 214, 470 214`} fill="none" stroke="url(#pkfs)" strokeWidth={9} />)}
        {src.map(([name, fee, y, soon]) => (
          <g key={name} className="n">
            <line x1="0" y1={y - 16} x2="290" y2={y - 16} stroke="rgba(243,244,241,.16)" />
            <text x="0" y={y + 10} fill="#f3f4f1" fontSize="22">{name}{soon ? "  ·  testnet" : ""}</text>
            <text x="0" y={y + 34} fill="rgba(243,244,241,.6)" fontSize="15.5">{fee}</text>
          </g>
        ))}
        <g className="n"><line x1="480" y1="176" x2="630" y2="176" stroke="rgba(243,244,241,.22)" /><text x="480" y="210" fill="#f3f4f1" fontSize="20">All revenue</text><text x="480" y="236" fill="rgba(243,244,241,.5)" fontSize="13.5">to the buyback</text></g>
        <path className="p p2" pathLength={1} d="M640 214 C 720 214, 730 104, 810 104" fill="none" stroke="url(#pkfc)" strokeWidth="22" />
        <path className="p p2" pathLength={1} d="M640 214 C 720 214, 730 304, 810 304" fill="none" stroke="url(#pkft)" strokeWidth="33" />
        <g className="n n2"><line x1="820" y1="70" x2="960" y2="70" stroke="rgba(243,244,241,.22)" /><text x="820" y="110" fill="#f3f4f1" fontSize="32" fontWeight="300">40%</text><text x="820" y="134" fill="rgba(243,244,241,.5)" fontSize="13.5">runs Cloak</text></g>
        <g className="n n2"><line x1="820" y1="268" x2="960" y2="268" stroke="rgba(108,182,203,.6)" /><text x="820" y="310" fill="#a9dbe7" fontSize="32" fontWeight="300">60%</text><text x="820" y="334" fill="rgba(243,244,241,.5)" fontSize="13.5">buys $CLOAK</text></g>
        <path className="p p3" pathLength={1} d="M960 304 C 1010 304, 1020 250, 1070 250" fill="none" stroke="url(#pkfe)" strokeWidth="25" />
        <path className="p p3" pathLength={1} d="M960 304 C 1010 304, 1020 360, 1070 360" fill="none" stroke="url(#pkfc)" strokeWidth="9" />
        <g className="n n3"><line x1="1080" y1="214" x2="1240" y2="214" stroke="rgba(255,122,47,.7)" /><text x="1080" y="254" fill="#ffb27a" fontSize="30" fontWeight="300">75% burned</text><text x="1080" y="278" fill="rgba(243,244,241,.5)" fontSize="13.5">gone for good</text></g>
        <g className="n n3"><line x1="1080" y1="336" x2="1240" y2="336" stroke="rgba(243,244,241,.22)" /><text x="1080" y="366" fill="rgba(243,244,241,.75)" fontSize="17">25% treasury</text></g>
      </svg>
    </div>
  );
}

export function Pitch() {
  const [cur, setCur] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [token, setToken] = useState<TokenData | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const coinCanvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    loadStats().then(setStats).catch(() => {});
    const cfg = CLOAK_TOKEN;
    if (cfg) readToken(cfg, [cfg.treasury, cfg.burner, ...(cfg.buyback ? [cfg.buyback] : []), ...(cfg.governor ? [cfg.governor] : [])]).then(setToken).catch(() => {});
    // live on mainnet since Nov 16, 2026 (public launch); the vault's own block moved with the Dec 12 post-quantum switch
    if (GLOAM) setDays(Math.max(1, Math.floor((Date.now() - Date.UTC(2026, 10, 16)) / 86_400_000)));
  }, []);

  useEffect(() => {
    if (!coinCanvas.current || !root.current) return;
    let coin: ReturnType<typeof startCoin> | null = null;
    try { coin = startCoin(coinCanvas.current, root.current, { still: true }); } catch { coinCanvas.current.style.display = "none"; }
    return () => coin?.stop();
  }, []);

  useEffect(() => {
    document.title = "Cloak · Pitch";
    document.documentElement.classList.add("snap");
    const els = [...(root.current?.querySelectorAll<HTMLElement>("[data-slide]") ?? [])];
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setCur(Number((e.target as HTMLElement).dataset.slide))), { threshold: 0.55 });
    els.forEach((el) => io.observe(el));
    const go = (d: number) => {
      const now = els.findIndex((el) => Math.abs(el.getBoundingClientRect().top) < innerHeight / 2);
      els[Math.max(0, Math.min(els.length - 1, (now < 0 ? 0 : now) + d))]?.scrollIntoView({ behavior: "smooth" });
    };
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea")) return;
      if (["ArrowDown", "ArrowRight", "PageDown", " "].includes(e.key)) { e.preventDefault(); go(1); }
      if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(-1); }
    };
    addEventListener("keydown", key);
    return () => {
      io.disconnect();
      removeEventListener("keydown", key);
      document.documentElement.classList.remove("snap");
      document.title = "Cloak · Fair launches and private trading on Elysium";
    };
  }, []);

  // the "via Cloak" share, where this build of the Volume page counts it
  const via = stats?.withdrawnViaCloak;
  const burned = token ? whole(token.burned + token.atDead) : null;
  const launches = stats ? stats.launches + (stats.drops?.count ?? 0) : null;

  return (
    <>
      {/* the pitch is full screen: no site nav, only a way back (Bob, Dec 9) */}
      <button className="pitch-back" onClick={() => (history.length > 1 ? history.back() : (location.href = "/"))} aria-label="Back"><span aria-hidden>←</span> Back</button>
      <button className="pitch-pdf" onClick={() => print()} aria-label="Save as PDF">Save as PDF</button>
      <div className="pitch pk" ref={root}>
        <nav className="pitch-rail" aria-label="Slides">
          {SLIDES.map((s, i) => <a key={s} href={`#s${i + 1}`} className={i === cur ? "on" : ""} aria-label={s} title={s} onClick={(e) => { e.preventDefault(); document.getElementById(`s${i + 1}`)?.scrollIntoView({ behavior: "smooth" }); }} />)}
        </nav>
        {/* the token page's stage behind every slide: a teal aura with our fluted glass in front (Bob, Dec 11) */}
        <div className="tk-aura pk-aura" aria-hidden><span className="tk-flute" /><i /></div>
        <canvas className="tk-coin pk-coin" ref={coinCanvas} aria-hidden />

        <Slide i={0} className="pk-cover">
          <div className="pk-cover-in">
            <div>
              <h1 className="p-title">Private launches and trading for Elysium</h1>
              <p className="p-lede">Launch sealed. Trade unseen.</p>
              <p className="pk-foot">oncloak.xyz</p>
            </div>
            <img className="pk-cover-mark" src="/brand/kit/cloak-mark-white.svg" alt="Cloak" />
          </div>
        </Slide>

        <Slide i={1}>
          <h2 className="p-h">On Elysium, everything shows</h2>
          <p className="p-lede pk-lede">Every wallet, trade and launch is public. Bots snipe the first block of a launch and copy every big trade. Teams can't raise fairly, and traders can't hold or move money without being watched.</p>
          <div className="pk-three">
            <div className="pk-item"><Icon.eye /><h3>Every wallet watched</h3><p>Balances and history are open to anyone</p></div>
            <div className="pk-item"><Icon.rocket /><h3>Launches sniped</h3><p>The fastest bot buys first and sells to everyone else</p></div>
            <div className="pk-item"><Icon.swap /><h3>Trades copied</h3><p>Big orders get front run and followed</p></div>
          </div>
        </Slide>

        <Slide i={2}>
          <h2 className="p-h">The private layer for Elysium</h2>
          <p className="p-lede pk-lede">{shows("otc") && shows("governance") ? "One app to launch, trade, sell in size and decide, without anyone seeing who did what." : shows("governance") ? "One app to launch, trade, get paid and decide, without anyone seeing who did what." : "One app to launch, trade and get paid, without anyone seeing who did what."}</p>
          <div className="pk-four">
            <div className="pk-item"><Icon.launch /><h3>Launch sealed</h3><p>Tokens and NFT collections sell by sealed bid. Everyone pays one price, so speed buys nothing.</p></div>
            <div className="pk-item"><Icon.shield /><h3>Trade private</h3><p>Swap, hold, send and pay by link from a private balance on Gloam's vault.</p></div>
            {shows("otc") ? <div className="pk-item"><Icon.layers /><h3>Sell in size</h3><p>OTC block sales and deal links, so a big seller never moves the chart.</p></div> : <div className="pk-item"><Icon.link /><h3>Pay by link</h3><p>Send money to anyone with a link, or ask to be paid with one. The chain never shows who paid whom.</p></div>}
            {shows("governance") ? <div className="pk-item"><Icon.ballot /><h3>Decide privately</h3><p>$CLOAK holders propose and vote from private balances. The chain sees the vote, never the voter.</p></div> : <div className="pk-item"><Icon.users /><h3>Rank higher</h3><p>$CLOAK holders rank 15% higher in sealed launches. They prove it without showing a wallet.</p></div>}
          </div>
        </Slide>

        <Slide i={3}>
          <h2 className="p-h">One app, {["four", "five", "six"][+shows("otc") + +shows("governance")]} products</h2>
          <div className={`pk-shots${shows("otc") || shows("governance") ? ` pk-shots-6${shows("otc") && shows("governance") ? "" : " pk-shots-5"}` : " pk-shots-4"}`}>
            <figure><img src="/pitch/create.webp" alt="Create a token launch" loading="lazy" /><figcaption>Token launches</figcaption></figure>
            <figure><img src="/pitch/dropcreate.webp" alt="Create an NFT drop" loading="lazy" /><figcaption>NFT drops</figcaption></figure>
            <figure><img src="/pitch/trade.webp" alt="Private swap" loading="lazy" /><figcaption>Private trading</figcaption></figure>
            {shows("otc") && <figure><img src="/pitch/otc.webp" alt="OTC block sales" loading="lazy" /><figcaption>OTC <span className="pk-chip">Live</span></figcaption></figure>}
            {shows("governance") && <figure><img src="/pitch/govern.webp" alt="Governance proposals" loading="lazy" /><figcaption>Governance <span className="pk-chip">Live</span></figcaption></figure>}
            <figure><img src="/pitch/token.webp" alt="The $CLOAK token page" loading="lazy" /><figcaption>$CLOAK</figcaption></figure>
          </div>
          <p className="pk-more">Also live · payment links · batch trading · bridging in from other chains · an SDK and an MCP server for AI agents</p>
        </Slide>

        <Slide i={4}>
          <h2 className="p-h">Real use, on chain</h2>
          <div className="pk-stats">
            <Stat v={stats ? hype(stats.shielded, 1) : "…"} k="HYPE shielded, all time" />
            <Stat v={stats ? hype(stats.withdrawn, 1) : "…"} k={via !== undefined ? `HYPE withdrawn, ${stats?.viaAtLeast ? "at least " : ""}${hype(via, 1)} via Cloak` : "HYPE withdrawn"} />
            <Stat v={stats ? (stats.privateTxs + stats.swaps + stats.bids).toLocaleString() : "…"} k="private transactions" />
            <Stat v={launches ?? "…"} k="launches and NFT drops" />
            <Stat v={days ?? "…"} k="days live on mainnet" />
          </div>
          <p className="pk-note"><span className="dot live" /> Read live from Elysium. Check any number at <Link to="/app/volume">oncloak.xyz/volume</Link></p>
        </Slide>

        <Slide i={5}>
          <h2 className="p-h">Hard to copy</h2>
          <div className="pk-two">
            <div className="pk-item"><Icon.users /><h3>Nobody runs it</h3><p>A public clock opens the bids and proofs are made on your device. No committee and no operator.</p></div>
            <div className="pk-item"><Icon.layers /><h3>Built on Gloam</h3><p>Official partner of Gloam's post-quantum vault, with half of Gloam's fee on Cloak's flow.</p></div>
            <div className="pk-item"><Icon.bridge /><h3>Plugs in, doesn't compete</h3><p>Trades route through Montra and Ramses pools. Any launchpad can add sealed launches through our SDK.</p></div>
            <div className="pk-item"><Icon.code /><h3>Open source</h3><p>Every contract is public and every rule change waits a public 3 day delay.</p></div>
          </div>
        </Slide>

        <Slide i={6}>
          <h2 className="p-h">Every product earns, and the token gets the upside</h2>
          <RevenueFlow />
          <div className="pk-model-foot">
            <p><b>Burned without revenue</b> {shows("governance") ? "Bid penalties on bids never opened · 10,000 $CLOAK on every proposal · decision deposits on rejected proposals" : "Bid penalties on bids never opened"}</p>
            <p>Every fee is capped in the contracts. Raising one waits a public 3 day delay.</p>
          </div>
        </Slide>

        <Slide i={7} className="pk-cloak">
          {/* the 3D coin, held still, only on this slide (Bob, Dec 11) */}
          <div className="pk-coin-spot" data-coin='{"spin":-16,"tilt":-30,"roll":4}' aria-hidden />
          <h2 className="p-h">The more Cloak is used, the less $CLOAK there is</h2>
          <div className="pk-stats pk-stats-3">
            <Stat v="1B" k="total supply, 1,000,001,010 exactly" />
            <Stat v={burned !== null ? compact(burned) : "…"} k="$CLOAK burned so far" />
            <Stat v={token ? token.holders.length.toLocaleString() : "…"} k="holders" />
          </div>
          <div className="pk-three pk-three-tight">
            <div className="pk-item"><h3>Buyback and burn</h3><p>Paid for by revenue</p></div>
            {shows("governance") ? <div className="pk-item"><h3>Private governance</h3><p>Lockers earn the HYPE their $CLOAK pays</p></div> : <div className="pk-item"><h3>Nothing to add</h3><p>No mint, no owner, no transfer tax and no team share</p></div>}
            <div className="pk-item"><h3>Ranked bids</h3><p>Holders bid 15% higher in sealed launches{shows("otc") ? ", drops and OTC" : " and drops"}</p></div>
          </div>
        </Slide>

        <Slide i={8}>
          <h2 className="p-h">What comes next</h2>
          <ol className="pk-road">
            <li><span>Done</span>{shows("otc") && shows("governance") ? <><h3>Post-quantum, OTC, governance</h3><p>Every vault on Gloam's post-quantum vaults, with OTC and private votes live on mainnet</p></> : shows("governance") ? <><h3>Post-quantum, governance</h3><p>Every private balance on post-quantum vaults, with private votes and a weekly buyback and burn live on mainnet</p></> : <><h3>Post-quantum, buyback</h3><p>Every private balance on post-quantum vaults, and a weekly buyback and burn, live on mainnet</p></>}</li>
            <li className="on"><span>01 · Now</span><h3>Newest code audited, higher caps</h3><p>Shieldara audited Cloak's contracts and confirmed the fixes. The newest code comes next, then bigger launches and deposits</p></li>
            <li><span>02</span><h3>Holder perks</h3><p>Drop lists for $CLOAK holders, and launch fees paid in $CLOAK</p></li>
            <li><span>03</span><h3>Grow</h3><p>Names, more pools and more chains on one site</p></li>
          </ol>
        </Slide>

        <Slide i={9} className="pk-team">
          <h2 className="p-h">The team</h2>
          <div className="pk-person">
            <div className="pk-avatar" aria-hidden>B</div>
            <div>
              <h3>{BOB.name} <span>@{BOB.handle}</span></h3>
              <p className="pk-role">Founder</p>
              <ul>
                <li>B.Eng Mechatronics Engineering, GMNSE</li>
                <li>1st place, Code Like a Yeti</li>
                <li>3rd place, Chogathon and Hack4futo</li>
              </ul>
              <div className="pk-links">
                {BOB.linkedin && <a href={BOB.linkedin} target="_blank" rel="noreferrer">LinkedIn</a>}
                <a href={BOB.x} target="_blank" rel="noreferrer">X</a>
                <a href={BOB.github} target="_blank" rel="noreferrer">GitHub</a>
                <a href={GITHUB} target="_blank" rel="noreferrer">Cloak's code</a>
              </div>
            </div>
          </div>
          <div className="pk-close">
            <p>In partnership with <a href="https://gloam.trade" target="_blank" rel="noreferrer">Gloam</a></p>
            <Link to="/app" className="btn btn-primary btn-lg">Open the app</Link>
          </div>
        </Slide>
      </div>
    </>
  );
}
