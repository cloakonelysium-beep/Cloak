import { useEffect, useState } from "react";
import { CloakDrops, CloakOtc, DEAL_STATES, gloamHolderProver, type DropState, type HolderProver, type OtcOffer } from "@cloakely/sdk";
import { formatUnits, getAddress, isAddress, parseEther, type Address, type Hex } from "viem";
import { ASSETS, CLOAK_TOKEN, OTC, addrLink, txLink } from "../config";
import { otcClient, otcSales, myPostIds, offerSecretOf, saveOfferSecret } from "../otc";
import { useApp } from "../state";
import { friendly, Hint } from "../errors";
import { duration, hype, readAmount, short, toUnits } from "../format";
import { Link, navigate } from "../router";
import { TokenIcon } from "../ui";
import { publicClient } from "../wallet";
import { erc20Abi } from "viem";
import { once } from "../once";

type Tab = "tokens" | "wanted";

// Gloam's funds circuit (final keys, hash-checked) loads on the first holder bid
let fundsProver: HolderProver | null = null;
const getFundsProver = async () => (fundsProver ??= gloamHolderProver("funds"));

interface SaleRow {
  s: DropState;
  token: Address;
  symbol: string;
  decimals: number;
  lotSize: bigint;
  cancelled: boolean;
}

const now = () => Math.floor(Date.now() / 1000);
const compact = (n: number) => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 }).format(n);
/** A token or contract address, shortened neatly, opening the explorer. */
const AddrLink = ({ a }: { a: string }) => (
  <a className="addr-pill mono" href={addrLink(a) ?? "#"} target="_blank" rel="noreferrer" title={a}>
    {short(a)}
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden><path d="M4.5 2.5H2.5v7h7v-2M7 1.5h3.5V5M10.5 1.5 5.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </a>
);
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

/** The tokens OTC takes today, read from its list on chain. */
function ListedTokens() {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    const all = [...(CLOAK_TOKEN ? [{ symbol: "$CLOAK", token: CLOAK_TOKEN.token }] : []), ...ASSETS].filter((x, i, xs) => xs.findIndex((y) => y.token.toLowerCase() === x.token.toLowerCase()) === i);
    Promise.all(all.map(async (x) => ((await otcClient().isListed(x.token)) ? x.symbol : "")))
      .then((x) => live && setNames(x.filter(Boolean)))
      .catch(() => {});
    return () => void (live = false);
  }, []);
  return <span>{names.join(", ") || "Listed tokens"}</span>;
}

/** Shared OTC header: title, a line and the actions on the right. */
function Head({ title, line, back }: { title: string; line: string; back?: boolean }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{line}</p>
      </div>
      {back ? (
        <Link to="/app/otc" className="btn btn-ghost">All sales</Link>
      ) : (
        <div className="head-actions">
          <Link to="/app/otc/want" className="btn btn-ghost">Post wanted</Link>
          <Link to="/app/otc/deal/new" className="btn btn-ghost">Deal link</Link>
          <Link to="/app/otc/sell" className="btn btn-ink">Sell a block</Link>
        </div>
      )}
    </div>
  );
}

function NotHere() {
  return (
    <>
      <Head title="OTC" line="Sell a block without moving the chart." back />
      <div className="empty"><h3>Not on this network yet</h3>Cloak OTC is on testnet for now.</div>
    </>
  );
}

/** Side card for the create pages: what happens, step by step. */
function HowCard({ title, steps, foot }: { title: string; steps: React.ReactNode[]; foot?: React.ReactNode }) {
  return (
    <div className="card create-summary">
      <div className="card-head"><h3>{title}</h3></div>
      <ol className="steps-list">{steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
      {foot && <div className="summary">{foot}</div>}
    </div>
  );
}

/** /app/otc: token blocks in sealed auctions and the wanted board. */
export function Otc() {
  const [tab, setTab] = useState<Tab>("tokens");
  if (!OTC) return <NotHere />;
  return (
    <>
      <Head title="OTC" line="Sell a block without moving the chart. Bids stay sealed until bidding closes and every winner pays one price. $CLOAK holders' bids count 15% higher." />
      <div className="tabs otc-tabs">
        {(["tokens", "wanted"] as Tab[]).map((t) => (
          <button key={t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
            {t === "tokens" ? "Token sales" : "Wanted"}
          </button>
        ))}
      </div>
      {tab === "tokens" ? <Sales /> : <Wanted />}
    </>
  );
}

/** /app/otc/sell */
export function OtcSell() {
  if (!OTC) return <NotHere />;
  return (
    <>
      <Head title="Sell a block" line="A sealed auction for a block of tokens. The sale never touches the pool." back />
      <div className="grid">
        <div className="col"><Sell /></div>
        <div className="col">
          <HowCard
            title="How a block sale goes"
            steps={[
              <><b>You list it.</b> The tokens move into the sale and the floor is public.</>,
              <><b>Buyers seal their bids.</b> Price and lots stay hidden until bidding closes. $CLOAK holders' bids count 15% higher.</>,
              <><b>The bids open themselves.</b> The keeper opens them and every winner pays one price.</>,
              <><b>You get paid.</b> Winners get their lots, you get the HYPE and anything unsold comes back.</>,
            ]}
            foot={<>
              <div className="row"><span className="mute">Cloak's fee</span><span>1% of what you receive</span></div>
              <div className="row"><span className="mute">Cancel</span><span>any time before the first bid</span></div>
              <div className="row"><span className="mute">Which tokens</span><ListedTokens /></div>
            </>}
          />
        </div>
      </div>
    </>
  );
}

/** /app/otc/deal/new */
export function OtcDealNew() {
  if (!OTC) return <NotHere />;
  return (
    <>
      <Head title="Deal link" line="One buyer, an agreed price, one link. Both sides swap in a single transaction." back />
      <div className="grid">
        <div className="col"><MakeDeal /></div>
        <div className="col">
          <HowCard
            title="How a deal link works"
            steps={[
              <><b>You set the deal.</b> The tokens wait in the deal, not in anyone's hands.</>,
              <><b>You send the link privately.</b> Name a wallet, or let whoever holds the link take it.</>,
              <><b>The buyer pays.</b> Tokens and HYPE swap in one transaction, so nobody is left short.</>,
              <><b>Changed your mind?</b> Take the tokens back any time before the deal is taken.</>,
            ]}
            foot={<>
              <div className="row"><span className="mute">Cloak's fee</span><span>0.5% of the price</span></div>
              <div className="row"><span className="mute">Longest deal</span><span>30 days</span></div>
            </>}
          />
        </div>
      </div>
    </>
  );
}

/** /app/otc/want */
export function OtcWant() {
  if (!OTC) return <NotHere />;
  return (
    <>
      <Head title="Post wanted" line="Say what you want to buy. Sellers send sealed offers only you can read." back />
      <div className="grid">
        <div className="col"><PostWanted /></div>
        <div className="col">
          <HowCard
            title="How a wanted post works"
            steps={[
              <><b>You lock the HYPE.</b> Sellers see the most you'd pay, so they know you can.</>,
              <><b>Sellers send sealed offers.</b> Only this browser can read them.</>,
              <><b>You pick one.</b> The seller has up to an hour to fill it, and you get the tokens.</>,
              <><b>The rest comes back.</b> Anything you didn't spend returns to you, and you can close the post any time it isn't being filled.</>,
            ]}
            foot={<div className="row"><span className="mute">Cloak's fee</span><span>0.5% of the price</span></div>}
          />
        </div>
      </div>
    </>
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
  const shown = rows.filter((r) => !r.cancelled);
  if (!shown.length) return <div className="empty"><h3>No token sales yet</h3>Be the first to sell a block.</div>;
  return (
    <div className="ogrid">
      {shown.map((r) => {
        const live = r.s.phase === "bidding" || r.s.phase === "gtd";
        return (
          <Link key={r.s.address} to={`/app/otc/sale/${r.s.address}`} className="ocard">
            <div className="ocard-top">
              <TokenIcon symbol={r.symbol} size={40} token={r.token} />
              <div className="ocard-id"><b>{r.s.name}</b><span className="mute">${r.symbol}</span></div>
              <span className={`otag ${live ? "live" : ""}`}>{live ? "Bidding" : r.s.settled && !r.s.failed ? "Sold" : r.s.failed ? "No sale" : "Opening"}</span>
            </div>
            <div className="ocard-stats">
              <div><span className="mute">Floor per lot</span><b className="mono">{hype(r.s.floor)} HYPE</b></div>
              <div><span className="mute">Lots</span><b className="mono">{r.s.supply} × {compact(Number(formatUnits(r.lotSize, r.decimals)))}</b></div>
            </div>
            <div className="ocard-foot mute">{phaseLine(r.s, t)}</div>
          </Link>
        );
      })}
    </div>
  );
}

function Sell() {
  const { wallet, connect, toast } = useApp();
  const [f, setF] = useState({ token: "", lots: "10", lotSize: "", floor: "", hours: "24", name: "" });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  function go(...a: Parameters<typeof go_>) {
    return once("Otc:go:244", () => go_(...a));
  }
  async function go_() {
    setErr("");
    try {
      const w = wallet ?? (await connect());
      if (!w) return;
      if (!isAddress(f.token.trim())) throw new Hint("Paste the token's full 0x address.");
      const token = getAddress(f.token.trim());
      const o = otcClient(w);
      if (!(await o.isListed(token))) throw new Hint("This token can't be sold on OTC yet. Only listed tokens can.");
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
    <div className="card">
      <div className="card-head"><h3>The block</h3></div>
      <div className="field"><label><span>Token address</span></label><input className="input mono" value={f.token} onChange={set("token")} placeholder="0x…" /></div>
      <div className="field"><label><span>Lots</span><span>buyers bid for whole lots</span></label><input className="input" value={f.lots} onChange={set("lots")} inputMode="numeric" /></div>
      <div className="field"><label><span>Tokens per lot</span></label><input className="input" value={f.lotSize} onChange={set("lotSize")} inputMode="decimal" placeholder="20000" /></div>
      <div className="field"><label><span>Floor per lot, in HYPE</span><span>public</span></label><input className="input" value={f.floor} onChange={set("floor")} inputMode="decimal" placeholder="0.5" /></div>
      <div className="field"><label><span>Bidding lasts, in hours</span></label><input className="input" value={f.hours} onChange={set("hours")} inputMode="decimal" /></div>
      <div className="field"><label><span>Title</span><span>optional</span></label><input className="input" value={f.name} onChange={set("name")} maxLength={64} /></div>
      <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={go}>{busy || (wallet ? (Number(f.lots) > 0 && readAmount(f.lotSize, 18) ? `List ${f.lots} lots of ${readAmount(f.lotSize, 18)} tokens` : "List the block") : "Sign in")}</button>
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
  function go(...a: Parameters<typeof go_>) {
    return once("Otc:go:293", () => go_(...a));
  }
  async function go_() {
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
      <div className="card">
        <div className="card-head"><h3>Deal link ready</h3></div>
        <div className="mono deal-url">{made.url}</div>
        <button className="btn btn-ghost" style={{ marginTop: 14 }} onClick={() => navigator.clipboard?.writeText(made.url)}>Copy the link</button>
        <p className="note">Send it privately. {f.buyer ? "Only the wallet you named can take it." : "Whoever opens this link can buy the block, so don't post it in public."} You can take the tokens back any time before it's taken. <TxLink hash={made.tx} /></p>
      </div>
    );
  return (
    <div className="card">
      <div className="card-head"><h3>The deal</h3></div>
      <div className="field"><label><span>Token address</span></label><input className="input mono" value={f.token} onChange={set("token")} placeholder="0x…" /></div>
      <div className="field"><label><span>Amount of tokens</span></label><input className="input" value={f.amount} onChange={set("amount")} inputMode="decimal" /></div>
      <div className="field"><label><span>Price for all of it, in HYPE</span></label><input className="input" value={f.price} onChange={set("price")} inputMode="decimal" /></div>
      <div className="field"><label><span>Buyer's wallet</span><span>empty = anyone with the link</span></label><input className="input mono" value={f.buyer} onChange={set("buyer")} placeholder="0x…" /></div>
      <div className="field"><label><span>Lasts, in days</span></label><input className="input" value={f.days} onChange={set("days")} inputMode="decimal" /></div>
      <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={go}>{busy || (wallet ? "Make the deal link" : "Sign in")}</button>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function Wanted() {
  const { wallet, connect, toast } = useApp();
  const [posts, setPosts] = useState<Awaited<ReturnType<CloakOtc["openPosts"]>> | null>(null);
  const [meta, setMeta] = useState<Record<string, { symbol: string; decimals: number }>>({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [offerFor, setOfferFor] = useState<bigint | null>(null);
  const [o, setO] = useState({ amount: "", price: "", note: "" });
  const [mine, setMine] = useState<Record<string, { token: Address; offers: OtcOffer[] }>>({});
  // audit round 3 H-01: what an accepted post asks the seller to deliver, checked against the seller's own offers
  const [review, setReview] = useState<{ id: bigint; amount: bigint; price: bigint; matches: boolean } | null>(null);
  const load = async () => {
    const list = await otcClient().openPosts(50);
    setPosts(list);
    const m: Record<string, { symbol: string; decimals: number }> = {};
    for (const p of list) m[p.token.toLowerCase()] ??= await tokenMeta(p.token);
    setMeta({ ...m });
    // this browser's own posts that can still take an offer, with their token, so amounts show in its units
    const offers: Record<string, { token: Address; offers: OtcOffer[] }> = {};
    for (const id of myPostIds()) {
      const sec = offerSecretOf(id);
      if (!sec) continue;
      const p = list.find((x) => x.id === id) ?? (await otcClient().getPost(id).catch(() => null));
      if (!p || (p.state !== "open" && p.state !== "accepted")) continue;
      m[p.token.toLowerCase()] ??= await tokenMeta(p.token);
      offers[id.toString()] = { token: p.token, offers: await otcClient().offers(id, sec).catch(() => []) };
    }
    setMeta(m);
    setMine(offers);
  };
  useEffect(() => {
    load().catch((e) => setErr(friendly(e)));
  }, []);
  const run = (...a: Parameters<typeof run_>) => () => once("Otc:run:364", run_(...a));
  const run_ = (label: string, fn: () => Promise<unknown>) => async () => {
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
        <div className="card-head"><h3>Who's buying</h3><span className="pill">offers stay sealed</span></div>
        {!posts ? <p className="mute">Loading…</p> : !posts.length ? <p className="mute">Nobody is asking for tokens right now. <Link to="/app/otc/want">Post what you want</Link>.</p> : (
          <div className="wlist">
            {posts.map((p) => (
              <div key={p.id.toString()} className="wrow">
                <div className="wrow-main">
                  <b>{fmt(p.token, p.wantAmount)}</b>
                  <span className="mute small">Post {p.id.toString()} · open until {new Date(Number(p.expiry) * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
                {p.state === "open" && <button className="btn btn-ghost btn-sm" onClick={() => setOfferFor(p.id)}>Make an offer</button>}
                {p.state === "accepted" && wallet && p.seller.toLowerCase() === wallet.account.address.toLowerCase() && (
                  <div style={{ display: "grid", gap: 6, justifyItems: "end" }}>
                    <span className="small">Accepted. You deliver <b>{fmt(p.token, p.amount)}</b> for <b>{hype(p.price)} HYPE</b></span>
                    {review?.id !== p.id ? (
                      <button className="btn btn-ink btn-sm" disabled={!!busy} onClick={run("Checking it against your offers", async () => {
                        const t = await otcClient(wallet).acceptedTerms(p.id);
                        setReview({ id: p.id, ...t.accepted, matches: t.matches });
                      })}>Review and fill</button>
                    ) : (
                      <>
                        {review.matches ? (
                          <span className="small mute">These are the terms of an offer you sent.</span>
                        ) : (
                          <span className="small" style={{ color: "var(--warn, #b7791f)" }}>These aren't the terms of any offer this wallet sent. Fill only if you agreed to exactly this.</span>
                        )}
                        <span className="small mute">You get {hype(review.price - (review.price * BigInt(p.feeBps)) / 10_000n)} HYPE after the {Number(p.feeBps) / 100}% fee.</span>
                        <div style={{ display: "flex", gap: 8 }}>
                          <button className="btn btn-text btn-sm" onClick={() => setReview(null)}>Cancel</button>
                          <button className="btn btn-ink btn-sm" disabled={!!busy} onClick={run("Filling", async () => {
                            await otcClient(wallet).fill(p.id, { amount: review.amount, price: review.price });
                            setReview(null);
                          })}>{review.matches ? `Deliver ${fmt(p.token, review.amount)}` : `I agreed, deliver ${fmt(p.token, review.amount)}`}</button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {offerFor !== null && posts && (() => {
          const p = posts.find((x) => x.id === offerFor)!;
          return (
            <div className="offer-form">
              <div className="card-head"><h3>Your offer</h3><button className="btn btn-text btn-sm" onClick={() => setOfferFor(null)}>Close</button></div>
              <div className="field"><label><span>Tokens you'd sell</span></label><input className="input" value={o.amount} onChange={(e) => setO({ ...o, amount: e.target.value })} inputMode="decimal" /></div>
              <div className="field"><label><span>For, in HYPE</span></label><input className="input" value={o.price} onChange={(e) => setO({ ...o, price: e.target.value })} inputMode="decimal" /></div>
              <div className="field"><label><span>A note</span><span>optional</span></label><input className="input" value={o.note} maxLength={280} onChange={(e) => setO({ ...o, note: e.target.value })} /></div>
              <p className="note">Only the buyer can read your offer. If they accept it, you have up to an hour to fill it here.</p>
              <button className="btn btn-ink btn-block" style={{ marginTop: 16 }} disabled={!!busy} onClick={run("Sending your sealed offer", async () => {
                const w = wallet ?? (await connect());
                if (!w) throw new Hint("Sign in with the wallet that holds the tokens.");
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
          {Object.entries(mine).map(([id, { token, offers }]) => (
            <div key={id} style={{ marginBottom: 10 }}>
              <div className="eyebrow">Post {id}</div>
              {!offers.length ? <div className="small">No offers yet.</div> : offers.map((x, i) => (
                <div key={i} className="wrow">
                  <span className="small">{short(x.seller)} sells {fmt(token, x.amount)} for {hype(x.price)} HYPE{x.note ? `, "${x.note}"` : ""}</span>
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={run("Accepting", async () => {
                    const w = wallet ?? (await connect());
                    if (!w) return;
                    await otcClient(w).acceptOffer(BigInt(id), x);
                    toast("Accepted. The seller has up to an hour to fill it.");
                  })}>Accept</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {err && <div className="err">{err}</div>}
    </div>
  );
}

function PostWanted() {
  const { wallet, connect, toast } = useApp();
  const [f, setF] = useState({ token: "", amount: "", lock: "", days: "1" });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const run = (...a: Parameters<typeof run_>) => () => once("Otc:run:455", run_(...a));
  const run_ = (label: string, fn: () => Promise<unknown>) => async () => {
    setErr("");
    try {
      setBusy(label);
      await fn();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <>
      <div className="card">
        <div className="card-head"><h3>What you want</h3></div>
        <div className="field"><label><span>Token address</span></label><input className="input mono" value={f.token} onChange={set("token")} placeholder="0x…" /></div>
        <div className="field"><label><span>How many tokens</span></label><input className="input" value={f.amount} onChange={set("amount")} inputMode="decimal" /></div>
        <div className="field"><label><span>Most you'll pay, in HYPE</span><span>locked now</span></label><input className="input" value={f.lock} onChange={set("lock")} inputMode="decimal" /></div>
        <div className="field"><label><span>Open for, in days</span></label><input className="input" value={f.days} onChange={set("days")} inputMode="decimal" /></div>
        <p className="note">Offers are sealed to a key kept in this browser, so post from the browser you'll check them on.</p>
        <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 16 }} disabled={!!busy} onClick={run("Confirm in your wallet", async () => {
          const w = wallet ?? (await connect());
          if (!w) return;
          if (!isAddress(f.token.trim())) throw new Hint("Paste the token's full 0x address.");
          const token = getAddress(f.token.trim());
          const m = await tokenMeta(token);
          const days = Number(f.days);
          if (!(days > 0 && days <= 30)) throw new Hint("A post stays open up to 30 days.");
          const r = await otcClient(w).postWanted({ token, wantAmount: toUnits(f.amount, m.decimals), lock: toUnits(f.lock, 18), expirySecs: Math.round(days * 86400) });
          saveOfferSecret(r.id, r.offerSecret);
          toast("Posted. Offers show on the Wanted tab.");
          navigate("/app/otc");
        })}>{busy || (wallet ? "Post and lock the HYPE" : "Sign in")}</button>
      </div>
      {err && <div className="err">{err}</div>}
    </>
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
  const [asHolder, setAsHolder] = useState(false);
  const [extra, setExtra] = useState("");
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
  if (err && !s) return <div className="err">{err}</div>;
  if (!s || !info) return <p className="mute">Loading the sale…</p>;
  const t = now();
  const perLot = Number(formatUnits(info.lotSize, info.decimals)).toLocaleString();
  const boost = s.holder ? s.holder.boostBps / 100 : 0;
  const holderBid = privately && asHolder && !!s.holder;
  // what the bid really is: the sale takes prices in steps, so a price between two steps bids the lower one
  const priceWei = readAmount(price, 18) ? toUnits(price, 18) : 0n;
  const level = priceWei >= s.floor ? CloakDrops.priceAt(s, CloakDrops.tickFor(s, priceWei)) : 0n;
  const cost = level * BigInt(Number(lots) || 0);
  const extraWei = readAmount(extra, 18) ? toUnits(extra, 18) : 0n;
  const mine = priv?.dropBids(sale).length ?? 0;
  const run = (...a: Parameters<typeof run_>) => () => once("Otc:run:519", run_(...a));
  const run_ = (label: string, fn: () => Promise<Hex | void>) => async () => {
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
    <>
      <Head title={s.name} line={`${s.supply} lots of ${perLot} $${info.symbol} in a sealed auction.`} back />
      <div className="grid">
      <div className="col">
      <div className="card">
        <div className="card-head"><h3>The sale</h3><span className={`otag ${s.phase === "bidding" ? "live" : ""}`}>{s.phase === "bidding" ? "Bidding" : s.settled && !s.failed ? "Sold" : s.failed ? "No sale" : "Opening"}</span></div>
        <div className="summary" style={{ marginTop: 0 }}>
          <div className="row"><span className="mute">For sale</span><span className="mono">{s.supply} lots of {perLot} {info.symbol}</span></div>
          <div className="row"><span className="mute">Token</span><AddrLink a={info.token} /></div>
          <div className="row"><span className="mute">Floor per lot</span><span className="mono">{hype(s.floor)} HYPE</span></div>
          <div className="row"><span className="mute">Status</span><span>{phaseLine(s, t)}</span></div>
          {s.settled && !s.failed && <div className="row"><span className="mute">Clearing price per lot</span><span className="mono">{hype(s.publicPrice)} HYPE</span></div>}
          {s.holder && <div className="row"><span className="mute">$CLOAK holders</span><span>bids count {boost}% higher</span></div>}
        </div>
      </div>
      {s.phase === "bidding" && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h3>Place a sealed bid</h3></div>
          <div className="field"><label><span>Your price per lot, in HYPE</span></label><input className="input" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" /></div>
          <div className="field"><label><span>Lots</span><span>up to {s.maxPerBid}</span></label><input className="input" value={lots} onChange={(e) => setLots(e.target.value.replace(/\D/g, ""))} inputMode="numeric" /></div>
          <div className="field"><label><span>Extra HYPE to hide your bid</span><span>optional, comes back</span></label><input className="input" value={extra} onChange={(e) => setExtra(e.target.value)} inputMode="decimal" placeholder="0" /></div>
          <label className="small check-row"><input type="checkbox" checked={privately} onChange={(e) => setPrivately(e.target.checked)} /> Pay from my private balance</label>
          {s.holder && <label className="small check-row"><input type="checkbox" checked={holderBid} onChange={(e) => { setAsHolder(e.target.checked); if (e.target.checked) setPrivately(true); }} /> Bid as a $CLOAK holder, counts {boost}% higher</label>}
          {holderBid && s.holder && <p className="xs mute" style={{ margin: "6px 0 14px" }}>Needs {Number(formatUnits(s.holder.threshold, 18)).toLocaleString()} $CLOAK in your private balance. Leave it there until the bids open.</p>}
          {privately && <div className="field"><label><span>Where the tokens go</span><span>empty = your wallet</span></label><input className="input mono" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" /></div>}
          {privately && <p className="xs mute" style={{ margin: "6px 0 0" }}>Open Cloak in this browser after the sale. Your tokens and refund come through then.</p>}
          {cost > 0n && (
            <div className="summary" style={{ marginTop: 14 }}>
              <div className="row"><span className="mute">Your bid, sealed</span><span className="mono">{hype(cost)} HYPE</span></div>
              {level !== priceWei && <div className="row"><span className="mute">Closest price per lot</span><span className="mono">{hype(level)} HYPE</span></div>}
              {holderBid && <div className="row"><span className="mute">Counts as</span><span className="mono">{hype((cost * BigInt(10_000 + (s.holder?.boostBps ?? 0))) / 10_000n)} HYPE</span></div>}
              <div className="row"><span className="mute">You send, public</span><span className="mono">{hype(cost + extraWei)} HYPE</span></div>
            </div>
          )}
          <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 16 }} disabled={!!busy} onClick={run("Sealing your bid", async () => {
            const w = wallet ?? (await connect());
            if (!w) return;
            const p = toUnits(price, 18);
            const q = Number(lots);
            const more = extra.trim() ? toUnits(extra, 18) : 0n;
            if (p < s.floor) throw new Hint(`Bid at least the floor, ${hype(s.floor)} HYPE a lot.`);
            if (!Number.isInteger(q) || q < 1 || q > s.maxPerBid) throw new Hint(`Bid for 1 to ${s.maxPerBid} lots.`);
            const deposit = CloakDrops.priceAt(s, CloakDrops.tickFor(s, p)) * BigInt(q) + more;
            if (privately) {
              if (to && !isAddress(to)) throw new Hint("Paste the full 0x address the tokens go to, or leave it empty.");
              const g = priv ?? (await unlock(w));
              if (!g) throw new Hint("Unlock your private account to bid privately.");
              if (holderBid) setBusy("Loading the proving files");
              const r = await g.bidDropPrivately(sale, { price: p, quantity: q, deposit, nftTo: getAddress(to || w.account.address), ...(holderBid ? { holder: true, prover: await getFundsProver() } : {}) }, setBusy);
              toast(holderBid ? "Holder bid placed" : "Private bid placed");
              return r.txHash;
            }
            const r = await otcSales(w).bid(sale, { price: p, quantity: q, deposit });
            toast("Sealed bid placed");
            return r.txHash;
          })}>{busy || (wallet ? `Seal a bid for ${lots || 0} lot${lots === "1" ? "" : "s"}` : "Sign in to bid")}</button>
        </div>
      )}
      {mine > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h3>Your private bids</h3><span className="pill">{mine}</span></div>
          <p className="small">{s.settled ? "Send your tokens to your wallet and your refund to your private balance." : "Come back once the sale ends to collect."}</p>
          {s.settled && <button className="btn btn-ghost" style={{ marginTop: 14 }} disabled={!!busy} onClick={run("Collecting", async () => {
            const r = await priv!.finishPending(setBusy);
            if (r.errors.length) throw new Error(r.errors[0].error);
            if (!priv!.dropBids(sale).length) toast("Collected");
          })}>Collect</button>}
        </div>
      )}
      {s.phase === "settled" && wallet && (
        <div className="card" style={{ marginTop: 16 }}>
          <p className="small">The keeper delivers every winner's tokens and refunds within about an hour. You can take yours now.</p>
          <button className="btn btn-ghost" style={{ marginTop: 14 }} disabled={!!busy} onClick={run("Claiming", async () => {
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
      {tx && <p className="small" style={{ marginTop: 12 }}><TxLink hash={tx} /></p>}
      {err && <div className="err">{err}</div>}
      </div>
      <div className="col">
        <HowCard
          title="How bidding works"
          steps={[
            <><b>Bids are sealed.</b> Price and lots stay hidden until bidding closes{s.phase === "bidding" ? `, in ${duration(s.commitEnd - t)}` : ""}. The HYPE you send is public.</>,
            <><b>One price for every winner.</b> It's the lowest winning bid, and anything above it comes back.</>,
            <><b>Pay privately if you like.</b> From your private balance, the sale only sees a one-time account.</>,
            <><b>Tokens arrive by themselves.</b> The keeper delivers lots and refunds about an hour after bidding closes.</>,
          ]}
          foot={s.holder ? <div className="row"><span className="mute">$CLOAK holders</span><span>bids count {boost}% higher</span></div> : undefined}
        />
      </div>
      </div>
    </>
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
  if (!d || !m) return err ? <div className="err">{err}</div> : <p className="mute">Loading the deal…</p>;
  const t = now();
  const expired = t >= Number(d.expiry);
  const mineToGive = wallet && d.seller.toLowerCase() === wallet.account.address.toLowerCase();
  return (
    <>
      <Head title="A private deal" line="Someone sent you a block of tokens at an agreed price." back />
      <div className="grid">
      <div className="col">
      <div className="card">
        <div className="card-head"><h3>The deal</h3></div>
        <div className="summary" style={{ marginTop: 0 }}>
          <div className="row"><span className="mute">You get</span><span className="mono">{Number(formatUnits(d.amount, m.decimals)).toLocaleString()} {m.symbol}</span></div>
          <div className="row"><span className="mute">You pay</span><span className="mono">{hype(d.price)} HYPE</span></div>
          <div className="row"><span className="mute">Token</span><AddrLink a={d.token} /></div>
          <div className="row"><span className="mute">Status</span><span>{d.state === "open" ? (expired ? "Expired" : `Open for ${duration(Number(d.expiry) - t)}`) : DEAL_STATES.includes(d.state) && d.state === "taken" ? "Taken" : "Given back to the seller"}</span></div>
        </div>
        {d.state === "open" && !expired && !mineToGive && (
          <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 16 }} disabled={!!busy} onClick={() => once("Otc:takeDeal", async () => {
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
          })}>{busy || (wallet ? `Pay ${hype(d.price)} HYPE and take it` : "Sign in")}</button>
        )}
        {d.state === "open" && (mineToGive || expired) && (
          <button className="btn btn-ghost btn-block" style={{ marginTop: 16 }} disabled={!!busy} onClick={() => once("Otc:giveBack", async () => {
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
          })}>{busy || "Send the tokens back to the seller"}</button>
        )}
        {tx && <p className="small" style={{ marginTop: 12 }}><TxLink hash={tx} /></p>}
        {err && <div className="err">{err}</div>}
      </div>
      </div>
      <div className="col">
        <HowCard
          title="Why it's safe"
          steps={[
            <><b>The tokens are already locked</b> in the deal, so the seller can't back out after you pay.</>,
            <><b>One transaction.</b> Your HYPE and the tokens swap together, or nothing happens.</>,
            <><b>Check before you pay.</b> Open the token address on the explorer and make sure it's the one you expect.</>,
          ]}
        />
      </div>
      </div>
    </>
  );
}
