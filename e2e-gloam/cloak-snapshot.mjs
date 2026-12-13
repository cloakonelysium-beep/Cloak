// Brings the token page's snapshot up to date (apps/web/public/cloak-snapshot-<chain>.json): the saved holders and pool
// positions, plus every $CLOAK transfer and pool change since, the same way the page reads them (pages/token/chain.ts).
// The page then reads only the blocks after it. Public chain data only.
//   node e2e-gloam/cloak-snapshot.mjs            (mainnet; here so viem resolves)
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbiItem } from "viem";

const CHAIN = 99901;
const RPC = process.env.RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";
const TOKEN = "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877";
const POOL_MANAGER = "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1";
const POOL_ID = "0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156";
const FILE = new URL(`../apps/web/public/cloak-snapshot-${CHAIN}.json`, import.meta.url);
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MODIFY = parseAbiItem("event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)");
const ZERO = "0x0000000000000000000000000000000000000000";
const STEP = 2_000_000n;

const pub = createPublicClient({ transport: http(RPC, { retryCount: 4 }) });
const snap = JSON.parse(readFileSync(FILE, "utf8"));
// a little behind the head, so the saved part never holds a block a reorganisation could drop
const to = (await pub.getBlockNumber()) - 100n;
const from = BigInt(snap.block) + 1n;
if (to <= from) throw new Error("the snapshot is already up to date");

const logs = async (args) => {
  const out = [];
  for (let a = from; a <= to; a += STEP) out.push(...(await pub.getLogs({ ...args, fromBlock: a, toBlock: a + STEP - 1n > to ? to : a + STEP - 1n })));
  return out;
};
const [transfers, modifies] = await Promise.all([logs({ address: TOKEN, event: TRANSFER }), logs({ address: POOL_MANAGER, event: MODIFY, args: { id: POOL_ID } })]);

const bal = new Map(Object.entries(snap.holders).map(([a, v]) => [a, BigInt(v)]));
for (const { args: { from: f, to: t, value } } of transfers) {
  if (f !== ZERO) bal.set(f.toLowerCase(), (bal.get(f.toLowerCase()) ?? 0n) - value);
  if (t !== ZERO) bal.set(t.toLowerCase(), (bal.get(t.toLowerCase()) ?? 0n) + value);
}
const pos = new Map(snap.positions.map((p) => [`${p.owner}:${p.tickLower}:${p.tickUpper}:${p.salt}`, { ...p, liquidity: BigInt(p.liquidity) }]));
for (const { args: { sender, tickLower, tickUpper, liquidityDelta, salt } } of modifies) {
  const owner = sender.toLowerCase();
  const k = `${owner}:${tickLower}:${tickUpper}:${salt}`;
  const p = pos.get(k) ?? { owner, tickLower, tickUpper, salt, liquidity: 0n };
  p.liquidity += liquidityDelta;
  pos.set(k, p);
}
const holders = Object.fromEntries([...bal].filter(([, v]) => v > 0n).sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([a, v]) => [a, v.toString()]));
const positions = [...pos.values()].filter((p) => p.liquidity > 0n).map((p) => ({ ...p, liquidity: p.liquidity.toString() }));
// the holders should add up to the supply less what was burned to address 0 (transfers to 0 are left out above)
writeFileSync(FILE, JSON.stringify({ block: Number(to), holders, positions }) + "\n");
console.log(`snapshot at block ${to}: ${Object.keys(holders).length} holders, ${positions.length} positions (${transfers.length} transfers and ${modifies.length} pool changes since block ${snap.block})`);
