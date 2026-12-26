// The keeper's settings for one network, read from the deploy records, so nothing is copied by hand:
//   node scripts/keeper-env.mjs mainnet      # KEY=value lines for the mainnet keeper (Render)
//   node scripts/keeper-env.mjs testnet
//   node scripts/keeper-env.mjs mainnet --json
//   node scripts/keeper-env.mjs mainnet --gloam   # the contracts Gloam adds on its relay side
//   node scripts/keeper-env.mjs mainnet --write-render   # the mainnet keeper's values into render.yaml (launch merge)
//   node scripts/keeper-env.mjs mainnet --from deployments/elysium-mainnet-baseline.rehearsal.json   # a rehearsal's
// Secrets (KEEPER_PK, RPC_BACKUP) are never here: they go in Render's dashboard only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const net = process.argv[2];
if (net !== "mainnet" && net !== "testnet") throw new Error("usage: node scripts/keeper-env.mjs mainnet|testnet [--json]");
const read = (f) => {
  const p = join(REPO, "deployments", f);
  if (!existsSync(p)) throw new Error(`deployments/${f} isn't there yet: run its deploy first`);
  return JSON.parse(readFileSync(p, "utf8"));
};
const name = `elysium-${net}`;
// Cloak's post-quantum baseline (deployments/elysium-<net>.json, deploy-baseline.mjs) when the network has it
const FROM = process.argv.includes("--from") ? process.argv[process.argv.indexOf("--from") + 1].replace(/^deployments\//, "") : `${name}.json`;
const baseline = existsSync(join(REPO, "deployments", FROM)) ? read(FROM) : null;
if (baseline) {
  const B = baseline;
  // mainnet's baseline keeps the earlier launch factory and drop contracts beside the premium ones, and has three
  // old vaults to move out of (Gloam's, and Cloak's launch and ecosystem vaults), each with its own move router
  const mainnet = net === "mainnet";
  const GM = mainnet ? read("elysium-mainnet-gloam.json") : null;
  const V2M = mainnet ? read("elysium-mainnet-v2-factory.json") : null;
  const DM = mainnet ? read("elysium-mainnet-drops.json") : null;
  const env = {
    NODE_VERSION: "22",
    CHAIN_ID: String(B.chainId),
    ...(net === "mainnet" ? { RPC_URL: "https://rpc.elysium.kinetiq.xyz" } : {}),
    FACTORY: B.CloakFactory,
    START_BLOCK: String(B.CloakFactoryBlock ?? V2M?.factoryBlock),
    CORS_ORIGINS: net === "mainnet" ? "https://oncloak.xyz,https://www.oncloak.xyz" : "https://testnet.oncloak.xyz,http://localhost:5173",
    TRUSTED_PROXY_HOPS: "1",
    DROPS: "1",
    DROP_FACTORY: mainnet ? DM.dropFactory : B.CloakDropFactory,
    DROP_FACTORY_BLOCK: String(mainnet ? DM.dropFactoryBlock : B.CloakDropFactoryBlock),
    ESCROW_DROP_FACTORY: mainnet ? DM.escrowDropFactory : B.CloakEscrowDropFactory,
    PREMIUM_DROP_FACTORY: B.CloakDropFactory,
    PREMIUM_ESCROW_DROP_FACTORY: B.CloakEscrowDropFactory,
    PREMIUM_LAUNCH_FACTORY: B.CloakFactoryPremium ?? B.CloakFactory,
    ...(B.CloakFactoryRamses ? { RAMSES_LAUNCH_FACTORY: B.CloakFactoryRamses } : {}),
    GLOAM_VAULT: B.gloamVault,
    GLOAM_VAULT_BLOCK: String(B.gloamVaultBlock),
    GLOAM_LAUNCH_VAULT: B.CloakLaunchVault,
    GLOAM_LAUNCH_VAULT_BLOCK: String(B.CloakLaunchVaultBlock),
    GLOAM_ECOSYSTEM_VAULT: B.CloakEcosystemVault,
    GLOAM_ECOSYSTEM_VAULT_BLOCK: String(B.CloakEcosystemVaultBlock),
    GLOAM_MEMO: B.memoBoard ?? GM?.memoBoard,
    // Cloak's escrows the relay sends for: the router, batch rounds, bids, receive addresses, the funds gate, the
    // governor. On mainnet the earlier ones stay for the drain (review Q-10): orders, bids and receive addresses made
    // before the switch still claim, exit and refund through the relay. Only exits and signed calls are relayed (S-1)
    GLOAM_ESCROWS: [
      B.CloakRouter, B.CloakBatcher, B.CloakBids, B.CloakReceive, B.CloakFundsGate, B.CloakGovernor,
      // a replaced governor stays for exits: its lockers leave through the relay as their locks end (Dec 16)
      ...(B.previousGovernors ?? []).map((g) => g.address),
      // a replaced router stays for exits too: leftovers and refunds of swaps made there still claim through the relay
      ...(B.previousRouters ?? []).map((r) => r.address),
      // and a replaced set's batch rounds, bids, receive addresses and funds gate
      ...(B.previousEscrows ?? []),
      ...(mainnet ? [GM.launchSwapV4, GM.router, GM.batcherV4, GM.bids, GM.receive, GM.fundsGate] : []),
    ].join(","),
    // the move routers (each old vault to its post-quantum one). GloamProofStage isn't relayed: the relay writes a
    // large call's parts itself (review S-1)
    GLOAM_ROUTERS: [B.moveRouter, ...Object.values(B.CloakVaultMove ?? {})].join(","),
    // the legacy vaults, for moves and withdrawals only
    GLOAM_EXTRA_VAULTS: mainnet ? [B.legacy.gloamOldVault, B.legacy.launchVault, B.legacy.ecosystemVault].join(",") : B.legacy.testVault,
    // Gloam's partner relay for plain cash outs (its key, GLOAM_API_KEY, goes in Render as a secret)
    ...(mainnet ? { GLOAM_PARTNER_VAULT: B.gloamVault } : {}),
    // private sends through it too, up to this much HYPE of gas a month (Dec 26). Take it out to keep them on the keeper
    ...(mainnet ? { GLOAM_PARTNER_SENDS_MONTHLY: "1" } : {}),
    // short addresses, written on Base from the keeper wallet's ETH there
    ...(mainnet ? { SHORT_ADDRESSES: "1" } : {}),
    GLOAM_BATCHER_V4: B.CloakBatcher,
    GLOAM_BATCHER_V4_BLOCK: String(B.CloakBatcherBlock),
    GLOAM_FUNDS_GATE: B.CloakFundsGate,
  };
  for (const [k, v] of Object.entries(env)) if (!v || v === "undefined") throw new Error(`${k} has no value in the records`);
  // --gloam: the list for Gloam to add on its relay side, Cloak's contracts that spend from Gloam's vault
  if (process.argv.includes("--gloam")) {
    for (const k of ["CloakRouter", "CloakBatcher", "CloakBids", "CloakReceive", "CloakFundsGate", "CloakGovernor"]) console.log(`${k.padEnd(15)} ${B[k]}`);
    process.exit(0);
  }
  // --write-render (mainnet): the mainnet keeper's block in render.yaml, from these values (review Q-1, Q-2). Render's
  // Blueprint syncs main's copy of render.yaml, so the merge that brings the new keeper code to main must bring these
  // values with it, or the sync puts the old addresses back. Secrets stay "sync: false", set in Render's dashboard.
  if (process.argv.includes("--write-render")) {
    if (!mainnet) throw new Error("--write-render is for mainnet: testnet's values are set on the service itself");
    if (/REHEARSAL/.test(B.note ?? "")) throw new Error("refusing to write a rehearsal's addresses into render.yaml");
    const path = join(REPO, "render.yaml");
    const yaml = readFileSync(path, "utf8");
    const svc = yaml.indexOf("    name: cloak-mainnet-keeper");
    const at = yaml.indexOf("    envVars:\n", svc);
    if (svc < 0 || at < 0) throw new Error("render.yaml has no cloak-mainnet-keeper envVars block");
    if (yaml.indexOf("  - type:", at) >= 0) throw new Error("render.yaml: the mainnet keeper isn't the last service any more, update --write-render");
    const lines = ["    envVars:"];
    for (const k of ["KEEPER_PK", "RPC_BACKUP", "GLOAM_API_KEY"]) lines.push(`      - key: ${k}`, "        sync: false");
    for (const [k, v] of Object.entries(env)) lines.push(`      - key: ${k}`, `        value: ${JSON.stringify(v)}`);
    writeFileSync(path, yaml.slice(0, at) + lines.join("\n") + "\n");
    console.log(`render.yaml: the mainnet keeper's ${Object.keys(env).length} values written from ${FROM}. Commit it in the same merge as the keeper code.`);
    process.exit(0);
  }
  if (process.argv.includes("--json")) console.log(JSON.stringify(env, null, 2));
  else for (const [k, v] of Object.entries(env)) console.log(`${k}=${v}`);
  console.error(`Secrets go in Render's dashboard only: KEEPER_PK (the keeper wallet's key) and RPC_BACKUP (the keyed backup RPC)${mainnet ? ", and GLOAM_API_KEY (Gloam's partner relay)" : ""}.`);
  console.error("Remove from the service if set: GLOAM_LAUNCH_VAULT2, GLOAM_ECOSYSTEM_VAULT2 and their _BLOCK (the router-era vaults).");
  process.exit(0);
}
const fac = read(`${name}-v2-factory.json`);
const g = read(`${name}-gloam.json`);
const drops = existsSync(join(REPO, "deployments", `${name}-drops.json`)) ? read(`${name}-drops.json`) : null;

const env = {
  NODE_VERSION: "22",
  CHAIN_ID: String(fac.chainId),
  ...(net === "mainnet" ? { RPC_URL: "https://rpc.elysium.kinetiq.xyz" } : {}),
  FACTORY: fac.factory,
  START_BLOCK: String(fac.factoryBlock),
  CORS_ORIGINS: net === "mainnet" ? "https://oncloak.xyz,https://www.oncloak.xyz" : "https://testnet.oncloak.xyz,http://localhost:5173",
  TRUSTED_PROXY_HOPS: "1",
  DROPS: drops ? "1" : "0",
  ...(drops ? { DROP_FACTORY: drops.dropFactory, DROP_FACTORY_BLOCK: String(drops.dropFactoryBlock), ESCROW_DROP_FACTORY: drops.escrowDropFactory } : {}),
  GLOAM_VAULT: g.gloamVault,
  GLOAM_VAULT_BLOCK: String(g.gloamVaultBlock ?? g.block),
  GLOAM_LAUNCH_VAULT: g.launchVault,
  GLOAM_LAUNCH_VAULT_BLOCK: String(g.block),
  ...(g.ecosystemVault ? { GLOAM_ECOSYSTEM_VAULT: g.ecosystemVault, GLOAM_ECOSYSTEM_VAULT_BLOCK: String(g.block) } : {}),
  GLOAM_MEMO: g.memoBoard,
  // the escrows the relay sends for: launch swap, router, batch rounds, bids, receive addresses, funds gate
  GLOAM_ESCROWS: [g.launchSwapV4, g.router, g.batcherV4, g.bids, g.receive, g.fundsGate].filter(Boolean).join(","),
  GLOAM_BATCHER_V4: g.batcherV4,
  GLOAM_BATCHER_V4_BLOCK: String(g.block),
  GLOAM_FUNDS_GATE: g.fundsGate,
};
for (const [k, v] of Object.entries(env)) if (!v || v === "undefined") throw new Error(`${k} has no value in the records`);
if (process.argv.includes("--json")) console.log(JSON.stringify(env, null, 2));
else for (const [k, v] of Object.entries(env)) console.log(`${k}=${v}`);
console.error("Secrets go in Render's dashboard only: KEEPER_PK (the keeper wallet's key) and RPC_BACKUP (the keyed backup RPC).");
