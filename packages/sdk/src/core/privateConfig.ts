/**
 * The part of GloamPrivate's config that comes from a network's deployment record: its vaults, routers and escrows.
 * Add the reader, the chain, the provers and how to send (and any device stores), and unlock:
 *
 *   const d = deployments[chainId];
 *   const priv = await GloamPrivate.unlock(walletClient, {
 *     ...privateConfigFor(d), publicClient, chainId, provers: provingFor(d), submit: gloamRelaySubmitter(d.relayerUrl),
 *   });
 *
 * On Cloak's post-quantum baseline (layout "baseline") every vault checks post-quantum proofs, one router trades
 * between them, the one launch vault holds the launch factory's tokens (their pools read from the launch hook), and the
 * legacy vaults are read for moves only (proved with Gloam's Groth16 provers). On the layout before it, the record's
 * router V5 and its second vaults, or router V4.
 */
import type { Address } from "viem";
import type { CloakDeployment } from "../deployments.js";
import type { GloamCoreConfig } from "./gloam.js";
import type { GloamPrivateConfig } from "./gloamPrivate.js";
import { gloamPqProvers, gloamProvers } from "./gloamProvers.js";

export type DeploymentPrivateConfig = Pick<
  GloamPrivateConfig,
  | "gloamVault"
  | "launchVault"
  | "ecosystemVault"
  | "launchVault2"
  | "ecosystemVault2"
  | "legacyVaults"
  | "payMemo"
  | "whype"
  | "launchSwap"
  | "launchSwapV4"
  | "router"
  | "routerV5"
  | "poolManager"
  | "batcher"
  | "batcherV4"
  | "receive"
  | "bids"
  | "premiumBids"
  | "launchHooks"
  | "ramsesSeeders"
  | "ramsesQuoter"
  | "ramsesWhype"
>;

/** Whether `d` is Cloak's post-quantum baseline. */
export const isBaseline = (d: CloakDeployment | undefined): boolean => d?.layout === "baseline" && !!d.gloam.baseline;

/** The provers a network's vaults need: post-quantum on the baseline, Gloam's Groth16 final keys before it. */
export function provingFor(d: CloakDeployment, sources?: string[]): GloamCoreConfig["provers"] {
  return isBaseline(d) ? gloamPqProvers(sources) : gloamProvers(sources);
}

/**
 * The vaults, routers and escrows of `d` in GloamPrivate's shape. `legacyProvers`: the provers for the legacy vaults'
 * moves (default Gloam's Groth16 final keys, downloaded on first use).
 */
export function privateConfigFor(d: CloakDeployment, o: { legacyProvers?: GloamCoreConfig["provers"] } = {}): DeploymentPrivateConfig {
  const g = d.gloam;
  const B = isBaseline(d) ? g.baseline! : undefined;
  const vault = (pool: Address, poolBlock: bigint) => ({ pool, poolBlock, ...(B ? { pq: true } : {}) });
  const launchVault = vault(g.launchVault, g.launchVaultBlock ?? g.block);
  const common = {
    gloamVault: vault(g.gloamVault, g.block),
    launchVault,
    ecosystemVault: g.ecosystemVault ? vault(g.ecosystemVault, g.ecosystemVaultBlock ?? g.block) : undefined,
    payMemo: g.memoBoard,
    whype: g.whype,
    poolManager: d.poolManager,
    batcher: g.batcher,
    batcherV4: g.batcherV4,
    receive: g.receive,
    bids: g.bids,
  };
  if (B) {
    const legacyProvers = o.legacyProvers ?? gloamProvers();
    return {
      ...common,
      routerV5: B.router,
      // the one launch vault is the router's: its tokens' pools come from the launch hook
      launchVault2: launchVault,
      // the premium hook, and the earlier factory's hook where the network keeps one (mainnet's earlier launches)
      // and the Ramses factory's backup hook, where a griefed Ramses launch opens instead (audit round 3, M-01)
      launchHooks: [
        ...(d.v4Hook && d.v4Hook.toLowerCase() !== B.launchHook.toLowerCase() ? [B.launchHook, d.v4Hook] : [B.launchHook]),
        ...(B.ramsesBackupHook ? [B.ramsesBackupHook] : []),
      ],
      premiumBids: g.bids,
      ...(B.ramsesSeeder ? { ramsesSeeders: [B.ramsesSeeder], ramsesQuoter: B.ramsesQuoter, ramsesWhype: B.ramsesWhype } : {}),
      legacyVaults: B.legacyVaults.map((v) => ({ pool: v.pool, poolBlock: v.poolBlock, router: v.moveRouter ?? B.moveRouter, ...(v.pq ? { pq: true } : { provers: legacyProvers }) })),
    };
  }
  const v5 = g.v5;
  return {
    ...common,
    launchSwap: g.launchSwap,
    launchSwapV4: g.launchSwapV4,
    router: g.router,
    ...(v5
      ? {
          routerV5: v5.router,
          launchVault2: { pool: v5.launchVault2, poolBlock: v5.launchVault2Block },
          ecosystemVault2: { pool: v5.ecosystemVault2, poolBlock: v5.ecosystemVault2Block },
          launchHooks: [v5.premiumHook, ...(v5.ramsesBackupHook ? [v5.ramsesBackupHook] : [])],
          premiumBids: v5.premiumBids,
          ...(v5.ramsesSeeder ? { ramsesSeeders: [v5.ramsesSeeder], ramsesQuoter: v5.ramsesQuoter, ramsesWhype: v5.ramsesWhype } : {}),
        }
      : {}),
  };
}
