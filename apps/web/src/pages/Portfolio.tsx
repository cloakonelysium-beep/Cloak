import { ComingBack } from "../comingBack";
import { useEffect, useState } from "react";
import { every } from "../every";
import { erc20Abi, formatEther, formatUnits, isAddress, type Address, type Hex } from "viem";
import { checkPayee } from "@cloakely/sdk";
import { ASSETS, BASELINE, CHAIN_ID, DEPLOYMENT, GLOAM, txLink } from "../config";
import { SIGN_INS, shows } from "../features";
import { publicClient } from "../wallet";
import { toUnits, hype, tokens, usd } from "../format";
import { useApp } from "../state";
import { friendly, Hint } from "../errors";
import { markDone } from "../guide";
import { Link, navigate, useRoute } from "../router";
import { Icon, Select, TokenIcon } from "../ui";
import { recipientNow } from "../names";
import { RecipientNote, RetiredNote } from "../recipient";
import { PayeePreview, isLookup, rememberPaid, useMyAddress, usePayee } from "../payee";
import { resolvePayee, type Payee } from "@cloakely/sdk";
import { TokenPicker, type PickerOption } from "../tokenPicker";
import { useFeePct, useMarkets, vaultOf, type Market } from "./markets";
import { usePrivateBalances } from "../balances";
import { schedule, useScheduled } from "../scheduled";
import { Skel } from "../skel";
import { GloakWithdrawNote, useGloak } from "../gloak";
import { gloakArrives } from "@cloakely/sdk";
import { once } from "../once";

export type Kind = "shield" | "send" | "withdraw";
export type Key = "HYPE" | Address;

/** One asset as the portfolio shows it: HYPE, a dollar stablecoin (USDC) or a launch token. */
export interface Asset {
  key: Key;
  symbol: string;
  name: string;
  /** For the icon: launch tokens only (HYPE and USDC use built-in marks). */
  iconToken?: Address;
  decimals: number;
  kind: "hype" | "stable" | "token" | "launch"; // token: an outside token in Gloam's vault with no price here (test KNTQ)
  market?: Market;
}

// ───────────── shared data ─────────────

let pxCache: { at: number; px: number } | null = (() => {
  try {
    const n = Number(localStorage.getItem("cloak.hypeUsd"));
    return n > 0 ? { at: 0, px: n } : null; // last visit's price, shown at once and refreshed right away
  } catch {
    return null;
  }
})();
/** HYPE's dollar price (Hyperliquid's mid, the same price the relayer uses), refreshed every minute. */
export function useHypeUsd(): number | null {
  const [px, setPx] = useState<number | null>(pxCache?.px ?? null);
  useEffect(() => {
    let alive = true;
    const go = async () => {
      if (pxCache && Date.now() - pxCache.at < 60_000) return alive && setPx(pxCache.px);
      try {
        const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "allMids" }) });
        const n = Number((await r.json()).HYPE);
        if (n > 0) {
          pxCache = { at: Date.now(), px: n };
          try {
            localStorage.setItem("cloak.hypeUsd", String(n));
          } catch {}
          if (alive) setPx(n);
        }
      } catch {}
    };
    go();
    const stop = every(go, 60_000);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return px;
}

export function useAssets(): Asset[] {
  const { markets } = useMarkets();
  return [
    { key: "HYPE", symbol: "HYPE", name: "Hyperliquid", decimals: 18, kind: "hype" },
    // outside tokens (KNTQ) carry their plain HYPE pool's market, so they get a price like launch tokens
    // USDC's market is for its Swap button only: its value is its face value ($CLOAK's comes from its Montra pool)
    ...ASSETS.map((x): Asset => ({ key: x.token, symbol: x.symbol, name: x.symbol === "USDC" ? "USD Coin" : x.token.toLowerCase() === DEPLOYMENT?.cloak?.token.toLowerCase() ? "Cloak" : x.symbol, decimals: x.decimals, kind: x.symbol === "USDC" ? "stable" : "token", market: markets?.find((m) => m.kind === "asset" && m.token.toLowerCase() === x.token.toLowerCase()) })),
    ...(markets ?? []).filter((m) => m.kind !== "asset").map((m): Asset => ({ key: m.token, symbol: m.symbol, name: m.name, iconToken: m.token, decimals: m.decimals, kind: "launch", market: m })),
  ];
}

/** Dollar value of an amount (null when there's no price for it). */
export function valueUsd(a: Asset, amount: bigint, px: number | null): number | null {
  if (a.kind === "stable") return Number(formatUnits(amount, a.decimals));
  if (px === null) return null;
  if (a.kind === "hype") return Number(formatEther(amount)) * px;
  return a.market && a.market.price > 0n ? Number(formatUnits(amount, a.decimals)) * Number(formatEther(a.market.price)) * px : null;
}
export const dollars = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const amountOf = (a: Asset, x: bigint) => (a.kind === "hype" ? hype(x) : a.kind === "stable" ? usd(x, a.decimals) : a.kind === "token" ? tokens(x * 10n ** BigInt(18 - a.decimals)) : tokens(x));

/** Shielding from a wallet, for an account without one (a passkey account): connect a wallet, or receive instead. */
function NeedWallet({ title }: { title: string }) {
  const { connect } = useApp();
  return (
    <>
      <Link to="/app" className="back-btn"><span aria-hidden>←</span>Back to Portfolio</Link>
      <div className="page-head"><div><h1>{title}</h1></div></div>
      <div className="card">
        <p className="small mute" style={{ marginTop: 0 }}>Shielding comes from a wallet. Use one, or have money sent to your receive address.</p>
        <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-ink" onClick={() => connect()}>Use a wallet</button>
          {GLOAM?.receive && <Link to="/app/deposit/receive" className="btn btn-ghost">Receive address</Link>}
        </div>
      </div>
    </>
  );
}

function Locked({ title, sub, back }: { title: string; sub?: string; back?: boolean }) {
  const { wallet, unlock, unlocking } = useApp();
  return (
    <>
      {back && <Link to="/app" className="back-btn"><span aria-hidden>←</span>Back to Portfolio</Link>}
      <div className="page-head"><div><h1>{title}</h1><p>{sub ?? "Your private balance, visible only to you."}</p></div></div>
      <div className="card wallet-hero">
        <div className="row-flex"><span className="soft">Private balance</span><span className="pill ok"><Icon.lock size={12} />Only you</span></div>
        <div className="wallet-total mute">$0.00</div>
        <p className="small mute" style={{ margin: "0 0 18px" }}>{wallet ? "Sign one message (free, no transaction) to unlock your private account on this device." : `Sign in with ${SIGN_INS} to see your private balance.`}</p>
        <button className="btn btn-ink" disabled={unlocking} onClick={() => unlock()}>
          {unlocking ? "Signing in…" : wallet ? "Unlock private account" : "Sign in"}
        </button>
      </div>
    </>
  );
}

// ───────────── the portfolio ─────────────

/**
 * Money still in a legacy vault (the network's vault before the post-quantum one): shown apart, with one button that
 * moves every note into the post-quantum vault through Gloam's move router (the relay sends it, the wallet never shows).
 * Shown only to an account that has money in an old vault, like Gloam's own card (Bob, Dec 12).
 */
export function LegacyMove({ onMoved }: { onMoved: () => void }) {
  const { priv, toast } = useApp();
  const [rows, setRows] = useState<{ vault: Address; asset: Address; amount: bigint; notes: number }[] | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [readErr, setReadErr] = useState("");
  const read = () => {
    setReadErr("");
    return priv?.legacyBalances().then(setRows).catch((e) => {
      setRows([]);
      setReadErr(friendly(e));
    });
  };
  useEffect(() => {
    setRows(null);
    read();
  }, [priv]);
  // like Gloam's own move card: only for an account with money in an old vault, hidden for everyone else (Bob, Dec 12).
  // A read that fails stays quiet too and is tried again on the next visit or refresh.
  if (!priv || !rows || readErr || !rows.some((r) => r.amount > 0n)) return null;
  const label = (v: Address) => BASELINE?.legacyVaults.find((x) => x.pool.toLowerCase() === v.toLowerCase())?.label ?? "Legacy vault";
  const symbol = (a: Address) => (/^0x0{40}$/i.test(a) ? "HYPE" : ASSETS.find((x) => x.token.toLowerCase() === a.toLowerCase())?.symbol ?? "tokens");
  const decimals = (a: Address) => ASSETS.find((x) => x.token.toLowerCase() === a.toLowerCase())?.decimals ?? 18;
  function move(...a: Parameters<typeof move_>) {
    return once("Portfolio:move:136", () => move_(...a));
  }
  const move_ = async () => {
    setErr("");
    setBusy("Starting the move");
    try {
      const r = await priv.moveToPostQuantum(setBusy);
      const n = r.moved.length;
      toast(n ? `Moved ${n} note${n > 1 ? "s" : ""} to the new vault.` : "Nothing left to move.");
      if (r.unlisted.length) setErr("Some tokens aren't listed in the new vault yet, so they stay where they are. You can still withdraw them.");
      await read();
      onMoved();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>Move from the old vault</h3><span className="pill">Legacy</span></div>
      <p className="small soft" style={{ margin: "0 0 10px" }}>
        This money sits in a vault Cloak no longer uses. Moving it keeps it private, the relay sends it, and the old
        vault's fee, if it has one, comes off the amount.
      </p>
      {rows.filter((r) => r.amount > 0n).map((r) => (
        <div key={r.vault + r.asset} className="row-flex small">
          <span>{label(r.vault)}</span>
          <span>{formatUnits(r.amount, decimals(r.asset))} {symbol(r.asset)}</span>
        </div>
      ))}
      <div className="wallet-actions" style={{ marginTop: 10 }}>
        <button className="btn btn-ink" disabled={!!busy} onClick={move}>{busy || "Move to the new vault"}</button>
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

export function Portfolio() {
  const { wallet, priv, privAddress, toast } = useApp();
  const assets = useAssets();
  const { bals, arriving, refresh, loaded, synced } = usePrivateBalances();
  const px = useHypeUsd();
  const gloak = useGloak();
  const mine = useMyAddress(privAddress ?? "");
  const anyHeld = Object.values(bals).some((b) => b > 0n);
  useEffect(() => {
    if (anyHeld) markDone("shield");
  }, [anyHeld]);

  if (!priv) return <Locked title="Portfolio" />;

  // only what's held, biggest dollar value first
  // what's arriving (received, being moved into the balance) shows with it, a row of its own when nothing is held yet
  const held = assets
    .filter((a) => (bals[a.key] ?? 0n) > 0n || (arriving[a.key] ?? 0n) > 0n)
    .map((a) => ({ a, bal: bals[a.key] ?? 0n, v: valueUsd(a, bals[a.key] ?? 0n, px) }))
    .sort((x, y) => (y.v ?? -1) - (x.v ?? -1));
  const total = held.reduce((s, h) => s + (h.v ?? 0), 0);
  const unpriced = held.some((h) => h.v === null);
  const copy = async () => {
    const a = await mine.get();
    // some browsers refuse a copy that comes seconds after the click: the address is ready by then, one more press away
    const ok = await (navigator.clipboard?.writeText(a.text) ?? Promise.reject()).then(() => true, () => false);
    if (!ok) toast("Your address is ready. Press copy again.");
    else toast(a.full ? "Full address copied. Your short one isn't ready yet. Both pay you." : "Address copied. Share it to get paid privately.");
  };

  return (
    <>
      <div className="page-head"><div><h1>Portfolio</h1><p>Only you can see these balances.</p></div></div>
      <ComingBack />
      <div className="card wallet-hero">
        <div className="row-flex"><span className="soft">Private balance</span><span className="pill ok"><Icon.lock size={12} />Only you</span></div>
        <div className="wallet-total">{!loaded || (px === null && held.some((h) => h.a.kind !== "stable")) ? <Skel w="5.5ch" /> : <span className="fade-in" key={dollars(total)}>{dollars(total)}</span>}</div>
        <p className="xs mute" style={{ margin: 0 }}>
          {!loaded ? "Syncing your private balance. The first time on a device can take a minute." : !synced ? <span className="updating">Updating from the chain</span> : held.length ? `${held.length} asset${held.length > 1 ? "s" : ""}, valued at HYPE's market price${unpriced ? " (some without a price yet)" : ""}.` : "Nothing private yet. Shield HYPE, USDC or CLOAK to start."}
        </p>
        <div className="wallet-actions">
          <Link to="/app/portfolio/shield" className="btn btn-ink"><Icon.plus size={16} />Shield</Link>
          <Link to="/app/portfolio/send" className="btn btn-ghost"><Icon.send size={16} />Send privately</Link>
          <Link to="/app/portfolio/withdraw" className="btn btn-ghost"><Icon.arrowDown size={16} />Withdraw</Link>
          {GLOAM?.receive && <Link to="/app/deposit/receive" className="btn btn-ghost"><Icon.wallet size={16} />Receive</Link>}
          {GLOAM?.receive && <Link to="/app/deposit/bridge" className="btn btn-ghost"><Icon.bridge size={16} />Bridge</Link>}
          <button className="btn btn-ghost" onClick={copy} disabled={mine.busy} title="Your private address, with post-quantum sealing"><Icon.copy size={16} />{mine.busy ? "Setting up your address…" : mine.full ? "Copy full address" : "Copy my address"}</button>
        </div>
        {mine.text && !mine.full && <p className="xs mute" style={{ margin: "12px 0 0" }}>Your private address <span className="mono" style={{ wordBreak: "break-all" }}>{mine.text}</span></p>}
      </div>

      <div className="grid">
        <div className="card">
          <div className="card-head"><h3>Assets</h3><span className="xs mute">PRIVATE</span></div>
          {!loaded ? (
            <div className="asset-list" aria-busy="true" aria-label="Loading your balances">
              {[0, 1, 2].map((i) => (
                <div key={i} className="asset-row">
                  <Skel w={34} h={34} round />
                  <div className="nm"><Skel w="6ch" /><Skel w="9ch" h={11} /></div>
                  <div className="amt"><Skel w="8ch" /><Skel w="5ch" h={11} /></div>
                </div>
              ))}
            </div>
          ) : held.length === 0 ? (
            <div className="empty" style={{ padding: "36px 20px" }}>
              <p style={{ margin: "0 0 14px" }}>Shield HYPE, USDC or CLOAK, then swap privately into any launch token.</p>
              <Link to="/app/portfolio/shield" className="btn btn-ink btn-sm">Shield</Link>
            </div>
          ) : (
            <div className="asset-list">
              {held.map(({ a, bal, v }) => (
                <div key={a.key} className="asset-row held">
                  <TokenIcon symbol={a.symbol} token={a.iconToken} size={34} />
                  <div className="nm"><b>{a.symbol}{gloak.is(a.key) && <span className="pill ok" style={{ marginLeft: 6 }} title="Free to trade privately; 10% burned when it leaves for a wallet">private-only</span>}</b><span className="xs mute">{a.name}</span></div>
                  <div className="amt"><b className="mono">{amountOf(a, bal)}</b><span className="xs mute">{v === null ? a.symbol : dollars(v)}</span>{(arriving[a.key] ?? 0n) > 0n && <span className="xs updating" title="Received. Moving into your private balance">+{amountOf(a, arriving[a.key]!)} arriving</span>}</div>
                  <div className="asset-acts">
                    {a.kind === "hype" ? <Link to="/app/trade" className="btn btn-ghost btn-xs" title="Swap HYPE for another token privately">Swap</Link> : a.market && <Link to={`/app/trade?token=${a.key}&side=sell`} className="btn btn-ghost btn-xs" title={`Swap ${a.symbol} for HYPE privately`}>Swap</Link>}
                    <Link to={`/app/portfolio/withdraw?token=${a.key}`} className="btn btn-ghost btn-xs" title={`Withdraw ${a.symbol} to a wallet`}>Withdraw</Link>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="note">Shield HYPE or USDC, then <Link to="/app/trade" className="link">swap privately</Link> into other tokens.</p>
        </div>
        <div className="col">
          <ScheduledCard />
          <Tips />
          {BASELINE && BASELINE.legacyVaults.length > 0 && <LegacyMove onMoved={refresh} />}
        </div>
      </div>
    </>
  );
}

/** Withdrawals sent in pieces: what's still waiting, what went out. */
export function ScheduledCard() {
  const items = useScheduled();
  if (!items.length) return null;
  const at = (t: number) => new Date(t * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div className="card">
      <div className="card-head"><h3>Scheduled withdrawals</h3><span className="xs mute">{items.filter((x) => (x.status?.state ?? "waiting") === "waiting").length} waiting</span></div>
      <div className="asset-list">
        {items.map((x) => {
          const st = x.status?.state ?? "waiting";
          return (
            <div key={x.id} className="asset-row">
              <div className="nm"><b className="mono">{formatUnits(x.piece.amount, x.decimals)} {x.symbol}</b><span className="xs mute">to {x.piece.to.slice(0, 6)}…{x.piece.to.slice(-4)}</span></div>
              <div className="amt">
                <span className={`pill ${st === "sent" ? "ok" : st === "dropped" ? "warn" : ""}`}>{st === "sent" ? "Sent" : st === "dropped" ? "Not sent" : "Waiting"}</span>
                <span className="xs mute">{st === "sent" && x.status?.txHash && txLink(x.status.txHash) ? <a href={txLink(x.status.txHash)} target="_blank" rel="noreferrer">View tx ↗</a> : st === "dropped" ? x.status?.error ?? "" : `around ${at(x.piece.notBefore)}`}</span>
              </div>
            </div>
          );
        })}
      </div>
      <p className="note">The relayer sends each piece at its time, even with Cloak closed. It can't change where any piece goes.</p>
    </div>
  );
}

export function Tips() {
  return (
    <div className="card flat">
      <h3>Tips for staying private</h3>
      <ul className="small soft" style={{ paddingLeft: 18, margin: "10px 0 0", display: "grid", gap: 6 }}>
        <li>Wait a bit between shielding and trading.</li>
        <li>Don't trade the exact amount you just shielded.</li>
        <li>Use batch mode to hide your size.</li>
        <li>Withdraw to a fresh address.</li>
      </ul>
    </div>
  );
}

// ───────────── token picker ─────────────

type Option = PickerOption<Key>;


// ───────────── shield, send, withdraw ─────────────

export const TITLES: Record<Kind, [string, string]> = {
  shield: ["Shield", "Move HYPE, USDC or any token Cloak trades privately from your wallet into your private balance."],
  send: ["Send privately", `Pay a private address${shows("names") ? " or a Gloam @name" : ""} from your private balance. Nobody can see who paid whom, or how much.`],
  withdraw: ["Withdraw", "Move funds from your private balance to a normal wallet address."],
};

/** What the three pages do: pick a token, read an amount, prove and send. Both designs draw this same state. */
export function useMove(kind: Kind) {
  const { wallet, priv } = useApp();
  const { query } = useRoute();
  const assets = useAssets();
  const { bals, refresh } = usePrivateBalances();
  const [pub, setPub] = useState<Record<string, bigint>>({});
  const [asset, setAsset] = useState<Key | undefined>((query.get("token") as Key | null) ?? (kind === "shield" ? "HYPE" : undefined));
  // the fee of the vault this asset sits in (HYPE and USDC in Gloam's once the router is live, tokens in their own)
  const sel = assets.find((x) => x.key === asset);
  const feePct = useFeePct(sel?.kind === "stable" || sel?.kind === "token" ? GLOAM?.gloamVault : vaultOf(sel?.market ?? null));
  const [amt, setAmt] = useState("");
  const [to, setTo] = useState("");
  const payee = usePayee(kind === "send" ? to : "");
  // withdraw in pieces over time
  const [spread, setSpread] = useState(false);
  const [windowSecs, setWindowSecs] = useState(3600);
  const [busy, setBusy] = useState("");
  const [res, setRes] = useState<{ ok?: string; tx?: Hex; err?: string }>({});
  const gloak = useGloak();
  // send and withdraw start on the first token held, once balances arrive
  const firstHeld = assets.find((a) => (bals[a.key] ?? 0n) > 0n)?.key;
  useEffect(() => {
    if (kind !== "shield" && asset === undefined && firstHeld) setAsset(firstHeld);
  }, [firstHeld]);

  // shield: HYPE and USDC always, and every launch or listed token the wallet holds (or the one a link asked for),
  // with what the wallet holds of each. Balances are read one by one, so one token that won't answer hides only itself.
  useEffect(() => {
    if (kind !== "shield" || !wallet) return;
    const me = wallet.account.address;
    Promise.all(
      assets.map(async (a) => {
        try {
          return [a.key, a.key === "HYPE" ? await publicClient.getBalance({ address: me }) : await publicClient.readContract({ address: a.key as Address, abi: erc20Abi, functionName: "balanceOf", args: [me] })] as const;
        } catch {
          return [a.key, 0n] as const;
        }
      }),
    ).then((e) => setPub(Object.fromEntries(e)));
  }, [kind, wallet, assets.length, res.tx]);
  // GLOAK lives in private balances, so it's always offered
  const shieldable = assets.filter((a) => a.kind !== "launch" || (pub[a.key] ?? 0n) > 0n || a.key === asset || gloak.is(a.key));

  const list: Asset[] = kind === "shield" ? shieldable : assets.filter((a) => (bals[a.key] ?? 0n) > 0n);
  const balOf = (k: Key) => (kind === "shield" ? pub[k] : bals[k]);
  const options: Option[] = list.map((a) => ({ a, sub: balOf(a.key) === undefined ? "…" : `${amountOf(a, balOf(a.key)!)} ${kind === "shield" ? "in wallet" : "private"}` }));
  const cur = list.find((a) => a.key === asset);
  // the vault's caps on this asset, shown honestly before a deposit (Gloam's vault: 12 HYPE per deposit for now).
  // Every hook stays above the locked screen's early return: hooks after it crashed the page on unlock (review U-3)
  const [caps, setCaps] = useState<{ perDeposit: bigint; left: bigint } | null>(null);
  useEffect(() => {
    setCaps(null);
    if (kind !== "shield" || !priv || !cur) return;
    priv.depositCaps(cur.key === "HYPE" ? priv.hypeMarket.token : (cur.key as Address)).then(setCaps).catch(() => {});
  }, [kind, cur?.key, priv]);

  // the amount as it was read, named on the button, so a misread amount shows before anything is signed (review U-1)
  const readAmt = (() => {
    if (!cur || !amt.trim()) return "";
    try {
      const u = toUnits(amt, cur.decimals);
      return u > 0n ? `${formatUnits(u, cur.decimals)} ${cur.symbol}` : "";
    } catch {
      return "";
    }
  })();

  async function useMax() {
    if (!cur || !priv) return;
    const have = balOf(cur.key) ?? 0n;
    if (kind === "shield") {
      // leave a little HYPE for gas
      let x = cur.key === "HYPE" ? (have > 2_000_000_000_000_000n ? have - 2_000_000_000_000_000n : 0n) : have;
      // the vault's room left under its total cap (bigger than one deposit goes in several)
      const { left } = await priv.depositCaps(cur.key === "HYPE" ? priv.hypeMarket.token : (cur.key as Address)).catch(() => ({ left: x }));
      if (left < x) x = left;
      return setAmt(formatUnits(x, cur.decimals));
    }
    const pool = cur.key === "HYPE" ? priv.hypeMarket.pool : priv.market(cur.key).pool;
    setAmt(formatUnits(await priv.maxSpendable(pool).catch(() => have), cur.decimals));
  }

  function act(...a: Parameters<typeof act_>) {
    return once("Portfolio:act:399", () => act_(...a));
  }
  async function act_() {
    if (!priv || !cur || (kind === "shield" && !wallet)) return setRes({ err: "Pick a token first." });
    setRes({});
    let a: bigint;
    try {
      a = toUnits(amt, cur.decimals);
    } catch (e) {
      return setRes({ err: (e as Error).message });
    }
    if (a <= 0n) return setRes({ err: "Enter an amount above zero." });
    const have = balOf(cur.key);
    if (have !== undefined && a > have) return setRes({ err: `You have ${amountOf(cur, have)} ${cur.symbol}${kind === "shield" ? " in your wallet" : " private"}. Enter that or less.` });
    try {
      if (kind === "shield") {
        const caps = await priv.depositCaps(cur.key === "HYPE" ? priv.hypeMarket.token : (cur.key as Address)).catch(() => ({ perDeposit: a, left: a }));
        if (caps.left === 0n) throw new Hint(`The private vault for ${cur.symbol} is full right now. Its cap goes up as Cloak and Gloam grow, so try again soon.`);
        if (a > caps.left) throw new Hint(`The private vault has room for ${amountOf(cur, caps.left)} more ${cur.symbol} right now. Enter that or less.`);
        const parts = caps.perDeposit > 0n ? Number((a + caps.perDeposit - 1n) / caps.perDeposit) : 1;
        setBusy(parts > 1 ? `Depositing in ${parts} parts (up to ${amountOf(cur, caps.perDeposit)} ${cur.symbol} each), one wallet signature per part…` : "Depositing into your private balance…");
        const tx = cur.key === "HYPE" ? await priv.shieldHype(wallet!, a, setBusy) : await priv.shieldToken(wallet!, cur.key, a, setBusy);
        markDone("shield");
        setRes({ ok: `${amt} ${cur.symbol} is now private.`, tx });
      } else {
        let payTo = to;
        let named: Payee | null = null;
        if (kind === "send" && isLookup(to)) {
          // a Gloam @name or a short address: looked up again now (names change hands), and it must still match the
          // address shown under the field, so nothing goes somewhere the payer didn't see
          setBusy("Looking up the address…");
          named = await resolvePayee(to).catch((e) => {
            throw new Hint((e as Error).message);
          });
          const shown = payee && "payee" in payee ? payee.payee.tag : null;
          if (shown !== named.tag) throw new Hint("Where this pays changed since it was shown. Check the line under the address and send again.");
          payTo = `cloak:${named.tag}`;
        }
        if (kind === "send") {
          const to = payTo;
          // the address first, before anything is proved (review W-05)
          if (!to.startsWith("cloak:") && !/^gloamr[12]\./.test(to)) throw new Hint("Paste the recipient's private address. They can copy it from their Portfolio page.");
          const t = /^gloamr[12]\./.test(to) ? `cloak:${to}` : to;
          if (t.startsWith("cloak:") && !/^cloak:gloamr[12]\./.test(t)) throw new Hint("This is an address from Cloak's first version. Ask them for their new one, which starts with cloak:gloamr.");
          try {
            checkPayee(t);
          } catch {
            throw new Hint("This address isn't complete. Copy it again from their Portfolio page.");
          }
        }
        if (kind === "send") {
          const tx = await priv.send(cur.key === "HYPE" ? priv.hypeMarket.token : cur.key, payTo, a, setBusy);
          if (named) rememberPaid(named);
          setRes({ ok: named?.kind === "name" ? `Sent privately to @${named.name}. The chain can't see who paid whom, or how much.` : "Sent privately. The chain can't see who paid whom, or how much.", tx });
        } else {
          // a .ely name is looked up again now: names expire and change hands
          const dest = await recipientNow(to).catch((e) => {
            const m = String(e?.message ?? "");
            throw new Hint(isAddress(to) || /0x address or a \.ely name/.test(m) ? m : `${m} Enter a 0x address or a .ely name. A brand-new address keeps you unlinkable.`);
          });
          // where money would stop: refused before anything is proved (review W-06)
          const stops = [GLOAM?.gloamVault, GLOAM?.launchVault, GLOAM?.memoBoard, "0x0000000000000000000000000000000000000000"].filter(Boolean).map((x) => String(x).toLowerCase());
          if (stops.includes(dest.address.toLowerCase())) throw new Hint("That address can't take a withdrawal. The money would stop there, so use a normal wallet address.");
          const name = dest.name ?? `${dest.address.slice(0, 6)}…${dest.address.slice(-4)}`;
          if (spread) {
            const token = cur.key === "HYPE" ? priv.hypeMarket.token : (cur.key as Address);
            const pieces = await priv.planSplitWithdraw(token, dest.address, a, { pieces: 3, windowSecs, onStatus: setBusy });
            setBusy("Handing the pieces to the relayer…");
            await schedule(priv, pieces, cur.symbol, cur.decimals);
            const at = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
            setRes({ ok: `${amt} ${cur.symbol} goes to ${name} in ${pieces.length} pieces: ${pieces.map((p) => `${amountOf(cur, p.amount)} around ${at(p.notBefore)}`).join(", ")}. You can close Cloak: the relayer sends them.` });
          } else {
            const tx = cur.key === "HYPE" ? await priv.unshieldHype(dest.address, a, setBusy) : await priv.unshieldToken(cur.key, dest.address, a, setBusy);
            const isG = gloak.is(cur.key);
            setRes({ ok: isG ? `${amt} GLOAK withdrawn to ${name}: ${tokens(gloakArrives(a, gloak.info?.surchargeBps ?? 1000))} arrives, the rest is burned.` : `${amt} ${cur.symbol} withdrawn to ${name}.`, tx });
          }
        }
      }
      refresh();
    } catch (e) {
      setRes({ err: friendly(e) });
    } finally {
      setBusy("");
    }
  }

  const have = cur ? balOf(cur.key) : undefined;
  return { kind, priv, wallet, list, options, cur, have, setAsset, amt, setAmt, to, setTo, payee, spread, setSpread, windowSecs, setWindowSecs, busy, res, setRes, gloak, feePct, caps, readAmt, useMax, act };
}
export type Move = ReturnType<typeof useMove>;

export function PortfolioAction({ kind }: { kind: Kind }) {
  const m = useMove(kind);
  const { priv, wallet, list, options, cur, have, setAsset, amt, setAmt, to, setTo, payee, spread, setSpread, windowSecs, setWindowSecs, busy, res, setRes, gloak, caps, readAmt, useMax, act } = m;
  if (!priv) return <Locked title={TITLES[kind][0]} sub={TITLES[kind][1]} back />;
  // shielding moves money in from a public wallet: a passkey account connects one, or uses its receive address
  if (kind === "shield" && !wallet) return <NeedWallet title={TITLES[kind][0]} />;
  const [title, lede] = TITLES[kind];
  return (
    <>
      <Link to="/app" className="back-btn"><span aria-hidden>←</span>Back to Portfolio</Link>
      <div className="page-head"><div><h1>{title}</h1><p>{lede}</p></div></div>
      <div className="grid">
        <div className="card">
          {kind !== "shield" && list.length === 0 ? (
            <div className="empty" style={{ padding: "36px 20px" }}>
              <p style={{ margin: "0 0 14px" }}>You have no private balance to {kind} yet.</p>
              <button className="btn btn-ink btn-sm" onClick={() => navigate("/app/portfolio/shield")}>Shield first</button>
            </div>
          ) : (
            <>
              <div className="field">
                <label><span>Token</span></label>
                <TokenPicker options={options} value={cur?.key} onChange={(k) => { setAsset(k); setAmt(""); setRes({}); }} />
              </div>
              <div className="field">
                <label>
                  <span>Amount</span>
                  {cur && have !== undefined && <span className="link" onClick={useMax}>max {amountOf(cur, have)}</span>}
                </label>
                <input className="input" value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" placeholder="0.0" />
                {/* the vault's caps on this token, read from the chain, shown before anyone tries more (Bob, Dec 6) */}
                {kind === "shield" && cur && caps && (
                  <p className="xs mute" style={{ margin: "8px 0 0" }}>
                    {caps.left === 0n
                      ? `The private vault for ${cur.symbol} is full right now. Its cap rises as Cloak and Gloam grow.`
                      : `Vault cap ${amountOf(cur, caps.perDeposit)} ${cur.symbol} per deposit · room for ${amountOf(cur, caps.left)} ${cur.symbol} more`}
                  </p>
                )}
                {kind === "shield" && cur?.key === "HYPE" && have === 0n && CHAIN_ID === 99801 && (
                  <p className="xs mute" style={{ margin: "8px 0 0" }}>This wallet has no HYPE yet. Get free testnet HYPE from the <a className="link" href="https://elysium.kinetiq.xyz/testnet-faucet" target="_blank" rel="noreferrer">Elysium faucet</a>.</p>
                )}
              </div>
              {kind !== "shield" && (
                <div className="field">
                  <label><span>{kind === "send" ? "Recipient" : "To address"}</span><span>{kind === "send" ? "amount stays hidden" : "use a fresh one"}</span></label>
                  <input className="input" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder={kind === "send" ? `${shows("shortAddresses") ? "gloamr3.…" : "cloak:gloamr2.…"}${shows("names") ? " or @name" : ""}` : "0x… or name.ely"} />
                  {kind === "send" && <PayeePreview st={payee} />}
                  {kind === "withdraw" && <RecipientNote input={to} />}
                  {kind === "send" && <RetiredNote to={to} />}
                </div>
              )}
              {kind === "withdraw" && cur && (
                <div className="field spread">
                  <label className="check">
                    <input type="checkbox" checked={spread} onChange={(e) => setSpread(e.target.checked)} />
                    <span><b>Send it in pieces over time</b><span className="xs mute"> 3 pieces of different sizes at random times, so the amount coming out doesn't match anything that went in. Each piece pays the usual withdrawal fee, so it costs the same as one withdrawal</span></span>
                  </label>
                  {spread && (
                    <Select value={windowSecs} onChange={(e) => setWindowSecs(Number(e.target.value))} aria-label="Over how long">
                      <option value={3600}>Over the next hour</option>
                      <option value={6 * 3600}>Over the next 6 hours</option>
                      <option value={24 * 3600}>Over the next 24 hours</option>
                    </Select>
                  )}
                </div>
              )}
              {kind === "withdraw" && cur && gloak.is(cur.key) && <GloakWithdrawNote amount={(() => { try { return toUnits(amt, cur.decimals); } catch { return 0n; } })()} info={gloak.info} />}
              <button className="btn btn-ink btn-lg btn-block" disabled={!!busy || !cur} onClick={act}>
                {busy || (kind === "shield" ? `Shield ${readAmt || cur?.symbol || ""}` : kind === "send" ? `Send ${readAmt ? readAmt + " " : ""}privately` : `Withdraw ${readAmt ? readAmt + " " : ""}privately`)}
              </button>
              {res.err && <div className="err">{res.err}</div>}
              {res.ok && <div className="okmsg">{res.ok} {res.tx && txLink(res.tx) && <a href={txLink(res.tx)} target="_blank" rel="noreferrer">View tx ↗</a>}</div>}
              <p className="note"><MoveNote m={m} /></p>
            </>
          )}
        </div>
        <div className="col"><Tips /></div>
      </div>
    </>
  );
}


/** What a shield, a send or a withdrawal does and costs, under its button. */
export function MoveNote({ m }: { m: Move }) {
  const { kind, cur, gloak, caps, feePct } = m;
  return (
    <>
      {kind === "shield" && cur && gloak.is(cur.key)
                  ? "Shielding GLOAK is free: the vault receives exactly what you send, and from there you trade it privately for free. Only taking it back out to a wallet burns 10%."
                  : kind === "shield"
                  ? `Shielding is the one public step: your wallet deposits ${cur?.symbol ?? "it"}. It lands on a one-time key, so it can't be linked to anything you do next.${cur && cur.key !== "HYPE" ? ` ${cur.symbol} needs two confirmations the first time: an approval, then the deposit.` : ""} Then swap privately into other tokens on Trade.${caps && cur && caps.perDeposit > 0n ? ` For now the private vault takes up to ${amountOf(cur, caps.perDeposit)} ${cur.symbol} per deposit, so a bigger amount goes in parts, one signature each, and has room for ${amountOf(cur, caps.left)} more in total. These caps rise as Cloak and Gloam grow.` : ""}`
                  : kind === "send"
                    ? <>A transfer inside the vault. The chain only sees that a private transaction happened. No private address to send to? <Link to="/app/links" className="link">Send it as a link</Link> they can claim to any wallet.</>
                    : cur && gloak.is(cur.key)
                      ? "GLOAK is meant to stay private: a withdrawal burns 10% on the way out, and every move between wallets after that burns 10% again. Shielding it back in is free. The relayer pays the gas."
                      : `Withdrawing is public on purpose: funds land in a normal wallet. A brand-new address keeps the most privacy. The vault keeps ${feePct} of a withdrawal, and the relayer pays the gas.`}
    </>
  );
}
