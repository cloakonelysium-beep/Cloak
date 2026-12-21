import type { Address } from "viem";

/**
 * Where Cloak v2 lives on each chain, so integrators never copy addresses by hand. Cloak v2 runs on Gloam's vaults and
 * keys; Cloak v1 (Cloak's own vaults) is a separate deployment in Cloak v1's repo.
 */
export interface CloakDeployment {
  chainId: number;
  /**
   * "baseline": Cloak's post-quantum baseline (docs/POSTQUANTUM-MIGRATION.md): every contract under its plain name, on
   * the post-quantum vault. One launch factory (`factory`, premium launches), one launch vault, one ecosystem vault, one
   * router (`gloam.baseline.router`), and the drop factories are the premium ones. Absent: the layout before it.
   */
  layout?: "baseline";
  /** Cloak v2's CloakConfig: the launch fee, the treasury and the bid caps its launches use. */
  config: Address;
  /** Cloak v2's launch factory (sealed-bid launches that open a Uniswap v4 pool through CloakV4Hook). */
  factory: Address;
  /** Block the factory was deployed in: scan launch events from here. */
  factoryBlock: bigint;
  /** Uniswap v4's PoolManager (on testnet, Cloak's deployment of Uniswap's exact build; on mainnet, Uniswap's own). */
  poolManager: Address;
  /** CloakV4Hook: seeds and looks after every v2 launch's pool. */
  v4Hook: Address;
  /** WHYPE, the token pages use for HYPE. */
  whype: Address;
  /** Cloak's keeper and relay (POST /gloam/relay, /schedule, /leaves). */
  relayerUrl: string;
  /** CloakDropFactory: sealed NFT drops (wallet bids). */
  dropFactory?: Address;
  /** Block the drop factory was deployed in: scan drop events from here. */
  dropFactoryBlock?: bigint;
  /** CloakSpotBook: WL spot sales on top of drops; winners name the wallets to whitelist. */
  spotBook?: Address;
  /** CloakEscrowDropFactory: sealed auctions of NFTs that already exist (listed with the drops). */
  escrowDropFactory?: Address;
  /** CloakPremiumDropFactory: drops where $CLOAK holders' bids get the premium boost (listed with the drops). */
  premiumDropFactory?: Address;
  /** CloakPremiumEscrowDropFactory: auctions of existing NFTs with the premium boost (D-19). */
  premiumEscrowDropFactory?: Address;
  /** Cloak OTC (docs/specs/OTC.md): the token list, the token-sale factory, deal links and wanted posts. */
  otc?: { tokenList: Address; saleFactory: Address; dealLink: Address; wantedPost: Address; block: bigint };
  /**
   * Tokens that aren't launches (USDC): private balances in Gloam's vault. `pool` is the asset's plain native-HYPE
   * Uniswap v4 pool (no hook): with gloam.router set, the asset trades privately against HYPE, and through HYPE against
   * every launch token and outside token in one swap.
   */
  assets?: { symbol: string; token: Address; decimals: number; pool?: { fee: number; tickSpacing: number } }[];
  /** $CLOAK, Cloak's own token, and its pool (docs/token/MAINNET-TOKEN.md). Not in `assets`: it isn't in Gloam's vault yet,
   *  and its pool is behind Montra's hook, which only CloakRouterV4Montra (not deployed yet) trades. */
  cloak?: CloakTokenInfo;
  /** $CLOAK's contracts on this chain, once deployed (testnet first, docs/token/TESTNET.md). */
  token?: {
    /** CloakGovernor: private conviction voting. */
    governor?: Address;
    governorBlock?: bigint;
    /** CloakBuyback: all revenue lands here first. */
    buyback?: Address;
    /** CloakBurner: burns what it holds. */
    burner?: Address;
  };
  /** Gloam's vault and Cloak's launch vault and escrows on it. */
  gloam: GloamDeployment;
}

/** $CLOAK on a chain: the token and the Uniswap v4 pool the buyback buys in. */
export interface CloakTokenInfo {
  token: Address;
  decimals: number;
  /** Supply at launch, in whole tokens (mainnet: 1,000,001,010, the ASCII codes of "cloak" summed, in binary). */
  launchSupply: bigint;
  /** Native HYPE / $CLOAK. `fee` 0x800000 is a dynamic fee set by the hook. */
  pool: { fee: number; tickSpacing: number; hooks: Address; id: `0x${string}` };
  /** Where it launched. */
  launchpad: "montra" | "test";
  /** The token pays its holders HYPE (Montra's holder rewards). */
  holderRewards: boolean;
}

/** Where Cloak v2 on Gloam lives on a chain (deployments/<chain>-gloam.json). */
export interface GloamDeployment {
  /** The main vault: Gloam's on mainnet; on testnet, Cloak's test vault (Cloak's own copy of Gloam's open-source vault). */
  gloamVault: Address;
  memoBoard: Address;
  /** CloakLaunchVault: Gloam's code and keys, launch tokens admitted when their launch settles. */
  launchVault: Address;
  /** First block to scan Gloam's vault from (and the launch vault, unless launchVaultBlock is set). */
  block: bigint;
  /** First block to scan the launch vault from, when it was deployed later than Gloam's vault. */
  launchVaultBlock?: bigint;
  launchSwap?: Address;
  /** CloakLaunchSwapV4: private swaps through Cloak launches' own Uniswap v4 pools. */
  launchSwapV4?: Address;
  /**
   * CloakRouterV4. When set, HYPE lives in Gloam's vault and launch tokens in the launch vault: buys and sells go through
   * it. Unset, HYPE stays in the launch vault and trades through launchSwapV4.
   */
  router?: Address;
  /** CloakEcosystemVault: admitted outside tokens (KNTQ, ...), traded through `router`; and its deploy block. */
  ecosystemVault?: Address;
  ecosystemVaultBlock?: bigint;
  /** CloakGloamBatcher: batch rounds through Uniswap V2 pairs. */
  batcher?: Address;
  /** CloakGloamBatcherV4: batch rounds through launches' own v4 pools; the keeper registers each settled launch. */
  batcherV4?: Address;
  /** CloakGloamReceive: receive addresses. */
  receive?: Address;
  /** CloakGloamBids on the launch vault: sealed bids from the private balance. */
  bids?: Address;
  /**
   * Router V5's stack (testnet, Dec 4; deployments/elysium-testnet-router-v5.json, docs/specs/VAULTS-AND-ROUTER.md):
   * CloakRouterV5 over every vault, its settings and trade fee, launch vault 2 (v2's factory and premium launches),
   * ecosystem vault 2, and premium launches' factory and hook. Read with routerV5.ts (findRouteV5, quoteV4ExactOut).
   */
  v5?: {
    router: Address;
    routerBlock: bigint;
    settings: Address;
    tradeFee: Address;
    launchVault2: Address;
    launchVault2Block: bigint;
    ecosystemVault2: Address;
    ecosystemVault2Block: bigint;
    premiumLaunchFactory: Address;
    premiumLaunchFactoryBlock: bigint;
    premiumHook: Address;
    /** CloakGloamBids on launch vault 2: private bids on premium launches (their tokens come back there). */
    premiumBids?: Address;
    /**
     * The second premium factory, whose launches settle into a 2% Ramses pool (CloakRamsesSeeder) instead of a Uniswap v4
     * pool. The creator picks per launch (docs/specs/RAMSES-LAUNCHES.md). Absent where it isn't deployed.
     */
    ramsesLaunchFactory?: Address;
    ramsesLaunchFactoryBlock?: bigint;
    ramsesSeeder?: Address;
    /**
     * The Ramses factory's backup hook (CloakV4HookRamsesBackup): a Ramses launch whose Ramses pools were griefed opens
     * its market here instead (audit round 3, M-01), so private trades list it with the launch hooks.
     */
    ramsesBackupHook?: Address;
    /** Ramses' QuoterV2 and the WHYPE its pools pair with (Elysium's), for private trades of Ramses-launched tokens. */
    ramsesQuoter?: Address;
    ramsesWhype?: Address;
  };
  fundsGate?: Address;
  receiptCheck?: Address;
  /**
   * The post-quantum baseline (layout "baseline"): every vault here checks post-quantum proofs, and these are its
   * router, settings, fee and quoter, the launch hook its launches' pools sit behind, Gloam's proof stage (a spend's
   * proof is written in parts first) and the move router, plus the legacy vaults whose money moves into the
   * post-quantum vault (readable for moves and withdrawals only, never deposited into).
   */
  baseline?: {
    router: Address;
    routerBlock: bigint;
    settings: Address;
    tradeFee: Address;
    quoter: Address;
    launchHook: Address;
    proofStage: Address;
    moveRouter: Address;
    /** Old vaults, for moving out only. `moveRouter`: the move router for this vault (default: `moveRouter`). */
    legacyVaults: { pool: Address; poolBlock: bigint; label: string; moveRouter?: Address }[];
    /**
     * Where the baseline keeps an earlier launch factory (mainnet): `factory` is that one (its launches stay listed and
     * admitted), and new launches go to `premiumLaunchFactory` (and `ramsesLaunchFactory`, into 2% Ramses pools). On
     * testnet the one factory is premium and these are absent.
     */
    premiumLaunchFactory?: Address;
    premiumLaunchFactoryBlock?: bigint;
    ramsesLaunchFactory?: Address;
    ramsesSeeder?: Address;
    /** See the baseline record's ramsesBackupHook (audit round 3, M-01). */
    ramsesBackupHook?: Address;
    ramsesQuoter?: Address;
    ramsesWhype?: Address;
  };
  /** The WHYPE the launch swap trades through. */
  whype: Address;
  /** True while any of these are test stand-ins (launch factory, WHYPE, V2 pool), as in the Nov 8 live run. */
  standIns?: boolean;
}

export const deployments: Record<number, CloakDeployment> = {
  // Cloak v2 on Elysium testnet. The factory, hook and config were redeployed on Nov 13 after the GLOAK audit fixes, from
  // the testnet main wallet (deployments/elysium-testnet-v2-factory.json); the drops are from
  // Nov 12. `gloamVault` here is Cloak's test vault: Cloak's own copy of Gloam's open-source vault code, testnet only and
  // run by Cloak, not Gloam's (deployments/elysium-testnet-test-vault.json), with HYPE, USDC and a test KNTQ at mainnet's
  // limits; Cloak's launch vault and escrows are deployed around it (deployments/elysium-testnet-gloam.json). Since Nov 13 the test
  // vault is the one the testnet main wallet deployed and controls; the tester's first copy (0x3ABB…6370) is retired. On mainnet
  // `gloamVault` is Gloam's own vault.
  // Cloak v2 on Elysium mainnet (Nov 13): deployed from the mainnet deployer, every role with the owner wallet
  // (deployments/elysium-mainnet-*.json). Next to Gloam's vault, on the memo board shared with Gloam.
  // Cloak's post-quantum baseline on Elysium mainnet (deployments/elysium-mainnet.json, deploy-baseline-mainnet.mjs), on Gloam's post-quantum vault
  99901: {
    chainId: 99901,
    config: "0xbf9d133d2be0572c9ab94adcdb2d00ac8f0e3080",
    factory: "0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12",
    factoryBlock: 6033579n,
    poolManager: "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1",
    v4Hook: "0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80",
    whype: "0x6521f9729d6c65e5e743de144f5546f334ea7d15",
    relayerUrl: "https://cloak-mainnet-keeper.onrender.com",
    dropFactory: "0x6b10a7c9873a99d69a68456bfc34b204b85c0ca3",
    dropFactoryBlock: 6039074n,
    spotBook: "0x6c3e17b589c5514b8db61d6533231612f5b012d7",
    escrowDropFactory: "0xa995207204e79459caed54f26580ed3676b0d7d9",
    assets: [{
      symbol: "USDC",
      token: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65",
      decimals: 6,
      pool: {
        fee: 3000,
        tickSpacing: 60,
      },
    }, {
      symbol: "KNTQ",
      token: "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0",
      decimals: 18,
      pool: {
        fee: 3000,
        tickSpacing: 60,
      },
    }],
    cloak: {
      token: "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877",
      decimals: 18,
      launchSupply: 1000001010n,
      pool: {
        fee: 8388608,
        tickSpacing: 200,
        hooks: "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC",
        id: "0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156",
      },
      launchpad: "montra",
      holderRewards: true,
    },
    gloam: {
      gloamVault: "0x10c4b04c78c9d4713877f36f0ded13ac61f487e1",
      memoBoard: "0xb99db19cdeaf3779013a75f2cb7a13d0eecd075a",
      block: 20559329n,
      launchVault: "0xea756fb05bb259c04c9ee596285221f71ac306c2",
      launchVaultBlock: 23464310n,
      ecosystemVault: "0xab7669eced2876bbbdff906891f73643279e4ada",
      ecosystemVaultBlock: 23464362n,
      batcherV4: "0x6f648cb063401484df2ada3025358e22a81b1afa",
      receive: "0xeba22344f608c6b645517ef867922d09dd25f0e2",
      bids: "0x9c72868153a1c1eac8c88f042887cf06325a8596",
      fundsGate: "0xf4c5064805df42d2df731acd7a948a3873779e36",
      receiptCheck: "0xeff658f86f796ed5dfad8c3ecbc8210627a80fe5",
      whype: "0x6521f9729d6c65e5e743de144f5546f334ea7d15",
      baseline: {
        router: "0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7",
        routerBlock: 23464513n,
        settings: "0x6395e345ba9ee2a8eeeab3dbc0fb12ef4a8e4ec2",
        tradeFee: "0x3e78f474124119e8963ef74bf0071d2b41667429",
        quoter: "0x287d4b6374b6550f120843167ea7cfefe3eeeafb",
        launchHook: "0xEF1a6351886FC97635442AFa271f574c51F72a80",
        proofStage: "0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2",
        moveRouter: "0xf693e718f0a5608b435a1de9f9935b728cdf7611",
        premiumLaunchFactory: "0xf2cdd24f52ec9332b2444dd88729a9514cb9c398",
        premiumLaunchFactoryBlock: 23464078n,
        ramsesLaunchFactory: "0xe91ab0ca58a4eb88520324f36d6be61f9a9d3773",
        ramsesSeeder: "0xbe1d846afc3302fb19eff7445ff8bb45b4260690",
        ramsesQuoter: "0xAdAe75447D112cfC401C952744de3E6d32456465",
        ramsesWhype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81",
        legacyVaults: [{
          pool: "0x89d3042390204f57b8b4F8949D3c2203E4002164",
          poolBlock: 3248495n,
          label: "Gloam's old vault",
          moveRouter: "0xf693e718f0a5608b435a1de9f9935b728cdf7611",
        }, {
          pool: "0x849097aa6081aa9977ceaf30b6d1cd8467b01726",
          poolBlock: 6038202n,
          label: "Cloak's old launch vault",
          moveRouter: "0xb7e295d0337cd7c1c82c6ca6972f1c576d37a49d",
        }, {
          pool: "0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d",
          poolBlock: 6038202n,
          label: "Cloak's old ecosystem vault",
          moveRouter: "0x3052c60b298bbe12bccd3814747f6a0b0a4d50c6",
        }],
      },
    },
    layout: "baseline",
    token: {
      governor: "0xe1b964433bdbee455df0edec8f129f04b9587016",
      governorBlock: 23464472n,
      buyback: "0xc860facc4c66b4069d7dc899fb46afd3554f5dcb",
      burner: "0x93a79e56efe7e185653c22b6e5966bd2778d48f9",
    },
    premiumDropFactory: "0x2a8e7c5e0b7a580948c52f6418a788a8edeb6a8a",
    premiumEscrowDropFactory: "0x8babb8bafdbfa589ba419bc85d034971f5545601",
    otc: {
      tokenList: "0xfc23caeb03c30ea47f655f8a678a9e5a40f82b77",
      saleFactory: "0x29f5298695ad46861ea0b032e8368b1440b970c9",
      dealLink: "0xd9c2068fd6d50b78cce938ff7ef757094fb62bbe",
      wantedPost: "0xff8c6ba073df924d105c54145744b2f839529ff3",
      block: 23464570n,
    },
  },
  // Cloak's post-quantum baseline on Elysium testnet (Dec 11, deployments/elysium-testnet.json, deploy-baseline.mjs):
  // every contract new under its plain name, on Cloak's copy of Gloam's post-quantum vault (elysium-testnet-pq.json),
  // all source-verified. Kept: tCLOAK and its burner, PoolManager, WHYPE, the memo board. Legacy: the test vault, whose
  // HYPE moves into the post-quantum vault through the move router (the first HYPE pool has its own way out, MIGRATION-V1).
  99801: {
    chainId: 99801,
    layout: "baseline",
    config: "0x6cb407dc84fe1b9af402fefd8042f6064aeb8098",
    factory: "0x7d8f788cdfeab0180410ce03600526619006314a",
    factoryBlock: 35775431n,
    poolManager: "0x51027076df8416e42ea8438b27a0c433d9662e68",
    v4Hook: "0xee04B45343b7da5212f8e206Fe57A65cDa556a80",
    whype: "0xe44b27113D4b947c0B1bDf4a93878D0e115f4bdD",
    relayerUrl: "https://cloak-testnet-keeper.onrender.com",
    // $CLOAK on testnet (Dec 3): TestCloak (faucet 100,000 a day) and its HYPE / tCLOAK pool (no hook), listed in the
    // post-quantum vault; the baseline's governor (lockers earn the HYPE, D-17) and buyback, the burner kept
    cloak: {
      token: "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d",
      decimals: 18,
      launchSupply: 1_000_000_000n,
      pool: { fee: 3000, tickSpacing: 60, hooks: "0x0000000000000000000000000000000000000000", id: "0x49a0c51aedc7f16627cd5974afeee4b4f99c85cb5a28b1df3ee8aa5ca9bdb837" },
      launchpad: "test",
      holderRewards: false,
    },
    token: {
      governor: "0x5043997e59ece60402cb4e176bfb885cf68341a8",
      governorBlock: 35775501n,
      buyback: "0x6c5ddaee0e48d6386f8517f701e2c51739b84b57",
      burner: "0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f",
    },
    // drops: the premium factories only ($CLOAK holders' bids boosted), on the baseline's CloakConfig
    dropFactory: "0x7b8234af92bee858348d92b7a1bf612c61d943d9",
    dropFactoryBlock: 35775490n,
    premiumDropFactory: "0x7b8234af92bee858348d92b7a1bf612c61d943d9",
    escrowDropFactory: "0x81620fb7b74e711ca9042cb4ff0149442f6d0b48",
    premiumEscrowDropFactory: "0x81620fb7b74e711ca9042cb4ff0149442f6d0b48",
    // Cloak OTC on the baseline (deploy-otc.mjs --baseline)
    otc: { tokenList: "0x6c4927ee0fcfcbfb44974888db9a9cbb790d3fbd", saleFactory: "0xba6b3518ba4a766668b6d65880e2b20e8f19c102", dealLink: "0xc021b387fb87f7a4f5fe7ca6867c63b9b758b133", wantedPost: "0x4143da124c840694c5318b0013147a0ae0d1c106", block: 35777784n },
    // in the post-quantum vault: Elysium testnet USDC (bridged from Circle's USDC on HyperEVM) and a test KNTQ. Neither
    // has a HYPE pool on testnet, so both are held, sent and withdrawn privately but not traded.
    assets: [
      { symbol: "USDC", token: "0x7D29d8047B905000459c0E80c34a26CeedcB47b2", decimals: 6 },
      { symbol: "KNTQ", token: "0x2bd92af06c47a8ad26101a7e2084aff66b5f2c1f", decimals: 18 },
    ],
    gloam: {
      gloamVault: "0x7D52280545E1Ba80A057E7AA48d09567559Cc093",
      memoBoard: "0x7612118bDE6e371a79A909dF6abCD981e5320cbC",
      block: 35722977n,
      launchVault: "0xbf261e0811f13dd8216fc1e29ecc2de89c266cc1",
      launchVaultBlock: 35775447n,
      ecosystemVault: "0x4a584c5718f98b350075b458d621c49cc92b9ded",
      ecosystemVaultBlock: 35775466n,
      // CloakBatcher: batch rounds through launches' own v4 pools (the keeper registers each settled launch)
      batcherV4: "0x649d7ce6a1c2d704c1a05c15cd1429c7b6487e6c",
      receive: "0x0b18720cd4f0a4a7308ae27bf932d3a9be8f30be",
      bids: "0x03a4563a71a2c2c0397e4183211b8424cc719400",
      fundsGate: "0xfa6fc879788f4a447a791f8803b958ac929eb924",
      receiptCheck: "0x5b0c1155d9d9d8574c8dc9038891c6eb67a01eb0",
      baseline: {
        router: "0xdb273648647d8d42f79d4807ee1751cadb1a9a22",
        routerBlock: 35775512n,
        settings: "0x2409e3adadceffe1e9f52555d43799d62179af72",
        tradeFee: "0x4ef34db07a3edeb4d05e819fc74d0e5be439ea9e",
        quoter: "0x4d7eb44e930be7a570ca5c499534ecd36f94bf80",
        launchHook: "0xee04B45343b7da5212f8e206Fe57A65cDa556a80",
        proofStage: "0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2",
        moveRouter: "0x75751594F620A26b5Bb3B1626E5E570876654191",
        legacyVaults: [{ pool: "0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678", poolBlock: 28358841n, label: "Test vault (v2)" }],
      },
      whype: "0xe44b27113D4b947c0B1bDf4a93878D0e115f4bdD",
    },
  },
};

/** The Cloak deployment on `chainId`, or an error naming the chains Cloak is on. */
export function deploymentFor(chainId: number): CloakDeployment {
  const d = deployments[chainId];
  if (!d) throw new Error(`Cloak isn't deployed on chain ${chainId} (available: ${Object.keys(deployments).join(", ")})`);
  return d;
}
