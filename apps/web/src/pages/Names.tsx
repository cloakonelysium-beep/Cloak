import { useEffect, useRef, useState } from "react";
import { claimName, gloamNameFree, gloamNameOf, quoteName, resolvePayee, type NameOrder } from "@cloakely/sdk";
import { formatEther } from "viem";
import { IS_MAINNET, KEEPER_URL } from "../config";
import { openBox, sealBox } from "../deviceBox";
import { friendly } from "../errors";
import { hype } from "../format";
import { nameRefundAddress } from "../gloam";
import { usePrivateBalances } from "../balances";
import { once } from "../once";
import { publicClient } from "../wallet";
import { type Priv, useApp } from "../state";
import { Icon } from "../ui";

/**
 * Names: a Gloam @name bought with HYPE from the private balance (docs/specs/NAMES.md, services/keeper/names.mjs).
 * An order is kept on this device, sealed, before anything is paid, and until the name is handed over or the money is
 * back, so a closed tab or a failed step picks up where it stopped.
 */
interface Saved {
  q: NameOrder;
  /** when the payment went out, in ms; 0 before that */
  paid: number;
}
interface Mine {
  name: string;
  expires: number;
}
const readBox = async <T,>(p: Priv, label: string): Promise<T[]> => {
  try {
    return JSON.parse((await openBox(p, label)) ?? "[]") as T[];
  } catch {
    return [];
  }
};
const orders = {
  load: (p: Priv) => readBox<Saved>(p, "name-orders"),
  put: async (p: Priv, s: Saved) => sealBox(p, "name-orders", JSON.stringify([...(await orders.load(p)).filter((x) => x.q.seal !== s.q.seal), s])),
  drop: async (p: Priv, seal: string) => sealBox(p, "name-orders", JSON.stringify((await orders.load(p)).filter((x) => x.q.seal !== seal))),
};
const YEARS = [1, 2, 5];
const yearsText = (n: number) => `${n} year${n === 1 ? "" : "s"}`;
const day = (ms: number) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
/** A payment that went out this recently may not show yet, so it isn't offered again. */
const SETTLE_MS = 3 * 60_000;

interface Sales {
  ok: boolean;
  prices: Record<string, string>;
}
/** Whether Cloak's relay sells names here, and for how much. Undefined while asking, null where it doesn't. */
function useSales(): Sales | null | undefined {
  const [s, set] = useState<Sales | null | undefined>(undefined);
  useEffect(() => {
    if (!KEEPER_URL) return set(null);
    fetch(`${KEEPER_URL.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(30_000) })
      .then((r) => r.json())
      .then((j) => set(j?.names?.prices ? j.names : null), () => set(null));
  }, []);
  return s;
}
const priceOf = (s: Sales, name: string, years: number) => Number(s.prices[String(Math.min(name.length, 5))] ?? 0) * years;

type Found = { busy: true } | { free: true; name: string } | { free: false; name: string; mine: boolean; until?: number } | { err: string } | null;
function useSearch(text: string, holder: string | undefined, again: number): Found {
  const [st, set] = useState<Found>(null);
  useEffect(() => {
    const t = text.trim().replace(/^@/, "");
    if (!t) return set(null);
    const name = gloamNameOf(`@${t}`);
    if (!name) return set(t.length < 3 ? null : { err: "Use 3 to 20 letters, numbers or underscores." });
    let live = true;
    set({ busy: true });
    const id = setTimeout(async () => {
      try {
        const { free } = await gloamNameFree(name);
        if (free) return live && set({ free: true, name });
        const p = await resolvePayee(`@${name}`).catch(() => null);
        const held = p?.kind === "name" ? p : null;
        if (live) set({ free: false, name, mine: !!holder && held?.holder.toLowerCase() === holder.toLowerCase(), until: held?.expires.getTime() });
      } catch (e) {
        if (live) set({ err: (e as Error).message });
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [text, holder, again]);
  return st;
}

export function Names() {
  const { priv, privAddress, unlock, unlocking, toast } = useApp();
  const { refresh } = usePrivateBalances();
  const sales = useSales();
  const [text, setText] = useState("");
  const [years, setYears] = useState(1);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<Saved[]>([]);
  const [mine, setMine] = useState<Mine[]>([]);
  const [again, setAgain] = useState(0);
  const cur = useRef(priv);
  cur.current = priv;
  const found = useSearch(text, priv?.nameHolder().address, again);

  const reload = async (p: Priv) => {
    const [o, m] = await Promise.all([orders.load(p), readBox<Mine>(p, "names")]);
    if (cur.current === p) (setOpen(o), setMine(m));
  };
  useEffect(() => {
    setOpen([]);
    setMine([]);
    setErr("");
    if (priv) reload(priv);
  }, [priv]);

  const keep = async (p: Priv, m: Mine) => sealBox(p, "names", JSON.stringify([...(await readBox<Mine>(p, "names")).filter((x) => x.name !== m.name), m]));
  // a name of this account's found by searching (bought on another device) joins the list here
  useEffect(() => {
    if (priv && found && "free" in found && !found.free && found.mine && found.until && !mine.some((x) => x.name === found.name && x.expires === found.until)) {
      keep(priv, { name: found.name, expires: found.until }).then(() => reload(priv));
    }
  }, [found, priv]);

  /** Pays what an order still needs, then has the relay finish it. Every step can be run again. */
  const finish = async (p: Priv, s: Saved) => {
    const { q } = s;
    const price = BigInt(q.order.price);
    // what's there already is never paid twice
    const there = await publicClient.getBalance({ address: q.payTo });
    const late = Date.now() / 1000 > q.order.until;
    if (there < price && !late && Date.now() - s.paid > SETTLE_MS) {
      await p.payHypeOut(q.payTo, price - there, async (m) => setBusy(m));
      await orders.put(p, { q, paid: Date.now() });
      refresh();
    }
    for (let i = 0; i < 18; i++) {
      setBusy(`Getting @${q.order.name}…`);
      const r = await claimName(KEEPER_URL!, q);
      if (r.done) {
        await keep(p, { name: q.order.name, expires: Date.now() + q.order.years * 365 * 86_400_000 });
        await orders.drop(p, q.seal);
        toast(`@${q.order.name} is yours`);
        setText("");
        return;
      }
      if ("refunded" in r) {
        await orders.drop(p, q.seal);
        throw new Error(`Your ${hype(BigInt(r.amount), 4)} HYPE is on its way back to your private balance, because ${r.reason}.`);
      }
      // never paid, and too late to: nothing to wait for
      if (late && BigInt(r.paid) === 0n && Date.now() - s.paid > SETTLE_MS) {
        await orders.drop(p, q.seal);
        throw new Error("That order ran out before it was paid. Nothing was taken. Search for the name again.");
      }
      await new Promise((res) => setTimeout(res, 5_000));
    }
    throw new Error("Your payment hasn't arrived yet. Come back in a few minutes and press Finish.");
  };

  const run = (first: string, f: (p: Priv) => Promise<void>) =>
    once("Names:run", async () => {
      const p = priv;
      if (!p) return unlock();
      setErr("");
      setBusy(first);
      try {
        await f(p);
      } catch (e) {
        setErr(friendly(e));
      } finally {
        setBusy("");
        setAgain((n) => n + 1);
        await reload(p);
      }
    });
  const buy = (name: string) =>
    run("Checking the name…", async (p) => {
      const q = await quoteName(KEEPER_URL!, { name, years, address: privAddress.replace(/^cloak:/, ""), holder: p.nameHolder().address, refundTo: await nameRefundAddress(p) });
      // the price shown is the price paid
      if (sales && Math.abs(Number(formatEther(BigInt(q.order.price))) - priceOf(sales, name, years)) > 1e-9) throw new Error("The price just changed. Reload the page to see the new one.");
      const s = { q, paid: 0 };
      await orders.put(p, s);
      if (!(await orders.load(p)).some((x) => x.q.seal === q.seal)) throw new Error("This browser couldn't save the order, so nothing was paid. Turn on site storage and try again.");
      await finish(p, s);
    });

  const waiting = open.filter((s) => s.paid || Date.now() / 1000 < s.q.order.until);
  return (
    <>
      <div className="page-head"><div><h1>Names</h1><p>A short name people can pay instead of your long private address.</p></div></div>
      <div className="grid">
        <div className="col">
          <div className="card">
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="name"><span>Find a name</span></label>
              <div className="name-box">
                <span aria-hidden>@</span>
                <input id="name" className="input" value={text} onChange={(e) => setText(e.target.value.toLowerCase().replace(/^@/, "").slice(0, 20))} placeholder="yourname" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={!!busy} />
                {found && ("busy" in found ? <span className="pill">Checking</span> : "free" in found ? <span className={`pill ${found.free || found.mine ? "ok" : ""}`}>{found.free ? "Available" : found.mine ? "Yours" : "Taken"}</span> : null)}
              </div>
            </div>
            {found && "err" in found && <p className="err">{found.err}</p>}
            {found && "free" in found && !found.free && <p className="small mute" style={{ margin: "12px 0 0" }}>{found.mine ? `@${found.name} pays your private balance.` : `Somebody holds @${found.name}. Try another one.`}</p>}
            {found && "free" in found && found.free && (sales ? (
              <div style={{ marginTop: 18 }}>
                <div className="seg" role="radiogroup" aria-label="How long">
                  {YEARS.map((y) => <button key={y} role="radio" aria-checked={years === y} className={years === y ? "on" : ""} disabled={!!busy} onClick={() => setYears(y)}>{yearsText(y)}</button>)}
                </div>
                <div className="kv" style={{ margin: "12px 0 16px" }}>
                  <div className="r"><span>Price</span><span>{+priceOf(sales, found.name, years).toFixed(6)} HYPE</span></div>
                  <div className="r"><span>Paid from</span><span>Your private balance</span></div>
                  <div className="r"><span>Yours until</span><span>{day(Date.now() + years * 365 * 86_400_000)}</span></div>
                </div>
                {sales.ok ? <button className="btn btn-ink" style={{ width: "100%" }} disabled={!!busy || unlocking} onClick={() => buy(found.name)}>{busy || (priv ? `Get @${found.name}` : "Sign in to get it")}</button> : <p className="small mute" style={{ margin: 0 }}>Names are paused for now. Try again later.</p>}
              </div>
            ) : sales === null && <p className="small mute" style={{ margin: "12px 0 0" }}>{IS_MAINNET ? "Names can't be bought right now. Try again later." : `@${found.name} is free. Names are bought with real money, so getting one works on mainnet only.`}</p>)}
            {err && <div className="err" role="alert">{err}</div>}
          </div>
          {priv && waiting.length > 0 && (
            <div className="card">
              <div className="card-head" style={{ marginBottom: 4 }}><h3>Not finished</h3></div>
              {waiting.map((s) => (
                <div key={s.q.seal} className="pay-row">
                  <div><b>@{s.q.order.name}</b><span className="xs mute">{yearsText(s.q.order.years)}, {hype(BigInt(s.q.order.price), 4)} HYPE</span></div>
                  <span className="row-flex" style={{ gap: 6 }}>
                    {!s.paid && <button className="btn btn-text btn-sm" disabled={!!busy} onClick={() => run("Checking…", async (p) => {
                      if ((await publicClient.getBalance({ address: s.q.payTo })) > 0n) throw new Error("This one has been paid. Press Finish.");
                      await orders.drop(p, s.q.seal);
                    })}>Cancel</button>}
                    <button className="btn btn-ink btn-sm" disabled={!!busy} onClick={() => run("Checking…", (p) => finish(p, s))}>{busy ? "Working…" : "Finish"}</button>
                  </span>
                </div>
              ))}
              <p className="xs mute" style={{ margin: "12px 0 0" }}>Finish gets the name, or sends your HYPE back if somebody took it first.</p>
            </div>
          )}
        </div>
        <div className="col">
          <div className="card">
            <div className="card-head" style={{ marginBottom: 4 }}><h3>Your names</h3></div>
            {!priv ? <p className="small mute" style={{ margin: "8px 0 0" }}>Sign in to see yours.</p>
              : !mine.length ? <p className="small mute" style={{ margin: "8px 0 0" }}>None on this device. Got one on another? Search for it and it shows up here.</p>
              : mine.map((m) => (
                <div key={m.name} className="pay-row">
                  <div><b>@{m.name}</b><span className="xs mute">Until {day(m.expires)}</span></div>
                  <button className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(`@${m.name}`).catch(() => {}); toast("Name copied"); }}><Icon.copy size={14} />Copy</button>
                </div>
              ))}
          </div>
          <div className="card flat">
            <div className="card-head" style={{ marginBottom: 4 }}><h3>Good to know</h3></div>
            <ul className="name-notes">
              <li>Payments to a name are as private as payments to your address.</li>
              <li>It works in Cloak and in Gloam's own app, on every network Gloam runs on.</li>
              <li>The name and the private address it pays are public. Your wallet and balance are not.</li>
              <li>Names are kept in Gloam's registry on Robinhood Chain. Cloak buys it there for you.</li>
            </ul>
          </div>
        </div>
      </div>
    </>
  );
}
