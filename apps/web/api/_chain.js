// A request's network for the routes in this folder: its chain id, viem chain, site address and Cloak's deployment
// there (undefined until Cloak is deployed on that network). Files starting with _ are not routes.
import { deployments, elysium, elysiumTestnet } from "@cloakely/sdk";
import { fallback, http } from "viem";
import { MAINNET, SITES, chainIdForHost } from "./_net.js";

export function netOf(req) {
  const id = chainIdForHost(new URL(req.url).hostname);
  return { id, chain: id === MAINNET ? elysium : elysiumTestnet, site: SITES[id], d: deployments[id] };
}

/**
 * The RPCs the routes read through: the network's main RPC (VITE_RPC_URL_<id>, else the chain's own), then any backups
 * (VITE_RPC_BACKUP_<id>, comma-separated), the same settings the site uses. A route that only knew the chain's public
 * RPC went down whenever that RPC didn't answer from Vercel (the token list since Nov 17 on testnet, and on mainnet by
 * Nov 29); a silent RPC now hands over to the next.
 */
export function transportOf(n, timeout = 8000) {
  const env = (k) => (typeof process !== "undefined" ? process.env[`${k}_${n.id}`] ?? "" : "").trim();
  const urls = [env("VITE_RPC_URL") || n.chain.rpcUrls.default.http[0], ...env("VITE_RPC_BACKUP").split(",").map((u) => u.trim()).filter(Boolean)];
  const unique = [...new Set(urls)];
  return unique.length === 1 ? http(unique[0], { timeout }) : fallback(unique.map((u) => http(u, { timeout, retryCount: 0 })), { retryCount: 1 });
}
