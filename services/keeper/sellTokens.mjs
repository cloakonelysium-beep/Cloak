// Selling the tokens the buyback earns as fees (USDC, launch tokens' share), so they become HYPE that buys $CLOAK.
// Runs inside the weekly buyback round (buyback.mjs), at its hidden hour:
//   - sweep(token) splits what arrived: 40% to the treasury, 60% kept to sell. A launch that opened on Ramses goes to the
//     treasury whole (the contract decides), since the buyback sells in Uniswap v4 pools only;
//   - sellToken sells the 60% in the token's deepest HYPE pool the contract allows, one small piece per `minGap`.
//
// The contract takes the keeper's price floor, so the floor has to be good. It uses the buyback's own limits for buys:
//   - the pool's price must be within `maxDeviationBps` of the median of this job's samples (at least `minObs`, at most
//     one per `obsGap`, from the last `window`), so a price pushed for a moment isn't sold into;
//   - a piece is at most `maxImpactBps` of the HYPE in the pool's current range;
//   - it must bring at least the median's price less `maxSlippageBps`, or the sale reverts.
// A token with no such pool, or worth less than `minValue`, waits. Wrapped HYPE sent here is unwrapped (sweep does it).
import { encodeAbiParameters, keccak256, parseAbi, zeroAddress } from "viem";

const BB = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function poolManager() view returns (address)",
  "function toSell(address) view returns (uint256)",
  "function whype() view returns (address)",
  "function sellHookA() view returns (address)",
  "function sellHookB() view returns (address)",
  "function sellHookC() view returns (address)",
  "function onRamses(address) view returns (bool)",
  "function maxImpactBps() view returns (uint16)",
  "function maxDeviationBps() view returns (uint16)",
  "function maxSlippageBps() view returns (uint16)",
  "function minGap() view returns (uint32)",
  "function obsGap() view returns (uint32)",
  "function window() view returns (uint32)",
  "function minObs() view returns (uint8)",
  "function sweep(address token) returns (uint256)",
  "function sellToken(PoolKey key, uint256 amountIn, uint256 minHypeOut) returns (uint256)",
]);
const ERC = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const PM = parseAbi(["function extsload(bytes32) view returns (bytes32)"]);
const HOOK = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function keyFor(address token) view returns (PoolKey)",
]);
const Q96 = 1n << 96n;
const lc = (a) => a.toLowerCase();

/** What `amount` of the token is worth in HYPE at `sqrtPriceX96` (HYPE is always currency0), before fees and impact. */
export const hypeFor = (amount, sqrtPriceX96) => (((amount * Q96) / sqrtPriceX96) * Q96) / sqrtPriceX96;

/** The middle sample; the average of the middle two when even, as CloakBuyback does. */
export function medianOf(xs) {
  const s = [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2n;
}

/**
 * The next piece to sell and the least it must bring, or why not now. Prices are compared as HYPE for the same amount.
 * @returns {{ amount: bigint, minOut: bigint } | { why: string }}
 */
export function planPiece({ toSell, spot, liquidity, samples, limits, minValue }) {
  if (samples.length < limits.minObs) return { why: "few samples" };
  const med = medianOf(samples);
  const [s, m] = [hypeFor(10n ** 36n, spot), hypeFor(10n ** 36n, med)];
  if (m === 0n || (s > m ? s - m : m - s) * 10_000n > m * BigInt(limits.maxDeviationBps)) return { why: "price is off its median" };
  const value = hypeFor(toSell, med);
  if (value < minValue) return { why: "too little to sell" };
  const cap = (((liquidity * Q96) / spot) * BigInt(limits.maxImpactBps)) / 10_000n;
  if (cap < minValue) return { why: "pool too shallow" };
  const amount = value > cap ? (toSell * cap) / value : toSell;
  const minOut = (hypeFor(amount, med) * (10_000n - BigInt(limits.maxSlippageBps))) / 10_000n;
  return amount > 0n && minOut > 0n ? { amount, minOut } : { why: "too little to sell" };
}

/**
 * @param o.publicClient viem public client
 * @param o.account the buyback's keeper
 * @param o.send (call) => tx hash
 * @param o.buyback CloakBuyback's address
 * @param o.tokens () => Promise<address[]>: tokens fees may arrive in ($CLOAK and HYPE are never sold here)
 * @param o.hooks launch hooks to ask for a token's pool (those the contract doesn't allow are left out)
 * @param o.plainPools pools with no hook, by token: { [token]: { fee, tickSpacing } }
 * @param o.minValue the least HYPE (wei) worth a sale
 */
export function createSellJob({ publicClient, account, send, buyback, tokens, hooks = [], plainPools = {}, minValue = 2n * 10n ** 15n, log = () => {} }) {
  const read = (functionName, args = []) => publicClient.readContract({ address: buyback, abi: BB, functionName, args });
  const plain = Object.fromEntries(Object.entries(plainPools).map(([t, p]) => [lc(t), p]));
  let cfg;
  let sampledAt = -Infinity;
  /** token -> { samples: [{ at, price }], soldAt, sweptAt } */
  const book = new Map();
  const entry = (t) => book.get(lc(t)) ?? book.set(lc(t), { samples: [], soldAt: -Infinity, sweptAt: -Infinity }).get(lc(t));

  async function setup() {
    if (cfg) return cfg;
    const [poolManager, whype, a, b, maxImpactBps, maxDeviationBps, maxSlippageBps, minGap, obsGap, window, minObs] = await Promise.all(
      ["poolManager", "whype", "sellHookA", "sellHookB", "maxImpactBps", "maxDeviationBps", "maxSlippageBps", "minGap", "obsGap", "window", "minObs"].map((f) => read(f)),
    );
    // a buyback from before the third hook doesn't have it
    const c = await optional(read("sellHookC"), zeroAddress);
    cfg = { poolManager, whype, allowed: new Set([a, b, c].map(lc)), maxImpactBps, maxDeviationBps, maxSlippageBps, minGap: Number(minGap), obsGap: Number(obsGap), window: Number(window), minObs: Number(minObs) };
    return cfg;
  }

  async function state(key) {
    const id = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
    const slot = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, 6n])));
    const at = (n) => publicClient.readContract({ address: cfg.poolManager, abi: PM, functionName: "extsload", args: [`0x${n.toString(16).padStart(64, "0")}`] });
    const [p, l] = await Promise.all([at(slot), at(slot + 3n)]);
    return { spot: BigInt(p) & ((1n << 160n) - 1n), liquidity: BigInt(l) & ((1n << 128n) - 1n) };
  }

  /** The token's allowed HYPE pool with the most HYPE in range, or null. */
  async function poolOf(token) {
    const keys = [];
    const p = plain[lc(token)];
    if (p) keys.push({ currency0: zeroAddress, currency1: token, fee: p.fee, tickSpacing: p.tickSpacing, hooks: zeroAddress });
    for (const h of hooks) {
      if (!cfg.allowed.has(lc(h))) continue;
      const k = await optional(publicClient.readContract({ address: h, abi: HOOK, functionName: "keyFor", args: [token] }), null);
      if (k && lc(k.hooks) === lc(h) && lc(k.currency0) === zeroAddress && lc(k.currency1) === lc(token)) keys.push(k);
    }
    let best = null;
    for (const key of keys) {
      const s = await state(key);
      if (s.spot === 0n || s.liquidity === 0n) continue;
      const depth = (s.liquidity * Q96) / s.spot;
      if (!best || depth > best.depth) best = { key, depth, ...s };
    }
    return best;
  }

  /** What the buyback holds of `token`: waiting to be split, and waiting to be sold. */
  async function holding(token) {
    const [bal, toSell] = await Promise.all([publicClient.readContract({ address: token, abi: ERC, functionName: "balanceOf", args: [buyback] }), read("toSell", [token])]);
    return { fresh: bal > toSell ? bal - toSell : 0n, toSell };
  }

  async function call(functionName, args) {
    const c = { address: buyback, abi: BB, functionName, args, account };
    await publicClient.simulateContract(c); // a call that would fail isn't paid for
    const hash = await send(c);
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${functionName} reverted (${hash})`);
    return hash;
  }

  const held = async () => {
    const all = [...new Set([...(await tokens()), cfg.whype].map(lc))].filter((t) => t !== zeroAddress);
    const hs = await Promise.all(all.map(async (token) => ({ token, ...(await optional(holding(token), { fresh: 0n, toSell: 0n })) })));
    return hs.filter((h) => h.fresh + h.toSell > 0n);
  };

  /** Record the price of every token held, at most once per `obsGap`. Reads only. */
  async function sample(now) {
    await setup();
    if (now < sampledAt + cfg.obsGap) return;
    sampledAt = now;
    for (const h of await held()) {
      const p = await optional(poolOf(h.token), null);
      if (!p) continue;
      const e = entry(h.token);
      const pool = `${lc(p.key.hooks)} ${p.key.fee}`;
      if (e.pool !== pool) (e.samples = []), (e.pool = pool); // another pool is another price
      e.samples.push({ at: now, price: p.spot });
      e.samples = e.samples.filter((x) => x.at + cfg.window >= now);
    }
  }

  /** Whether a token worth selling still needs samples, so the round can wait for its HYPE. */
  async function waiting(now) {
    await setup();
    for (const h of await held()) {
      const e = entry(h.token);
      if (e.samples.filter((x) => x.at + cfg.window >= now).length >= cfg.minObs) continue;
      const p = await optional(poolOf(h.token), null);
      if (p && hypeFor(h.toSell + (h.fresh * 6n) / 10n, p.spot) >= minValue) return true;
    }
    return false;
  }

  /** One pass: split what arrived and sell a piece of each token whose turn it is. One token's trouble never stops another. */
  async function sell(now) {
    await setup();
    const did = [];
    for (const h of await held()) {
      const e = entry(h.token);
      try {
        if (h.token === lc(cfg.whype)) {
          if (h.fresh >= minValue && now >= e.soldAt + cfg.minGap) did.push(["unwrapped", h.token, await call("sweep", [h.token])]);
          continue;
        }
        if (h.fresh > 0n && (await optional(read("onRamses", [h.token]), false))) {
          if (now < e.sweptAt + 86_400) continue; // at most one a round
          did.push(["sent to the treasury", h.token, await call("sweep", [h.token])]);
          e.sweptAt = now;
          log(`buyback: ${h.fresh} of ${h.token} (opened on Ramses) sent to the treasury`);
          continue;
        }
        if (now < e.soldAt + cfg.minGap) continue;
        const p = await poolOf(h.token);
        if (!p || e.pool !== `${lc(p.key.hooks)} ${p.key.fee}`) continue;
        const samples = e.samples.filter((x) => x.at + cfg.window >= now).map((x) => x.price);
        const plan = (toSell) => planPiece({ toSell, spot: p.spot, liquidity: p.liquidity, samples, limits: cfg, minValue });
        // split only what can then be sold, so dust sent here never costs a transaction
        if (plan(h.toSell + (h.fresh * 6n) / 10n).why) continue;
        if (h.fresh > 0n) did.push(["split", h.token, await call("sweep", [h.token])]);
        const next = plan(await read("toSell", [h.token]));
        if (next.why) continue;
        const hash = await call("sellToken", [p.key, next.amount, next.minOut]);
        e.soldAt = now;
        did.push(["sold", h.token, hash]);
        log(`buyback: sold ${next.amount} of ${h.token} for at least ${next.minOut} wei of HYPE (${hash})`);
      } catch (err) {
        e.soldAt = e.sweptAt = now; // tried: wait before the next try
        log(`buyback: ${h.token} not sold: ${err.shortMessage ?? err.message}`);
      }
    }
    return did;
  }

  return { sample, waiting, sell };
}

/** A read that may not exist on this contract or token gives `other` when the call itself is refused; anything else (the RPC) throws. */
async function optional(p, other) {
  try {
    return await p;
  } catch (e) {
    if (/revert|returned no data|execution|not a contract|Cannot decode|out of bounds/i.test(`${e.name} ${e.shortMessage ?? ""} ${e.message}`)) return other;
    throw e;
  }
}
