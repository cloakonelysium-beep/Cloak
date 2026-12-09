import type { Address } from "viem";

/**
 * Where Cloak v2 lives on each chain, so integrators never copy addresses by hand. Cloak v2 runs on Gloam's vaults and
 * keys; Cloak v1 (Cloak's own vaults) is a separate deployment in Cloak v1's repo.
 */
export interface CloakDeployment {
  chainId: number;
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
    /** Ramses' QuoterV2 and the WHYPE its pools pair with (Elysium's), for private trades of Ramses-launched tokens. */
    ramsesQuoter?: Address;
    ramsesWhype?: Address;
  };
  fundsGate?: Address;
  receiptCheck?: Address;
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
  99901: {
    chainId: 99901,
    config: "0xbf9d133d2be0572c9ab94adcdb2d00ac8f0e3080",
    factory: "0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12",
    factoryBlock: 6033579n,
    poolManager: "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1",
    v4Hook: "0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80",
    whype: "0x6521f9729d6c65e5e743de144f5546f334ea7d15",
    relayerUrl: "https://cloak-mainnet-keeper.onrender.com",
    // v2's own NFT drop contracts on mainnet (Nov 13, deployments/elysium-mainnet-drops.json), on v2's config, no owner
    dropFactory: "0x6b10a7c9873a99d69a68456bfc34b204b85c0ca3",
    dropFactoryBlock: 6039074n,
    spotBook: "0x6c3e17b589c5514b8db61d6533231612f5b012d7",
    escrowDropFactory: "0xa995207204e79459caed54f26580ed3676b0d7d9",
    assets: [{ symbol: "USDC", token: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65", decimals: 6, pool: { fee: 3000, tickSpacing: 60 } }, { symbol: "KNTQ", token: "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0", decimals: 18, pool: { fee: 3000, tickSpacing: 60 } }],
    // $CLOAK, live on Montra since Dec 2 (read on chain: docs/token/MAINNET-TOKEN.md)
    cloak: {
      token: "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877",
      decimals: 18,
      launchSupply: 1_000_001_010n,
      pool: {
        fee: 0x800000,
        tickSpacing: 200,
        hooks: "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC",
        id: "0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156",
      },
      launchpad: "montra",
      holderRewards: true,
    },
    gloam: {
      gloamVault: "0x89d3042390204f57b8b4F8949D3c2203E4002164",
      memoBoard: "0xb99db19cdeaf3779013a75f2cb7a13d0eecd075a",
      block: 3248495n,
      launchVault: "0x849097aa6081aa9977ceaf30b6d1cd8467b01726",
      launchVaultBlock: 6038202n,
      launchSwapV4: "0xa0aed21d694809ade5b001d413c826ca63247818",
      router: "0x13de29b8801fcaba9d476c68869a4286cf3203b3",
      ecosystemVault: "0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d",
      ecosystemVaultBlock: 6038202n,
      batcherV4: "0xabc13cb154e5c708600d54622bc37fb4ec14b16a",
      receive: "0xe2a8af9c67e63b7be92c3d1cc308496ba5c8ef9e",
      bids: "0x03344099637832bb26922dca9178675244271758",
      fundsGate: "0xdcd44b68626d5b9c6cff317e2f41992481997d91",
      receiptCheck: "0x3909ec2f2e4d1625b4c4348c561eae8cf5b5efb9",
      whype: "0x6521f9729d6c65e5e743de144f5546f334ea7d15",
    },
  },
  99801: {
    chainId: 99801,
    config: "0x716eb18ec96b21a134b8affe0daa6fa968bbb1a3",
    factory: "0x395db13360cf54d3dbc583a68ca956a407aef4d4",
    factoryBlock: 28280297n,
    poolManager: "0x51027076df8416e42ea8438b27a0c433d9662e68",
    v4Hook: "0x04295229378E13f8bddE3014089b2C6625806A80",
    whype: "0xe44b27113D4b947c0B1bDf4a93878D0e115f4bdD",
    relayerUrl: "https://cloak-testnet-keeper.onrender.com",
    // $CLOAK on testnet (Dec 3, deployments/elysium-testnet-token.json): TestCloak (faucet 100,000 a day), its HYPE / tCLOAK
    // pool (no hook), and Cloak's token contracts. tCLOAK's listing in the test vault executes after Dec 6, 12:05 UTC.
    cloak: {
      token: "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d",
      decimals: 18,
      launchSupply: 1_000_000_000n,
      pool: { fee: 3000, tickSpacing: 60, hooks: "0x0000000000000000000000000000000000000000", id: "0x49a0c51aedc7f16627cd5974afeee4b4f99c85cb5a28b1df3ee8aa5ca9bdb837" },
      launchpad: "test",
      holderRewards: false,
    },
    token: {
      governor: "0x31ffd5cce54aaa6d4c2d2c17cd2214d9e3851478",
      governorBlock: 33663195n,
      buyback: "0x3af8fd3dd678671990e80bbfc57d9eacdbfa522f",
      burner: "0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f",
    },
    // v2's own NFT drop contracts (Nov 12, deployments/elysium-testnet-drops.json): sealed drops, WL spot sales and
    // escrow drops on v2's config. Nothing is shared with Cloak v1.
    dropFactory: "0x7981e75475ede391153adcbee7ff876923afefe5",
    dropFactoryBlock: 28037996n,
    spotBook: "0x8da43271d9fd55c6bebc03372f17dc0d021175f7",
    escrowDropFactory: "0xac4cc1fe9dd62a9a8101fa763a11f3a4530a3ec3",
    // premium drops (deployments/elysium-testnet-premium.json): holders of 1M tCLOAK bid 15% higher, proven privately
    premiumDropFactory: "0x9a66137517c1951da295c97c85cc61eb72262539",
    // premium auctions of existing NFTs (D-19, deployments/elysium-testnet-premium-escrow.json, Dec 4)
    premiumEscrowDropFactory: "0x0d0fb64120ac78ec281b2a42b96e14ede628bc10",
    // Cloak OTC (Dec 9, deployments/elysium-testnet-otc.json): token sales, deal links, wanted posts
    otc: { tokenList: "0x7467e6d26f0c7d57d26333c9c46b3578f0531d47", saleFactory: "0x1114de90c0f98b5dbd6d8bc882c875a1f88db574", dealLink: "0x0be7998d3201b0717182847b14a57c5227318e33", wantedPost: "0x58c6c746b413ac41fd8eefbf648772cac3934f16", block: 35288973n },
    // in Gloam's vault: Elysium testnet USDC (bridged from Circle's USDC on HyperEVM) and a test KNTQ (KNTQ has no
    // contract on testnet; anyone can mint this one). Neither has a HYPE pool on testnet, so both are held, sent and
    // withdrawn privately but not traded.
    assets: [
      { symbol: "USDC", token: "0x7D29d8047B905000459c0E80c34a26CeedcB47b2", decimals: 6 },
      { symbol: "KNTQ", token: "0x2bd92af06c47a8ad26101a7e2084aff66b5f2c1f", decimals: 18 },
    ],
    gloam: {
      gloamVault: "0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678",
      memoBoard: "0x7612118bDE6e371a79A909dF6abCD981e5320cbC",
      block: 28358841n,
      launchVault: "0x0b7b1b12fb05fa433ec157d0d097f20fe1270f56",
      launchVaultBlock: 28359290n,
      launchSwapV4: "0x3a100249a9cd1757fedf7740ffa583cb0300c218",
      // Cloak's test vault takes HYPE, so HYPE is held there and buys and sells go through the router, as on mainnet
      router: "0x79da9a53d719e420b13d260e13061d85b6edc867",
      ecosystemVault: "0x5235f1e5a1c3f284f67ba6361846b71e9f3ea336",
      ecosystemVaultBlock: 28359290n,
      batcherV4: "0x5f96d587364b90da6ef03704c19f688f43759baf",
      receive: "0x11ef5ff51002f7dc1adb7d60b8c569d61486c9f6",
      bids: "0xf356b11b723a2a497b4ffaf83ba2548dbc92bcfb",
      fundsGate: "0xe2e5c9531348197e7913a0464961c7fdd2a23deb",
      v5: {
        router: "0x2b6603ebcc685997b08e4d7d23206bae53172ed1",
        routerBlock: 34486332n,
        settings: "0xaaf2a38221cdc60679718561a0f891672530cb96",
        tradeFee: "0xb9c2b863c4fbf2fb3badffce78b7cf73b33f04af",
        launchVault2: "0xde0ee791f0c9c89111bceedb54f1e767508709c2",
        launchVault2Block: 33869579n,
        ecosystemVault2: "0x65c8c9b2b4a1fc47ffc41910a97dea646efa1cc0",
        ecosystemVault2Block: 33869609n,
        premiumLaunchFactory: "0x4a862d6498d915231ab5b9e53731ca447df86f98",
        premiumLaunchFactoryBlock: 33869530n,
        premiumHook: "0x93EF85014e65C5F06E890d707F403C644251aA80",
        // deployments/elysium-testnet-premium-bids.json (Dec 4)
        premiumBids: "0x629ef526b0844c541940161d333ea1d85aa41156",
      },
      receiptCheck: "0xa25ad83921e85d4a6490fb1fc82eeffcaa1162d4",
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
