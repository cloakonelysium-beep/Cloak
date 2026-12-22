import { deployments, elysium, elysiumTestnet, type CloakDeployment } from "@cloakely/sdk";
import type { Address } from "viem";
import { MAINNET, SITES, TESTNET, chainIdForHost } from "../api/_net.js";

const env = import.meta.env as unknown as Record<string, string | undefined>;
/**
 * The network: the address this page was opened at, so one deployment serves both (api/_net.js): oncloak.xyz is
 * Elysium mainnet (99901); testnet.oncloak.xyz, previews and localhost are Elysium testnet (99801). VITE_CHAIN_ID pins
 * one network for a build that serves only that one (a local run, for example).
 */
export const CHAIN_ID: number = Number(env.VITE_CHAIN_ID ?? chainIdForHost(typeof location === "undefined" ? "" : location.hostname));
export const IS_MAINNET = CHAIN_ID === MAINNET;
/**
 * What the main vault and memo board are called wherever users see them. On mainnet they are Gloam's. On testnet Cloak
 * runs its own copy of Gloam's open-source vault and memo board: it is never called Gloam's.
 */
const BASELINE_HERE = deployments[CHAIN_ID]?.layout === "baseline";
export const MAIN_VAULT = IS_MAINNET ? "Gloam's main vault" : BASELINE_HERE ? "Cloak's post-quantum test vault" : "Cloak's test vault";
export const MAIN_VAULT_SHORT = IS_MAINNET ? "Gloam's vault" : BASELINE_HERE ? "the post-quantum test vault" : "the test vault";
export const MAIN_VAULT_RUN_BY = IS_MAINNET ? "Gloam" : "Cloak";
export const MEMO_BOARD = IS_MAINNET ? "Gloam's memo board" : "Cloak's test memo board";
/** This network's own address, and the other network's when Cloak is deployed there (for the switch in the sidebar). */
export const SITE: string = SITES[CHAIN_ID] ?? SITES[TESTNET];
const OTHER = IS_MAINNET ? TESTNET : MAINNET;
export const OTHER_NETWORK: { site: string; label: string } | undefined = deployments[OTHER] ? { site: SITES[OTHER], label: OTHER === MAINNET ? "Mainnet" : "Testnet" } : undefined;
/**
 * A per-network setting from the host: VITE_<NAME>_<chain id> (for example VITE_RPC_BACKUP_99901). A plain VITE_<NAME>
 * counts only on a build pinned with VITE_CHAIN_ID, so one network's setting never leaks into the other's.
 */
const setting = (name: string): string | undefined => env[`VITE_${name}_${CHAIN_ID}`] || (env.VITE_CHAIN_ID ? env[`VITE_${name}`] : undefined) || undefined;
const BASE = CHAIN_ID === elysium.id ? elysium : elysiumTestnet;
export const RPC_URL: string = setting("RPC_URL") ?? BASE.rpcUrls.default.http[0];
/** RPC_BACKUP: one or more backup RPCs (comma-separated; Alchemy since Nov 12, VITE_RPC_BACKUP_<chain id> on Vercel).
 *  Reads move to the next one when an RPC fails or stops answering, and back when it recovers. Alchemy's free plan
 *  reads logs only 10 blocks at a time, so log reads still rely on the main RPC. */
export const RPC_URLS: string[] = [RPC_URL, ...String(setting("RPC_BACKUP") ?? "").split(",").map((u: string) => u.trim()).filter(Boolean)];
export const chain = { ...BASE, rpcUrls: { default: { http: [RPC_URL] } } };
export const EXPLORER: string | undefined = (BASE as { blockExplorers?: { default: { url: string } } }).blockExplorers?.default.url;
export const txLink = (h: string) => (EXPLORER ? `${EXPLORER}/tx/${h}` : undefined);
export const addrLink = (a: string) => (EXPLORER ? `${EXPLORER}/address/${a}` : undefined);

/**
 * Where Cloak v2 lives. Every address comes from the SDK's deployment record; no env var can point the site at other
 * contracts. Cloak v2 runs on Gloam's vaults (Cloak v1, on Cloak's own vaults, is a separate site and repo).
 */
const D: CloakDeployment | undefined = deployments[CHAIN_ID];

export const DEPLOYMENT = D;
/**
 * Cloak's post-quantum baseline on this network (docs/POSTQUANTUM-MIGRATION.md): one launch factory (premium), one
 * launch vault, one ecosystem vault and one router, every vault on post-quantum proofs, and legacy vaults to move from.
 */
export const BASELINE = D?.layout === "baseline" ? D.gloam.baseline : undefined;
/** Cloak v2's launch factory. */
export const FACTORY = (D?.factory || undefined) as Address | undefined;
export const FACTORY_BLOCK = D?.factoryBlock ?? 0n;
/** The v4 hook new launches open their pools with. */
export const V4_HOOK = (D?.v4Hook || undefined) as Address | undefined;
/**
 * Gloam @names and short addresses (gloamr3.…) live on other chains (Robinhood Chain, Base). Testnet only for now
 * (Bob, Dec 22): mainnet shows and takes full addresses until this is switched on there, with SHORT_ADDRESSES=1 on
 * the mainnet keeper.
 */
export const NAMES_AND_SHORT = !IS_MAINNET;

/** The Cloak keeper (status, relay, leaves): KEEPER_URL from the host's settings, else the SDK's record. */
export const KEEPER_URL: string | undefined = setting("KEEPER_URL") || D?.relayerUrl || undefined;
/** Cloak's relay (POST /gloam/relay, /schedule): submits private actions so the user's wallet never appears. */
export const RELAYER_URL: string | undefined = setting("RELAYER_URL") || KEEPER_URL;

/** Sealed NFT drops (CloakDropFactory). */
export const DROP_FACTORY = (D?.dropFactory || undefined) as Address | undefined;
export const DROP_FACTORY_BLOCK = D?.dropFactoryBlock ?? 0n;
/** Cloak OTC (docs/specs/OTC.md): token blocks, deal links, wanted posts. Undefined where it isn't deployed. */
export const OTC = D?.otc;
/** WL spot sales (CloakSpotBook): drops that sell a partner collection's whitelist spots. */
export const ESCROW_DROP_FACTORY = (D?.escrowDropFactory || undefined) as Address | undefined;
export const PREMIUM_DROP_FACTORY = (D?.premiumDropFactory || undefined) as Address | undefined;
/** Premium auctions of existing NFTs (D-19): every new one is made here where it exists. */
export const PREMIUM_ESCROW_DROP_FACTORY = (D?.premiumEscrowDropFactory || undefined) as Address | undefined;
/** CloakPremiumFactory (router V5's stack): every new launch is made here where it exists (D-18). */
export const PREMIUM_LAUNCH_FACTORY = ((D?.layout === "baseline" ? (D.gloam.baseline?.premiumLaunchFactory ?? D.factory) : D?.gloam?.v5?.premiumLaunchFactory) || undefined) as Address | undefined;
/** The premium factory whose launches settle into a 2% Ramses pool. The create page offers it where it's deployed. */
export const RAMSES_LAUNCH_FACTORY = ((D?.layout === "baseline" ? D.gloam.baseline?.ramsesLaunchFactory : D?.gloam?.v5?.ramsesLaunchFactory) || undefined) as Address | undefined;
/**
 * A launch made before premium launches, on a network that has them (testnet since Dec 4): shown as Legacy. It still
 * trades and claims as before; nothing new is made that way. Never on a network without premium launches (mainnet
 * until they ship there).
 */
export const isLegacyLaunch = (factory: string | undefined) =>
  !!PREMIUM_LAUNCH_FACTORY && !!factory && ![PREMIUM_LAUNCH_FACTORY, RAMSES_LAUNCH_FACTORY].some((x) => x && x.toLowerCase() === factory.toLowerCase());
export const SPOT_BOOK = (D?.spotBook || undefined) as Address | undefined;
/** Tokens that aren't launches (USDC). On Gloam an asset's pool id is its token. */
export const ASSETS: { symbol: string; token: Address; pool: Address; decimals: number; hop?: { fee: number; tickSpacing: number; hooks?: Address } }[] = (D?.assets ?? []).map((a) => ({ ...a, pool: a.token, hop: a.pool }));

/** $CLOAK's governor on this network, once deployed (testnet only for now). The token page's settings are CLOAK_TOKEN below. */
export const GOVERNOR = (D?.token?.governor || undefined) as Address | undefined;
export const GOVERNOR_BLOCK = D?.token?.governorBlock ?? 0n;

/** Gloam's vault and Cloak's launch vault and escrows on this chain (the SDK's deployment record). */
export const GLOAM = D?.gloam;
/**
 * The router private trades go through: the baseline's CloakRouter, else router V5, else CloakRouterV4. Undefined where
 * HYPE still lives in the launch vault (no router).
 */
export const ROUTER = (BASELINE?.router ?? D?.gloam?.v5?.router ?? D?.gloam?.router) as Address | undefined;

/**
 * $CLOAK on this network, for the token page (/token). Mainnet: the token on Montra and CloakBurner (D-09, D-11 in
 * the decision log, kept privately). Testnet: test $CLOAK and the token stack on testnet (deployments/elysium-testnet-token.json).
 * The vault, buyback and governor come from the SDK's record for the network.
 */
export interface CloakTokenConfig {
  token: Address;
  /** The block the token was made in: transfers and pool changes are read from here (or from the snapshot). */
  from: bigint;
  /** The supply it launched with, in whole tokens. */
  launchSupply: bigint;
  burner: Address;
  burnerBlock: bigint;
  poolManager: Address;
  poolId: `0x${string}`;
  hook?: Address;
  treasury: Address;
  /** Gloam's vault (mainnet) or Cloak's test vault: $CLOAK held privately sits here. */
  vault: Address;
  buyback?: Address;
  governor?: Address;
  /** Where "Buy" opens (Montra's page); none on testnet. */
  buyUrl?: string;
}
export const CLOAK_TOKEN: CloakTokenConfig | undefined = IS_MAINNET
  ? {
      token: "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877",
      from: 14513010n,
      launchSupply: 1_000_001_010n,
      burner: "0x93a79e56efe7e185653c22b6e5966bd2778d48f9",
      burnerBlock: 16241463n,
      poolManager: "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1",
      poolId: "0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156",
      hook: "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC",
      treasury: "0xBB5Df281F605B886C3a4E73ECD6560847719936b",
      // the vault, buyback and governor follow the SDK's record, so the post-quantum switch moves them (review Q-7)
      vault: (D?.gloam?.gloamVault ?? "0x89d3042390204f57b8b4F8949D3c2203E4002164") as Address,
      buyback: D?.token?.buyback,
      governor: D?.token?.governor,
      buyUrl: "https://montramarkets.xyz/token/0x5ded55d1b995088658fd9cd7c4df7d7005a8d877",
    }
  : CHAIN_ID === TESTNET
    ? {
        token: "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d",
        from: 33657728n,
        launchSupply: 500_000_000n,
        burner: "0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f",
        burnerBlock: 33657728n,
        poolManager: "0x51027076df8416e42ea8438b27a0c433d9662e68",
        poolId: "0x49a0c51aedc7f16627cd5974afeee4b4f99c85cb5a28b1df3ee8aa5ca9bdb837",
        treasury: "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6",
        vault: (D?.gloam?.gloamVault ?? "0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678") as Address,
        buyback: D?.token?.buyback,
        governor: D?.token?.governor,
      }
    : undefined;

/**
 * Cloak's own Privy app (Google sign-in, path C1 of the login spec: Privy's embedded wallet signs the usual account
 * message). Public by design: Privy app ids go in the page. The app secret never does; only a server would need it.
 * Separate from Spicenet's Privy app, which the card flow keeps using.
 */
export const PRIVY_APP_ID = setting("PRIVY_APP_ID") ?? "cmxtjjcle000e0hl9544outjm";
