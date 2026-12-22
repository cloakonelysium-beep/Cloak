// The testnet keeper takes its contract addresses from the repo's own deploy record (deployments/elysium-testnet.json,
// through scripts/keeper-env.mjs), so a testnet redeploy needs nothing copied into Render: the push that records the new
// contracts brings them. The record wins over what the service has set, which would be from an earlier deploy.
//
// Only on the hosted testnet keeper. Mainnet's values are in render.yaml and change with a reviewed merge; a local run or
// a fork keeps what it was started with. KEEPER_SETTINGS=env goes back to the service's own values.
// index.mjs imports this first: the other modules read their settings as they load.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The service's own business, never taken from the record. */
const KEEP = ["NODE_VERSION", "CHAIN_ID", "RPC_URL", "CORS_ORIGINS", "TRUSTED_PROXY_HOPS"];
/** Names from earlier testnet deploys. Without them the keeper reads the SDK's record, or has no such contract. */
const DROP = ["GLOAM_LAUNCH_VAULT2", "GLOAM_LAUNCH_VAULT2_BLOCK", "GLOAM_ECOSYSTEM_VAULT2", "GLOAM_ECOSYSTEM_VAULT2_BLOCK", "GLOAM_BATCHER", "GLOAM_BATCHER_BLOCK", "GLOAM_LAUNCH_FACTORY", "RAMSES_LAUNCH_FACTORY", "OTC_FACTORY", "RELAY_SALE_FACTORIES", "BUYBACK"];

export const recordSettings = () =>
  JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("../../scripts/keeper-env.mjs", import.meta.url)), "testnet", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));

export function applyTestnetSettings(env, read = recordSettings, log = console.log) {
  if ((env.CHAIN_ID ?? "99801") !== "99801" || !env.RENDER_EXTERNAL_URL || env.KEEPER_SETTINGS === "env" || /127\.0\.0\.1|localhost/.test(env.RPC_URL ?? "")) return false;
  let settings;
  try {
    settings = read();
  } catch (e) {
    log(`[settings] the testnet record couldn't be read, using the service's own values: ${e.message}`);
    return false;
  }
  const changed = [];
  for (const [k, v] of Object.entries(settings)) {
    if (KEEP.includes(k)) continue;
    if ((env[k] ?? "").toLowerCase() !== v.toLowerCase()) changed.push(k);
    env[k] = v;
  }
  for (const k of DROP) {
    if (env[k] === undefined || (k === "BUYBACK" && env[k] === "0")) continue; // BUYBACK=0 turns that job off
    changed.push(k);
    delete env[k];
  }
  log(`[settings] testnet addresses from deployments/elysium-testnet.json${changed.length ? `, over the service's ${changed.join(", ")}` : ""}`);
  return true;
}

applyTestnetSettings(process.env);
