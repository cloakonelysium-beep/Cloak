// CloakRouterV5's routes: encoding, which vault an asset lives in, quotes and finding the cheapest route
// (docs/specs/VAULTS-AND-ROUTER.md section 4). Nothing here signs or sends: a found route goes to launchSwap() with the
// V5 router's address, which builds the escrow, spends the note and records the swap like any other.
import { type Address, type Hex, type PublicClient, concat, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, zeroAddress } from "viem";
import { QUOTER_V5_CREATION_CODE } from "./quoterV5Code.js";
import type { PoolKeyV4 } from "./gloamPrivate.js";

export const ROUTE_KIND_V4 = 0;
export const ROUTE_KIND_V2 = 1;


export const ROUTER_V5_ABI = parseAbi([
  "function vaultFor(address asset) view returns (address)",
  "function settings() view returns (address)",
  "function poolManager() view returns (address)",
  "function weth() view returns (address)",
  "function allowedHook() view returns (address)",
  "function poolAllowed((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) k) view returns (bool)",
  "function tradeFee(address assetIn, address assetOut, uint256 amountOut) view returns (uint256 fee, address to)",
  "function inputFee(address assetIn, address assetOut, uint256 available) view returns (uint256 fee, address to)",
  "error NotListed(address asset)",
]);

export const ROUTER_SETTINGS_ABI = parseAbi([
  "function hookApproved(address hook) view returns (bool)",
  "function v2FeeBps(address factory) view returns (uint16)",
  "function maxHops() view returns (uint8)",
  "function hooksCount() view returns (uint256)",
  "function hooksAdded(uint256) view returns (address)",
  "function v2FactoriesCount() view returns (uint256)",
  "function v2FactoriesAdded(uint256) view returns (address)",
  "function settingEta(bytes32) view returns (uint256)",
  "function queueSetting(bytes call) returns (bytes32 id, uint256 eta)",
  "function applySetting(bytes call)",
  "function addHook(address)",
  "function addV2Factory(address, uint16)",
  "function setMaxHops(uint8)",
  "function removeHook(address hook)",
  "function removeV2Factory(address factory)",
  "function lowerMaxHops(uint8 hops)",
]);

const QUOTER_ABI = parseAbi([
  "function quoteExactOut((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)[] hops, bool[] zeroForOne, uint256 amountOut) returns (uint256 amountIn)",
]);
const V2_PAIR_ABI = parseAbi([
  "function factory() view returns (address)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112, uint112, uint32)",
]);
const V2_FACTORY_ABI = parseAbi(["function getPair(address, address) view returns (address)"]);
const CLOAK_HOOK_KEY_ABI = parseAbi(["function keyFor(address token) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))"]);
const LAUNCHPAD_TOKEN_ABI = parseAbi(["function hook() view returns (address)", "function poolId() view returns (bytes32)"]);
const LAUNCHPAD_HOOK_ABI = parseAbi(["function poolKey(bytes32 id) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))"]);

const POOL_KEY_TUPLE = { type: "tuple[]", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] } as const;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A v4 route for CloakRouterV5: the kind byte, then abi.encode(PoolKey[]), pools from the input to the output. */
export function routeV5V4(keys: readonly PoolKeyV4[]): Hex {
  return concat(["0x00", encodeAbiParameters([POOL_KEY_TUPLE], [keys.map((k) => ({ ...k }))])]);
}

/**
 * A concentrated-liquidity route for CloakRouterV5 (Ramses V3 pools): kind byte 2, then abi.encode(address[] pools), from
 * the input to the output. HYPE at either end is wrapped with the WHYPE the pools' factory is approved with.
 */
export function routeV5CL(pools: readonly Address[]): Hex {
  return concat(["0x02", encodeAbiParameters([{ type: "address[]" }], [[...pools]])]);
}

/** A V2 route for CloakRouterV5: the kind byte, then abi.encode(address[] pairs), pairs from the input to the output. */
export function routeV5V2(pairs: readonly Address[]): Hex {
  return concat(["0x01", encodeAbiParameters([{ type: "address[]" }], [[...pairs]])]);
}

/** The vault CloakRouterV5 uses for `asset` (launch vaults, then ecosystem vaults, then Gloam's), or null if none lists it. */
export async function vaultForV5(pub: PublicClient, router: Address, asset: Address): Promise<Address | null> {
  try {
    return (await pub.readContract({ address: router, abi: ROUTER_V5_ABI, functionName: "vaultFor", args: [asset] })) as Address;
  } catch {
    return null;
  }
}

/**
 * Each hop's direction through `keys`, as the router walks them: a HYPE note may enter a pool that holds WHYPE (and the
 * other way round), and the route must end in the output or its other form of HYPE. Throws on a route the router
 * would refuse.
 */
export function v4Directions(keys: readonly PoolKeyV4[], assetIn: Address, assetOut: Address, weth: Address): boolean[] {
  const isEth = (a: Address) => same(a, zeroAddress) || same(a, weth);
  const other = (a: Address) => (same(a, zeroAddress) ? weth : zeroAddress);
  const holds = (k: PoolKeyV4, c: Address) => same(k.currency0, c) || same(k.currency1, c);
  if (keys.length === 0) throw new Error("empty route");
  let cur = assetIn;
  if (isEth(assetIn) && !holds(keys[0], assetIn) && holds(keys[0], other(assetIn))) cur = other(assetIn);
  const dirs: boolean[] = [];
  for (const k of keys) {
    if (same(k.currency0, cur)) {
      dirs.push(true);
      cur = k.currency1;
    } else if (same(k.currency1, cur)) {
      dirs.push(false);
      cur = k.currency0;
    } else throw new Error("route doesn't connect");
  }
  if (!same(cur, assetOut) && !(isEth(assetOut) && same(cur, other(assetOut)))) throw new Error("route ends elsewhere");
  return dirs;
}

/**
 * The input a v4 route needs for exactly `amountOut`, each pool's hook and fee included (CloakQuoterV5). Uses the
 * deployed quoter when given, or runs it without a deploy inside eth_call.
 */
export async function quoteV4ExactOut(
  pub: PublicClient,
  p: { poolManager: Address; weth: Address; keys: readonly PoolKeyV4[]; assetIn: Address; assetOut: Address; amountOut: bigint; quoter?: Address },
): Promise<bigint> {
  const z = v4Directions(p.keys, p.assetIn, p.assetOut, p.weth);
  const data = encodeFunctionData({ abi: QUOTER_ABI, functionName: "quoteExactOut", args: [p.keys.map((k) => ({ ...k })), z, p.amountOut] });
  const res = p.quoter
    ? await pub.call({ to: p.quoter, data })
    : await pub.call({ code: concat([QUOTER_V5_CREATION_CODE, encodeAbiParameters([{ type: "address" }], [p.poolManager])]), data });
  if (!res.data) throw new Error("no quote");
  return decodeFunctionResult({ abi: QUOTER_ABI, functionName: "quoteExactOut", data: res.data }) as bigint;
}

/** The input a V2 route needs for exactly `amountOut`, worked out as the router does: reserves and each factory's fee. */
export async function quoteV2ExactOut(
  pub: PublicClient,
  p: { settings: Address; weth: Address; pairs: readonly Address[]; assetIn: Address; assetOut: Address; amountOut: bigint },
): Promise<bigint> {
  const rd = (address: Address, functionName: "factory" | "token0" | "token1" | "getReserves") => pub.readContract({ address, abi: V2_PAIR_ABI, functionName });
  const n = p.pairs.length;
  if (n === 0) throw new Error("empty route");
  const path: Address[] = [same(p.assetIn, zeroAddress) ? p.weth : p.assetIn];
  const info = [];
  for (let i = 0; i < n; i++) {
    const [factory, t0, t1, reserves] = (await Promise.all([rd(p.pairs[i], "factory"), rd(p.pairs[i], "token0"), rd(p.pairs[i], "token1"), rd(p.pairs[i], "getReserves")])) as [Address, Address, Address, readonly [bigint, bigint, number]];
    const fee = BigInt((await pub.readContract({ address: p.settings, abi: ROUTER_SETTINGS_ABI, functionName: "v2FeeBps", args: [factory] })) as number);
    if (fee === 0n) throw new Error(`pair ${p.pairs[i]}: its factory isn't approved`);
    const next = same(path[i], t0) ? t1 : same(path[i], t1) ? t0 : null;
    if (!next) throw new Error("route doesn't connect");
    path.push(next);
    info.push({ zeroIn: same(path[i], t0), r0: reserves[0], r1: reserves[1], fee });
  }
  if (!same(path[n], same(p.assetOut, zeroAddress) ? p.weth : p.assetOut)) throw new Error("route ends elsewhere");
  let want = p.amountOut;
  for (let i = n; i > 0; i--) {
    const { zeroIn, r0, r1, fee } = info[i - 1];
    const [rIn, rOut] = zeroIn ? [r0, r1] : [r1, r0];
    if (want >= rOut) throw new Error("not enough liquidity");
    want = (rIn * want * 10_000n) / ((rOut - want) * (10_000n - fee)) + 1n;
  }
  return want;
}

const EXTSLOAD_ABI = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

/** Whether a v4 pool exists (its price is set), read from the PoolManager's storage (v4-core StateLibrary: pools at slot 6). */
export async function poolExists(pub: PublicClient, poolManager: Address, k: PoolKeyV4): Promise<boolean> {
  const id = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
  const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, 6n]));
  const word = (await pub.readContract({ address: poolManager, abi: EXTSLOAD_ABI, functionName: "extsload", args: [slot] })) as Hex;
  return BigInt(word) & ((1n << 160n) - 1n) ? true : false;
}

export interface V5Pools {
  /** v4 pools (Cloak's hooks, approved launchpads' hooks, plain pools), each usable by the router. */
  v4: PoolKeyV4[];
  /** V2 pairs from approved factories. */
  v2: Address[];
}

/**
 * The pools `token` trades in that CloakRouterV5 may use, read from the chain: its pool behind each of Cloak's launch
 * hooks (keyFor), its own launchpad's pool if the token names a hook and pool id (Montra) and that hook is approved, its
 * pair with WHYPE on each approved V2 factory, and any plain pools the caller knows of.
 */
export async function poolsForToken(
  pub: PublicClient,
  p: { router: Address; token: Address; weth: Address; cloakHooks?: Address[]; plainV4?: PoolKeyV4[] },
): Promise<V5Pools> {
  const settings = (await pub.readContract({ address: p.router, abi: ROUTER_V5_ABI, functionName: "settings" })) as Address;
  const pm = (await pub.readContract({ address: p.router, abi: ROUTER_V5_ABI, functionName: "poolManager" })) as Address;
  const allowed = async (k: PoolKeyV4) =>
    (await (pub.readContract({ address: p.router, abi: ROUTER_V5_ABI, functionName: "poolAllowed", args: [k as never] }) as Promise<boolean>).catch(() => false)) &&
    (await poolExists(pub, pm, k).catch(() => false));
  const v4: PoolKeyV4[] = [];
  const hooks = [...(p.cloakHooks ?? [])];
  const nHooks = Number(await pub.readContract({ address: settings, abi: ROUTER_SETTINGS_ABI, functionName: "hooksCount" }));
  for (let i = 0; i < nHooks; i++) hooks.push((await pub.readContract({ address: settings, abi: ROUTER_SETTINGS_ABI, functionName: "hooksAdded", args: [BigInt(i)] })) as Address);
  for (const h of hooks) {
    try {
      const k = (await pub.readContract({ address: h, abi: CLOAK_HOOK_KEY_ABI, functionName: "keyFor", args: [p.token] })) as PoolKeyV4;
      if (!same(k.hooks, zeroAddress) && (await allowed(k))) v4.push({ ...k, fee: Number(k.fee), tickSpacing: Number(k.tickSpacing) });
    } catch {}
  }
  try {
    const [hook, id] = (await Promise.all([
      pub.readContract({ address: p.token, abi: LAUNCHPAD_TOKEN_ABI, functionName: "hook" }),
      pub.readContract({ address: p.token, abi: LAUNCHPAD_TOKEN_ABI, functionName: "poolId" }),
    ])) as [Address, Hex];
    const k = (await pub.readContract({ address: hook, abi: LAUNCHPAD_HOOK_ABI, functionName: "poolKey", args: [id] })) as PoolKeyV4;
    const key = { ...k, fee: Number(k.fee), tickSpacing: Number(k.tickSpacing) };
    if (!v4.some((x) => same(x.hooks, key.hooks) && same(x.currency0, key.currency0) && same(x.currency1, key.currency1)) && (await allowed(key))) v4.push(key);
  } catch {}
  for (const k of p.plainV4 ?? []) if ((same(k.currency0, p.token) || same(k.currency1, p.token)) && (await allowed(k))) v4.push(k);
  const v2: Address[] = [];
  const nF = Number(await pub.readContract({ address: settings, abi: ROUTER_SETTINGS_ABI, functionName: "v2FactoriesCount" }));
  for (let i = 0; i < nF; i++) {
    const f = (await pub.readContract({ address: settings, abi: ROUTER_SETTINGS_ABI, functionName: "v2FactoriesAdded", args: [BigInt(i)] })) as Address;
    if (Number(await pub.readContract({ address: settings, abi: ROUTER_SETTINGS_ABI, functionName: "v2FeeBps", args: [f] })) === 0) continue;
    const pair = (await pub.readContract({ address: f, abi: V2_FACTORY_ABI, functionName: "getPair", args: [p.token, p.weth] })) as Address;
    if (!same(pair, zeroAddress)) v2.push(pair);
  }
  return { v4, v2 };
}

export interface FoundRoute {
  kind: "v4" | "v2";
  route: Hex;
  amountIn: bigint;
  hops: number;
}

/**
 * The cheapest route from `assetIn` to exactly `amountOut` of `assetOut` among the pools given: each pool alone, and
 * every two-hop route through HYPE (a v4 pool from the input to HYPE and one from HYPE to the output, or two V2 pairs
 * through WHYPE). One route uses one kind of pool. Each candidate is quoted the way the router runs it; candidates that
 * can't fill are skipped. Null when none can.
 */
export async function findRouteV5(
  pub: PublicClient,
  p: { router: Address; assetIn: Address; assetOut: Address; amountOut: bigint; pools: V5Pools; quoter?: Address },
): Promise<FoundRoute | null> {
  const [settings, poolManager, weth] = (await Promise.all(["settings", "poolManager", "weth"].map((functionName) => pub.readContract({ address: p.router, abi: ROUTER_V5_ABI, functionName: functionName as "settings" })))) as Address[];
  const maxHops = Number(await pub.readContract({ address: settings, abi: ROUTER_SETTINGS_ABI, functionName: "maxHops" }));
  const v4Candidates: PoolKeyV4[][] = [];
  for (const a of p.pools.v4) {
    v4Candidates.push([a]);
    if (maxHops >= 2) for (const b of p.pools.v4) if (a !== b) v4Candidates.push([a, b]);
  }
  const v2Candidates: Address[][] = [];
  for (const a of p.pools.v2) {
    v2Candidates.push([a]);
    if (maxHops >= 2) for (const b of p.pools.v2) if (a !== b) v2Candidates.push([a, b]);
  }
  let best: FoundRoute | null = null;
  const consider = (r: FoundRoute) => {
    if (!best || r.amountIn < best.amountIn) best = r;
  };
  for (const keys of v4Candidates) {
    try {
      v4Directions(keys, p.assetIn, p.assetOut, weth);
    } catch {
      continue;
    }
    try {
      const amountIn = await quoteV4ExactOut(pub, { poolManager, weth, keys, assetIn: p.assetIn, assetOut: p.assetOut, amountOut: p.amountOut, quoter: p.quoter });
      consider({ kind: "v4", route: routeV5V4(keys), amountIn, hops: keys.length });
    } catch {}
  }
  for (const pairs of v2Candidates) {
    try {
      const amountIn = await quoteV2ExactOut(pub, { settings, weth, pairs, assetIn: p.assetIn, assetOut: p.assetOut, amountOut: p.amountOut });
      consider({ kind: "v2", route: routeV5V2(pairs), amountIn, hops: pairs.length });
    } catch {}
  }
  return best;
}
