#!/usr/bin/env node
// Who sent each HYPE withdrawal from Gloam's vaults, and what it called: the Volume page's "via Cloak" share needs
// both, and a first visit used to read hundreds of transactions to learn them (Dec 15). This writes what's known so
// far to apps/web/public/volume-parties-<chain>.json; the page reads only transactions newer than the file.
// Usage: node scripts/volume-parties.mjs [99901|99801]   (NODE_USE_ENV_PROXY=1 in a container)
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// viem and the SDK come from the site's dependencies
const need = createRequire(new URL("../apps/web/package.json", import.meta.url));
const load = (m) => import(pathToFileURL(need.resolve(m)).href);
const { createPublicClient, http, parseAbi, zeroAddress } = await load("viem");
const { deployments, elysium, elysiumTestnet } = await load("@cloakely/sdk");

const id = Number(process.argv[2] ?? 99901);
const d = deployments[id];
const g = d?.gloam;
if (!g) throw new Error(`no Cloak deployment on ${id}`);
const chain = id === 99901 ? elysium : elysiumTestnet;
const client = createPublicClient({ chain, transport: http(process.env.RPC_URL || chain.rpcUrls.default.http[0], { retryCount: 6, retryDelay: 800, timeout: 25_000 }) });
const UNSHIELDED = parseAbi(["event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);
const vaults = [[g.gloamVault, g.block], ...(g.baseline?.legacyVaults ?? []).filter((v) => /^gloam/i.test(v.label)).map((v) => [v.pool, v.poolBlock])];
const hashes = new Set();
for (const [address, fromBlock] of vaults) {
  const logs = await client.getContractEvents({ address, abi: UNSHIELDED, eventName: "Unshielded", fromBlock, toBlock: "latest" });
  for (const l of logs) if (String(l.args.asset).toLowerCase() === zeroAddress) hashes.add(l.transactionHash);
}
const out = {};
const list = [...hashes];
for (let i = 0; i < list.length; i += 4) {
  await Promise.all(list.slice(i, i + 4).map(async (h) => {
    const t = await client.getTransaction({ hash: h });
    out[h] = `${t.from.toLowerCase()}|${(t.to ?? "").toLowerCase()}`;
  }));
}
const file = new URL(`../apps/web/public/volume-parties-${id}.json`, import.meta.url);
writeFileSync(file, JSON.stringify(out));
console.log(`${Object.keys(out).length} withdrawals written to apps/web/public/volume-parties-${id}.json`);
