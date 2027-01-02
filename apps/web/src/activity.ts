import { useEffect, useState } from "react";
import { formatUnits, zeroAddress, type Address } from "viem";
import type { Priv } from "./state";
import { ASSETS } from "./config";
import { openBox, sealBox } from "./deviceBox";

/**
 * What this account did, for the Transactions page. Gloam keeps no history for an account (that's the privacy), so the
 * app writes each finished action down here, encrypted with a key only the signed-in account has, in this browser only.
 * It never leaves the device. An action is recorded after it succeeded, and a failure to record never touches it.
 */
export type ActKind = "shield" | "received" | "send" | "withdraw" | "swap" | "bid" | "vote" | "moved";
export interface Act {
  id: string;
  at: number;
  kind: ActKind;
  title?: string;
  amount: string;
  symbol: string;
  /** "in" reached the private balance, "out" left it, "swap" turned one token into another */
  dir: "in" | "out" | "swap";
  got?: string;
  gotSymbol?: string;
  to?: string;
  tx?: string;
}

const LABEL = "activity";
const MAX = 500;
const subs = new Set<() => void>();
// one write at a time, so two actions that finish together both stay
let queue: Promise<unknown> = Promise.resolve();

async function load(p: Priv): Promise<Act[]> {
  try {
    return JSON.parse((await openBox(p, LABEL)) ?? "[]") as Act[];
  } catch {
    return [];
  }
}

export function addActivity(p: Priv, acts: Omit<Act, "id" | "at">[]): Promise<void> {
  const run = queue.then(async () => {
    const now = Date.now();
    const fresh = acts.map((a, i) => ({ ...a, id: `${now.toString(36)}${i}${Math.random().toString(36).slice(2, 6)}`, at: now }));
    await sealBox(p, LABEL, JSON.stringify([...fresh, ...(await load(p))].slice(0, MAX)));
    subs.forEach((f) => f());
  });
  queue = run.catch(() => {});
  return run;
}

/** The list for the signed-in account, newest first. Undefined until it's read. */
export function useActivity(p: Priv | null): Act[] | undefined {
  const [list, setList] = useState<Act[]>();
  useEffect(() => {
    setList(undefined);
    if (!p) return;
    let live = true;
    const go = () => void load(p).then((x) => live && setList(x));
    go();
    subs.add(go);
    return () => {
      live = false;
      subs.delete(go);
    };
  }, [p]);
  return list;
}

const lc = (s: string) => s.toLowerCase();
/** A token's symbol and amount as people read it. */
function read(p: Priv, token: string, x: bigint): { amount: string; symbol: string } {
  const show = (d: number) => formatUnits(x, d);
  if (token === "HYPE" || lc(token) === zeroAddress || lc(token) === lc(p.hypeMarket.token)) return { amount: show(18), symbol: "HYPE" };
  const a = ASSETS.find((y) => lc(y.token) === lc(token));
  if (a) return { amount: show(a.decimals), symbol: a.symbol };
  const m = (() => {
    try {
      return p.market(token as Address);
    } catch {
      return undefined;
    }
  })();
  return { amount: show(m?.decimals ?? 18), symbol: m?.symbol ?? "tokens" };
}

/** Payments that reached the account from someone else: what was arriving and isn't any more, once it was moved in. */
export async function noteReceived(p: Priv, before: Record<string, bigint>, pools: [string, Address][]): Promise<void> {
  const out: Omit<Act, "id" | "at">[] = [];
  for (const [key, was] of Object.entries(before)) {
    const pool = pools.find(([k]) => k === key)?.[1];
    if (!pool) continue;
    const still = await p.arriving(pool);
    if (was > still) out.push({ kind: "received", title: "Received privately", ...read(p, key, was - still), dir: "in" });
  }
  if (out.length) await addActivity(p, out);
}

/**
 * Writes down what this account does from now on. Wraps the account's own calls on this one object: each runs exactly as
 * before and its answer is passed on untouched. Only after it succeeded is a line added.
 */
export function watchActivity(p: Priv): void {
  const log = (f: () => Omit<Act, "id" | "at">[]) => {
    try {
      const acts = f();
      if (acts.length) void addActivity(p, acts).catch(() => {});
    } catch {}
  };
  // an action made of several calls is one line: the inner calls of a split trade or bid only add up here
  let quiet = 0;
  let parts: { in: bigint; out: bigint; tx?: string } | null = null;

  const shieldHype = p.shieldHype.bind(p);
  p.shieldHype = async (w, amount, st) => {
    const tx = await shieldHype(w, amount, st);
    log(() => [{ kind: "shield", ...read(p, "HYPE", amount), dir: "in", tx }]);
    return tx;
  };
  const shieldToken = p.shieldToken.bind(p);
  p.shieldToken = async (w, token, amount, st) => {
    const tx = await shieldToken(w, token, amount, st);
    if (!quiet) log(() => [{ kind: "shield", ...read(p, token, amount), dir: "in", tx }]);
    return tx;
  };
  const send = p.send.bind(p);
  p.send = async (token, to, amount, st) => {
    const tx = await send(token, to, amount, st);
    log(() => [{ kind: "send", ...read(p, token, amount), dir: "out", to, tx }]);
    return tx;
  };
  const unshieldHype = p.unshieldHype.bind(p);
  p.unshieldHype = async (to, amount, st) => {
    const tx = await unshieldHype(to, amount, st);
    log(() => [{ kind: "withdraw", ...read(p, "HYPE", amount), dir: "out", to, tx }]);
    return tx;
  };
  const unshieldToken = p.unshieldToken.bind(p);
  p.unshieldToken = async (token, to, amount, st) => {
    const tx = await unshieldToken(token, to, amount, st);
    log(() => [{ kind: "withdraw", ...read(p, token, amount), dir: "out", to, tx }]);
    return tx;
  };

  const trade = p.trade.bind(p);
  p.trade = async (tokenIn, tokenOut, amountIn, opts = {}) => {
    const line = (x: bigint, y: bigint, tx?: string, title?: string) => {
      const got = read(p, tokenOut, y);
      log(() => [{ kind: "swap", title, ...read(p, tokenIn, x), dir: "swap", got: got.amount, gotSymbol: got.symbol, tx }]);
    };
    if (opts.whole && parts) {
      const r = await trade(tokenIn, tokenOut, amountIn, opts);
      parts.in += amountIn;
      parts.out += r.amountOut;
      parts.tx = r.txHash;
      return r;
    }
    const mine = (parts = { in: 0n, out: 0n } as NonNullable<typeof parts>);
    try {
      const r = await trade(tokenIn, tokenOut, amountIn, opts);
      line(amountIn, r.expectedOut, r.txHash);
      return r;
    } catch (e) {
      // it stopped part way: what did go through is still a swap
      if (mine.in > 0n) line(mine.in, mine.out, mine.tx, "Part of a swap");
      throw e;
    } finally {
      parts = null;
    }
  };
  const batch = p.batch.bind(p);
  p.batch = async (token, side, amount, opts) => {
    const r = await batch(token, side, amount, opts);
    log(() => [{ kind: "swap", title: `Batch ${side} order, ${read(p, token, 0n).symbol}`, ...read(p, side === "buy" ? "HYPE" : token, r.orders.reduce((a, o) => a + o.size, 0n)), dir: "out", tx: r.orders.at(-1)?.txHash }]);
    return r;
  };

  const bid = p.bidPrivately.bind(p);
  p.bidPrivately = async (auction, opts, st) => {
    const inner = quiet > 0;
    quiet++;
    try {
      const r = await bid(auction, opts, st);
      if (!inner) log(() => [{ kind: "bid", title: "Sealed bid", ...read(p, "HYPE", opts.deposit ?? r.secret.deposit), dir: "out", tx: r.fundTx }]);
      return r;
    } finally {
      quiet--;
    }
  };
  const bidDrop = p.bidDropPrivately.bind(p);
  p.bidDropPrivately = async (drop, o, st) => {
    const r = await bidDrop(drop, o, st);
    log(() => [{ kind: "bid", title: "Sealed bid on a drop", ...read(p, "HYPE", o.deposit ?? o.price * BigInt(o.quantity)), dir: "out", tx: r.txHash }]);
    return r;
  };
  const claimBid = p.claimPrivately.bind(p);
  p.claimPrivately = async (w, auction, id) => {
    quiet++;
    try {
      const r = await claimBid(w, auction, id);
      log(() => [{ kind: "received", title: "Won in a launch", amount: formatUnits(r.tokens, 18), symbol: "tokens", dir: "in", tx: r.txHash }]);
      return r;
    } finally {
      quiet--;
    }
  };

  const gov = (title: string, amount: bigint, tx?: string) => log(() => [{ kind: "vote", title, amount: formatUnits(amount, 18), symbol: "CLOAK", dir: "out", tx }]);
  const vote = p.govVote.bind(p);
  p.govVote = async (g, id, c, k, amount, st) => {
    const r = await vote(g, id, c, k, amount, st);
    gov("Locked to vote", amount);
    return r;
  };
  const propose = p.govPropose.bind(p);
  p.govPropose = async (g, t, u, amount, st) => {
    const r = await propose(g, t, u, amount, st);
    gov("Proposal deposit", amount);
    return r;
  };
  const decide = p.govDecide.bind(p);
  p.govDecide = async (g, id, amount, st) => {
    const r = await decide(g, id, amount, st);
    gov("Decision deposit", amount);
    return r;
  };

  const collect = p.collectReceived.bind(p);
  p.collectReceived = async (n, st) => {
    const r = await collect(n, st);
    log(() => r.map((d) => ({ kind: "received" as const, ...read(p, d.asset, d.amount), dir: "in" as const, tx: d.txHash })));
    return r;
  };
  const move = p.moveToPostQuantum.bind(p);
  p.moveToPostQuantum = async (st, o) => {
    const r = await move(st, o);
    log(() => r.moved.map((m) => ({ kind: "moved" as const, title: "Moved from the old vault", ...read(p, m.asset, m.amountOut), dir: "in" as const, tx: m.txHash })));
    return r;
  };
  // refunds, batch fills and bids that finished come back through here
  const finish = p.finishPending.bind(p);
  p.finishPending = async (st) => {
    const r = await finish(st);
    log(() =>
      r.done.flatMap(({ record: x }) =>
        x.kind === "batchOrder" ? [{ kind: "received" as const, title: "Batch order finished", amount: "", symbol: x.key.buy ? read(p, x.key.token, 0n).symbol : "HYPE", dir: "in" as const }]
        : x.kind === "bid" || x.kind === "dropBid" ? [{ kind: "received" as const, title: "Sealed bid finished", amount: "", symbol: "", dir: "in" as const }]
        : []),
    );
    return r;
  };
}
