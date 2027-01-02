import { useEffect, type ReactNode } from "react";
import { formatUnits } from "viem";
import { readAmount } from "../format";
import { TOKEN_DECIMALS } from "../links";
import { IDEAS, LinkResult, useLinkTokens, useLinks } from "../pages/Links";
import { RetiredNote } from "../recipient";
import { Link } from "../router";
import { MoveForm } from "./Move";
import { Amount, Chips, Fold, Page, Seen } from "./parts";

const S = (d: string) => <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
/** Each format as a small colored tile: a short name, an icon and a tint. */
const LOOK: Record<string, [string, string, string]> = {
  gift: ["Gift", "M4 11h16v9H4zM3 7.500h18V11H3zM12 7.500V20M12 7.500C9 7.500 7.500 6.500 7.500 5S9 3 10 3.500s2 4 2 4 1-3.500 2-4 2.500 0 2.500 1.500-1.500 2.500-4.500 2.500z", "teal"],
  riddle: ["Riddle", "M9 9a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.400M12 17.500h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "amber"],
  envelope: ["Red envelope", "M6 3h12v18H6zM6 8c2 2 4 3 6 3s4-1 6-3M12 11v2.500M10.500 13.500h3v3h-3z", "red"],
  gas: ["First gas", "M12 3.500s6 6.200 6 10.500a6 6 0 0 1-12 0c0-4.300 6-10.500 6-10.500z", "plain"],
  invoice: ["Invoice", "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", "teal"],
  tips: ["Tip jar", "M7 7h10l1 3v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-9zM8 3.500h8V7H8zM12 11.500v5M10 14h4", "amber"],
  split: ["Split a bill", "M12 3v18M4 8l4 4-4 4M20 8l-4 4 4 4", "plain"],
};

const TABS: [string, string][] = [["/app/portfolio/send", "Private"], ["/app/portfolio/withdraw", "Wallet"], ["/app/links", "Link"]];
function SendPage({ at, children }: { at: string; children: ReactNode }) {
  useEffect(() => { document.title = "Cloak · Send"; }, []);
  return (
    <Page title="Where is it going?">
      <nav className="nx-switch" aria-label="Where it goes">{TABS.map(([to, t]) => <Link key={to} to={to} className={at === to ? "on" : ""} aria-current={at === to ? "page" : undefined}>{t}</Link>)}</nav>
      {children}
    </Page>
  );
}
export const SendPrivate = () => <SendPage at="/app/portfolio/send"><MoveForm key="send" kind="send" /></SendPage>;
export const SendWallet = () => <SendPage at="/app/portfolio/withdraw"><MoveForm key="withdraw" kind="withdraw" /></SendPage>;

type L = ReturnType<typeof useLinks>;
function Ideas({ l, tab }: { l: L; tab: "send" | "request" }) {
  return (
    <div className="nx-ideas">
      {IDEAS.filter((i) => i.tab === tab).map((i) => (
        <button key={i.id} className={`${LOOK[i.id][2]} ${l.picked === i.id ? "on" : ""}`} aria-pressed={l.picked === i.id} title={i.text} onClick={() => l.pickIdea(i)}>{S(LOOK[i.id][1])}{LOOK[i.id][0]}</button>
      ))}
    </div>
  );
}
function Made({ l, children }: { l: L; children?: ReactNode }) {
  return (
    <div className="nx-form">
      <LinkResult url={l.made!.url} title={l.made!.title} passcode={l.made!.passcode} shareText={l.made!.share} />
      {children}
      <Link to="/app/transactions?view=links" className="btn btn-ink btn-lg btn-block">See my links</Link>
      <button className="btn btn-text" onClick={() => l.setMade(null)}>Make another</button>
    </div>
  );
}
const signLabel = (l: L) => (l.unlocking ? "Signing in…" : l.wallet ? "Unlock" : "Sign in");

/** Money as a link: templates first, then the amount and a message. */
export function SendLink() {
  const l = useLinks("send");
  const { sf, setS } = l;
  const options = useLinkTokens(sf.token, l.bals);
  const dec = TOKEN_DECIMALS[sf.token];
  const have = l.bals[sf.token];
  const n = Math.max(1, Number(sf.shares) || 1);
  if (l.made) return <SendPage at="/app/links"><Made l={l}><Seen>Take it back any time until it's claimed</Seen></Made></SendPage>;
  return (
    <SendPage at="/app/links">
      <div className="nx-form" id="link-form">
        <Ideas l={l} tab="send" />
        <Amount value={sf.amt} onChange={(v) => setS("amt", v)}>{have !== undefined ? `${options.find((o) => o.a.key === sf.token)?.sub ?? ""}` : "From your private balance"}</Amount>
        <Chips options={options} value={sf.token} onChange={(t) => setS("token", t)} />
        <input className="nx-input" value={sf.message} onChange={(e) => setS("message", e.target.value)} maxLength={140} placeholder="Message" aria-label="Message" />
        {n > 1 && (
          <div className="nx-check">Split between people
            <span className="nx-step">
              <button aria-label="Fewer people" onClick={() => setS("shares", String(n - 1))}>−</button><b>{n}</b><button aria-label="More people" disabled={n >= 20} onClick={() => setS("shares", String(n + 1))}>+</button>
            </span>
          </div>
        )}
        <label className="nx-check">Lock with a passcode or riddle<input type="checkbox" checked={sf.lock} onChange={(e) => setS("lock", e.target.checked)} /></label>
        {sf.lock && (
          <>
            <input className="nx-input" value={sf.hint} onChange={(e) => setS("hint", e.target.value)} maxLength={120} placeholder="Riddle, if you like" aria-label="Riddle" />
            <input className="nx-input" value={sf.code} onChange={(e) => setS("code", e.target.value)} placeholder="Passcode or answer" aria-label="Passcode or answer" />
            <p className="nx-line">A short answer can be guessed by anyone who has the link. Use a phrase for real money.</p>
          </>
        )}
        <Fold title="More options">
          <input className="nx-input" value={sf.from} onChange={(e) => setS("from", e.target.value)} maxLength={40} placeholder="From, if you like" aria-label="From" />
          {n === 1 && <label className="nx-check">Split between people<input type="checkbox" checked={false} onChange={() => setS("shares", "2")} /></label>}
          {l.fee !== null && l.fee > 0n && <label className="nx-check">Cover the claim fee ({formatUnits(l.fee, dec)} {sf.token})<input type="checkbox" checked={sf.cover} onChange={(e) => setS("cover", e.target.checked)} /></label>}
        </Fold>
        <Seen>Treat the link like cash. Take it back until it's claimed</Seen>
        {l.err && <div className="err" role="alert">{l.err}</div>}
        <button className="btn btn-ink btn-lg btn-block" disabled={!!l.busy || l.unlocking} onClick={l.createClaim} aria-live="polite">{l.busy || (!l.priv ? signLabel(l) : readAmount(sf.amt, dec) ? `Create link for ${readAmount(sf.amt, dec)} ${sf.token}` : "Create link")}</button>
      </div>
    </SendPage>
  );
}

/** Asking to be paid with a link. */
export function Request() {
  const l = useLinks("request");
  const { rf, setR } = l;
  const options = useLinkTokens(rf.token, l.bals);
  useEffect(() => { document.title = "Cloak · Request payment"; }, []);
  return (
    <Page title="Request" back="/app/deposit">
      {l.made ? <Made l={l} /> : (
        <div className="nx-form" id="link-form">
          <Ideas l={l} tab="request" />
          <Amount value={rf.amt} onChange={(v) => setR("amt", v)}>Leave it empty to let them choose</Amount>
          <Chips options={options} value={rf.token} onChange={(t) => setR("token", t)} />
          <input className="nx-input" value={rf.note} onChange={(e) => setR("note", e.target.value)} maxLength={140} placeholder="What for" aria-label="What for" />
          <Fold title="More options" open={rf.payTo === "wallet"}>
            <input className="nx-input" value={rf.name} onChange={(e) => setR("name", e.target.value)} maxLength={40} placeholder="Your name, if you like" aria-label="Your name" />
            <div className="nx-check">Pay to
              <span className="nx-chips">{([["me", "Private"], ["wallet", "Wallet"]] as const).map(([k, t]) => <button key={k} className={`text ${rf.payTo === k ? "on" : ""}`} aria-pressed={rf.payTo === k} onClick={() => setR("payTo", k)}>{t}</button>)}</span>
            </div>
          </Fold>
          {rf.payTo === "wallet" && <div><input className="nx-input" value={rf.wallet} onChange={(e) => setR("wallet", e.target.value.trim())} placeholder="0x address" aria-label="Wallet address" /><RetiredNote to={rf.wallet} /></div>}
          {rf.payTo === "wallet" ? <Seen pub>The amount and your wallet show. Their wallet doesn't</Seen> : <Seen>Nobody sees who paid or how much</Seen>}
          {l.err && <div className="err" role="alert">{l.err}</div>}
          <button className="btn btn-ink btn-lg btn-block" disabled={l.unlocking || !!l.busy} onClick={l.createRequest}>{l.busy || (rf.payTo === "me" && !l.priv ? signLabel(l) : "Create link")}</button>
        </div>
      )}
    </Page>
  );
}
