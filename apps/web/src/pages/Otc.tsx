import { useEffect, useState } from "react";
import { CloakOtc, DEAL_STATES, type DropState, type OtcOffer } from "@cloakely/sdk";
import { formatUnits, getAddress, isAddress, parseEther, type Address, type Hex } from "viem";
import { OTC, txLink } from "../config";
import { otcClient, otcSales, myPostIds, offerSecretOf, saveOfferSecret } from "../otc";
import { useApp } from "../state";
import { friendly, Hint } from "../errors";
import { duration, hype, short, toUnits } from "../format";
import { Link, navigate } from "../router";
import { publicClient } from "../wallet";
import { erc20Abi } from "viem";

type Tab = "tokens" | "wanted" | "sell" | "deal";

interface SaleRow {
  s: DropState;
  token: Address;
  symbol: string;
  decimals: number;
  lotSize: bigint;
  cancelled: boolean;
}

const now = () => Math.floor(Date.now() / 1000);
const TxLink = ({ hash }: { hash?: Hex }) => (hash ? <a href={txLink(hash) ?? "#"} target="_blank" rel="noreferrer">view tx ↗</a> : null);

async function tokenMeta(token: Address) {
  const [symbol, decimals] = await Promise.all([
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }).catch(() => "?"),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }).catch(() => 18),
  ]);
  return { symbol, decimals: Number(decimals) };
}

function phaseLine(s: DropState, t: number) {
  if (s.phase === "gtd") return `Bidding opens in ${duration(s.gtdEnd - t)}`;
  if (s.phase === "bidding") return `Sealed bidding, closes in ${duration(s.commitEnd - t)}`;
  if (s.phase === "reveal" || s.phase === "settle" || s.phase === "numbering") return "Opening the sealed bids";
  if (s.failed) return "Ended with no sale, refunds open";
  return `Sold ${s.sold} of ${s.supply} lots`;
}

/** /app/otc: token blocks in sealed auctions, deal links and wanted posts. */
export function Otc() {
  const [tab, setTab] = useState<Tab>("tokens");
  if (!OTC)
    return (
      <div className="page">
        <h1>OTC</h1>
        <p className="mute">Cloak OTC isn't on this network yet.</p>
      </div>
    );
  return (
    <div className="page">
      <div className="page-head">
        <h1>OTC</h1>
        <p className="mute">Sell a block without moving the chart. Bids stay sealed until bidding closes, and every winner pays one price. $CLOAK holders bid 15% higher.</p>
      </div>
      <div className="tabs" style={{ maxWidth: 560 }}>
        {(["tokens", "wanted", "sell", "deal"] as Tab[]).map((t) => (
          <button key={t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
            {t === "tokens" ? "Token sales" : t === "wanted" ? "Wanted" : t === "sell" ? "Sell a block" : "Deal link"}
          </button>
        ))}
      </div>
      <div style={{ marginTop: 16 }}>
        {tab === "tokens" && <Sales />}
        {tab === "wanted" && <Wanted />}
        {tab === "sell" && <Sell />}
        {tab === "deal" && <MakeDeal />}
      </div>
    </div>
  );
}

function Sales() {
  const [rows, setRows] = useState<SaleRow[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const c = otcSales();
      const o = otcClient();
      const list = await c.list();
      const out: SaleRow[] = [];
      for (const a of list.reverse()) {
        const [s, i] = await Promise.all([c.get(a), o.saleInfo(a)]);
        out.push({ s, token: i.token, symbol: i.symbol, decimals: i.decimals, lotSize: i.lotSize, cancelled: i.cancelled });
      }
      setRows(out);
    })().catch((e) => setErr(friendly(e)));
  }, []);
  const t = now();
  if (err) return <div className="err">{err}</div>;
  if (!rows) return <p className="mute">Loading sales…</p>;
  if (!rows.length) return <div className="card"><p className="mute">No token sales yet. Be the first to sell a block.</p></div>;
  return (
    <div className="grid" style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
      {rows.filter((r) => !r.cancelled).map((r) => (
        <Link key={r.s.address} to={`/app/otc/sale/${r.s.address}`} className="card" style={{ display: "block" }}>
          <div className="card-head"><h3>{r.s.name}</h3><span className="pill">{r.symbol}</span></div>
          <div className="summary">
            <div className="row"><span className="mute">Amount</span><span className="mono">{r.s.supply} lots of {Number(formatUnits(r.lotSize, r.decimals)).toLocaleString()}</span></div>
            <div className="row"><span className="mute">Floor per lot</span><span className="mono">{hype(r.s.floor)} HYPE</span></div>
            <div className="row"><span className="mute">Status</span><span>{phaseLine(r.s, t)}</span></div>
          </div>
        </Link>
      ))}
    </div>
  );
}

function Sell() {
  const { wallet, connect, toast } = useApp();
  const [f, setF] = useState({ token: "", lots: "10", lotSize: "", floor: "", hours: "24", name: "" });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  async function go() {
    setErr("");
    try {
      const w = wallet ?? (await connect());
      if (!w) return;
      if (!isAddress(f.token.trim())) throw new Hint("Paste the token's full 0x address.");
      const token = getAddress(f.token.trim());
      const o = otcClient(w);
      if (!(await o.isListed(token))) throw new Hint("This token can't be sold on OTC yet. Only Cloak launches and listed tokens can, until the audit.");
      const meta = await tokenMeta(token);
      const lots = Number(f.lots);
      if (!Number.isInteger(lots) || lots < 1 || lots > 10_000) throw new Hint("Sell 1 to 10,000 lots.");
      const lotSize = toUnits(f.lotSize, meta.decimals);
      const floor = toUnits(f.floor, 18);
      if (lotSize <= 0n || floor <= 0n) throw new Hint("Set the tokens per lot and a floor above zero.");
      const hours = Number(f.hours);
      if (!(hours >= 0.1 && hours <= 168)) throw new Hint("Bidding lasts between 6 minutes and 7 days.");
      setBusy("Confirm in your wallet");
      const r = await o.createSale({ token, lots, lotSize, floor, biddingSecs: Math.round(hours * 3600), name: (f.name.trim() || `${lots} lots of ${meta.symbol}`).slice(0, 64), symbol: meta.symbol.slice(0, 16) });
      toast("Your block is listed");
      navigate(`/app/otc/sale/${r.sale}`);
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <div className="card-head"><h3>Sell a block in a sealed auction</h3></div>
      <div className="field"><label><span>Token address</span></label><input className="input mono" value={f.token} onChange={set("token")} placeholder="0x…" /></div>
      <div className="field"><label><span>Lots</span><span>buyers bid for whole lots</span></label><input className="input" value={f.lots} onChange={set("lots")} inputMode="numeric" /></div>
      <div className="field"><label><span>Tokens per lot</span></label><input className="input" value={f.lotSize} onChange={set("lotSize")} inputMode="decimal" placeholder="20000" /></div>
      <div className="field"><label><span>Floor per lot, in HYPE</span><span>public</span></label><input className="input" value={f.floor} onChange={set("floor")} inputMode="decimal" placeholder="0.5" /></div>
      <div className="field"><label><span>Bidding lasts, in hours</span></label><input className="input" value={f.hours} onChange={set("hours")} inputMode="decimal" /></div>
      <div className="field"><label><span>Title</span><span>optional</span></label><input className="input" value={f.name} onChange={set("name")} maxLength={64} /></div>
      <p className="note">The tokens move into the sale when you list it. You can cancel and take them back until the first bid. What doesn't sell comes back to you. Cloak keeps 1% of what you receive.</p>
      <button className="btn btn-ink btn-lg btn-block" disabled={!!busy} onClick={go}>{busy || (wallet ? "List the block" : "Connect wallet")}</button>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function MakeDeal() {
  const { wallet, connect } = useApp();
  const [f, setF] = useState({ token: "", amount: "", price: "", buyer: "", days: "3" });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [made, setMade] = useState<{ url: string; tx: Hex } | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  async function go() {
    setErr("");
    try {
      const w = wallet ?? (await connect());
      if (!w) return;
      if (!isAddress(f.token.trim())) throw new Hint("Paste the token's full 0x address.");
      if (f.buyer.trim() && !isAddress(f.buyer.trim())) throw new Hint("Paste the buyer's full 0x address, or leave it empty for a code link.");
      const token = getAddress(f.token.trim());
      const meta = await tokenMeta(token);
      const amount = toUnits(f.amount, meta.decimals);
      const price = toUnits(f.price, 18);
      if (amount <= 0n || price <= 0n) throw new Hint("Set an amount and a price above zero.");
      const days = Number(f.days);
      if (!(days > 0 && days <= 30)) throw new Hint("A deal lasts up to 30 days.");
      setBusy("Confirm in your wallet");
      const r = await otcClient(w).createDeal({ token, amount, price, buyer: f.buyer.trim() ? getAddress(f.buyer.trim()) : undefined, expirySecs: Math.round(days * 86400) });
      setMade({ url: `${location.origin}/app/otc/deal/${r.id}${r.code ? `#${r.code}` : ""}`, tx: r.txHash });
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  }
  if (made)
    return (
      <div className="card" style={{ maxWidth: 560 }}>
        <div className="card-head"><h3>Deal link ready</h3></div>
        <div className="mono" style={{ wordBreak: "break-all" }}>{made.url}</div>
        <button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(made.url)}>Copy the link</button>
        <p className="note">Send it privately. {f.buyer ? "Only the wallet you named can take it." : "Whoever opens this link can buy the block, so don't post it in public."} You can take the tokens back any time before it's taken. <TxLink hash={made.tx} /></p>
      </div>
    );
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <div className="card-head"><h3>One buyer, an agreed price</h3></div>
      <div className="field"><label><span>Token address</span></label><input className="input mono" value={f.token} onChange={set("token")} placeholder="0x…" /></div>
      <div className="field"><label><span>Amount of tokens</span></label><input className="input" value={f.amount} onChange={set("amount")} inputMode="decimal" /></div>
      <div className="field"><label><span>Price for all of it, in HYPE</span></label><input className="input" value={f.price} onChange={set("price")} inputMode="decimal" /></div>
      <div className="field"><label><span>Buyer's wallet</span><span>empty = anyone with the link</span></label><input className="input mono" value={f.buyer} onChange={set("buyer")} placeholder="0x…" /></div>
      <div className="field"><label><span>Lasts, in days</span></label><input className="input" value={f.days} onChange={set("days")} inputMode="decimal" /></div>
      <p className="note">The tokens wait in the deal until the buyer pays, and both sides swap in one transaction. Cloak keeps 0.5% of the price.</p>
      <button className="btn btn-ink btn-lg btn-block" disabled={!!busy} onClick={go}>{busy || (wallet ? "Make the deal link" : "Connect wallet")}</button>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function Wanted() {
  const { wallet, connect, toast } = useApp();
  const [posts, setPosts] = useState<Awaited<ReturnType<CloakOtc["openPosts"]>> | null>(null);
  const [meta, setMeta] = useState<Record<string, { symbol: string; decimals: number }>>({});
  const [f, setF] = useState({ token: "", amount: "", lock: "", days: "1" });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [offerFor, setOfferFor] = useState<bigint | null>(null);
  const [o, setO] = useState({ amount: "", price: "", note: "" });
  const [mine, setMine] = useState<Record<string, OtcOffer[]>>({});
  const load = async () => {
    const list = await otcClient().openPosts(50);
    setPosts(list);
    const m: Record<string, { symbol: string; decimals: number }> = {};
    for (const p of list) m[p.token.toLowerCase()] ??= await tokenMeta(p.token);
    setMeta(m);
    const offers: Record<string, OtcOffer[]> = {};
    for (const id of myPostIds()) {
      const sec = offerSecretOf(id);
      if (sec) offers[id.toString()] = await otcClient().offers(id, sec).catch(() => []);
    }
    setMine(offers);
  };
  useEffect(() => {
    load().catch((e) => setErr(friendly(e)));
  }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const run = (label: string, fn: () => Promise<unknown>) => async () => {
    setErr("");
    try {
      setBusy(label);
      await fn();
      await load();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };
  const fmt = (token: Address, v: bigint) => {
    const m = meta[token.toLowerCase()];
    return `${Number(formatUnits(v, m?.decimals ?? 18)).toLocaleString()} ${m?.symbol ?? ""}`;
  };
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="card">
        <div className="card-head"><h3>Who's buying</h3><span className="pill">prices stay sealed</span></div>
        {!posts ? <p className="mute">Loading…</p> : !posts.length ? <p className="mute">No open wanted posts.</p> : (
          <div className="summary">
            {posts.map((p) => (
              <div key={p.id.toString()} className="row" style={{ alignItems: "center" }}>
                <span>#{p.id.toString()} wants <b>{fmt(p.token, p.wantAmount)}</b>, until {new Date(Number(p.expiry) * 1000).toLocaleString()}</span>
                {p.state === "open" && <button className="btn btn-ghost btn-sm" onClick={() => setOfferFor(p.id)}>Make an offer</button>}
                {p.state === "accepted" && wallet && p.seller.toLowerCase() === wallet.account.address.toLowerCase() && (
                  <button className="btn btn-ink btn-sm" disabled={!!busy} onClick={run("Filling", () => otcClient(wallet).fill(p.id))}>Fill it, get {hype(p.price)} HYPE</button>
                )}
              </div>
            ))}
          </div>
        )}
        {offerFor !== null && posts && (() => {
          const p = posts.find((x) => x.id === offerFor)!;
          return (
            <div style={{ marginTop: 12 }}>
              <div className="field"><label><span>Tokens you'd sell</span></label><input className="input" value={o.amount} onChange={(e) => setO({ ...o, amount: e.target.value })} inputMode="decimal" /></div>
              <div className="field"><label><span>For, in HYPE</span></label><input className="input" value={o.price} onChange={(e) => setO({ ...o, price: e.target.value })} inputMode="decimal" /></div>
              <div className="field"><label><span>A note</span><span>optional</span></label><input className="input" value={o.note} maxLength={280} onChange={(e) => setO({ ...o, note: e.target.value })} /></div>
              <p className="note">Only the buyer can read your offer. If they accept it, you have an hour to fill it here.</p>
              <button className="btn btn-ink btn-block" disabled={!!busy} onClick={run("Sending your sealed offer", async () => {
                const w = wallet ?? (await connect());
                if (!w) throw new Hint("Connect the wallet that holds the tokens.");
                const m = meta[p.token.toLowerCase()] ?? (await tokenMeta(p.token));
                await otcClient(w).offer(p.id, { seller: w.account.address, amount: toUnits(o.amount, m.decimals), price: parseEther(o.price || "0"), note: o.note });
                toast("Offer sent");
                setOfferFor(null);
              })}>{busy || "Send a sealed offer"}</button>
            </div>
          );
        })()}
      </div>

      {Object.keys(mine).length > 0 && (
        <div className="card">
          <div className="card-head"><h3>Offers on your posts</h3></div>
          {Object.entries(mine).map(([id, offers]) => (
            <div key={id} style={{ marginBottom: 10 }}>
              <div className="small mute">Post #{id}</div>
              {!offers.length ? <div className="small">No offers yet.</div> : offers.map((x, i) => (
                <div key={i} className="row" style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                  <span className="small">{short(x.seller)} sells {Number(formatUnits(x.amount, 18)).toLocaleString()} for {hype(x.price)} HYPE{x.note ? `, "${x.note}"` : ""}</span>
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={run("Accepting", async () => {
                    const w = wallet ?? (await connect());
                    if (!w) return;
                    await otcClient(w).acceptOffer(BigInt(id), x);
                    toast("Accepted. The seller has an hour to fill it.");
                  })}>Accept</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="card" style={{ maxWidth: 560 }}>
        <div className="card-head"><h3>Post what you want</h3></div>
        <div className="field"><label><span>Token address</span></label><input className="input mono" value={f.token} onChange={set("token")} placeholder="0x…" /></div>
        <div className="field"><label><span>How many tokens</span></label><input className="input" value={f.amount} onChange={set("amount")} inputMode="decimal" /></div>
        <div className="field"><label><span>Most you'll pay, in HYPE</span><span>locked now</span></label><input className="input" value={f.lock} onChange={set("lock")} inputMode="decimal" /></div>
        <div className="field"><label><span>Open for, in days</span></label><input className="input" value={f.days} onChange={set("days")} inputMode="decimal" /></div>
        <p className="note">Your HYPE is locked when you post, so sellers know you can pay. Offers are sealed to a key kept in this browser. You pick one, the seller fills it, and what you don't spend comes back. You can close the post any time it isn't being filled.</p>
        <button className="btn btn-ink btn-lg btn-block" disabled={!!busy} onClick={run("Confirm in your wallet", async () => {
          const w = wallet ?? (await connect());
          if (!w) return;
          if (!isAddress(f.token.trim())) throw new Hint("Paste the token's full 0x address.");
          const token = getAddress(f.token.trim());
          const m = await tokenMeta(token);
          const days = Number(f.days);
          if (!(days > 0 && days <= 30)) throw new Hint("A post stays open up to 30 days.");
          const r = await otcClient(w).postWanted({ token, wantAmount: toUnits(f.amount, m.decimals), lock: toUnits(f.lock, 18), expirySecs: Math.round(days * 86400) });
          saveOfferSecret(r.id, r.offerSecret);
          toast("Posted. Offers will show here.");
        })}>{busy || (wallet ? "Post and lock the HYPE" : "Connect wallet")}</button>
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

/** /app/otc/sale/:address: one token sale, its bid form and claim. */
export function OtcSale({ sale }: { sale: Address }) {
  const { wallet, connect, priv, unlock, toast } = useApp();
  const [s, setS] = useState<DropState | null>(null);
  const [info, setInfo] = useState<Awaited<ReturnType<CloakOtc["saleInfo"]>> | null>(null);
  const [price, setPrice] = useState("");
  const [lots, setLots] = useState("1");
  const [privately, setPrivately] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [tx, setTx] = useState<Hex | undefined>();
  const load = async () => {
    const [x, i] = await Promise.all([otcSales().get(sale), otcClient().saleInfo(sale)]);
    setS(x);
    setInfo(i);
    setPrice((p) => p || (Number(x.floor) / 1e18).toString());
  };
  useEffect(() => {
    load().catch((e) => setErr(friendly(e)));
  }, [sale]);
  if (err && !s) return <div className="page"><div className="err">{err}</div></div>;
  if (!s || !info) return <div className="page"><p className="mute">Loading the sale…</p></div>;
  const t = now();
  const perLot = Number(formatUnits(info.lotSize, info.decimals)).toLocaleString();
  const run = (label: string, fn: () => Promise<Hex | void>) => async () => {
    setErr("");
    try {
      setBusy(label);
      const h = await fn();
      if (h) setTx(h);
      await load();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="page">
      <Link to="/app/otc" className="small">← OTC</Link>
      <h1 style={{ marginTop: 8 }}>{s.name}</h1>
      <div className="card" style={{ maxWidth: 640 }}>
        <div className="summary">
          <div className="row"><span className="mute">For sale</span><span className="mono">{s.supply} lots of {perLot} {info.symbol}</span></div>
          <div className="row"><span className="mute">Token</span><span className="mono">{info.token}</span></div>
          <div className="row"><span className="mute">Floor per lot</span><span className="mono">{hype(s.floor)} HYPE</span></div>
          <div className="row"><span className="mute">Status</span><span>{phaseLine(s, t)}</span></div>
          {s.settled && !s.failed && <div className="row"><span className="mute">Clearing price per lot</span><span className="mono">{hype(s.publicPrice)} HYPE</span></div>}
          {s.holder && <div className="row"><span className="mute">$CLOAK holders</span><span>bid {s.holder.boostBps / 100}% higher</span></div>}
        </div>
      </div>
      {s.phase === "bidding" && (
        <div className="card" style={{ maxWidth: 640, marginTop: 12 }}>
          <div className="card-head"><h3>Place a sealed bid</h3></div>
          <div className="field"><label><span>Your price per lot, in HYPE</span></label><input className="input" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" /></div>
          <div className="field"><label><span>Lots</span><span>up to {s.maxPerBid}</span></label><input className="input" value={lots} onChange={(e) => setLots(e.target.value.replace(/\D/g, ""))} inputMode="numeric" /></div>
          <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={privately} onChange={(e) => setPrivately(e.target.checked)} /> Pay from my private balance</label>
          {privately && <div className="field"><label><span>Where the tokens go</span><span>empty = your wallet</span></label><input className="input mono" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" /></div>}
          <p className="note">Nobody can read your bid until bidding closes in {duration(s.commitEnd - t)}. Every winner pays one price, the lowest winning bid. Anything above what you pay comes back.</p>
          <button className="btn btn-ink btn-lg btn-block" disabled={!!busy} onClick={run("Sealing your bid", async () => {
            const w = wallet ?? (await connect());
            if (!w) return;
            const p = toUnits(price, 18);
            const q = Number(lots);
            if (p < s.floor) throw new Hint(`Bid at least the floor, ${hype(s.floor)} HYPE a lot.`);
            if (!Number.isInteger(q) || q < 1 || q > s.maxPerBid) throw new Hint(`Bid for 1 to ${s.maxPerBid} lots.`);
            if (privately) {
              if (to && !isAddress(to)) throw new Hint("Paste the full 0x address the tokens go to, or leave it empty.");
              const g = priv ?? (await unlock(w));
              if (!g) throw new Hint("Unlock your private account to bid privately.");
              const r = await g.bidDropPrivately(sale, { price: p, quantity: q, nftTo: getAddress(to || w.account.address) }, setBusy);
              toast("Private bid placed");
              return r.txHash;
            }
            const r = await otcSales(w).bid(sale, { price: p, quantity: q });
            toast("Sealed bid placed");
            return r.txHash;
          })}>{busy || (wallet ? `Seal a bid for ${lots || 0} lot${lots === "1" ? "" : "s"}` : "Connect wallet to bid")}</button>
        </div>
      )}
      {s.phase === "settled" && wallet && (
        <div className="card" style={{ maxWidth: 640, marginTop: 12 }}>
          <p className="small">The keeper delivers every winner's tokens and refunds within about an hour. You can take yours now.</p>
          <button className="btn btn-ghost" disabled={!!busy} onClick={run("Claiming", async () => {
            const c = otcSales(wallet);
            const mine = (await c.bids(sale, wallet.account.address)).filter((b) => !b.claimed);
            if (!mine.length) throw new Hint("Nothing left to claim from this wallet.");
            let last: Hex | undefined;
            for (const b of mine) last = await c.claim(sale, b.id);
            return last;
          })}>Claim my lots and refund</button>
        </div>
      )}
      {wallet && s.creator.toLowerCase() === wallet.account.address.toLowerCase() && s.bids === 0 && !info.cancelled && (
        <button className="btn btn-ghost" style={{ marginTop: 12 }} disabled={!!busy} onClick={run("Cancelling", async () => {
          const h = await wallet.writeContract({ address: sale, abi: [{ type: "function", name: "cancel", inputs: [], outputs: [], stateMutability: "nonpayable" }] as const, functionName: "cancel", account: wallet.account, chain: wallet.chain });
          toast("Cancelled. Your tokens are back.");
          return h;
        })}>Cancel and take my tokens back</button>
      )}
      {tx && <p className="small"><TxLink hash={tx} /></p>}
      {err && <div className="err">{err}</div>}
    </div>
  );
}

/** /app/otc/deal/:id#code: take a deal link. */
export function OtcDeal({ id }: { id: bigint }) {
  const { wallet, connect, toast } = useApp();
  const code = (location.hash.slice(1) || undefined) as Hex | undefined;
  const [d, setD] = useState<Awaited<ReturnType<CloakOtc["getDeal"]>> | null>(null);
  const [m, setM] = useState<{ symbol: string; decimals: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [tx, setTx] = useState<Hex | undefined>();
  const load = async () => {
    const x = await otcClient().getDeal(id);
    setD(x);
    setM(await tokenMeta(x.token));
  };
  useEffect(() => {
    load().catch((e) => setErr(friendly(e)));
  }, [id]);
  if (!d || !m) return <div className="page">{err ? <div className="err">{err}</div> : <p className="mute">Loading the deal…</p>}</div>;
  const t = now();
  const expired = t >= Number(d.expiry);
  const mineToGive = wallet && d.seller.toLowerCase() === wallet.account.address.toLowerCase();
  return (
    <div className="page">
      <h1>A private deal</h1>
      <div className="card" style={{ maxWidth: 560 }}>
        <div className="summary">
          <div className="row"><span className="mute">You get</span><span className="mono">{Number(formatUnits(d.amount, m.decimals)).toLocaleString()} {m.symbol}</span></div>
          <div className="row"><span className="mute">You pay</span><span className="mono">{hype(d.price)} HYPE</span></div>
          <div className="row"><span className="mute">Token</span><span className="mono">{d.token}</span></div>
          <div className="row"><span className="mute">Status</span><span>{d.state === "open" ? (expired ? "Expired" : `Open for ${duration(Number(d.expiry) - t)}`) : DEAL_STATES.includes(d.state) && d.state === "taken" ? "Taken" : "Given back to the seller"}</span></div>
        </div>
        {d.state === "open" && !expired && !mineToGive && (
          <button className="btn btn-ink btn-lg btn-block" disabled={!!busy} onClick={async () => {
            setErr("");
            try {
              const w = wallet ?? (await connect());
              if (!w) return;
              setBusy("Confirm in your wallet");
              setTx(await otcClient(w).takeDeal(id, { code, expectPrice: d.price }));
              toast("Deal done. The tokens are in your wallet.");
              await load();
            } catch (e) {
              setErr(friendly(e));
            } finally {
              setBusy("");
            }
          }}>{busy || (wallet ? `Pay ${hype(d.price)} HYPE and take it` : "Connect wallet")}</button>
        )}
        {d.state === "open" && (mineToGive || expired) && (
          <button className="btn btn-ghost btn-block" disabled={!!busy} onClick={async () => {
            setErr("");
            try {
              const w = wallet ?? (await connect());
              if (!w) return;
              setBusy("Confirm in your wallet");
              setTx(await otcClient(w).giveBackDeal(id));
              await load();
            } catch (e) {
              setErr(friendly(e));
            } finally {
              setBusy("");
            }
          }}>{busy || "Send the tokens back to the seller"}</button>
        )}
        <p className="note">The tokens are held in the deal and the swap happens in one transaction, so neither side can be left short.</p>
        {tx && <p className="small"><TxLink hash={tx} /></p>}
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  );
}
