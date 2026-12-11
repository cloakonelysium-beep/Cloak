import { useEffect, useRef, useState, type ReactNode } from "react";
import { CLOAK_TOKEN, GLOAM } from "../config";
import { hype } from "../format";
import { Link } from "../router";
import { GITHUB, Icon, Logo } from "../ui";
import { publicClient } from "../wallet";
import { readToken, type TokenData } from "./token/chain";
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
  linkedin: "" as string, // Bob sends his new LinkedIn URL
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

export function Pitch() {
  const [cur, setCur] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [token, setToken] = useState<TokenData | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadStats().then(setStats).catch(() => {});
    const cfg = CLOAK_TOKEN;
    if (cfg) readToken(cfg, [cfg.treasury, cfg.burner, ...(cfg.buyback ? [cfg.buyback] : []), ...(cfg.governor ? [cfg.governor] : [])]).then(setToken).catch(() => {});
    if (GLOAM) publicClient.getBlock({ blockNumber: GLOAM.block }).then((b) => setDays(Math.max(1, Math.floor((Date.now() / 1000 - Number(b.timestamp)) / 86_400)))).catch(() => {});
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

        <Slide i={0} className="pk-cover">
          <div className="pk-cover-in">
            <Logo size={44} inverse />
            <h1 className="p-title">Private launches and trading for Elysium</h1>
            <p className="p-lede">Launch sealed. Trade unseen.</p>
            <p className="pk-foot">oncloak.xyz</p>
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
          <p className="p-lede pk-lede">One app to launch, trade, sell in size and decide, without anyone seeing who did what.</p>
          <div className="pk-four">
            <div className="pk-item"><Icon.launch /><h3>Launch sealed</h3><p>Tokens and NFT collections sell by sealed bid. Everyone pays one price, so speed buys nothing.</p></div>
            <div className="pk-item"><Icon.shield /><h3>Trade private</h3><p>Swap, hold, send and pay by link from a private balance on Gloam's vault.</p></div>
            <div className="pk-item"><Icon.layers /><h3>Sell in size</h3><p>OTC block sales and deal links, so a big seller never moves the chart.</p></div>
            <div className="pk-item"><Icon.ballot /><h3>Decide privately</h3><p>$CLOAK holders propose and vote from private balances. The chain sees the vote, never the voter.</p></div>
          </div>
        </Slide>

        <Slide i={3}>
          <h2 className="p-h">One app, six products</h2>
          <div className="pk-shots pk-shots-6">
            <figure><img src="/pitch/create.webp" alt="Create a token launch" loading="lazy" /><figcaption>Token launches</figcaption></figure>
            <figure><img src="/pitch/dropcreate.webp" alt="Create an NFT drop" loading="lazy" /><figcaption>NFT drops</figcaption></figure>
            <figure><img src="/pitch/trade.webp" alt="Private swap" loading="lazy" /><figcaption>Private trading</figcaption></figure>
            <figure><img src="/pitch/otc.webp" alt="OTC block sales" loading="lazy" /><figcaption>OTC <span className="pk-chip">Testnet</span></figcaption></figure>
            <figure><img src="/pitch/govern.webp" alt="Governance proposals" loading="lazy" /><figcaption>Governance <span className="pk-chip">Testnet</span></figcaption></figure>
            <figure><img src="/pitch/token.webp" alt="The $CLOAK token page" loading="lazy" /><figcaption>$CLOAK</figcaption></figure>
          </div>
          <p className="pk-more">Also live · payment links · batch trading · bridging in from other chains · an SDK and an MCP server for AI agents</p>
        </Slide>

        <Slide i={4}>
          <h2 className="p-h">Real use, on chain</h2>
          <div className="pk-stats">
            <Stat v={stats ? hype(stats.shielded, 1) : "…"} k="HYPE shielded, all time" />
            <Stat v={stats ? hype(stats.withdrawn, 1) : "…"} k={stats?.withdrawnViaCloak !== undefined ? `HYPE withdrawn, ${hype(stats.withdrawnViaCloak, 1)} via Cloak` : "HYPE withdrawn"} />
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
            <div className="pk-item"><Icon.layers /><h3>Built on Gloam</h3><p>Official partner of Gloam's vault, now post-quantum, with half of Gloam's fee on Cloak's flow.</p></div>
            <div className="pk-item"><Icon.bridge /><h3>Plugs in, doesn't compete</h3><p>Works with Montra and Ramses pools. Any launchpad can add sealed launches through our SDK.</p></div>
            <div className="pk-item"><Icon.code /><h3>Open source</h3><p>Every contract is public and every rule change waits a public 3 day delay.</p></div>
          </div>
        </Slide>

        <Slide i={6}>
          <h2 className="p-h">Every product earns, and the token gets the upside</h2>
          <div className="pk-model">
            <div className="pk-streams">
              <div className="pk-stream"><h3>Launches</h3><div><b>1.5%</b><span>of every token raise, only if it fills</span></div><div><b>20%</b><span>of the launch pool's trading fees, forever</span></div></div>
              <div className="pk-stream"><h3>NFT drops</h3><div><b>1.5%</b><span>of every sale</span></div></div>
              <div className="pk-stream"><h3>Private trading</h3><div><b>0.25%</b><span>on sales out of Cloak's vaults</span></div><div><b>50%</b><span>of Gloam's 0.5% exit fee on Cloak's flow</span></div></div>
              <div className="pk-stream"><h3>OTC <span className="pk-chip">Testnet</span></h3><div><b>1%</b><span>of block sales</span></div><div><b>0.5%</b><span>of deal links</span></div></div>
            </div>
            <div className="pk-split">
              <p className="pk-split-k">All revenue goes to the buyback</p>
              <div className="pk-bars">
                <div className="ops"><b>40%</b><span>runs Cloak</span></div>
                <div className="buy"><b>60%</b><span>buys $CLOAK in its own pool</span></div>
                <div className="pk-bars-sub"><div className="burn"><b>75%</b><span>burned</span></div><div className="tre"><b>25%</b><span>treasury</span></div></div>
              </div>
              <div className="pk-sinks">
                <h3>Burned without revenue</h3>
                <p>Bid penalties on bids never opened · 10,000 $CLOAK on every proposal · decision deposits on rejected proposals</p>
              </div>
            </div>
          </div>
          <p className="pk-note">Every fee is capped in the contracts. Raising one waits a public 3 day delay.</p>
        </Slide>

        <Slide i={7} >
          <h2 className="p-h">The more Cloak is used, the less $CLOAK there is</h2>
          <div className="pk-stats pk-stats-3">
            <Stat v="1,000,001,010" k="total supply" />
            <Stat v={burned !== null ? compact(burned) : "…"} k="$CLOAK burned so far" />
            <Stat v={token ? token.holders.length.toLocaleString() : "…"} k="holders" />
          </div>
          <div className="pk-three pk-three-tight">
            <div className="pk-item"><h3>Buyback and burn</h3><p>Paid for by revenue</p></div>
            <div className="pk-item"><h3>Private governance</h3><p>Lockers earn the HYPE their $CLOAK pays</p></div>
            <div className="pk-item"><h3>Ranked bids</h3><p>Holders bid 15% higher in sealed launches, drops and OTC</p></div>
          </div>
        </Slide>

        <Slide i={8}>
          <h2 className="p-h">What comes next</h2>
          <ol className="pk-road">
            <li className="on"><span>01 · Now</span><h3>Post-quantum</h3><p>Every vault and proof moves to Gloam's post-quantum vaults</p></li>
            <li><span>02</span><h3>OTC and governance on mainnet</h3><p>Block sales, deal links, proposals and votes, all from private balances</p></li>
            <li><span>03</span><h3>Audit, higher caps</h3><p>An outside audit of Cloak's contracts, then bigger launches and deposits</p></li>
            <li><span>04</span><h3>Grow</h3><p>Names, more pools and more chains on one site</p></li>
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
