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
    /** Routers this one replaced, newest first: their trades still count and still claim. */
    previousRouters?: { address: Address; block: bigint }[];
    settings: Address;
    tradeFee: Address;
    /** The fee on swaps out of Gloam's vault: CloakTradeFee again, with its own rate. Routers before Dec 23 have none. */
    buyFee?: Address;
    quoter: Address;
    launchHook: Address;
    proofStage: Address;
    moveRouter: Address;
    /**
     * Old vaults, for moving out only. `moveRouter`: the move router for this vault (default: `moveRouter`). `pq`: its
     * notes are post-quantum ones already (a vault a later set of contracts replaced); without it, they're Groth16.
     */
    legacyVaults: { pool: Address; poolBlock: bigint; label: string; moveRouter?: Address; pq?: boolean }[];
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
      launchVault: "0xb26a10ed04513038f5164f7e6079411bfc7cef30",
      launchVaultBlock: 29990063n,
      ecosystemVault: "0x0d5e6b06d1faa0c078b4322563662856e6358261",
      ecosystemVaultBlock: 29990103n,
      batcherV4: "0xa0e2346a5b54bb02e1e6d5c1b9b1d3ad1c198a8f",
      receive: "0xb65c7d71a079a7f85696e40c7dc6f4a509023ee6",
      bids: "0x2d81166dc3da14b181cd37bdab91406c3f0dce99",
      fundsGate: "0x866f8c90262159e597eb442fba02a36f4da996c9",
      receiptCheck: "0xc8c5fad5b7962bfc2f877a34914cdb3b1a1e11e2",
      whype: "0x6521f9729d6c65e5e743de144f5546f334ea7d15",
      baseline: {
        router: "0xf9e30f01ef3b385464a2267e928c8deab4de2b1d",
        routerBlock: 29990176n,
        previousRouters: [{
          address: "0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7",
          block: 23464513n,
        }],
        settings: "0x19ba04a17ccd3e3f84760a5c92a850b7bdb73163",
        tradeFee: "0xba1ce78df29d74448456a0fe593a64307cece020",
        buyFee: "0xcc3be67c864c4399800c599c6135bdb4134e3dc5",
        quoter: "0x3e13fca28871ac48ea2ec98f93ca9d0cb916432c",
        launchHook: "0x7E763b81C51fdA6F68FF0AF18151404a451EAA80",
        proofStage: "0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2",
        moveRouter: "0xf693e718f0a5608b435a1de9f9935b728cdf7611",
        premiumLaunchFactory: "0x22859119b5cd2b40b4d82de5002739a96800a2b9",
        premiumLaunchFactoryBlock: 29989910n,
        ramsesLaunchFactory: "0xd7b65c1fa664322f9dcc933f686df1a85b6ae159",
        ramsesSeeder: "0x2751fb07f1ce0778cbe00ea4f7f4286552037f85",
        ramsesBackupHook: "0x1d5F1970f93A59A30a39D7B13aA8B30630E7AA80",
        ramsesQuoter: "0xAdAe75447D112cfC401C952744de3E6d32456465",
        ramsesWhype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81",
        legacyVaults: [{
          pool: "0x89d3042390204f57b8b4F8949D3c2203E4002164",
          poolBlock: 3248495n,
          label: "Gloam's old vault",
          moveRouter: "0xf693e718f0a5608b435a1de9f9935b728cdf7611",
        }, {
          pool: "0xea756fb05bb259c04c9ee596285221f71ac306c2",
          poolBlock: 23464310n,
          label: "Cloak's old launch vault",
          moveRouter: "0xeb4b6b632eaf9be9324d530b363a124c6d3ab97e",
          pq: true,
        }, {
          pool: "0xab7669eced2876bbbdff906891f73643279e4ada",
          poolBlock: 23464362n,
          label: "Cloak's old ecosystem vault",
          moveRouter: "0x9004dd00eabc1db805823d08ed1bfe638493324e",
          pq: true,
        }],
      },
    },
    layout: "baseline",
    token: {
      governor: "0x566c8b7b7639664780c5bfb915dd7f11484608cc",
      governorBlock: 29990155n,
      buyback: "0xd4ad21a5d1e6bb5ec6f9da1d461bef1d2011461d",
      burner: "0x93a79e56efe7e185653c22b6e5966bd2778d48f9",
    },
    premiumDropFactory: "0x428d88a8e9e5f4585302af00a401018731c436d0",
    premiumEscrowDropFactory: "0xab66ffc629abed69ae767d2048a84b0b499d3119",
    otc: {
      tokenList: "0x0ac80f5423d50c8d7377bd186c5f466bb123dab1",
      saleFactory: "0xe4cf6d5c0b7e730be1c622d586b918a1e5370207",
      dealLink: "0x2d3e96a0353a9b698a0bbb49049bd285999cc8dd",
      wantedPost: "0xe81d8ac128d2e87823d0917f4c95ca006b46ad3e",
      block: 29990211n,
    },
  },
  // Cloak's post-quantum baseline on Elysium testnet (Dec 11, deployments/elysium-testnet.json, deploy-baseline.mjs):
  // every contract new under its plain name, on Cloak's copy of Gloam's post-quantum vault (elysium-testnet-pq.json),
  // all source-verified. Kept: tCLOAK and its burner, PoolManager, WHYPE, the memo board. Legacy: the test vault, whose
  // HYPE moves into the post-quantum vault through the move router (the first HYPE pool has its own way out, MIGRATION-V1).
  99801: {
    chainId: 99801,
    layout: "baseline",
    config: "0xcb6cbf9a7984492a11eedbbdd43eb808c6289595",
    factory: "0x86a19148347b1df97e15240b746f173b3007094f",
    factoryBlock: 37702708n,
    poolManager: "0x51027076df8416e42ea8438b27a0c433d9662e68",
    v4Hook: "0x70Bd68A2141743c6258B18FDfdB7cE8106aCaA80",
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
      governor: "0xf80e89f6b626b2f29e84e60172c0d1b8e5b6f1d3",
      governorBlock: 37702775n,
      buyback: "0x7e12fef3232ec4f86a0624f4c3c73f46666fc8c6",
      burner: "0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f",
    },
    // drops: the premium factories only ($CLOAK holders' bids boosted), on the baseline's CloakConfig
    dropFactory: "0x53f48611326542ec52f67d97cecd0aac092d98ba",
    dropFactoryBlock: 37702764n,
    premiumDropFactory: "0x53f48611326542ec52f67d97cecd0aac092d98ba",
    escrowDropFactory: "0xfb6a60a5050f708a7a1625a727d91f9c0d6f933a",
    premiumEscrowDropFactory: "0xfb6a60a5050f708a7a1625a727d91f9c0d6f933a",
    // Cloak OTC on the baseline (deploy-otc.mjs --baseline)
    otc: { tokenList: "0xa9222f1808a7e4048d732433c85d5f219cc743c1", saleFactory: "0xbb603e786812ea2ec8ecec80331dd55855cf37e0", dealLink: "0x906953c61a5066b672dfc6490acc449e4fed229d", wantedPost: "0xd767ea258a5ede4d2fd4002f5b679d80c41948a9", block: 37702820n },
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
      launchVault: "0x110a43c550049fe3fb3ea43c9c1559060f307d65",
      launchVaultBlock: 37702731n,
      ecosystemVault: "0x17e0435cde5588b010d7f5811800afebab03225c",
      ecosystemVaultBlock: 37702746n,
      // CloakBatcher: batch rounds through launches' own v4 pools (the keeper registers each settled launch)
      batcherV4: "0x301b2014efb35ee9b4d93209aa17252b0491168c",
      receive: "0x3b1c6cea6efc0df33026297e0bc9d5f5233d5cbc",
      bids: "0x5adc2e175cbac0600747ad083161336e78488866",
      fundsGate: "0x5af01e6200de0ef5e953204409f6859a58b56ecb",
      receiptCheck: "0xb090ce7dcf42e6118d7ae0ef5e104559f732e2bc",
      baseline: {
        router: "0x6e104863c64e99d3959e956e622bfb4c3655d1f5",
        routerBlock: 37842548n,
        previousRouters: [{ address: "0xff1ac5ab81e1f149aa734e0e27e72252a1124502", block: 37833156n }, { address: "0xcf8d463ab990edb1f452d59f03f47da5061e2d39", block: 37702781n }, { address: "0xcb2636fcb7c9ee2a65174339cfc1f9cee7348a19", block: 37661860n }, { address: "0x1172b5f9e18a03f40dca9bca5aea875567ec3198", block: 37511470n }],
        settings: "0xb777801ad06ca045e06970ef6b24047e4674ae8d",
        tradeFee: "0xc613bee2e7ba81bc7fbfcb6588627020dec58256",
        buyFee: "0xf341910cfd75a132126e643b1024d7fb350483c9",
        quoter: "0x8438e50c019840ccbe3831c59fd7bf49c8dc8c54",
        launchHook: "0x70Bd68A2141743c6258B18FDfdB7cE8106aCaA80",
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
