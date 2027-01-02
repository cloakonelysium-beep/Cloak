import { CHAIN_ID, GLOAM, txLink } from "../config";
import { shows } from "../features";
import { GloakWithdrawNote } from "../gloak";
import { toUnits } from "../format";
import { MoveNote, amountOf, useMove, type Kind } from "../pages/Portfolio";
import { PayeePreview } from "../payee";
import { RecipientNote, RetiredNote } from "../recipient";
import { Link } from "../router";
import { useApp } from "../state";
import { Icon } from "../ui";
import { Amount, Chips, Fold, Page, Seen, SignIn } from "./parts";

const WORD: Record<Kind, string> = { shield: "Shield", send: "Send", withdraw: "Withdraw" };
const SPANS: [number, string][] = [[3600, "1 hour"], [6 * 3600, "6 hours"], [24 * 3600, "24 hours"]];

/** Shield, send or withdraw: the same actions as before (useMove), drawn as one big amount and one button. */
export function MoveForm({ kind }: { kind: Kind }) {
  const m = useMove(kind);
  const { connect } = useApp();
  const { priv, wallet, list, options, cur, have, setAsset, amt, setAmt, to, setTo, payee, spread, setSpread, windowSecs, setWindowSecs, busy, res, setRes, gloak, caps, readAmt, useMax, act } = m;
  if (!priv) return <SignIn to={kind === "shield" ? "add money" : "send money"} />;
  if (kind === "shield" && !wallet)
    return (
      <div className="nx-card nx-signin">
        <span className="nx-dot"><Icon.wallet size={22} /></span>
        <p>This moves money in from a wallet. Use one, or have money sent to your address.</p>
        <button className="btn btn-ink btn-lg btn-block" onClick={() => connect()}>Use a wallet</button>
        {GLOAM?.receive && <Link to="/app/deposit/receive" className="btn btn-ghost btn-block">Get an address</Link>}
      </div>
    );
  if (res.ok)
    return (
      <div className="nx-done" role="status">
        <span><Icon.check size={40} /></span>
        <p>{res.ok}</p>
        {res.tx && txLink(res.tx) && <a className="link small" href={txLink(res.tx)} target="_blank" rel="noreferrer">View transaction ↗</a>}
        <Link to="/app" className="btn btn-ink btn-lg btn-block">Done</Link>
        <button className="btn btn-text" onClick={() => { setRes({}); setAmt(""); }}>{WORD[kind]} more</button>
      </div>
    );
  if (kind !== "shield" && !list.length)
    return (
      <div className="nx-card nx-signin">
        <span className="nx-dot"><Icon.wallet size={22} /></span>
        <p>Nothing in your private balance yet.</p>
        <Link to="/app/deposit" className="btn btn-ink btn-lg btn-block">Deposit</Link>
      </div>
    );
  return (
    <div className="nx-form">
      <Amount value={amt} onChange={setAmt}>
        {cur && have !== undefined ? <>{amountOf(cur, have)} {cur.symbol} {kind === "shield" ? "in your wallet" : "private"}<button onClick={useMax}>Max</button></> : "…"}
      </Amount>
      <Chips options={options} value={cur?.key} onChange={(k) => { setAsset(k); setAmt(""); setRes({}); }} />
      {/* the vault's caps on this token, read from the chain, shown before anyone tries more (Bob, Dec 6) */}
      {kind === "shield" && cur && caps && (
        <p className="nx-line">{caps.left === 0n ? `The private vault for ${cur.symbol} is full right now. Its cap rises as Cloak and Gloam grow.` : `Up to ${amountOf(cur, caps.perDeposit)} ${cur.symbol} per deposit, room for ${amountOf(cur, caps.left)} more`}</p>
      )}
      {kind === "shield" && cur?.key === "HYPE" && have === 0n && CHAIN_ID === 99801 && <p className="nx-line">No HYPE in this wallet yet. <a className="link" href="https://elysium.kinetiq.xyz/testnet-faucet" target="_blank" rel="noreferrer">Get free testnet HYPE</a></p>}
      {kind !== "shield" && (
        <div>
          <input className="nx-input" value={to} onChange={(e) => setTo(e.target.value.trim())} aria-label={kind === "send" ? "Private address" : "Wallet address"} placeholder={kind === "send" ? `Private address${shows("names") ? " or @name" : ""}` : "0x address or name.ely"} />
          {kind === "send" && <PayeePreview st={payee} />}
          {kind === "send" && <RetiredNote to={to} />}
          {kind === "withdraw" && <RecipientNote input={to} />}
        </div>
      )}
      {kind === "withdraw" && cur && (
        <>
          <label className="nx-check">Send in pieces over time<input type="checkbox" checked={spread} onChange={(e) => setSpread(e.target.checked)} /></label>
          {spread && (
            <>
              <div className="nx-chips" role="group" aria-label="Over how long">{SPANS.map(([s, t]) => <button key={s} className={`text ${windowSecs === s ? "on" : ""}`} aria-pressed={windowSecs === s} onClick={() => setWindowSecs(s)}>{t}</button>)}</div>
              <p className="nx-line">3 pieces of different sizes at random times, so what comes out doesn't match what went in. It costs the same as one withdrawal.</p>
            </>
          )}
        </>
      )}
      {kind === "withdraw" && cur && gloak.is(cur.key) && <GloakWithdrawNote amount={(() => { try { return toUnits(amt, cur.decimals); } catch { return 0n; } })()} info={gloak.info} />}
      {kind === "withdraw" ? <Seen pub>Amount and address show. Fee {m.feePct}</Seen> : kind === "shield" ? <Seen pub>People see it go in. After that it's private</Seen> : <Seen>Nobody sees who or how much</Seen>}
      {res.err && <div className="err" role="alert">{res.err}</div>}
      <button className="btn btn-ink btn-lg btn-block" disabled={!!busy || !cur} onClick={act} aria-live="polite">{busy || `${WORD[kind]} ${readAmt}`.trim()}</button>
      <Fold title="How it works"><MoveNote m={m} /></Fold>
    </div>
  );
}

export const Shield = () => <Page title="From my wallet" back="/app/deposit"><MoveForm kind="shield" /></Page>;
