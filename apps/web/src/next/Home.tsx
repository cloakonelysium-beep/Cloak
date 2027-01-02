import { useEffect } from "react";
import { BASELINE, GLOAM } from "../config";
import { ComingBack } from "../comingBack";
import { useGloak } from "../gloak";
import { markDone } from "../guide";
import { usePrivateBalances } from "../balances";
import { LegacyMove, Tips, amountOf, dollars, useAssets, useHypeUsd, valueUsd } from "../pages/Portfolio";
import { useMyAddress } from "../payee";
import { Link } from "../router";
import { Skel } from "../skel";
import { useApp } from "../state";
import { Icon, TokenIcon } from "../ui";
import { SignIn } from "./parts";
import { setHide, useHide, usePro } from "./mode";

const S = (d: string) => <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const SEND = S("M7 17L17 7M8 7h9v9");
const DOWN = S("M12 5v14M6 13l6 6 6-6");
const SWAP = S("M7 8h12l-3-3M17 16H5l3 3");

type Act = [string, JSX.Element, string];
const SIMPLE: Act[] = [["Deposit", DOWN, "/app/deposit"], ["Send", SEND, "/app/portfolio/send"], ["Swap", SWAP, "/app/trade"]];
const PRO: Act[] = [
  ["Shield", <Icon.shield size={24} />, "/app/portfolio/shield"],
  ["Send", SEND, "/app/portfolio/send"],
  ["Withdraw", <Icon.wallet size={24} />, "/app/portfolio/withdraw"],
  ...(GLOAM?.receive ? ([["Receive", DOWN, "/app/deposit/receive"], ["Bridge", <Icon.bridge size={24} />, "/app/deposit/bridge"], ["Card", S("M4 5.500h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM3 10h18M7 15h4"), "/app/deposit/card"]] as Act[]) : []),
  ["Address", <Icon.copy size={22} />, "/app/deposit/private"],
];

/** Copies the private address: one small button beside the balance. */
function useCopyAddress() {
  const { privAddress, toast } = useApp();
  const mine = useMyAddress(privAddress ?? "");
  const copy = async () => {
    const a = await mine.get();
    // some browsers refuse a copy that comes seconds after the click: the address is ready by then, one more press away
    const ok = await (navigator.clipboard?.writeText(a.text) ?? Promise.reject()).then(() => true, () => false);
    toast(!ok ? "Your address is ready. Press copy again." : a.full ? "Full address copied. Your short one isn't ready yet. Both pay you." : "Address copied. Share it to get paid privately.");
  };
  return { copy, busy: mine.busy };
}

export function Home() {
  const { priv } = useApp();
  const pro = usePro();
  const hide = useHide();
  const assets = useAssets();
  const { bals, arriving, refresh, loaded, synced } = usePrivateBalances();
  const px = useHypeUsd();
  const gloak = useGloak();
  const { copy, busy } = useCopyAddress();
  const anyHeld = Object.values(bals).some((b) => b > 0n);
  useEffect(() => { document.title = "Cloak"; }, []);
  useEffect(() => {
    if (anyHeld) markDone("shield");
  }, [anyHeld]);

  // what's held, biggest dollar value first; what's arriving shows with it
  const held = assets
    .filter((a) => (bals[a.key] ?? 0n) > 0n || (arriving[a.key] ?? 0n) > 0n)
    .map((a) => ({ a, bal: bals[a.key] ?? 0n, v: valueUsd(a, bals[a.key] ?? 0n, px) }))
    .sort((x, y) => (y.v ?? -1) - (x.v ?? -1));
  const total = held.reduce((s, h) => s + (h.v ?? 0), 0);
  const waiting = !!priv && (!loaded || (px === null && held.some((h) => h.a.kind !== "stable")));
  const show = (s: string) => (hide ? "••••" : s);
  return (
    <div className={`nx-col nx-home ${pro ? "pro" : ""}`}>
      <section className="nx-glass" aria-label="Private balance">
        <div className="nx-glass-top">
          <h1>Private balance{priv && <button onClick={copy} disabled={busy} title="Copy my private address" aria-label="Copy my private address"><Icon.copy size={17} /></button>}</h1>
          {priv && <button onClick={() => setHide(!hide)} aria-label={hide ? "Show amounts" : "Hide amounts"} aria-pressed={hide}>{hide ? S("M3 9.500c2.200 3 5.200 4.800 9 4.800s6.800-1.800 9-4.800M6 13l-1.800 2.600M12 14.500v3M18 13l1.800 2.600") : <Icon.eye size={22} />}</button>}
        </div>
        <div>
          <div className="nx-money">{waiting ? <Skel w="5ch" /> : show(dollars(priv ? total : 0))}</div>
          {waiting ? <p>The first time on a device can take a minute.</p> : priv && !synced ? <p className="updating">Updating</p> : held.some((h) => h.v === null) ? <p>Some tokens have no price yet.</p> : null}
        </div>
      </section>

      {!priv ? <SignIn to="see your money" /> : (
        <>
          <ComingBack />
          <nav className="nx-acts" aria-label="Actions">{(pro ? PRO : SIMPLE).map(([label, icon, to]) => <Link key={label} to={to}><span>{icon}</span>{label}</Link>)}</nav>
          <section className="nx-card nx-assets" aria-label="Assets" aria-busy={!loaded}>
            {!loaded ? [0, 1, 2].map((i) => <div key={i} className="nx-row"><Skel w={40} h={40} round /><span className="nm"><Skel w="6ch" /></span><span className="amt"><Skel w="8ch" /><Skel w="5ch" h={11} /></span></div>)
              : !held.length ? <p className="nx-empty">Nothing here yet. Press Deposit to add money.</p>
              : held.map(({ a, bal, v }) => (
                <div key={a.key} className="nx-row">
                  <TokenIcon symbol={a.symbol} token={a.iconToken} size={40} />
                  <span className="nm"><b>{a.symbol}</b>{gloak.is(a.key) && <i>private only</i>}{(arriving[a.key] ?? 0n) > 0n && <i className="updating">+{show(amountOf(a, arriving[a.key]!))} arriving</i>}</span>
                  {pro && (
                    <span className="does">
                      {(a.kind === "hype" || a.market) && <Link to={a.kind === "hype" ? "/app/trade" : `/app/trade?token=${a.key}&side=sell`} className="nx-mini">Swap</Link>}
                      <Link to={`/app/portfolio/withdraw?token=${a.key}`} className="nx-mini">Withdraw</Link>
                    </span>
                  )}
                  <span className="amt"><b>{show(v === null ? amountOf(a, bal) : dollars(v))}</b>{v !== null && <i>{show(amountOf(a, bal))}</i>}</span>
                </div>
              ))}
          </section>
          {BASELINE && BASELINE.legacyVaults.length > 0 && <LegacyMove onMoved={refresh} />}
          {pro && <Tips />}
        </>
      )}
    </div>
  );
}
