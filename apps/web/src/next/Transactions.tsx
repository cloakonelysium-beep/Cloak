import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { useActivity, type ActKind } from "../activity";
import { txLink } from "../config";
import type { LinkRecord } from "../links";
import { checkLink, groupOf, sharesOf, YourLinks } from "../pages/Links";
import { Link, useRoute } from "../router";
import { useScheduled } from "../scheduled";
import { useApp } from "../state";
import { isWaiting, useMyLinks } from "./links";
import { useHide, usePro } from "./mode";
import { SignIn } from "./parts";

const S = (d: string) => <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const ICON = {
  in: S("M17 7L7 17M16 17H7V8"),
  out: S("M7 17L17 7M8 7h9v9"),
  swap: S("M7 8h12l-3-3M17 16H5l3 3"),
  link: S("M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"),
  wait: S("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.500V12l3 2"),
};
const NAME: Record<ActKind, string> = { shield: "Deposited", received: "Received", send: "Sent privately", withdraw: "Withdrew", swap: "Swapped", bid: "Sealed bid", vote: "Locked to vote", moved: "Moved" };
type Dir = "in" | "out" | "swap";
interface Row { id: string; at: number; icon: JSX.Element; title: string; sub: string; dir: Dir; amount: string; second?: string; tx?: string; open?: boolean }

const short = (s: string) => (s.length > 18 ? `${s.replace(/^cloak:/, "").slice(0, 6)}…${s.slice(-4)}` : s);
/** An amount at a readable length, without rounding a small one away. */
const trim = (s: string) => {
  const [i, f = ""] = s.split(".");
  const cut = f.slice(0, Number(i) > 0 ? 4 : Math.max(4, f.search(/[1-9]/) + 3)).replace(/0+$/, "");
  return `${Number(i).toLocaleString("en-US")}${cut ? `.${cut}` : ""}`;
};
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function day(t: number): string {
  const at = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((at(new Date()) - at(new Date(t))) / 86_400_000);
  return ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "long", year: ago > 300 ? "numeric" : undefined });
}

/** Everything this account did, and its payment links on a tab of their own so one nobody claimed never gets buried. */
export function Transactions() {
  const { priv } = useApp();
  const { query } = useRoute();
  const links = query.get("view") === "links";
  const { list, reload } = useMyLinks();
  const waiting = list.filter(isWaiting).length;
  useEffect(() => { document.title = "Cloak · Transactions"; }, []);
  return (
    <div className="nx-col nx-page">
      <div className="nx-head"><h1>Transactions</h1></div>
      <nav className="nx-switch" aria-label="Transactions or links">
        <Link to="/app/transactions" className={links ? "" : "on"} aria-current={links ? undefined : "page"}>All</Link>
        <Link to="/app/transactions?view=links" className={links ? "on" : ""} aria-current={links ? "page" : undefined}>Links{waiting > 0 && <span className="nx-badge">{waiting}</span>}</Link>
      </nav>
      {!priv ? <SignIn to="see your transactions" /> : links ? (
        <>
          <div className="nx-two"><Link to="/app/links" className="btn btn-ink">New link</Link><Link to="/app/deposit/request" className="btn btn-ghost">Request payment</Link></div>
          <YourLinks list={list} onChange={reload} grouped />
        </>
      ) : <All waiting={waiting} list={list} reload={reload} />}
    </div>
  );
}

/** Looks at each waiting link once, newest first, so the list says what's true now and not what this device saw last. */
function useCheckLinks(list: LinkRecord[], reload: () => void) {
  const { priv } = useApp();
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!priv) return;
    const due = list.filter((l) => isWaiting(l) && !seen.current.has(l.id)).slice(0, 6);
    due.forEach((l) => seen.current.add(l.id));
    void (async () => {
      for (const l of due) if (l.kind === "claim") await checkLink(priv, l).then(reload, () => {}); // offline: as it was
    })();
  }, [priv, list]);
}

const FILTERS: [Dir | "all", string][] = [["all", "All"], ["in", "In"], ["out", "Out"], ["swap", "Swaps"]];
function All({ waiting, list, reload }: { waiting: number; reload: () => void; list: ReturnType<typeof useMyLinks>["list"] }) {
  useCheckLinks(list, reload);
  const { priv } = useApp();
  const acts = useActivity(priv);
  const pieces = useScheduled();
  const pro = usePro();
  const hide = useHide();
  const [pick, setPick] = useState<Dir | "all">("all");
  const [n, setN] = useState(40);
  if (!acts) return <div className="skel" style={{ height: 200, borderRadius: 24 }} aria-busy="true" />;

  const soon: Row[] = pieces.map((x) => {
    const st = x.status?.state ?? "waiting";
    const when = x.piece.notBefore * 1000;
    return {
      id: x.id, at: when, icon: st === "sent" ? ICON.out : ICON.wait, dir: "out", amount: `${trim(formatUnits(x.piece.amount, x.decimals))} ${x.symbol}`, tx: st === "sent" ? x.status?.txHash : undefined,
      title: st === "sent" ? "Sent" : st === "dropped" ? "Not sent" : "Waiting",
      sub: st === "dropped" ? x.status?.error ?? "It stayed in your balance" : `${st === "sent" ? "" : "Around "}${new Date(when).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}, to ${short(x.piece.to)}`,
    };
  });
  const done: Row[] = [
    ...acts.map((a): Row => ({
      id: a.id, at: a.at, dir: a.dir, icon: ICON[a.dir], title: a.title ?? NAME[a.kind], sub: `${time(a.at)}${a.to ? `, to ${short(a.to)}` : ""}`, tx: a.tx,
      amount: a.amount ? `${trim(a.amount)} ${a.symbol}` : a.symbol, second: a.got ? `${trim(a.got)} ${a.gotSymbol}` : undefined,
    })),
    ...list.flatMap((l): Row[] => {
      if (l.kind !== "claim" || l.status === "unfunded") return [];
      const g = groupOf(l);
      const s = sharesOf(l);
      const state = l.status === "partly" ? `${l.claims?.length ?? 0} of ${s} claimed` : g === "waiting" ? "Not claimed yet" : g === "back" ? "Taken back" : "Claimed";
      return [{ id: l.id, at: l.created, dir: "out", icon: ICON.link, title: "Payment link", sub: `${time(l.created)}, ${state.toLowerCase()}`, amount: `${trim(l.amount)} ${l.token}`, open: g === "waiting" }];
    }),
  ].sort((a, b) => b.at - a.at);
  const rows = done.filter((r) => pick === "all" || r.dir === pick);
  const days: [string, Row[]][] = [];
  for (const r of rows.slice(0, n)) {
    const d = day(r.at);
    if (days[days.length - 1]?.[0] === d) days[days.length - 1][1].push(r);
    else days.push([d, [r]]);
  }
  if (soon.length && (pick === "all" || pick === "out")) days.unshift(["Scheduled withdrawals", soon]);
  return (
    <>
      {waiting > 0 && <Link to="/app/transactions?view=links" className="nx-strip">{ICON.link}<span>{waiting === 1 ? "1 link not claimed yet" : `${waiting} links not claimed yet`}</span>{S("M9 5l7 7-7 7")}</Link>}
      {pro && <div className="nx-chips start" role="group" aria-label="Show">{FILTERS.map(([k, t]) => <button key={k} className={`text ${pick === k ? "on" : ""}`} aria-pressed={pick === k} onClick={() => setPick(k)}>{t}</button>)}</div>}
      {!days.length && <div className="nx-card"><p className="nx-empty">{pick === "all" ? "Nothing yet. What you do from now on shows here." : "Nothing here."}</p></div>}
      {days.map(([d, xs]) => (
        <section key={d} className="nx-day">
          <h2>{d}</h2>
          <div className="nx-card">
            {xs.map((r) => (
              <div key={r.id} className="nx-row">
                <span className={`nx-dot ${r.dir}`}>{r.icon}</span>
                <span className="nm"><b>{r.title}</b><i>{r.sub}</i></span>
                <span className="amt">
                  {r.amount && <b className={!r.second && r.dir === "in" ? "plus" : ""}>{hide ? "••••" : r.second ? `+${r.second}` : `${r.dir === "in" ? "+" : "−"}${r.amount}`}</b>}
                  {r.second && <i>{hide ? "••••" : `−${r.amount}`}</i>}
                  {r.open && <Link to="/app/transactions?view=links" className="link small">Take back</Link>}
                  {r.tx && txLink(r.tx) && pro && <a className="link small" href={txLink(r.tx)} target="_blank" rel="noreferrer">View ↗</a>}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {rows.length > n && <button className="btn btn-ghost" onClick={() => setN(n + 40)}>Show more</button>}
      <p className="nx-line">Only this device has this list, and only you can open it.</p>
    </>
  );
}
