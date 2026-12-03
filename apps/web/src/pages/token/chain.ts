import { encodeAbiParameters, keccak256, parseAbi, parseAbiItem, type Address, type Hex } from "viem";
import { CHAIN_ID, type CloakTokenConfig } from "../../config";
import { publicClient } from "../../wallet";

/** Everything the token page shows, read from the chain (the holder list from the snapshot plus the logs after it). */
export interface TokenData {
  block: bigint;
  supply: bigint;
  /** HYPE per $CLOAK (both 18 decimals), from the pool's price. */
  price: number;
  /** HYPE and $CLOAK in every live position of the pool, at the current price. */
  poolHype: number;
  poolCloak: number;
  /** $CLOAK the PoolManager holds for this token (its pool). */
  inPool: bigint;
  /** In Gloam's vault (private). */
  inVault: bigint;
  /** The treasury and Cloak's own contracts (burner, buyback, governor). */
  inCloak: bigint;
  atDead: bigint;
  /** Burned through CloakBurner, all time. */
  burned: bigint;
  rounds: bigint;
  /** Sent to the burner, not burned yet: anyone's burn() burns it. */
  pending: bigint;
  holders: [Address, bigint][];
  burns: Burn[];
}
export interface Burn { caller: Address; amount: bigint; tx: Hex; block: bigint; at?: number }

export const DEAD: Address = "0x000000000000000000000000000000000000dEaD";
const ZERO = "0x0000000000000000000000000000000000000000";
const ERC20 = parseAbi(["function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
export const BURNER_ABI = parseAbi(["error Nothing()", "error Reentrancy()", "function burn() returns (uint256, uint256)", "function totalBurned() view returns (uint256)", "function rounds() view returns (uint256)", "function pending() view returns (uint256)"]);
const EXT = parseAbi(["function extsload(bytes32) view returns (bytes32)"]);
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MODIFY = parseAbiItem("event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)");
const BURNED = parseAbiItem("event Burned(address indexed caller, uint256 fromSupply, uint256 toDead)");
const STEP = 50_000n;

interface Snapshot { block: number; holders: Record<string, string>; positions: { owner: string; tickLower: number; tickUpper: number; salt: string; liquidity: string }[] }

async function chunks<T>(from: bigint, to: bigint, f: (a: bigint, b: bigint) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let a = from; a <= to; a += STEP) out.push(...(await f(a, a + STEP - 1n > to ? to : a + STEP - 1n)));
  return out;
}

/** Uniswap v4's Pool.State slot 0 for a pool id (pools mapping at slot 6): sqrtPriceX96 and tick. */
async function slot0(cfg: CloakTokenConfig) {
  const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [cfg.poolId, 6n]));
  const v = BigInt(await publicClient.readContract({ address: cfg.poolManager, abi: EXT, functionName: "extsload", args: [slot] }));
  const sqrtP = v & ((1n << 160n) - 1n);
  let tick = Number((v >> 160n) & 0xffffffn);
  if (tick >= 0x800000) tick -= 0x1000000;
  return { sqrtP: Number(sqrtP) / 2 ** 96, tick };
}

/** The two amounts of one position at the current price (token0 = HYPE, token1 = $CLOAK). */
function amounts(L: number, lo: number, hi: number, sp: number, tick: number): [number, number] {
  const sa = Math.pow(1.0001, lo / 2), sb = Math.pow(1.0001, hi / 2);
  if (tick < lo) return [L * (1 / sa - 1 / sb), 0];
  if (tick >= hi) return [0, L * (sb - sa)];
  return [L * (1 / sp - 1 / sb), L * (sp - sa)];
}

export async function readToken(cfg: CloakTokenConfig, own: Address[]): Promise<TokenData> {
  const snap: Snapshot | null = await fetch(`/cloak-snapshot-${CHAIN_ID}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const head = await publicClient.getBlockNumber();
  const from = snap ? BigInt(snap.block) + 1n : cfg.from;

  const bal = new Map<string, bigint>(Object.entries(snap?.holders ?? {}).map(([a, v]) => [a, BigInt(v)]));
  const pos = new Map<string, { lo: number; hi: number; l: bigint }>();
  for (const p of snap?.positions ?? []) pos.set(`${p.owner}:${p.tickLower}:${p.tickUpper}:${p.salt}`, { lo: p.tickLower, hi: p.tickUpper, l: BigInt(p.liquidity) });

  const [transfers, modifies, burnLogs, supply, s0, totalBurned, rounds, pending, inVault, atDead, inPool, ...mine] = await Promise.all([
    chunks(from, head, (a, b) => publicClient.getLogs({ address: cfg.token, event: TRANSFER, fromBlock: a, toBlock: b })),
    chunks(from, head, (a, b) => publicClient.getLogs({ address: cfg.poolManager, event: MODIFY, args: { id: cfg.poolId }, fromBlock: a, toBlock: b })),
    chunks(cfg.burnerBlock, head, (a, b) => publicClient.getLogs({ address: cfg.burner, event: BURNED, fromBlock: a, toBlock: b })),
    publicClient.readContract({ address: cfg.token, abi: ERC20, functionName: "totalSupply" }),
    slot0(cfg),
    publicClient.readContract({ address: cfg.burner, abi: BURNER_ABI, functionName: "totalBurned" }),
    publicClient.readContract({ address: cfg.burner, abi: BURNER_ABI, functionName: "rounds" }),
    publicClient.readContract({ address: cfg.burner, abi: BURNER_ABI, functionName: "pending" }),
    publicClient.readContract({ address: cfg.token, abi: ERC20, functionName: "balanceOf", args: [cfg.vault] }),
    publicClient.readContract({ address: cfg.token, abi: ERC20, functionName: "balanceOf", args: [DEAD] }),
    publicClient.readContract({ address: cfg.token, abi: ERC20, functionName: "balanceOf", args: [cfg.poolManager] }),
    ...own.map((a) => publicClient.readContract({ address: cfg.token, abi: ERC20, functionName: "balanceOf", args: [a] })),
  ]);

  for (const l of transfers) {
    const { from: f, to, value } = l.args as { from: Address; to: Address; value: bigint };
    if (f !== ZERO) bal.set(f.toLowerCase(), (bal.get(f.toLowerCase()) ?? 0n) - value);
    if (to !== ZERO) bal.set(to.toLowerCase(), (bal.get(to.toLowerCase()) ?? 0n) + value);
  }
  for (const l of modifies) {
    const { sender, tickLower, tickUpper, liquidityDelta, salt } = l.args as { sender: Address; tickLower: number; tickUpper: number; liquidityDelta: bigint; salt: Hex };
    const k = `${sender.toLowerCase()}:${tickLower}:${tickUpper}:${salt}`;
    const p = pos.get(k) ?? { lo: tickLower, hi: tickUpper, l: 0n };
    p.l += liquidityDelta;
    pos.set(k, p);
  }

  let poolHype = 0, poolCloak = 0;
  for (const p of pos.values()) {
    if (p.l <= 0n) continue;
    const [a0, a1] = amounts(Number(p.l), p.lo, p.hi, s0.sqrtP, s0.tick);
    poolHype += a0 / 1e18; poolCloak += a1 / 1e18;
  }

  const burns: Burn[] = burnLogs.map((l) => {
    const { caller, fromSupply, toDead } = l.args as { caller: Address; fromSupply: bigint; toDead: bigint };
    return { caller, amount: fromSupply + toDead, tx: l.transactionHash as Hex, block: l.blockNumber as bigint };
  }).reverse();
  // times for the latest few burns
  await Promise.all(burns.slice(0, 12).map(async (b) => { b.at = Number((await publicClient.getBlock({ blockNumber: b.block })).timestamp); }));

  return {
    block: head,
    supply,
    price: s0.sqrtP > 0 ? 1 / (s0.sqrtP * s0.sqrtP) : 0,
    poolHype, poolCloak,
    inPool, inVault, atDead,
    inCloak: mine.reduce((a, b) => a + b, 0n),
    burned: totalBurned, rounds, pending,
    holders: [...bal].filter(([, v]) => v > 0n).sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([a, v]) => [a as Address, v]),
    burns,
  };
}
