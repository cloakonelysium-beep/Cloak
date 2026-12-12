// Mainnet's state before the post-quantum switch, read from the chain, so a revert can put back exactly what was there:
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-snapshot.mjs            # prints it
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-snapshot.mjs --write    # deployments/elysium-mainnet-pre-switch.json
// Reads only. The settings a switch changes: the old vaults' deposit limits (step 8), CloakConfig's fee recipient
// (step 8c), and who owns what. With the branch heads, it's the revert's checklist (docs/MAINNET-REVERT.md).
import { writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbi, zeroAddress } from "viem";
import { elysium, Cloak, deployments } from "../packages/sdk/dist/index.js";

const pub = createPublicClient({ chain: elysium, transport: http() });
const M = deployments[99901];
const G = M.gloam;
const try_ = (p) => p.then((x) => (typeof x === "bigint" ? x.toString() : x)).catch(() => null);
const read = (address, sig, fn, args = []) => try_(pub.readContract({ address, abi: parseAbi([sig]), functionName: fn, args }));
const limits = async (vault, assets) => {
  const out = {};
  for (const [name, a] of Object.entries(assets)) {
    const l = await try_(pub.readContract({ address: vault, abi: parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]), functionName: "depositLimit", args: [a] }));
    const d = await read(vault, "function deposited(address) view returns (uint256)", "deposited", [a]);
    out[name] = { asset: a, perDeposit: l ? String(l[0]) : null, total: l ? String(l[1]) : null, deposited: d };
  }
  return out;
};

const block = await pub.getBlockNumber();
const cloak = new Cloak(pub, undefined, M.factory);
const launches = {};
for (const l of await cloak.listLaunches()) {
  const s = await cloak.getAuction(l.auction);
  launches[s.tokenSymbol] = { auction: l.auction, token: s.token, pair: s.pair, settled: s.settled };
}
const launchTokens = Object.fromEntries(Object.entries(launches).map(([k, v]) => [k, v.token]));
const assets = { HYPE: zeroAddress, ...Object.fromEntries(M.assets.map((a) => [a.symbol, a.token])), CLOAK: M.cloak.token };
const owner = (a) => read(a, "function owner() view returns (address)", "owner");

const snap = {
  note: "Mainnet before the post-quantum switch, read from the chain. Reads only. docs/MAINNET-REVERT.md",
  readAt: new Date().toISOString(),
  block: block.toString(),
  launches,
  oldLaunchVault: { address: G.launchVault, owner: await owner(G.launchVault), limits: await limits(G.launchVault, { ...launchTokens, ...assets }) },
  oldEcosystemVault: { address: G.ecosystemVault, owner: await owner(G.ecosystemVault), limits: await limits(G.ecosystemVault, assets) },
  config: {
    address: M.config,
    owner: await owner(M.config),
    pendingOwner: await read(M.config, "function pendingOwner() view returns (address)", "pendingOwner"),
    feeRecipient: await read(M.config, "function feeRecipient() view returns (address)", "feeRecipient"),
    treasury: await read(M.config, "function treasury() view returns (address)", "treasury"),
  },
  factory: { address: M.factory, owner: await owner(M.factory) },
  owners: Object.fromEntries(await Promise.all(Object.entries({ router: G.router, batcherV4: G.batcherV4, bids: G.bids, receive: G.receive, fundsGate: G.fundsGate, receiptCheck: G.receiptCheck, dropFactory: M.dropFactory, escrowDropFactory: M.escrowDropFactory }).map(async ([k, a]) => [k, { address: a, owner: await owner(a) }]))),
};
const json = JSON.stringify(snap, null, 2) + "\n";
if (process.argv.includes("--write")) {
  writeFileSync(new URL("../deployments/elysium-mainnet-pre-switch.json", import.meta.url), json);
  console.log("wrote deployments/elysium-mainnet-pre-switch.json at block", snap.block);
} else console.log(json);
