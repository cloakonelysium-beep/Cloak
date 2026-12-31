/**
 * Log searches (eth_getLogs) read once. Opening an account reads the vaults' whole history for each way a wallet can
 * sign, all at once, so most of its searches are the same one again (Dec 30: 379 on mainnet, 98 of them different,
 * enough for the RPC to say "too many requests"). Here:
 *
 * - the same search asked twice at the same time is sent once;
 * - a search that ends well behind the chain's head never changes, so its answer is kept until the page closes;
 * - a full-size piece of history starts the next ones early, since whoever asked wants them next.
 *
 * Only public chain data, only in memory.
 */
type Args = { method: string; params?: unknown };
type Filter = { address?: unknown; topics?: unknown; fromBlock?: string; toBlock?: string };

/** How far behind the head a search must end to be kept: past any node that lags a little. */
const SETTLED = 5_000n;
/** The piece size history is read in (state.tsx's logChunk, and the vault reader's own). */
const PIECE = 1_000_000n;
const AHEAD = 4;
/** Early searches in flight at once, so reading ahead never crowds out what the page asked for. */
const MAX_EARLY = 8;
const KEEP = 600;

export function readLogsOnce(send: (a: Args) => Promise<unknown>): (a: Args) => Promise<unknown> {
  const known = new Map<string, Promise<unknown>>();
  let head = 0n;
  let early = 0;

  const block = (x: unknown): bigint | null => (typeof x === "string" && /^0x[0-9a-f]+$/i.test(x) ? BigInt(x) : null);
  const find = (f: Filter): Promise<unknown> => {
    const key = JSON.stringify(f);
    const had = known.get(key);
    if (had) return had;
    const p = send({ method: "eth_getLogs", params: [f] });
    known.set(key, p);
    const to = block(f.toBlock);
    const settled = to !== null && to + SETTLED <= head;
    p.then(
      () => !settled && known.get(key) === p && known.delete(key),
      () => known.get(key) === p && known.delete(key),
    );
    if (known.size > KEEP) known.delete(known.keys().next().value as string);
    return p;
  };

  return async (a) => {
    if (a.method === "eth_blockNumber") {
      const r = await send(a);
      const b = block(r);
      if (b !== null && b > head) head = b;
      return r;
    }
    if (a.method !== "eth_getLogs") return send(a);
    const f = (a.params as Filter[])[0];
    const p = find(f);
    const from = block(f.fromBlock);
    const to = block(f.toBlock);
    if (from !== null && to !== null && to - from + 1n === PIECE) {
      for (let i = 1n; i <= AHEAD && early < MAX_EARLY; i++) {
        const next = { ...f, fromBlock: `0x${(from + i * PIECE).toString(16)}`, toBlock: `0x${(to + i * PIECE).toString(16)}` };
        if (to + i * PIECE + SETTLED > head) break;
        if (known.has(JSON.stringify(next))) continue;
        early++;
        find(next).then(
          () => early--,
          () => early--,
        );
      }
    }
    return p;
  };
}
