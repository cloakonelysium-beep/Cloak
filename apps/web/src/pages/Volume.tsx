import { useEffect, useState } from "react";
import { parseAbi, zeroAddress, type Address, type Hex } from "viem";
import { BASELINE, CHAIN_ID, GLOAM, IS_MAINNET, txLink, KEEPER_URL } from "../config";
import { friendly } from "../errors";
import { hype, usd } from "../format";
import { readCloak, publicClient } from "../wallet";
import { TokenIcon } from "../ui";
import { save, saved } from "../snapshot";
import { dropsClient } from "../drops";
import { every } from "../every";

interface Activity { kind: string; amount: bigint; block: bigint; tx: Hex }
export interface Stats {
  total: bigint;
  vault: bigint;
  vaultHype: bigint;
  /** HYPE still in legacy vaults (moving to the post-quantum vault), where the network has them */
  legacyHype?: bigint;
  shielded: bigint;
  /** HYPE withdrawn through Cloak: out of Cloak's own vaults, or out of Gloam's vault by Cloak's keeper or contracts */
  withdrawnViaCloak?: bigint;
  /** true when the part Gloam's relay sent for Cloak couldn't be read in full, so the figure above is a floor */
  viaAtLeast?: boolean;
  withdrawn: bigint;
  swapVolume: bigint;
  swaps: number;
  /** swaps between two tokens (HYPE only passes through the pools, so they add to the count, not the HYPE volume) */
  tokenSwaps: number;
  bidDeposits: bigint;
  bids: number;
  raised: bigint;
  launches: number;
  privateTxs: number;
  sends: number;
  recent: Activity[];
  tokensLive?: number;
  drops?: { count: number; sold: number; deposits: bigint; bids: number };
  revenue?: Revenue;
}
interface Fee { collected: bigint; owed: bigint }
interface Revenue { launches: Fee; drops: Fee; vaults: Fee; usdc: Fee; collected: bigint; owed: bigint }
interface Bridges { available: boolean; count?: number; usd?: number; atLeast?: boolean; since?: string | null }

let cache: { at: number; data: Stats } | null = null;

/**
 * This browser's saved stats, if they have the shape this page draws. A copy saved by an older version of the page
 * (drops as a number, no sends) would crash the render and leave the page blank, so it's dropped and fresh data loads.
 */
function savedStats(): Stats | null {
  const s = saved<Stats>("stats");
  const ok = s && typeof s.sends === "number" && typeof s.swaps === "number" && typeof s.privateTxs === "number" && typeof s.launches === "number" && Array.isArray(s.recent) && (s.drops === undefined || (typeof s.drops === "object" && typeof s.drops.count === "number"));
  return ok ? s : null;
}

type Ev = { args: Record<string, unknown>; blockNumber: bigint; transactionHash: Hex; address: Address };

/**
 * HYPE that Cloak's users withdrew through Gloam's relay. It goes out from Gloam's wallet, so the chain can't tell it
 * from anyone else's: Cloak's keeper reads Gloam's record of it and gives the total, up to yesterday (gloamPartner.mjs).
 */
async function throughGloam(): Promise<{ amount: bigint; atLeast: boolean }> {
  const last = saved<string>("viaGloam");
  try {
    if (!KEEPER_URL) return { amount: 0n, atLeast: false };
    const s = await fetch(KEEPER_URL, { cache: "no-store", signal: AbortSignal.timeout(8_000) }).then((r) => r.json());
    if (s.partner === null) return { amount: 0n, atLeast: false }; // this network's keeper sends everything itself
    if (typeof s.partner?.withdrawn === "string" && /^\d{1,30}$/.test(s.partner.withdrawn)) {
      save("viaGloam", s.partner.withdrawn);
      return { amount: BigInt(s.partner.withdrawn), atLeast: !!s.partner.atLeast };
    }
  } catch {
    /* the keeper didn't answer: the last total this browser saw */
  }
  return { amount: typeof last === "string" && /^\d{1,30}$/.test(last) ? BigInt(last) : 0n, atLeast: true };
}

/** Cloak's keeper wallets (deployments/elysium-mainnet-partner.json): a deposit they sent went through Cloak. */
const KEEPER_WALLETS = IS_MAINNET ? ["0x4039f9dd5198108e417a6e568d53b4a8fd0f5442"] : [];

/**
 * Who sent each transaction and what it called, kept in this browser: a transaction never changes, so each is read
 * once. Lost storage only means reading them again.
 */
const PARTY_KEY = "cloak.txParty.v1";
function loadParties(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(PARTY_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
/** The senders already known when the site was built (scripts/volume-parties.mjs), so a first visit reads only newer ones. */
let shipped: Promise<Record<string, string>> | null = null;
const shippedParties = () => (shipped ??= fetch(`/volume-parties-${CHAIN_ID}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));

async function txParties(hashes: Hex[]): Promise<Map<Hex, { from: string; to: string }>> {
  const known: Record<string, string> = { ...(await shippedParties()), ...loadParties() };
  const todo = hashes.filter((h) => !known[h]);
  for (let i = 0; i < todo.length; i += 20) {
    await Promise.all(
      todo.slice(i, i + 20).map((h) =>
        slot(() => publicClient.getTransaction({ hash: h }))
          .then((t) => (known[h] = `${t.from.toLowerCase()}|${(t.to ?? "").toLowerCase()}`))
          .catch(() => {}),
      ),
    );
  }
  try {
    localStorage.setItem(PARTY_KEY, JSON.stringify(known));
  } catch {
    /* storage full or blocked: read again next time */
  }
  const out = new Map<Hex, { from: string; to: string }>();
  for (const h of hashes) if (known[h]) {
    const [from, to] = known[h].split("|");
    out.set(h, { from, to });
  }
  return out;
}
const VAULT_EVENTS = parseAbi([
  "event Shielded(bytes32 indexed commitment, address indexed asset, uint256 amount, uint256 leafIndex, address indexed from)",
  "event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)",
  "event Transferred(bytes32 indexed nullifier, bytes32[2] newCommitments)",
  "function launchTokensCount() view returns (uint256)",
]);
// every swap contract the site has sent through emits this: the V2 and v4 launch swaps, CloakRouterV4 and router V5
const SWAP_EVENTS = parseAbi(["event LaunchSwap(bytes32 indexed id, address indexed assetIn, address indexed assetOut, uint256 amountIn, uint256 amountOut, uint256 leftover)"]);
const DROP_READ = parseAbi(["function totalDeposits() view returns (uint256)", "function bidsCount() view returns (uint256)"]);

/**
 * Cloak v2's public totals, counted from on-chain events: deposits into and withdrawals out of every vault (Gloam's or
 * the test vault, the launch vaults and the ecosystem vaults), private swaps through every router, sealed-bid launches
 * and NFT drops. HYPE amounts only (address 0); other assets count as transactions.
 */
/**
 * At most a few reads at a time. A first visit reads dozens of logs and transactions, and firing them all at once got
 * the page refused by Elysium's public RPC (429, Dec 15).
 */
function limiter(max: number) {
  let busy = 0;
  const wait: (() => void)[] = [];
  return async <T,>(f: () => Promise<T>): Promise<T> => {
    if (busy >= max) await new Promise<void>((r) => wait.push(r));
    busy++;
    try { return await f(); } finally { busy--; wait.shift()?.(); }
  };
}
const slot = limiter(4);

export async function loadStats(): Promise<Stats> {
  if (cache && Date.now() - cache.at < 20_000) return cache.data;
  const gloamPart = throughGloam();
  const g = GLOAM;
  if (!g) throw new Error("Cloak v2 isn't deployed on this network.");
  const v5 = g.v5;
  const ev = (address: Address | undefined, from: bigint, abi: readonly unknown[], eventName: string): Promise<Ev[]> =>
    address ? slot(() => publicClient.getContractEvents({ address, abi: abi as never, eventName: eventName as never, fromBlock: from, toBlock: "latest", strict: true }) as Promise<Ev[]>) : Promise.resolve([]);
  // each contract from its own deploy block
  const lvFrom = g.launchVaultBlock ?? g.block;
  const vaults: [Address, bigint][] = [
    [g.gloamVault, g.block],
    [g.launchVault, lvFrom],
    ...(g.ecosystemVault ? [[g.ecosystemVault, g.ecosystemVaultBlock ?? lvFrom] as [Address, bigint]] : []),
    ...(!BASELINE && v5 ? [[v5.launchVault2, v5.launchVault2Block] as [Address, bigint], [v5.ecosystemVault2, v5.ecosystemVault2Block] as [Address, bigint]] : []),
  ];
  // legacy vaults: their history still counts, their HYPE is shown apart (it's moving to the post-quantum vault)
  const legacy: [Address, bigint][] = (BASELINE?.legacyVaults ?? []).map((v) => [v.pool, v.poolBlock]);
  const swappers = new Map<string, [Address, bigint]>();
  for (const [a, b] of [[g.launchSwap, lvFrom], [g.launchSwapV4, lvFrom], [g.router, lvFrom], [v5?.router, v5?.routerBlock ?? lvFrom], [BASELINE?.router, BASELINE?.routerBlock ?? lvFrom], ...(BASELINE?.previousRouters ?? []).map((r) => [r.address, r.block])] as [Address | undefined, bigint][]) if (a) swappers.set(a.toLowerCase(), [a, b]);
  const all = (name: string) => Promise.all([...vaults, ...legacy].map(([v, b]) => ev(v, b, VAULT_EVENTS, name))).then((x) => x.flat());
  const [shields, unshields, transfers, swaps, launches, vaultHype, tokensLive, drops, legacyHype] = await Promise.all([
    all("Shielded"),
    all("Unshielded"),
    all("Transferred"),
    Promise.all([...swappers.values()].map(([a, b]) => ev(a, b, SWAP_EVENTS, "LaunchSwap"))).then((x) => x.flat()),
    readCloak.listLaunches(),
    Promise.all(vaults.map(([v]) => publicClient.getBalance({ address: v }))).then((x) => x.reduce((a, b) => a + b, 0n)),
    publicClient.readContract({ address: g.launchVault, abi: VAULT_EVENTS, functionName: "launchTokensCount" }).then(Number).catch(() => undefined),
    dropTotals().catch(() => undefined),
    legacy.length ? Promise.all(legacy.map(([v]) => publicClient.getBalance({ address: v }))).then((x) => x.reduce((a, b) => a + b, 0n)) : Promise.resolve(undefined),
  ]);
  const auctions = await Promise.all(launches.map((l) => slot(() => readCloak.getAuction(l.auction))));
  const isHype = (a: unknown) => String(a).toLowerCase() === zeroAddress;
  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
  const hypeShields = shields.filter((e) => isHype(e.args.asset));
  const hypeUnshields = unshields.filter((e) => isHype(e.args.asset));
  const shielded = sum(hypeShields.map((e) => e.args.amount as bigint));
  const withdrawn = sum(hypeUnshields.map((e) => e.args.amount as bigint));
  // through Cloak: every withdrawal from Cloak's own vaults, and withdrawals from Gloam's vault sent by Cloak's keeper
  // or made by Cloak's contracts, plus what Gloam's relay sent for Cloak. The same rule as the Gloam partner report. Withdrawals, not deposits: a deposit made
  // from a person's own wallet in Cloak's app looks like anyone's on chain, a withdrawal through Cloak never does.
  const lower = (xs: (string | undefined)[]) => new Set(xs.filter(Boolean).map((x) => String(x).toLowerCase()));
  // Gloam's vaults: the post-quantum one and Gloam's old one (a legacy vault since the switch). Cloak's own old vaults stay Cloak's.
  const gloamVaults = lower([g.gloamVault, ...(BASELINE?.legacyVaults ?? []).filter((v) => /^gloam/i.test(v.label)).map((v) => v.pool)]);
  const cloakTo = lower([g.router, g.launchSwap, g.launchSwapV4, g.batcher, g.batcherV4, g.receive, g.bids, v5?.router, BASELINE?.router]);
  const keepers = lower(KEEPER_WALLETS);
  const inGloam = hypeUnshields.filter((e) => gloamVaults.has(String(e.address).toLowerCase()));
  const parties = await txParties([...new Set(inGloam.map((e) => e.transactionHash))]).catch(() => new Map());
  const viaCloak = (e: Ev) => {
    if (!gloamVaults.has(String(e.address).toLowerCase())) return true;
    const p = parties.get(e.transactionHash);
    return !!p && (keepers.has(p.from) || cloakTo.has(p.to));
  };
  const seenViaCloak = sum(hypeUnshields.filter(viaCloak).map((e) => e.args.amount as bigint));
  const gloamSent = await gloamPart;
  // never more than the withdrawals the rule above left out
  const others = withdrawn - seenViaCloak;
  const withdrawnViaCloak = seenViaCloak + (gloamSent.amount < others ? gloamSent.amount : others);
  // the HYPE side of each private swap: amount in for buys, amount out for sells
  const hypeSwaps = swaps.filter((e) => isHype(e.args.assetIn) || isHype(e.args.assetOut));
  const swapHype = hypeSwaps.map((e) => (isHype(e.args.assetIn) ? (e.args.amountIn as bigint) : (e.args.amountOut as bigint)));
  const swapVolume = sum(swapHype);
  const bidDeposits = sum(auctions.map((a) => a.totalDeposits)) + (drops?.deposits ?? 0n);
  const recent: Activity[] = [
    ...hypeShields.map((e) => ({ kind: "Shielded", amount: e.args.amount as bigint, block: e.blockNumber, tx: e.transactionHash })),
    ...hypeSwaps.map((e, i) => ({ kind: isHype(e.args.assetIn) ? "Private buy" : "Private sell", amount: swapHype[i], block: e.blockNumber, tx: e.transactionHash })),
    ...hypeUnshields.map((e) => ({ kind: "Withdrawn", amount: e.args.amount as bigint, block: e.blockNumber, tx: e.transactionHash })),
  ].sort((a, b) => Number(b.block - a.block)).slice(0, 12);
  const data: Stats = {
    total: shielded + swapVolume + bidDeposits,
    vault: vaultHype,
    vaultHype,
    legacyHype,
    shielded,
    withdrawnViaCloak,
    viaAtLeast: gloamSent.atLeast,
    withdrawn,
    swapVolume,
    swaps: swaps.length,
    tokenSwaps: swaps.length - hypeSwaps.length,
    bidDeposits,
    bids: auctions.reduce((a, s) => a + s.commits, 0) + (drops?.bids ?? 0),
    raised: sum(auctions.filter((a) => a.settled && !a.failed).map((a) => a.raised)),
    launches: launches.length,
    privateTxs: shields.length + unshields.length + transfers.length,
    sends: transfers.length,
    recent,
    // tokens actually trading: admitted to a launch vault and from a launch that succeeded. A failed launch can be
    // admitted too (it settled), but its token has no pool, so it isn't counted (the launch page counts the same way)
    tokensLive: tokensLive === undefined ? undefined : auctions.filter((a) => a.settled && !a.failed).length,
    drops,
  };
  cache = { at: Date.now(), data };
  save("stats", data);
  return data;
}

/** NFT drops: how many, NFTs sold, and the HYPE put into their sealed bids (every drop factory: plain, escrow, premium). */
async function dropTotals(): Promise<Stats["drops"]> {
  const c = dropsClient();
  const list = await c.list();
  const rows = await Promise.all(
    list.map(async (d) => {
      const [s, deposits, bids] = await Promise.all([c.get(d), publicClient.readContract({ address: d, abi: DROP_READ, functionName: "totalDeposits" }), publicClient.readContract({ address: d, abi: DROP_READ, functionName: "bidsCount" })]);
      return { sold: (s.settled && !s.failed ? s.sold : 0) + s.gtdMinted, deposits, bids: Number(bids) };
    }),
  );
  return { count: list.length, sold: rows.reduce((a, r) => a + r.sold, 0), deposits: rows.reduce((a, r) => a + r.deposits, 0n), bids: rows.reduce((a, r) => a + r.bids, 0) };
}

/** Bridge totals from Relay (api/bridges.js), or unavailable. */
async function loadBridges(): Promise<Bridges> {
  const r = await fetch("/api/bridges", { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return { available: false };
  return (await r.json()) as Bridges;
}

function Card({ k, v, sub, unit = "HYPE", extra, extraTitle }: { k: string; v: string; sub?: string; unit?: string; extra?: string; extraTitle?: string }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v">{v} {unit && <span className="small mute">{unit}</span>}</div>
      {sub && <div className="xs mute" style={{ marginTop: 6 }}>{sub}</div>}
      {extra && <div className="xs" style={{ marginTop: 2 }} title={extraTitle}>{extra}</div>}
    </div>
  );
}

export function Volume() {
  const [s, setS] = useState<Stats | null>(cache?.data ?? savedStats());
  const [err, setErr] = useState("");
  const [bridges, setBridges] = useState<Bridges | null>(null);
  useEffect(() => void loadBridges().then(setBridges).catch(() => setBridges({ available: false })), []);
  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // a busy RPC is retried soon, quietly; the last counted numbers stay on screen meanwhile
    const go = () => loadStats().then((d) => alive && (setS(d), setErr(""))).catch((e) => {
      if (!alive) return;
      setErr(friendly(e));
      clearTimeout(retry);
      retry = setTimeout(go, 15_000);
    });
    go();
    const stop = every(go, 60_000);
    return () => {
      alive = false;
      stop();
      clearTimeout(retry);
    };
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Volume</h1>
          <p>Counted from public on-chain events. Who did what stays private.</p>
        </div>
        <span className="pill"><span className="dot live" />Live · refreshes every minute</span>
      </div>
      {err && (s ? <p className="xs mute" style={{ margin: "0 0 16px" }}>Elysium's RPC is busy, so these are the last counted figures. Trying again shortly.</p> : <div className="err" style={{ marginBottom: 16 }}>Elysium's RPC is busy right now. Trying again in a few seconds.</div>)}
      {!s ? (
        <div className="empty">Counting events on Elysium…</div>
      ) : (
        <>
          <div className="vol-hero">
            <div>
              <div className="eyebrow">Total cloaked volume</div>
              <div className="vol-big"><TokenIcon symbol="HYPE" size={44} />{hype(s.total, 4)} <span>HYPE</span></div>
              <p className="small mute">Shielded deposits, private swap volume and sealed-bid deposits on launches and drops, added up.</p>
            </div>
            <div className="vol-side">
              <div>
                <span className="mute small">HYPE in the vaults</span>
                <b>{hype(s.vaultHype, 4)} HYPE</b>
                {s.legacyHype !== undefined && (
                  <>
                    <span className="xs mute">Post-quantum vaults {hype(s.vaultHype, 4)} HYPE</span>
                    <span className="xs mute">{s.legacyHype > 0n ? `Legacy vaults ${hype(s.legacyHype, 4)} HYPE, moving to post-quantum` : "Legacy vaults empty"}</span>
                  </>
                )}
                {s.vault > s.vaultHype && <span className="xs mute" title="Launch tokens held privately, valued at each pool's current price. Thin pools can't absorb that much selling, so this isn't cash.">+ launch tokens worth {hype(s.vault - s.vaultHype, 2)} HYPE at pool prices</span>}
              </div>
              <div><span className="mute small">Private transactions</span><b>{s.privateTxs.toLocaleString()}</b></div>
            </div>
          </div>
          <div className="stats" style={{ marginTop: 18 }}>
            <Card
              k="Shielded (all time)"
              v={hype(s.shielded, 4)}
              sub={`${hype(s.withdrawn, 2)} withdrawn${s.withdrawnViaCloak !== undefined ? `, ${s.viaAtLeast ? "at least " : ""}${hype(s.withdrawnViaCloak, 2)} via Cloak` : ""}`}
            />
            <Card k="Private swap volume" v={hype(s.swapVolume, 4)} sub={`${s.swaps.toLocaleString()} private swap${s.swaps === 1 ? "" : "s"}${s.tokenSwaps ? `, ${s.tokenSwaps} of them token to token` : ""}`} />
            <Card k="Sealed-bid deposits" v={hype(s.bidDeposits, 4)} sub={`${s.bids} sealed bid${s.bids === 1 ? "" : "s"} across ${s.launches} launch${s.launches === 1 ? "" : "es"}${s.drops?.count ? ` and ${s.drops.count} drop${s.drops.count === 1 ? "" : "s"}` : ""} · ${hype(s.raised, 4)} HYPE raised`} />
            {bridges?.available ? (
              <Card k="Bridged in" v={`$${Math.round(bridges.usd ?? 0).toLocaleString()}`} unit="" sub={`${bridges.atLeast ? "At least " : ""}${(bridges.count ?? 0).toLocaleString()} bridge${bridges.count === 1 ? "" : "s"} from other networks through Cloak`} />
            ) : (
              <Card k="Private sends" v={s.sends.toLocaleString()} unit="" sub="Payments and transfers inside the vaults. Amounts stay hidden." />
            )}
          </div>
          {(s.tokensLive !== undefined || s.drops !== undefined) && (
            <div className="stats" style={{ marginTop: 18 }}>
              <Card k="Tokens trading privately" v={(s.tokensLive ?? 0).toLocaleString()} unit="" sub="Admitted to the launch vault" />
              <Card k="Launches" v={s.launches.toLocaleString()} unit="" sub={`${hype(s.raised, 4)} HYPE raised`} />
              {s.drops && <Card k="NFT drops" v={s.drops.count.toLocaleString()} unit="" sub={`${s.drops.sold.toLocaleString()} NFT${s.drops.sold === 1 ? "" : "s"} sold`} />}
              {bridges?.available && <Card k="Private sends" v={s.sends.toLocaleString()} unit="" sub="Payments and transfers inside the vaults. Amounts stay hidden." />}
            </div>
          )}
          {s.revenue && (
            <div className="card" style={{ marginTop: 18 }}>
              <div className="card-head"><h3>Protocol revenue</h3><span className="xs mute">Fees go to the Cloak treasury.</span></div>
              <div className="stats" style={{ marginTop: 4 }}>
                <Card k="Fees earned" v={hype(s.revenue.collected + s.revenue.owed, 4)} sub={`${hype(s.revenue.collected, 4)} HYPE collected and ${hype(s.revenue.owed, 4)} HYPE waiting`} />
                <Card k="From launches" v={hype(s.revenue.launches.collected + s.revenue.launches.owed, 4)} sub="A share of each successful raise" />
                <Card k="From NFT drops" v={hype(s.revenue.drops.collected + s.revenue.drops.owed, 4)} sub="A share of each drop's sales" />
                <Card k="From withdrawals" v={hype(s.revenue.vaults.collected + s.revenue.vaults.owed, 4)} sub={s.revenue.usdc.collected + s.revenue.usdc.owed > 0n ? `A small fee on each withdrawal, plus ${usd(s.revenue.usdc.collected + s.revenue.usdc.owed)} USDC` : "A small fee on each withdrawal"} />
              </div>
            </div>
          )}
          <div className="card" style={{ marginTop: 18 }}>
            <div className="card-head"><h3>Recent activity</h3><span className="xs mute">Amounts the chain already shows. Senders are hidden.</span></div>
            {s.recent.length === 0 ? (
              <p className="small mute">No private activity yet.</p>
            ) : (
              <div className="fl" style={{ gridTemplateColumns: "1fr" }}>
                {s.recent.map((a) => (
                  <div key={a.tx + a.kind} className="row">
                    <span>{a.kind}</span>
                    <span className="row-flex" style={{ gap: 14 }}>
                      <span className="mono">{hype(a.amount, 6)} HYPE</span>
                      {txLink(a.tx) && <a className="xs link" href={txLink(a.tx)} target="_blank" rel="noreferrer">block {a.block.toString()} ↗</a>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
