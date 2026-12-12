import { parseAbi, type Address } from "viem";
import { ASSETS, DEPLOYMENT, GLOAM, IS_MAINNET } from "./config";
import { publicClient } from "./wallet";

/**
 * $CLOAK as a private asset, once a vault on this network lists it (testnet: tCLOAK in Cloak's test vault, after its
 * 3-day queue). Read from the chain, so it turns on by itself the moment the listing executes: no release needed.
 * With a plain HYPE pool (testnet), it also trades privately like USDC. Mainnet's pool is behind Montra's hook, which
 * only router V5 trades (once its settings approve Montra's hook): until router V5 is on mainnet, $CLOAK is held, sent
 * and paid there but not swapped privately.
 */
const C = DEPLOYMENT?.cloak;
export const CLOAK_SYMBOL = IS_MAINNET ? "CLOAK" : "tCLOAK";
const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);

let ready: Promise<boolean> | null = null;
let listedIn: Address | undefined;

/** The vault that lists $CLOAK here (Gloam's or the ecosystem vault), once cloakAssetReady() has found it. */
export const cloakVault = (): Address | undefined => listedIn;

/** Whether $CLOAK is listed here; adds it to ASSETS the first time it is. Never throws (unreadable means not yet). */
export function cloakAssetReady(): Promise<boolean> {
  return (ready ??= (async () => {
    if (!C || !GLOAM) return false;
    const vaults = [GLOAM.gloamVault, GLOAM.ecosystemVault].filter((v): v is Address => !!v);
    const listed = await Promise.all(vaults.map((v) => publicClient.readContract({ address: v, abi: LIMIT, functionName: "depositLimit", args: [C.token] }).then(([, total]) => total > 0n, () => false)));
    if (!listed.some(Boolean)) {
      ready = null; // ask again next time: the listing may execute while the page is open
      return false;
    }
    listedIn = vaults[listed.findIndex(Boolean)];
    if (!ASSETS.some((a) => a.token.toLowerCase() === C.token.toLowerCase())) {
      const plain = /^0x0{40}$/i.test(C.pool.hooks);
      const hop = plain ? { fee: C.pool.fee, tickSpacing: C.pool.tickSpacing } : GLOAM.v5 || GLOAM.baseline ? { fee: C.pool.fee, tickSpacing: C.pool.tickSpacing, hooks: C.pool.hooks as Address } : undefined;
      ASSETS.push({ symbol: CLOAK_SYMBOL, token: C.token, pool: C.token, decimals: C.decimals, hop });
    }
    return true;
  })());
}

/** $CLOAK's entry in ASSETS, once listed. */
export const cloakAsset = () => (C ? ASSETS.find((a) => a.token.toLowerCase() === C.token.toLowerCase()) : undefined);
