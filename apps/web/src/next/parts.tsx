import { useState, type ReactNode } from "react";
import type { Address } from "viem";
import { SIGN_INS } from "../features";
import { Link } from "../router";
import { useApp } from "../state";
import { TokenSheet, type PickerOption } from "../tokenPicker";
import { Icon, TokenIcon } from "../ui";

/** One page of the new design: a back arrow, a title, and a narrow column. */
export function Page({ title, back = "/app", children }: { title: string; back?: string; children: ReactNode }) {
  return (
    <div className="nx-col nx-page">
      <div className="nx-head">
        <Link to={back} className="nx-back" aria-label="Back"><svg viewBox="0 0 24 24" width={26} height={26} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg></Link>
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}

/** In place of a page that needs the private account. */
export function SignIn({ to }: { to: string }) {
  const { wallet, unlock, unlocking, unlockStep } = useApp();
  return (
    <div className="nx-card nx-signin">
      <span className="nx-dot"><Icon.lock size={22} /></span>
      <p>{wallet ? `Sign one message to ${to}. It's free.` : `Sign in with ${SIGN_INS} to ${to}.`}</p>
      <button className="btn btn-ink btn-lg btn-block" disabled={unlocking} onClick={() => void unlock()}>{unlocking ? unlockStep || "Signing in…" : wallet ? "Unlock" : "Sign in"}</button>
      {wallet && <p className="small mute">The first time on this device your wallet asks twice for the same message. That checks it signs the same way every time, so you always get the same account.</p>}
    </div>
  );
}

/** The big number in the middle of a form. */
export function Amount({ value, onChange, children, placeholder = "0" }: { value: string; onChange: (v: string) => void; children?: ReactNode; placeholder?: string }) {
  return (
    <div className="nx-amount">
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" placeholder={placeholder} aria-label="Amount" style={{ fontSize: value.length > 9 ? Math.max(28, Math.round(560 / value.length)) : undefined }} />
      <div className="nx-under">{children}</div>
    </div>
  );
}

/** The tokens to choose from as round chips, the rest behind More with search. */
export function Chips<K extends string>({ options, value, onChange }: { options: PickerOption<K>[]; value?: K; onChange: (k: K) => void }) {
  const [sheet, setSheet] = useState(false);
  const first = options.slice(0, 3);
  const cur = options.find((o) => o.a.key === value);
  const shown = cur && !first.includes(cur) ? [...first.slice(0, 2), cur] : first;
  return (
    <div className="nx-chips" role="group" aria-label="Token">
      {shown.map((o) => <button key={o.a.key} className={o.a.key === value ? "on" : ""} aria-pressed={o.a.key === value} onClick={() => onChange(o.a.key)}><TokenIcon symbol={o.a.symbol} token={o.a.iconToken} size={26} />{o.a.symbol}</button>)}
      {options.length > shown.length && <button className="plain" onClick={() => setSheet(true)}>More</button>}
      {sheet && <TokenSheet title="Pick a token" tokens={options.map((o) => ({ key: o.a.key, symbol: o.a.symbol, name: o.a.name, iconToken: o.a.iconToken as Address | undefined, bal: o.sub }))} value={value} onPick={(k) => onChange(k as K)} onClose={() => setSheet(false)} />}
    </div>
  );
}

/** One line on what the chain shows, tagged Private or Public. */
export function Seen({ pub, children }: { pub?: boolean; children: ReactNode }) {
  return <p className="nx-seen"><span className={pub ? "pub" : ""}>{pub ? "Public" : "Private"}</span>{children}</p>;
}

export function Fold({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return <details className="nx-fold" open={open}><summary>{title}<Icon.chev size={14} /></summary><div>{children}</div></details>;
}
