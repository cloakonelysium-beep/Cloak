import { useEffect, useRef, useState, type ReactNode } from "react";
import { CLOAK_TOKEN, GLOAM } from "../config";
import { hype } from "../format";
import { Link } from "../router";
import { GITHUB, Icon, Logo } from "../ui";
import { publicClient } from "../wallet";
import { readToken, type TokenData } from "./token/chain";
import { loadStats, type Stats } from "./Volume";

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

        <Slide i={0} dark className="pk-cover">
          <div className="pk-glass" aria-hidden />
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
          <div className="pk-three">
            <div className="pk-item"><Icon.lock /><h3>Launch sealed</h3><p>Bids stay hidden until the sale closes. Everyone pays one price, so speed buys nothing.</p></div>
            <div className="pk-item"><Icon.shield /><h3>Trade private</h3><p>Swap, hold and send from a private balance on Gloam's vault.</p></div>
            <div className="pk-item"><Icon.link /><h3>Pay private</h3><p>Payment links and private sends. Nobody sees who paid whom.</p></div>
          </div>
        </Slide>

        <Slide i={3}>
          <h2 className="p-h">Live on mainnet today</h2>
          <div className="pk-shots">
            <figure><img src="/pitch/launch.webp" alt="Cloak launches page" loading="lazy" /><figcaption>Bid without being sniped</figcaption></figure>
            <figure><img src="/pitch/trade.webp" alt="Cloak private swap page" loading="lazy" /><figcaption>Swap from a balance nobody can see</figcaption></figure>
            <figure><img src="/pitch/portfolio.webp" alt="Cloak portfolio page" loading="lazy" /><figcaption>Hold and send privately</figcaption></figure>
          </div>
          <p className="pk-more">Also live · NFT drops · batch trading · payment links · an SDK and an MCP server for AI agents</p>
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
          <h2 className="p-h">Revenue that feeds the token</h2>
          <div className="pk-flow">
            <div className="pk-src">
              <div><b>1.5%</b><span>of every launch raise</span></div>
              <div><b>20%</b><span>of pool trading fees</span></div>
              <div><b>0.25%</b><span>on private sales</span></div>
              <div><b>50%</b><span>of Gloam's vault fee on Cloak's flow</span></div>
            </div>
            <div className="pk-arrow" aria-hidden>→</div>
            <div className="pk-mid"><span>Cloak's revenue</span></div>
            <div className="pk-arrow" aria-hidden>→</div>
            <div className="pk-out">
              <div><b>60%</b><span>buys $CLOAK</span></div>
              <div className="burn"><b>75%</b><span>of what it buys is burned</span></div>
            </div>
          </div>
          <p className="pk-note">Fees are capped in the contracts. Raising one waits a public 3 day delay.</p>
        </Slide>

        <Slide i={7} dark>
          <h2 className="p-h">The more Cloak is used, the less $CLOAK there is</h2>
          <div className="pk-stats pk-stats-3">
            <Stat v="1,000,001,010" k="total supply" />
            <Stat v={burned !== null ? compact(burned) : "…"} k="$CLOAK burned so far" />
            <Stat v={token ? token.holders.length.toLocaleString() : "…"} k="holders" />
          </div>
          <div className="pk-three pk-three-tight">
            <div className="pk-item"><h3>Buyback and burn</h3><p>Paid for by revenue</p></div>
            <div className="pk-item"><h3>Private governance</h3><p>Lockers earn the HYPE their $CLOAK pays</p></div>
            <div className="pk-item"><h3>Ranked bids</h3><p>Holders get a higher place in sealed launches</p></div>
          </div>
        </Slide>

        <Slide i={8}>
          <h2 className="p-h">What comes next</h2>
          <ol className="pk-road">
            <li className="on"><span>01</span><h3>Post-quantum</h3><p>Every vault and proof moves to Gloam's post-quantum vaults</p></li>
            <li><span>02</span><h3>OTC</h3><p>Private block sales and deal links</p></li>
            <li><span>03</span><h3>Governance on mainnet</h3><p>Proposals and votes from private balances</p></li>
            <li><span>04</span><h3>Grow</h3><p>Names, more pools and more chains on one site</p></li>
          </ol>
        </Slide>

        <Slide i={9} dark className="pk-team">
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
