// A snapshot of $CLOAK's holders and its pool's liquidity positions, for the token page (/token). The page loads it, then
// reads only the transfers and liquidity changes after its block, so it shows every holder without scanning the whole
// chain in the browser. Read-only: no key, nothing sent.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/token-snapshot.mjs            # mainnet
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/token-snapshot.mjs --testnet
//
// Writes apps/web/public/cloak-snapshot-<chainId>.json. Rerun it now and then: the page is right either way, it just
// reads more logs the older the snapshot is.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, parseAbiItem } from "viem";
import { REPO } from "./lib.mjs";

const TESTNET = process.argv.includes("--testnet");
const NET = TESTNET
  ? { chainId: 99801, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", token: "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d", from: 33657728n, poolManager: "0x51027076df8416e42ea8438b27a0c433d9662e68", poolId: "0x49a0c51aedc7f16627cd5974afeee4b4f99c85cb5a28b1df3ee8aa5ca9bdb837" }
  : { chainId: 99901, rpc: "https://rpc.elysium.kinetiq.xyz", token: "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877", from: 14513010n, poolManager: "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1", poolId: "0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156" };
const STEP = 50_000n;

const pub = createPublicClient({ transport: http(NET.rpc, { retryCount: 5, retryDelay: 1000 }) });
if ((await pub.getChainId()) !== NET.chainId) throw new Error("wrong chain");
const head = (await pub.getBlockNumber()) - 2n;

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MODIFY = parseAbiItem("event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)");
const ZERO = "0x0000000000000000000000000000000000000000";

const bal = new Map();
const pos = new Map();
let transfers = 0;
for (let b = NET.from; b <= head; b += STEP) {
  const to = b + STEP - 1n > head ? head : b + STEP - 1n;
  const [tl, ml] = await Promise.all([
    pub.getLogs({ address: NET.token, event: TRANSFER, fromBlock: b, toBlock: to }),
    pub.getLogs({ address: NET.poolManager, event: MODIFY, args: { id: NET.poolId }, fromBlock: b, toBlock: to }),
  ]);
  for (const l of tl) {
    const { from, to: t, value } = l.args;
    if (from !== ZERO) bal.set(from.toLowerCase(), (bal.get(from.toLowerCase()) ?? 0n) - value);
    if (t !== ZERO) bal.set(t.toLowerCase(), (bal.get(t.toLowerCase()) ?? 0n) + value);
    transfers++;
  }
  for (const l of ml) {
    const { sender, tickLower, tickUpper, liquidityDelta, salt } = l.args;
    const k = `${sender.toLowerCase()}:${tickLower}:${tickUpper}:${salt}`;
    pos.set(k, (pos.get(k) ?? 0n) + liquidityDelta);
  }
}

const holders = Object.fromEntries([...bal].filter(([, v]) => v > 0n).sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([a, v]) => [a, v.toString()]));
const positions = [...pos].filter(([, l]) => l > 0n).map(([k, l]) => { const [owner, lo, hi, salt] = k.split(":"); return { owner, tickLower: Number(lo), tickUpper: Number(hi), salt, liquidity: l.toString() }; });
const out = { chainId: NET.chainId, token: NET.token, block: Number(head), takenAt: new Date().toISOString(), transfers, holders, positions };
const file = join(REPO, `apps/web/public/cloak-snapshot-${NET.chainId}.json`);
writeFileSync(file, JSON.stringify(out) + "\n");
console.log(`${Object.keys(holders).length} holders, ${positions.length} live positions, ${transfers} transfers, to block ${head}: ${file}`);
