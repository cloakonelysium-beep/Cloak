import { useEffect, useState } from "react";
import { Link } from "../../router";
import { EMAIL, Footer, GITHUB, X_URL } from "../../ui";
import { IS_MAINNET } from "../../config";
import { CONTRACTS, type Contract, type Status } from "./data";
import "./security.css";

/**
 * /security: every contract Cloak uses on mainnet (Cloak's and Gloam's, circuits too), what each does, who controls it
 * and whether it's audited, then the review log and how to report a bug. Modelled on gloam.trade/security.
 * Addresses always point at mainnet (this page is about what holds real money). Testnet contracts are listed only on
 * the testnet site, so the mainnet page shows only what mainnet uses (Bob, Dec 13).
 */

const MAINNET_EXPLORER = "https://elysium.kinetiq.xyz/explorer";
const TESTNET_EXPLORER = "https://elysium.kinetiq.xyz/testnet-explorer";
const KANN_PDF = "https://gloam.trade/audits/gloam-kann-security-review-2026-11-01.pdf";
// Cloak's two reports, as the firms sent them (apps/web/public/audits)
const SHIELDARA_PDF = "/audits/cloak-shieldara-security-review-2026-12.pdf";
const PHAGE_PDF = "/audits/cloak-phage-ai-security-review-2026-12-15.pdf";
const GLOAM_SECURITY = "https://www.gloam.trade/security";
const SECURITY_MD = `${GITHUB}/blob/main/SECURITY.md`;
const ADVISORY = `${GITHUB}/security/advisories/new`;

const GROUPS: [Contract["group"], string, string][] = [
  ["gloam", "Gloam's vault", "The shielded vault every private balance lives in. Powered by Gloam."],
  ["circuits", "Circuits", "The zero knowledge circuits behind every proof. Gloam's circuits, used by Cloak as they are."],
  ["private", "Private balances and trading", "Cloak's vaults and the escrows that move money between them privately."],
  ["launches", "Sealed launches", "Token launches with sealed bids and one clearing price."],
  ["drops", "NFT drops", "Sealed NFT drops and auctions of existing NFTs."],
  ["token", "$CLOAK", "The token and its burner."],
  ["outside", "Outside contracts we use", "Code Cloak relies on but didn't write."],
  ["testnet", "On testnet, in testing", "Not on mainnet. Each one goes to mainnet only after its testnet checks pass."],
];

const NAV: [string, string][] = [
  ["overview", "Overview"],
  ["contracts", "Contracts"],
  ["roles", "Who controls what"],
  ["reviews", "Reviews"],
  ["report", "Report a bug"],
  ["retired", "Retired contracts"],
];

const LABEL: Record<Status, string> = { audited: "Audited", pending: "Not audited", outside: "Third party", testing: "Testnet only", legacy: "Legacy", retired: "Retired" };

function Badge({ s }: { s: Status }) {
  return <span className={`sec-badge sec-${s}`}>{LABEL[s]}</span>;
}

/** The box-and-arrow mark: this opens another page. */
function Ext() {
  return (
    <svg className="sec-ext" width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path d="M9 2.5h4.5V7M13.2 2.8 7.5 8.5M12 9.5V13a.5.5 0 0 1-.5.5h-8A.5.5 0 0 1 3 13V5a.5.5 0 0 1 .5-.5H7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Who wrote it, with Gloam's name opening Gloam's own security and contracts page. */
function By({ by }: { by: string }) {
  if (!by.startsWith("Gloam")) return <>{by}</>;
  const gloam = <a href={GLOAM_SECURITY} target="_blank" rel="noreferrer">Gloam</a>;
  return by === "Gloam" ? <>Powered by {gloam}</> : <>{gloam}{by.slice(5)}</>;
}

function Addr({ a, testnet }: { a: string; testnet?: boolean }) {
  return (
    <a className="sec-addr" href={`${testnet ? TESTNET_EXPLORER : MAINNET_EXPLORER}/address/${a}`} target="_blank" rel="noreferrer" title={`Open ${a} in the explorer`}>
      <code>{a.slice(0, 6)}…{a.slice(-4)}</code>
      <Ext />
    </a>
  );
}

function Row({ c }: { c: Contract }) {
  return (
    <div className="sec-row">
      <div className="sec-row-head">
        <div className="sec-name">
          <b>{c.name}</b>
          {c.by && <span className="sec-by"><By by={c.by} /></span>}
        </div>
        <div className="sec-row-meta">
          {c.address ? <Addr a={c.address} testnet={c.group === "testnet"} /> : c.per ? <span className="sec-per">{c.per}</span> : null}
          <Badge s={c.status} />
        </div>
      </div>
      <p className="sec-what">{c.what}</p>
      <p className="sec-control"><span className="sec-k">Control</span>{c.control}</p>
      {c.status === "legacy" && c.replacedBy && <p className="sec-note">Replaced by {c.replacedBy}. It stays on chain and keeps serving what was made with it, but nothing new goes through it.</p>}
      {c.note && <p className="sec-note">{c.note}</p>}
      {c.fns.length > 0 && (
        <details className="sec-fns">
          <summary>{c.fns.length} functions that change state</summary>
          <div className="sec-fn-list">{c.fns.map((f) => <code key={f}>{f}</code>)}</div>
        </details>
      )}
    </div>
  );
}

const PHAGE = <a href="https://phagesecurity.com" target="_blank" rel="noreferrer">Phage Security</a>;
const SHIELDARA = <a href="https://shieldara.xyz" target="_blank" rel="noreferrer">Shieldara</a>;

const X = ({ h }: { h: string }) => <a href={`https://x.com/${h}`} target="_blank" rel="noreferrer">@{h}</a>;

/** One outside firm. `kind` says exactly what the work was: only `audit` ones are audits. */
interface Firm { logo: string; name: string; href?: string; kind: string; audit?: boolean; date: string; what: React.ReactNode; links?: React.ReactNode }
// kept apart on purpose (Bob, Dec 23): who reviewed Cloak's contracts, who audited the vault underneath, and who sent findings
const FIRMS: { id?: string; title: string; blurb: string; firms: Firm[] }[] = [
  {
    title: "Cloak's own contracts",
    blurb: "Two outside firms went through the contracts Cloak wrote.",
    firms: [
      { logo: "shieldara", name: "Shieldara", href: "https://shieldara.xyz", kind: "External audit", audit: true, date: "Dec 2026", what: "10 findings, 3 High and no Critical, all fixed and confirmed. Its fix review found one more, on Ramses launches. We changed that code after the report and Shieldara hasn't checked the change, so those launches stay closed for now.", links: <><a href={SHIELDARA_PDF} target="_blank" rel="noreferrer">Read the report</a><X h="shieldarasec" /></> },
      { logo: "phage", name: "Phage Security", href: "https://phagesecurity.com", kind: "AI security review", date: "Dec 15, 2026", what: "Led by Pyro, CEO. 23 findings, 8 High and no Critical, each fixed or decided since. The report covers the code before the fixes.", links: <><a href={PHAGE_PDF} target="_blank" rel="noreferrer">Read the report</a><X h="PhageSec" /><X h="0x3b33" /></> },
    ],
  },
  {
    title: "Gloam's vault, which Cloak runs on",
    blurb: "Done for Gloam. It doesn't cover Cloak's contracts.",
    firms: [
      { logo: "kann", name: "Kann Audits", href: KANN_PDF, kind: "External audit of Gloam's vault", audit: true, date: "Nov 1, 2026", what: "No Critical, High or Medium findings. Gloam's routers, owner guard, generated verifiers and circuits weren't part of it.", links: <a href={KANN_PDF} target="_blank" rel="noreferrer">Read the report</a> },
    ],
  },
  {
    id: "thanks",
    title: "Independent security research",
    blurb: "They sent us findings privately. None of these were audits. Thank you.",
    firms: [
      { logo: "shieldify", name: "Shieldify Security", href: "https://x.com/shieldifysec", kind: "Findings", date: "Nov 8, 2026", what: "Sealed bids and the batcher's price window. Both led to fixes." },
      { logo: "proovant", name: "Proovant", href: "https://x.com/proovant_ai", kind: "Findings, AI assisted", date: "Nov 7, 2026", what: "Run by Haider Ali. 12 findings on the first launch and drop contracts, all fixed or decided." },
      { logo: "kupiasec", name: "KupiaSec", kind: "Findings", date: "Nov 6, 2026", what: "A price window weakness in Cloak v1's batcher. v2 was built with the fix." },
    ],
  },
];

function FirmCard({ f }: { f: Firm }) {
  return (
    <div className="sec-firm">
      <div className="sec-firm-top">
        <img src={`/auditors/${f.logo}.webp`} alt={`${f.name} logo`} width={56} height={56} loading="lazy" />
        <div>
          <b>{f.href ? <a href={f.href} target="_blank" rel="noreferrer">{f.name}</a> : f.name}</b>
          <span className={`sec-badge ${f.audit ? "sec-audited" : "sec-outside"}`}>{f.kind}</span>
        </div>
      </div>
      <p>{f.what}</p>
      <div className="sec-firm-foot"><span className="mute">{f.date}</span>{f.links}</div>
    </div>
  );
}

const CHECKS: [string, string, string][] = [
  ["Dec 12, 2026", "Final sweep", "Three reviewers new to the code checked the contracts, the off-chain code, and the builds and tests. No Critical, High or Medium findings in the contracts. The off-chain High and Medium findings were fixed."],
  ["Dec 11, 2026", "Post-quantum baseline review", "The new contracts, the relay, the SDK, the MCP server and the deploy script. Five findings, all fixed, then every flow run on a fork of mainnet with real proofs."],
  ["Nov 14, 2026", "Elysium chain review", "Our contracts checked against how Elysium differs from Ethereum, measured on chain. Two Low findings, both decided."],
  ["Nov 10, 2026", "Code review", "Five findings. Three fixed with tests, two needed no change."],
  ["Nov 9, 2026", "Stress test", "An overnight stress test of the contracts, the relay and the site on testnet. Every finding fixed or decided."],
  ["Oct 11, 2026", "Gloam's circuits", "An independent review for Gloam. No way found to steal, inflate, double spend or redirect funds. Every finding fixed or switched off."],
];

export function Security() {
  const [on, setOn] = useState("overview");
  useEffect(() => {
    const obs = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setOn(e.target.id)), { rootMargin: "-80px 0px -70% 0px" });
    NAV.forEach(([id]) => { const el = document.getElementById(id); if (el) obs.observe(el); });
    if (location.hash) setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView(), 50);
    return () => obs.disconnect();
  }, []);
  // back to the page the visitor came from (usually the footer link), else home
  const back = (e: React.MouseEvent) => {
    const fromSite = (history.state as { inApp?: boolean } | null)?.inApp || document.referrer.startsWith(location.origin);
    if (fromSite && history.length > 1) { e.preventDefault(); history.back(); }
  };
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    history.replaceState(history.state, "", `#${id}`);
  };
  // retired contracts stay listed, but aren't counted as in use
  const live = CONTRACTS.filter((c) => c.group !== "testnet" && c.status !== "retired");
  const retired = CONTRACTS.filter((c) => c.status === "retired");
  const count = (s: Status) => live.filter((c) => c.status === s).length;

  return (
    <>
    <div className="wrap docs sec">
      <nav className="docs-nav">
        <a className="sec-back" href="/" onClick={back}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>Back
        </a>
        <div className="eyebrow">Security</div>
        {NAV.map(([id, label]) => <a key={id} href={`#${id}`} className={on === id ? "on" : ""} onClick={go(id)}>{label}</a>)}
      </nav>
      <article className="doc">
        <h1 id="overview">Security</h1>
        <p className="sec-lede">
          Cloak runs on Gloam's shielded vault, audited by Kann Audits. {SHIELDARA} audited Cloak's own contracts
          and {PHAGE} reviewed them with its AI bug hunter. The fixes are live, and Shieldara confirmed the ones for its 10 findings. Newer code hasn't been audited, so deposit caps stay on.
        </p>
        <div className="sec-actions">
          <a className="btn btn-ink" href={SHIELDARA_PDF} target="_blank" rel="noreferrer">Shieldara's report</a>
          <a className="btn btn-ink" href={PHAGE_PDF} target="_blank" rel="noreferrer">Phage Security's report</a>
          <a className="btn btn-ghost" href={KANN_PDF} target="_blank" rel="noreferrer">Gloam's audit report (Kann)</a>
          <a className="btn btn-ghost" href="#report" onClick={go("report")}>Report a bug</a>
        </div>

        <dl className="sec-counts">
          <div><dd>{live.length}</dd><dt>Contracts and circuits in use</dt></div>
          <div><dd>{count("audited")}</dd><dt>Audited</dt></div>
          <div><dd>{count("pending")}</dd><dt>Not audited</dt></div>
          <div><dd>{count("outside")}</dd><dt>Third party</dt></div>
        </dl>

        <div className="sec-callout">
          <b>What nobody can do, including us</b>
          <ul>
            <li>Move your money. A note leaves a vault only with its owner's zero knowledge proof.</li>
            <li>Swap a proof checker in any vault. The owner guards don't allow it.</li>
            <li>Change a rule in secret. Loosening one waits a public 3 days. Tightening one is instant.</li>
            <li>Redirect a relayed transaction. The relay can only send it, delay it or refuse it.</li>
          </ul>
        </div>

        <h2 id="contracts">Contracts</h2>
        <p>
          Everything Cloak uses on Elysium mainnet, whoever wrote it. Addresses open in Elysium's explorer. "Audited"
          means an outside firm checked it and its fixes. Anything changed later is noted on the contract. "Not audited" means no outside firm has. Source and tests are on <a href={GITHUB} target="_blank" rel="noreferrer">GitHub</a>.
        </p>
        {GROUPS.filter(([g]) => !(IS_MAINNET && g === "testnet")).map(([g, title, blurb], gi) => {
          const rows = CONTRACTS.filter((c) => c.group === g && c.status !== "retired");
          if (!rows.length) return null;
          return (
            <section key={g} className="sec-group">
              <div className="sec-group-head">
                <span className="sec-group-n">{String(gi + 1).padStart(2, "0")}</span>
                <div>
                  <h3>{title}</h3>
                  <p className="mute">{blurb}</p>
                </div>
                <span className="sec-group-count">{rows.length} {rows.length === 1 ? "contract" : "contracts"}</span>
              </div>
              {g === "gloam" && (
                <p className="sec-note">
                  Audit by Kann Audits, Nov 1, 2026. <a href={KANN_PDF} target="_blank" rel="noreferrer">Read the report</a> or <a href={GLOAM_SECURITY} target="_blank" rel="noreferrer">Gloam's security page</a>.
                </p>
              )}
              <div className="sec-rows">{rows.map((c) => <Row key={c.name} c={c} />)}</div>
            </section>
          );
        })}

        <h2 id="roles">Who controls what</h2>
        <table>
          <tbody>
            <tr><td>Owner wallet<br /><Addr a="0x430c0A8547674ac2Fc09ad55eaF71FaAfB6bDf16" /></td><td>Owns the launch rules and the trade fee, controls both vault guards, and can pause new launch admissions. Holds only gas. Moving to a 2 of 3 Safe.</td></tr>
            <tr><td>Treasury<br /><Addr a="0xBB5Df281F605B886C3a4E73ECD6560847719936b" /></td><td>Receives fees. Never signs for the protocol.</td></tr>
            <tr><td>Keeper<br /><Addr a="0x4039F9dD5198108e417A6e568D53b4A8Fd0F5442" /></td><td>Reveals, settles and relays. Holds no role. If its key leaked, only its gas would be at risk. Anyone can do its job.</td></tr>
            <tr><td>Deployer<br /><Addr a="0xBCB87773362387812532a1403d8F75D4E13F259d" /></td><td>Used once on deploy day. Handed every role to the owner and holds nothing.</td></tr>
          </tbody>
        </table>
        <p>
          Rule changes that loosen anything are queued on chain, wait 3 days in public and lapse after 14 days if nobody
          executes them. Gloam's vault is controlled by Gloam, the same way.
        </p>

        <h2 id="reviews">Reviews</h2>
        {FIRMS.map((g) => (
          <section key={g.title} id={g.id} className="sec-firms">
            <h3>{g.title}</h3>
            <p className="mute">{g.blurb}</p>
            <div className="sec-reviews">{g.firms.map((f) => <FirmCard key={f.name} f={f} />)}</div>
          </section>
        ))}
        <details className="sec-checks">
          <summary>Other checks along the way</summary>
          <div className="sec-log">
            {CHECKS.map(([d, t, what]) => <div key={t} className="sec-log-row"><span className="mute">{d}</span><div><b>{t}</b><p>{what}</p></div></div>)}
          </div>
        </details>
        <p>The review log is in <a href={SECURITY_MD} target="_blank" rel="noreferrer">SECURITY.md</a>.</p>

        <h2 id="report">Report a bug</h2>
        <p>Tell us privately, and please don't post details until a fix ships.</p>
        <table>
          <tbody>
            <tr><td>Email</td><td><a href={`mailto:${EMAIL}`}>{EMAIL}</a></td></tr>
            <tr><td>Direct message</td><td><a href={X_URL} target="_blank" rel="noreferrer">@cloakonelysium on X</a></td></tr>
            <tr><td>Private advisory</td><td><a href={ADVISORY} target="_blank" rel="noreferrer">On GitHub</a></td></tr>
            <tr><td>Policy</td><td><a href={`${SECURITY_MD}#reporting-a-vulnerability`} target="_blank" rel="noreferrer">SECURITY.md</a></td></tr>
          </tbody>
        </table>
        <p>
          A proof of concept helps most, as a forge test or a run on a local chain or testnet. Never test against mainnet
          funds. We reply within 3 days and credit you once the fix ships, if you'd like. Issues in Gloam's vault,
          circuits or keys go to <a href={GLOAM_SECURITY} target="_blank" rel="noreferrer">Gloam</a>. There is no paid bug
          bounty yet.
        </p>
        <p className="mute">See also the <Link to="/docs#limits">limits and threat model</Link>.</p>

        <h2 id="retired">Retired contracts</h2>
        <p>Cloak no longer uses these. They stay on chain, untouched.</p>
        <div className="sec-retired-list">
          {retired.map((c) => <div key={c.address}><span>{c.name}</span>{c.address && <Addr a={c.address} />}</div>)}
        </div>
      </article>
    </div>
    <Footer />
    </>
  );
}
