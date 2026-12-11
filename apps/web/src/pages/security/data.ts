/**
 * Every contract Cloak uses, for /security. Generated from deployments/*.json, vendor/gloam's Elysium record and the
 * compiled ABIs (state-changing functions only). Keep in step with deployments/ and SECURITY.md.
 */
export type Status = "audited" | "pending" | "outside" | "testing" | "legacy";
export interface Contract {
  group: "gloam" | "circuits" | "private" | "launches" | "drops" | "token" | "outside" | "testnet";
  name: string;
  /** Mainnet address, or empty when one is made per launch or drop (see `per`), or null for a circuit. */
  address: string | null;
  what: string;
  status: Status;
  control: string;
  /** State-changing functions, from the compiled ABI. */
  fns: string[];
  by?: string | null;
  note?: string | null;
  per?: string | null;
  /** For a legacy contract: what replaced it (shown under the badge). */
  replacedBy?: string | null;
}
export const CONTRACTS: Contract[] = [
 {
  "group": "gloam",
  "name": "Gloam's vault (ShieldPoolPayments)",
  "address": "0x89d3042390204f57b8b4F8949D3c2203E4002164",
  "what": "Holds every private balance in HYPE, USDC and the assets Gloam lists. A note leaves only with its owner's zero knowledge proof.",
  "status": "audited",
  "control": "Gloam's VaultOwnerGuard. New assets and higher caps wait a public 3 days. Lowering a cap is instant. Nobody can move a user's funds.",
  "fns": [
   "acceptOwnership",
   "cancelChange",
   "collectFees",
   "endSetup",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "queueChange",
   "setDepositLimit",
   "setShieldVerifier",
   "setVerifier",
   "setWithdrawFee",
   "shield",
   "shieldBound",
   "sweepStrayNative",
   "transfer",
   "transferOwnership",
   "turnOnDepositLimits",
   "unshield"
  ],
  "by": "Gloam",
  "note": "Kann Audits reviewed the vault's code (Nov 1, 2026). Elysium's vault went live after the review, built from the same reviewed files.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "Gloam's vault owner (VaultOwnerGuard)",
  "address": "0x268D7CAd645282D1e77461b5B2dd997bd54eFAf5",
  "what": "Owns Gloam's vault. It can only queue deposit limits and the cash out fee through the 3 day timelock. It can never swap a proof checker or hand the vault to someone else.",
  "status": "pending",
  "control": "Gloam's controller wallet.",
  "fns": [
   "acceptController",
   "acceptVaultOwnership",
   "cancelChange",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "queueChange",
   "sweepStrayNative",
   "transferController"
  ],
  "by": "Gloam",
  "note": "Internal review by Gloam (Nov 7, 2026). An outside review is being sourced by Gloam.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "Proof checker (DualProofVerifier)",
  "address": "0x29053A713E3a7D37053374446869a6f55858FcEf",
  "what": "Checks the proofs for private sends and withdrawals, then hands each to the right key set.",
  "status": "audited",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "In the Kann Audits scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "ShieldIVerifier",
  "address": "0xAEB8cb99B3BB43eB230F9fEB7293fB5E39080016",
  "what": "Checks deposit proofs (shieldBound), so a deposit's note matches its amount and asset.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "Generated verifiers were outside the Kann scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "ShieldVerifierFinal",
  "address": "0x2B28b693EA3A880085fe582E55B7f0EEC86d3EDB",
  "what": "Generated from the shield circuit's final ceremony keys.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "Generated verifiers were outside the Kann scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "UnshieldVerifierFinal",
  "address": "0xD9f1c6e9fe4ffb1d4000f0eA921eE65F10bC725a",
  "what": "Generated from the unshield circuit's final ceremony keys.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "Generated verifiers were outside the Kann scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "UnshieldIVerifierFinal",
  "address": "0x13b1A2C8b822e1Bd031D53A03E106B3632d3E91C",
  "what": "Generated from the unshield circuit's final ceremony keys, the variant with the recipient bound.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "Generated verifiers were outside the Kann scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "TransferVerifierFinal",
  "address": "0xA0c65bcb9417e07DCd1b1F97F0761B73A73823f6",
  "what": "Generated from the transfer circuit's final ceremony keys.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "Generated verifiers were outside the Kann scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "TransferIVerifierFinal",
  "address": "0x0c350Dd2D7988E3c837431954Ea8994C3C877e07",
  "what": "Generated from the transfer circuit's final ceremony keys, second variant.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": "Generated verifiers were outside the Kann scope.",
  "per": null
 },
 {
  "group": "gloam",
  "name": "Poseidon hash (PoseidonT3)",
  "address": "0x62c435CE6886fa91e3b0e91500c6dC9219723457",
  "what": "The hash the vault's note tree is built with.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": "Gloam",
  "note": null,
  "per": null
 },
 {
  "group": "gloam",
  "name": "Memo board (GloamPayMemo)",
  "address": "0xb99db19cdeaf3779013a75f2cb7a13d0eecd075a",
  "what": "Carries the encrypted note a recipient needs to find a private payment. Holds no money.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "postMemo"
  ],
  "by": "Gloam",
  "note": null,
  "per": null
 },
 {
  "group": "circuits",
  "name": "shield",
  "address": null,
  "what": "Proves a new note matches the amount and asset deposited.",
  "status": "pending",
  "control": "Fixed. Mainnet uses the final keys of a 13 person trusted setup ceremony.",
  "fns": [],
  "by": "Gloam",
  "note": "Independent review of the circuits by Gloam (latest Oct 11, 2026) found no way to steal, inflate, double spend or redirect funds. Not audited.",
  "per": null
 },
 {
  "group": "circuits",
  "name": "transfer",
  "address": null,
  "what": "Spends one note into two new ones, for private sends, without showing which note.",
  "status": "pending",
  "control": "Fixed. Mainnet uses the final keys of a 13 person trusted setup ceremony.",
  "fns": [],
  "by": "Gloam",
  "note": "Independent review of the circuits by Gloam (latest Oct 11, 2026) found no way to steal, inflate, double spend or redirect funds. Not audited.",
  "per": null
 },
 {
  "group": "circuits",
  "name": "unshield",
  "address": null,
  "what": "Spends a note to a public address, binding the asset, the amount and the recipient.",
  "status": "pending",
  "control": "Fixed. Mainnet uses the final keys of a 13 person trusted setup ceremony.",
  "fns": [],
  "by": "Gloam",
  "note": "Independent review of the circuits by Gloam (latest Oct 11, 2026) found no way to steal, inflate, double spend or redirect funds. Not audited.",
  "per": null
 },
 {
  "group": "circuits",
  "name": "solvency (proof of funds)",
  "address": null,
  "what": "Proves a private balance holds at least a threshold, for gates and premium bids.",
  "status": "pending",
  "control": "Fixed. Mainnet uses the final keys of a 13 person trusted setup ceremony.",
  "fns": [],
  "by": "Gloam",
  "note": "Independent review of the circuits by Gloam (latest Oct 11, 2026) found no way to steal, inflate, double spend or redirect funds. Not audited.",
  "per": null
 },
 {
  "group": "circuits",
  "name": "receipt (proof of payment)",
  "address": null,
  "what": "Proves a private payment was made, for receipts and card deposits.",
  "status": "pending",
  "control": "Fixed. Mainnet uses the final keys of a 13 person trusted setup ceremony.",
  "fns": [],
  "by": "Gloam",
  "note": "Independent review of the circuits by Gloam (latest Oct 11, 2026) found no way to steal, inflate, double spend or redirect funds. Not audited.",
  "per": null
 },
 {
  "group": "private",
  "name": "CloakLaunchVault",
  "address": "0x849097aa6081aa9977ceaf30b6d1cd8467b01726",
  "what": "Private balances for tokens launched on Cloak. Gloam's vault code with one addition, which admits a launch's token once its sale settles.",
  "status": "pending",
  "control": "Cloak's copy of Gloam's VaultOwnerGuard, controlled by the owner wallet. The launch pauser can only stop new admissions.",
  "fns": [
   "acceptOwnership",
   "admitLaunch",
   "blockLaunch",
   "cancelChange",
   "collectFees",
   "endSetup",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "pauseAdmissions",
   "queueChange",
   "setDepositLimit",
   "setShieldVerifier",
   "setVerifier",
   "setWithdrawFee",
   "shield",
   "shieldBound",
   "sweepStrayNative",
   "transfer",
   "transferOwnership",
   "turnOnDepositLimits",
   "unshield"
  ],
  "by": null,
  "note": "Built on Gloam's audited vault code. Cloak's addition is not audited.",
  "per": null
 },
 {
  "group": "private",
  "name": "Launch vault owner (VaultOwnerGuard)",
  "address": "0x025b3a8e880b1413feba153800239764b3087a51",
  "what": "Owns the launch vault, with the same limits as Gloam's guard.",
  "status": "pending",
  "control": "The owner wallet.",
  "fns": [
   "acceptController",
   "acceptVaultOwnership",
   "cancelChange",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "queueChange",
   "sweepStrayNative",
   "transferController"
  ],
  "by": "Gloam's code",
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakEcosystemVault",
  "address": "0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d",
  "what": "Private balances for other projects' tokens Cloak lists, under fixed listing rules.",
  "status": "pending",
  "control": "Its own VaultOwnerGuard, controlled by the owner wallet. Listing rules change only through the 3 day timelock.",
  "fns": [
   "acceptOwnership",
   "approveLaunchpad",
   "cancelChange",
   "collectFees",
   "endSetup",
   "executeChange",
   "list",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "pauseAdmissions",
   "queueChange",
   "removeLaunchpad",
   "setDepositLimit",
   "setMarketRules",
   "setShieldVerifier",
   "setVerifier",
   "setWithdrawFee",
   "shield",
   "shieldBound",
   "sweepStrayNative",
   "transfer",
   "transferOwnership",
   "turnOnDepositLimits",
   "unshield"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "Ecosystem vault owner (VaultOwnerGuard)",
  "address": "0xcea11c29b77734ee712996ad6fd6481cd548fa41",
  "what": "Owns the ecosystem vault, with the same limits as Gloam's guard.",
  "status": "pending",
  "control": "The owner wallet.",
  "fns": [
   "acceptController",
   "acceptVaultOwnership",
   "cancelChange",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "queueChange",
   "sweepStrayNative",
   "transferController"
  ],
  "by": "Gloam's code",
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakRouterV4",
  "address": "0x13de29b8801fcaba9d476c68869a4286cf3203b3",
  "what": "Private swaps between the three vaults through Uniswap v4 pools. Each swap runs in a one time escrow bound by the user's proof.",
  "status": "pending",
  "control": "Nobody. Every swap has an exit after a timeout.",
  "fns": [
   "claim",
   "exit",
   "rescue",
   "swap",
   "uniswapV3SwapCallback",
   "unlockCallback"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakLaunchSwapV4",
  "address": "0xa0aed21d694809ade5b001d413c826ca63247818",
  "what": "Private swaps through a launch's own v4 pool.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "claim",
   "exit",
   "rescue",
   "swap",
   "unlockCallback"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakTradeFee",
  "address": "0xb6aaad4f8ff44a17ccbdde955af6f79e3a5d5094",
  "what": "Holds the trade fee on private sales out of Cloak's vaults (0.25%) and where it goes.",
  "status": "pending",
  "control": "The owner wallet. Raising the fee waits a public 3 days. Lowering it is instant.",
  "fns": [
   "acceptOwnership",
   "applyQueued",
   "cancel",
   "lower",
   "queue",
   "transferOwnership"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakGloamBatcherV4",
  "address": "0xabc13cb154e5c708600d54622bc37fb4ec14b16a",
  "what": "Batch auctions. Private orders collected over a round and crossed at one price.",
  "status": "pending",
  "control": "Nobody. Rounds that can't settle are refunded.",
  "fns": [
   "cancel",
   "checkpoint",
   "claim",
   "claimMany",
   "exit",
   "exitAfterTimeout",
   "place",
   "register",
   "settle"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakGloamBids",
  "address": "0x03344099637832bb26922dca9178675244271758",
  "what": "Sealed bids on launches and drops paid from a private balance.",
  "status": "pending",
  "control": "Nobody. The bidder's own key signs every change.",
  "fns": [
   "exit",
   "exitAfterTimeout",
   "finish",
   "ownerCall",
   "place"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakGloamReceive",
  "address": "0xe2a8af9c67e63b7be92c3d1cc308496ba5c8ef9e",
  "what": "Receive addresses. Money sent to one is moved into a private note only its owner knows.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "shield",
   "sweep"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakFundsGate",
  "address": "0xdcd44b68626d5b9c6cff317e2f41992481997d91",
  "what": "Gates that admit a wallet by private proof of funds, for allocations and premium bids.",
  "status": "pending",
  "control": "Nobody. Each gate's rules are fixed when it opens.",
  "fns": [
   "confirm",
   "createGate",
   "enter"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakReceiptCheck",
  "address": "0x3909ec2f2e4d1625b4c4348c561eae8cf5b5efb9",
  "what": "Checks private payment receipts on chain.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "Funds proof checker (GloamFundsVerifierFinal)",
  "address": "0x28ee0b482ebeaddd6646c28f8a61328821bd3881",
  "what": "Checks proofs of funds. Generated from Gloam's funds circuit and its final keys, deployed by Cloak.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "Receipt proof checker (GloamReceiptVerifierFinal)",
  "address": "0x284d356954c27de05bf08b18a75e74db9eab3d71",
  "what": "Checks payment receipts. Generated from Gloam's receipt circuit and its final keys, deployed by Cloak.",
  "status": "pending",
  "control": "Nobody. Fixed at deploy.",
  "fns": [],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "private",
  "name": "CloakWHYPE",
  "address": "0x6521f9729d6c65e5e743de144f5546f334ea7d15",
  "what": "Wrapped HYPE for the routers, a port of WETH9.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "approve",
   "deposit",
   "transfer",
   "transferFrom",
   "withdraw"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "launches",
  "name": "CloakConfig",
  "address": "0xbf9d133d2be0572c9ab94adcdb2d00ac8f0e3080",
  "what": "The launch rules. The launch fee (1.5%, hard cap 3%), bid caps and launch floors.",
  "status": "pending",
  "control": "The owner wallet. Loosening a rule waits a public 3 days. Tightening is instant.",
  "fns": [
   "acceptOwnership",
   "addLaunchFactory",
   "approveAsset",
   "cancelChange",
   "endSetup",
   "executeChange",
   "lowerAuctionLimit",
   "lowerDefaultLimit",
   "lowerFees",
   "lowerLimit",
   "queueChange",
   "raiseLaunchFloors",
   "register",
   "removeLaunchFactory",
   "setAuctionLimit",
   "setCapExempt",
   "setDefaultLimit",
   "setFees",
   "setLaunchFloors",
   "setLimit",
   "setVerifier",
   "transferOwnership",
   "turnOnDepositLimits"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "launches",
  "name": "CloakFactory",
  "address": "0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12",
  "what": "Creates sealed bid launches. Each launch gets its own auction and token.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "createLaunch"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "launches",
  "name": "CloakAuction",
  "address": "",
  "what": "The sealed bid auction of one launch. Bids open at a drand round, everyone pays one clearing price, and the pool opens with the raise.",
  "status": "pending",
  "control": "Nobody. Winnings, refunds and the raise wait until their owner takes them.",
  "fns": [
   "claim",
   "claimBatch",
   "claimPrivate",
   "collectFees",
   "commit",
   "init",
   "releaseLP",
   "reveal",
   "revealBatch",
   "settle",
   "sweepDust",
   "withdrawProceeds",
   "withdrawRefund"
  ],
  "by": null,
  "note": null,
  "per": "One per launch, made by CloakFactory."
 },
 {
  "group": "launches",
  "name": "CloakToken",
  "address": "",
  "what": "The token of one launch. A plain ERC20 with a fixed supply.",
  "status": "pending",
  "control": "Nobody. No owner, no mint.",
  "fns": [
   "approve",
   "transfer",
   "transferFrom"
  ],
  "by": null,
  "note": null,
  "per": "One per launch, made by CloakFactory."
 },
 {
  "group": "launches",
  "name": "CloakV4Hook",
  "address": "0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80",
  "what": "Seeds each launch's Uniswap v4 pool, keeps the liquidity locked and pays creator fees.",
  "status": "pending",
  "control": "Nobody. Its one time admin is spent.",
  "fns": [
   "beforeSwap",
   "claimHeldFees",
   "collectFees",
   "seed",
   "setFactory",
   "unlockCallback"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "launches",
  "name": "CloakVestingDeployer",
  "address": "0x65083F6834a4B65a6B8d1451F4A0D35136BDEA69",
  "what": "Creates vesting contracts for a creator's tokens.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "deploy",
   "deployToken",
   "useDoor"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "launches",
  "name": "CloakVesting",
  "address": "",
  "what": "Releases a creator's tokens on a fixed schedule.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "release"
  ],
  "by": null,
  "note": null,
  "per": "One per vesting schedule."
 },
 {
  "group": "drops",
  "name": "CloakDropFactory",
  "address": "0x6b10a7c9873a99d69a68456bfc34b204b85c0ca3",
  "what": "Creates sealed NFT drops.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "createDrop"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "drops",
  "name": "CloakDrop",
  "address": "",
  "what": "One sealed NFT drop. Bids open at a drand round and ties are drawn.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "approve",
   "claim",
   "claimBatch",
   "claimTo",
   "collectFees",
   "commit",
   "gtdMint",
   "mintUnsold",
   "numberTies",
   "reveal",
   "revealBatch",
   "safeTransferFrom",
   "setApprovalForAll",
   "settle",
   "transferFrom",
   "withdrawProceeds",
   "withdrawRefund"
  ],
  "by": null,
  "note": null,
  "per": "One per drop."
 },
 {
  "group": "drops",
  "name": "CloakEscrowDropFactory",
  "address": "0xa995207204e79459caed54f26580ed3676b0d7d9",
  "what": "Creates sealed auctions of NFTs that already exist.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "createDrop"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "drops",
  "name": "CloakEscrowDrop",
  "address": "",
  "what": "One sealed auction of existing NFTs held in escrow.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "activate",
   "claim",
   "claimBatch",
   "claimTo",
   "collectFees",
   "commit",
   "mintUnsold",
   "numberTies",
   "recoverUndelivered",
   "reveal",
   "revealBatch",
   "settle",
   "withdrawProceeds",
   "withdrawRefund"
  ],
  "by": null,
  "note": null,
  "per": "One per auction."
 },
 {
  "group": "drops",
  "name": "CloakSpotBook",
  "address": "0x6c3e17b589c5514b8db61d6533231612f5b012d7",
  "what": "Whitelist spot sales on drops. Winners name the wallets to whitelist.",
  "status": "pending",
  "control": "Nobody.",
  "fns": [
   "open",
   "setWallets"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "token",
  "name": "CloakBurner",
  "address": "0x93a79e56efe7e185653c22b6e5966bd2778d48f9",
  "what": "Burns every $CLOAK it receives with the token's own burn. Anyone can trigger it.",
  "status": "pending",
  "control": "Nobody. No owner, no settings.",
  "fns": [
   "burn"
  ],
  "by": null,
  "note": "Tested on testnet and on a mainnet fork before deploy.",
  "per": null
 },
 {
  "group": "token",
  "name": "$CLOAK",
  "address": "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877",
  "what": "Cloak's token, launched on Montra.",
  "status": "outside",
  "control": "Montra's token code.",
  "fns": [],
  "by": "Montra",
  "note": null,
  "per": null
 },
 {
  "group": "outside",
  "name": "Uniswap v4 PoolManager",
  "address": "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1",
  "what": "Every pool Cloak trades through.",
  "status": "audited",
  "control": "Uniswap.",
  "fns": [],
  "by": "Uniswap",
  "note": "Uniswap v4 was audited by several firms before launch. Their reports are in Uniswap's v4 repository.",
  "per": null
 },
 {
  "group": "outside",
  "name": "Montra hook",
  "address": "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC",
  "what": "The hook on $CLOAK's pool, with Montra's dynamic fee.",
  "status": "outside",
  "control": "Montra.",
  "fns": [],
  "by": "Montra",
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakGovernor",
  "address": "0xde689841e8f3b17e4a3d08ae8f944a6b1f5ce663",
  "what": "Private conviction voting with $CLOAK held privately. Anyone can seed a proposal's decision deposit.",
  "status": "testing",
  "control": "A guardian can cancel or kill a proposal with a public reason, and lower the cap on what it holds. Settings change after 3 days.",
  "fns": [
   "propose",
   "placeDecisionDeposit",
   "burnForfeited",
   "vote",
   "revote",
   "removeVote",
   "finish",
   "expire",
   "advance",
   "release",
   "exit",
   "exitAfterTimeout",
   "cancel",
   "kill",
   "queueParams",
   "applyParams",
   "lowerMaxLocked",
   "forwardHolderRewards",
   "offerGuardian",
   "acceptGuardian"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakBuyback",
  "address": "0x3af8fd3dd678671990e80bbfc57d9eacdbfa522f",
  "what": "Takes all revenue. 40% to the treasury, 60% buys $CLOAK, 75% of which is burned.",
  "status": "testing",
  "control": "No owner. The treasury names the keeper. The splits are fixed.",
  "fns": [
   "split",
   "sweep",
   "observe",
   "buy",
   "sellToken",
   "setKeeper",
   "unlockCallback"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakBurner (testnet)",
  "address": "0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f",
  "what": "The testnet burner.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [
   "burn"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "Test $CLOAK",
  "address": "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d",
  "what": "The test token, with a faucet.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakPremiumConfig",
  "address": "0x6ff2fd609eb06e85ecd024f891df8f12e30371ca",
  "what": "The holder boost (15%) and threshold (1,000,000 $CLOAK). More for holders waits 3 days.",
  "status": "testing",
  "control": "The owner wallet.",
  "fns": [
   "queue",
   "applyQueued",
   "cancelQueued",
   "tighten",
   "offerOwner",
   "acceptOwner"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakPremiumDropFactory",
  "address": "0x9a66137517c1951da295c97c85cc61eb72262539",
  "what": "NFT drops with the holder boost.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [
   "createDrop"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "Cloak's test vault",
  "address": "0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678",
  "what": "Cloak's own copy of Gloam's open source vault, for testnet.",
  "status": "testing",
  "control": "Cloak's test guard.",
  "fns": [],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakConfig (premium launches)",
  "address": "0xe344b57d179402d6cca0ba4c911d0a4fec3f139e",
  "what": "The launch rules for premium launches, copied from v2's.",
  "status": "testing",
  "control": "The owner wallet. Loosening a rule waits a public 3 days. Tightening is instant.",
  "fns": [
   "acceptOwnership",
   "addLaunchFactory",
   "approveAsset",
   "cancelChange",
   "endSetup",
   "executeChange",
   "lowerAuctionLimit",
   "lowerDefaultLimit",
   "lowerFees",
   "lowerLimit",
   "queueChange",
   "raiseLaunchFloors",
   "register",
   "removeLaunchFactory",
   "setAuctionLimit",
   "setCapExempt",
   "setDefaultLimit",
   "setFees",
   "setLaunchFloors",
   "setLimit",
   "setVerifier",
   "transferOwnership",
   "turnOnDepositLimits"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakPremiumFactory",
  "address": "0x4a862d6498d915231ab5b9e53731ca447df86f98",
  "what": "Token launches where $CLOAK holders' bids get the holder boost.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [
   "createLaunch"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakV4Hook (premium launches)",
  "address": "0x93EF85014e65C5F06E890d707F403C644251aA80",
  "what": "Seeds and looks after each premium launch's Uniswap v4 pool.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [
   "beforeSwap",
   "claimHeldFees",
   "collectFees",
   "seed",
   "setFactory",
   "unlockCallback"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakLaunchVault2",
  "address": "0xde0ee791f0c9c89111bceedb54f1e767508709c2",
  "what": "The launch vault for v2 and premium launches. A factory is added only through a 3 day timelock.",
  "status": "testing",
  "control": "Its own VaultOwnerGuard, controlled by the owner wallet. Removing a factory or lowering caps is instant.",
  "fns": [
   "acceptAdmin",
   "acceptOwnership",
   "admitLaunch",
   "applySetting",
   "blockLaunch",
   "cancelChange",
   "cancelSetting",
   "collectFees",
   "endSetup",
   "executeChange",
   "lowerDepositLimit",
   "lowerLaunchCaps",
   "lowerWithdrawFee",
   "pauseAdmissions",
   "queueChange",
   "queueSetting",
   "removeFactory",
   "setDepositLimit",
   "setShieldVerifier",
   "setVerifier",
   "setWithdrawFee",
   "shield",
   "shieldBound",
   "sweepStrayNative",
   "transfer",
   "transferAdmin",
   "transferOwnership",
   "turnOnDepositLimits",
   "unshield"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "Launch vault 2 owner (VaultOwnerGuard)",
  "address": "0x5b4fdf0d92889c9e66698a0bbb0f128a66ea8f45",
  "what": "Owns launch vault 2. Forwards only deposit limit and fee changes.",
  "status": "testing",
  "control": "The owner wallet.",
  "fns": [
   "acceptController",
   "acceptVaultOwnership",
   "cancelChange",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "queueChange",
   "sweepStrayNative",
   "transferController"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakEcosystemVault2",
  "address": "0x65c8c9b2b4a1fc47ffc41910a97dea646efa1cc0",
  "what": "Outside tokens, listed the way Gloam lists them, after a public 3 days.",
  "status": "testing",
  "control": "Its own VaultOwnerGuard, controlled by the owner wallet.",
  "fns": [
   "acceptOwnership",
   "cancelChange",
   "collectFees",
   "endSetup",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "pauseListings",
   "queueChange",
   "setDepositLimit",
   "setShieldVerifier",
   "setVerifier",
   "setWithdrawFee",
   "shield",
   "shieldBound",
   "sweepStrayNative",
   "transfer",
   "transferOwnership",
   "turnOnDepositLimits",
   "unshield"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "Ecosystem vault 2 owner (VaultOwnerGuard)",
  "address": "0xf0503ea87ed8faa300f91a2a8872eed044782d40",
  "what": "Owns ecosystem vault 2. Forwards only deposit limit and fee changes.",
  "status": "testing",
  "control": "The owner wallet.",
  "fns": [
   "acceptController",
   "acceptVaultOwnership",
   "cancelChange",
   "executeChange",
   "lowerDepositLimit",
   "lowerWithdrawFee",
   "queueChange",
   "sweepStrayNative",
   "transferController"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakRouterSettings",
  "address": "0xaaf2a38221cdc60679718561a0f891672530cb96",
  "what": "Which hooks, V2 pairs and concentrated-liquidity factories router V5 may use, and its hop limit. Adding one waits a public 3 days.",
  "status": "testing",
  "control": "The owner wallet. Removing a hook or pair is instant.",
  "fns": [
   "acceptAdmin",
   "applySetting",
   "cancelSetting",
   "lowerMaxHops",
   "queueSetting",
   "removeCLFactory",
   "removeHook",
   "removeV2Factory",
   "transferAdmin"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakTradeFee (router V5)",
  "address": "0xb9c2b863c4fbf2fb3badffce78b7cf73b33f04af",
  "what": "The 0.25% trade fee on router V5, paid to CloakBuyback.",
  "status": "testing",
  "control": "The owner wallet. Raising the fee waits a public 3 days. Lowering it is instant.",
  "fns": [
   "acceptOwnership",
   "applyQueued",
   "cancel",
   "lower",
   "queue",
   "transferOwnership"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakRouterV5",
  "address": "0x2b6603ebcc685997b08e4d7d23206bae53172ed1",
  "what": "Private swaps across every Cloak vault and Gloam's, through Uniswap v4 pools, approved V2 pairs and approved concentrated-liquidity pools.",
  "status": "testing",
  "control": "Nobody. What it may route through is in CloakRouterSettings.",
  "fns": [
   "claim",
   "exit",
   "rescue",
   "swap",
   "unlockCallback"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakGloamBids (launch vault 2)",
  "address": "0x629ef526b0844c541940161d333ea1d85aa41156",
  "what": "Private bids on premium launches. A one-time account bids for you, and what it wins comes back to your private balance in launch vault 2.",
  "status": "testing",
  "control": "Nobody. Only the bid's own one-time key can move what it holds.",
  "fns": [
   "exit",
   "exitAfterTimeout",
   "finish",
   "ownerCall",
   "place"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakPremiumEscrowDropFactory",
  "address": "0x0d0fb64120ac78ec281b2a42b96e14ede628bc10",
  "what": "Auctions of NFTs that already exist, with the holder boost. The seller's tokens wait in escrow until the auction ends.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [
   "createDrop"
  ],
  "by": null,
  "note": null,
  "per": null
 },
 {
  "group": "testnet",
  "name": "CloakPremiumFactory (Ramses launches)",
  "address": "",
  "what": "Token launches with the holder boost whose pool opens on Ramses. The same launch code as the premium factory, built with CloakRamsesSeeder.",
  "status": "testing",
  "control": "Nobody.",
  "fns": [
   "createLaunch"
  ],
  "by": null,
  "note": "Tested on a mainnet fork against Ramses' own contracts. Ramses has no testnet yet.",
  "per": "Not deployed yet"
 },
 {
  "group": "testnet",
  "name": "CloakRamsesSeeder",
  "address": "",
  "what": "Opens a settled launch's 2% Ramses pool at the clearing price, keeps its liquidity forever and pays its fees 80% to the creator and 20% to Cloak. A pool someone made early is moved to the clearing price first, at their cost. If Ramses refuses, the launch still settles and nothing is stuck.",
  "status": "testing",
  "control": "Nobody at Cloak. Ramses' admin can change the pool's fee or put a gauge on it, which sends its fees to Ramses voters and gives the position Ramses rewards instead.",
  "fns": [
   "claimHeldFees",
   "collectFees",
   "collectRewards",
   "open",
   "seed",
   "setFactory",
   "uniswapV3SwapCallback"
  ],
  "by": null,
  "note": "Tested on a mainnet fork against Ramses' own contracts. Ramses has no testnet yet.",
  "per": "Not deployed yet"
 }
];
