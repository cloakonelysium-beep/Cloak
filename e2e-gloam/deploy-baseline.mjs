// Cloak's post-quantum baseline on Elysium testnet (docs/POSTQUANTUM-MIGRATION.md sections 1, 3 and 9): every Cloak
// contract new, under its baseline name, on Cloak's copy of Gloam's post-quantum vault (deployments/elysium-testnet-pq.json).
// Testnet starts anew (Bob, Dec 11): only the two HYPE vaults stay, as legacy, and move into the post-quantum vault
// through the move router that came with it. Kept: the tCLOAK token and its burner (as on mainnet), Uniswap's
// PoolManager, WHYPE, the memo board.
//
// In order, each step read back:
//   1. inputs: every address it builds on has code;
//   2. proof checks for holder gates and receipts: Gloam's Groth16 verifiers on the final keys (section 4: checked by
//      Cloak's contracts, never by a vault, as Gloam keeps its own shareable proofs);
//   3. CloakFundsGate, made for the launch vault's address before the vault exists (the gate, the premium settings,
//      the factory and the launch vault each need the next one's address; the deploy wallet's nonce gives the vault's,
//      and the run stops if the vault lands anywhere else);
//   4. premium launches: CloakPremiumConfig (15% for 1M tCLOAK), CloakConfig, CloakV4Hook, CloakFactory (premium);
//   5. CloakLaunchVault (that factory) and CloakEcosystemVault, both on the post-quantum vault's proof checks, each under
//      a VaultOwnerGuard; CloakReceiptCheck;
//   6. premium drops: CloakDropFactory and CloakEscrowDropFactory (premium);
//   7. $CLOAK: CloakBuyback (tCLOAK's pool) and CloakGovernor (lockers earn the HYPE, D-17) on the post-quantum vault;
//   8. the router: CloakRouterSettings, CloakTradeFee (0.5%) and CloakBuyFee (0.25%), to the buyback, CloakRoutePools, CloakRouter, CloakQuoter;
//   9. escrows: CloakBatcher, CloakReceive, CloakBids;
//  10. record: deployments/elysium-testnet.json under the baseline names.
//
//   node e2e-gloam/deploy-baseline.mjs --rehearse     # a fork of testnet, as the testnet main wallet, writes nothing
//   FORK_RPC=... REHEARSAL_OUT=<file> ... --rehearse  # into a fork that stays up, with its record in <file>, for flow tests
//   node e2e-gloam/deploy-baseline.mjs --plan         # what it will deploy, with every argument, sends nothing
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK="$TESTNET_KEEPER_PK" node e2e-gloam/deploy-baseline.mjs    # testnet
//
// Build first: forge build in contracts, contracts-v4 and contracts-gloam. The testnet main wallet is the deployer,
// the owner, the guardian and the treasury, as everywhere on testnet. The buyback's keeper is the testnet relay's wallet
// (BUYBACK_KEEPER), which runs its weekly round.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, getContractAddress, http, parseAbi, parseEther, zeroAddress } from "viem";
import { deployV2Factory } from "./v2factory.mjs";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, gloamArtifact, linkLibrary, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const BUYBACK_KEEPER = "0x04B675C9994e5936Bff2571b8739D41224fCB474"; // the testnet relay (Render), which can run the round
const REHEARSE = process.argv.includes("--rehearse");
const PLAN = process.argv.includes("--plan");
const CHAIN_ID = 99801;
const OUT = join(REPO, "deployments/elysium-testnet.json");
const rd = (f) => JSON.parse(readFileSync(join(REPO, "deployments", f), "utf8"));
const PQ = rd("elysium-testnet-pq.json");
const G = rd("elysium-testnet-gloam.json");
const V2 = rd("elysium-testnet-v2-factory.json");
const T = rd("elysium-testnet-token.json");
const TI = rd("elysium-testnet-token.input.json");
const DROPS_URI = rd("elysium-testnet-drops.input.json").defaultBaseURI;
const OWNER = PQ.controller; // the testnet main wallet
const ONE = 10n ** 18n;
// Testnet's vault fee, as the post-quantum vault's. MAINNET MUST BE 0 for Cloak's vaults (docs/RULES.md).
const WITHDRAW_FEE_BPS = 50;
const LAUNCH_CAPS = { per: parseEther("1000000000"), total: parseEther("100000000000") };
const PREMIUM = { boostBps: 1500, threshold: 1_000_000n * ONE };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const contractsArt = (file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};

const inputs = {
  "post-quantum vault": PQ.pqVault,
  "its proof check (unshield and transfer)": PQ.dualProofVerifier,
  "its shield check": PQ.pqInputChecks.shield,
  "its move router (the test vault's HYPE moves through it)": PQ.pqRouter,
  Poseidon2: PQ.poseidon2,
  GloamProofStage: PQ.proofStage,
  "tCLOAK": T.cloak,
  "tCLOAK's burner": T.burner,
  PoolManager: G.poolManager,
  WHYPE: G.whype,
  "the memo board": G.memoBoard,
  "v2's CloakConfig (launch rules copied from it)": V2.config,
};

const g = TI.governor;
const govParams = {
  submissionDeposit: BigInt(g.submissionDeposit), decisionDeposit: BigInt(g.decisionDeposit), decideTimeout: g.decideTimeout,
  votingPeriod: g.votingPeriod, confirmPeriod: g.confirmPeriod, enactDelay: g.enactDelay, lockPeriod: g.lockPeriod,
  maxDeciding: g.maxDeciding, minApprovalBps: g.minApprovalBps, minSupportBps: g.minSupportBps,
};

if (PLAN) {
  console.log(JSON.stringify({
    network: "Elysium testnet (99801)", owner: OWNER, inputs,
    holderProofs: "GloamFundsVerifierFinal, GloamReceiptVerifierFinal (Groth16, final keys), CloakFundsGate (post-quantum vault, launch vault), CloakReceiptCheck",
    premium: { ...PREMIUM, threshold: String(PREMIUM.threshold), token: T.cloak, launchRulesFrom: V2.config, hookFees: "0.3% base, 10% at listing over 5 min" },
    launchVault: { factories: "CloakFactory (premium) only", caps: { per: String(LAUNCH_CAPS.per), total: String(LAUNCH_CAPS.total), hardBounds: "10 times" }, verifier: PQ.dualProofVerifier, shieldVerifier: PQ.pqInputChecks.shield, withdrawFeeBps: WITHDRAW_FEE_BPS },
    ecosystemVault: { neighbours: { launchVault: "the new one", gloamVault: PQ.pqVault }, listing: "3-day timelock", withdrawFeeBps: WITHDRAW_FEE_BPS },
    drops: { baseURI: DROPS_URI, factories: "CloakDropFactory and CloakEscrowDropFactory (premium)" },
    buyback: { ...TI.buyback, pool: TI.pool, burner: T.burner, sellHookA: "the premium hook" },
    governor: { vault: PQ.pqVault, ...g },
    router: { vaults: { launchVault: "new", ecosystemVault: "new", gloamVault: PQ.pqVault, launchVault2: zeroAddress, ecosystemVault2: zeroAddress }, tradeFeeBps: 50, buyFeeBps: 25, hooks: "the premium hook" },
    batcher: G.batcherV4Rounds,
    legacyKept: { "HYPE pool v1": "0x3ACB22829bb422446caaDd8546e65ab530A53031", "test vault (v2)": PQ.oldVault },
  }, null, 1));
  process.exit(0);
}

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  if (process.env.FORK_RPC) rpcUrl = process.env.FORK_RPC;
  else {
    anvil = await startAnvil({ port: 8611, forkUrl: rpcUrl, chainId: CHAIN_ID });
    rpcUrl = anvil.rpcUrl;
  }
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("1000000000").toString(16)]);
  const base = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN_ID);
  me = { pub: base.pub, wallet: createWalletClient({ chain: chainFor(rpcUrl, CHAIN_ID), account: OWNER, transport: http(rpcUrl) }), address: OWNER };
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK (the testnet main wallet, from the environment, never pasted)");
  const c = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN_ID);
  me = { pub: c.pub, wallet: c.wallet, address: c.account.address };
}
const { pub, wallet } = me;
const deployR = (label, a, args = []) => sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...a, args, account: wallet.account }));
const deploy = async (label, a, args = []) => (await deployR(label, a, args)).contractAddress;
const write = (address, abi, functionName, args = []) => sendAndLog(pub, functionName, wallet.writeContract({ address, abi, functionName, args, account: wallet.account }));
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const nonceNow = () => pub.getTransactionCount({ address: me.address, blockTag: "pending" });

try {
  if (!same(me.address, OWNER)) throw new Error(`the key is ${me.address}, the testnet main wallet is ${OWNER}`);
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error("not testnet");
  if (!REHEARSE && process.env.CLOAK_ALLOW_REDEPLOY !== "1") {
    try {
      const prev = JSON.parse(readFileSync(OUT, "utf8"));
      if (((await pub.getCode({ address: prev.CloakRouter })) ?? "0x") !== "0x") throw new Error(`the baseline is already on testnet (CloakRouter ${prev.CloakRouter}); CLOAK_ALLOW_REDEPLOY=1 to deploy another`);
    } catch (e) {
      if (!/ENOENT/.test(e.message)) throw e;
    }
  }

  // ── 1. inputs ────────────────────────────────────────────────────────────────────────────────────────────
  for (const [k, a] of Object.entries(inputs)) if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} has no code at ${a}`);
  const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function verifier() view returns (address)", "function shieldVerifier() view returns (address)"]);
  if (!same(await read(PQ.pqVault, LIMIT, "verifier"), PQ.dualProofVerifier) || !same(await read(PQ.pqVault, LIMIT, "shieldVerifier"), PQ.pqInputChecks.shield)) throw new Error("the post-quantum vault's proof checks are not the recorded ones");
  if ((await read(PQ.pqVault, LIMIT, "depositLimit", [T.cloak]))[1] === 0n) throw new Error("tCLOAK isn't listed in the post-quantum vault");
  const start = await pub.getBalance({ address: me.address });
  const block = await pub.getBlockNumber();
  console.log(`Cloak's post-quantum baseline on ${REHEARSE ? "a fork of " : ""}testnet, from ${me.address} (${formatEther(start)} HYPE), block ${block}`);

  // ── 2. holder and receipt proof checks (Groth16, final keys) ────────────────────────────────────────────
  const FV = ourArtifact("GloamFundsVerifierFinal.sol", "GloamFundsVerifierFinal");
  const RV = ourArtifact("GloamReceiptVerifierFinal.sol", "GloamReceiptVerifierFinal");
  const fundsVerifier = await deploy("GloamFundsVerifierFinal", FV);
  const receiptVerifier = await deploy("GloamReceiptVerifierFinal", RV);

  // ── 3. the funds gate, for the launch vault's address-to-be ─────────────────────────────────────────────
  // between the gate and the launch vault: the premium settings (1), then deployV2Factory: CloakConfig, setFees,
  // (turnOnDepositLimits and setAuctionLimit when v2's config has caps on), the hook's CREATE2, the vesting deployer,
  // the factory, setFactory, addLaunchFactory, endSetup (8 or 10), and setLaunchFloors (1). The owner is the deploy wallet: no ownership offer.
  const CFG = parseAbi(["function depositLimitsOn() view returns (bool)"]);
  const capsOn = await read(V2.config, CFG, "depositLimitsOn");
  const gateNonce = await nonceNow();
  // + the vesting deployer's setFactory (audit H-04) and registering the launch vault in the config (audit L-05)
  const between = 1 + 8 + 1 + 2 + (capsOn ? 2 : 0);
  const launchVaultAt = getContractAddress({ from: me.address, nonce: BigInt(gateNonce + 1 + between) });
  const GATE = ourArtifact("CloakFundsGate.sol", "CloakFundsGate");
  const fundsGate = await deploy("CloakFundsGate (post-quantum vault, launch vault to be)", GATE, [fundsVerifier, PQ.pqVault, launchVaultAt]);

  // ── 4. premium launches ─────────────────────────────────────────────────────────────────────────────────
  const PC = contractsArt("CloakPremiumConfig.sol", "CloakPremiumConfig");
  const premium = await deploy("CloakPremiumConfig (15%, 1M tCLOAK)", PC, [T.cloak, fundsGate, OWNER, PREMIUM.boostBps, PREMIUM.threshold]);
  const prem = await deployV2Factory({ pub, wallet, treasury: OWNER, copyFrom: V2.config, owner: OWNER, poolManager: G.poolManager, vaultVerifier: PQ.dualProofVerifier, premium, launchVault: launchVaultAt });

  // ── 5. the vaults, on the post-quantum vault's proof checks, each under its guard ───────────────────────
  const LV = ourArtifact("CloakLaunchVault.sol", "CloakLaunchVault");
  const EV = ourArtifact("CloakEcosystemVault.sol", "CloakEcosystemVault");
  const guardArt = gloamArtifact("VaultOwnerGuard.sol", "VaultOwnerGuard");
  if ((await nonceNow()) !== gateNonce + 1 + between) throw new Error(`the launch vault won't land at ${launchVaultAt}: ${(await nonceNow()) - gateNonce - 1} sends since the gate, ${between} expected`);
  const lvR = await deployR("CloakLaunchVault (premium factory)", LV, [PQ.poseidon2, PQ.dualProofVerifier, OWNER, OWNER, [prem.factory], LAUNCH_CAPS.per, LAUNCH_CAPS.total, LAUNCH_CAPS.per * 10n, LAUNCH_CAPS.total * 10n]);
  const launchVault = lvR.contractAddress;
  if (!same(launchVault, launchVaultAt)) throw new Error(`the launch vault is at ${launchVault}, the gate was made for ${launchVaultAt}`);
  async function wireAndGuard(v, abi, label) {
    await write(v, abi, "setShieldVerifier", [PQ.pqInputChecks.shield]);
    await write(v, abi, "setWithdrawFee", [WITHDRAW_FEE_BPS, OWNER]);
    await write(v, abi, "turnOnDepositLimits");
    await write(v, abi, "endSetup");
    const guard = await deploy(`VaultOwnerGuard (${label})`, guardArt, [v, OWNER]);
    await write(v, abi, "transferOwnership", [guard]);
    await write(guard, guardArt.abi, "acceptVaultOwnership");
    return guard;
  }
  const launchVaultGuard = await wireAndGuard(launchVault, LV.abi, "launch vault");
  const ecoR = await deployR("CloakEcosystemVault", EV, [PQ.poseidon2, PQ.dualProofVerifier, launchVault, zeroAddress, zeroAddress, PQ.pqVault, OWNER]);
  const ecosystemVault = ecoR.contractAddress;
  const ecosystemVaultGuard = await wireAndGuard(ecosystemVault, EV.abi, "ecosystem vault");
  const RC = ourArtifact("CloakReceiptCheck.sol", "CloakReceiptCheck");
  const receiptCheck = await deploy("CloakReceiptCheck", RC, [receiptVerifier, PQ.pqVault, launchVault]);

  // ── 6. premium drops ────────────────────────────────────────────────────────────────────────────────────
  const DF = contractsArt("CloakDropPremium.sol", "CloakPremiumDropFactory");
  const dropR = await deployR("CloakDropFactory (premium)", DF, [prem.config, premium, DROPS_URI]);
  const EF = contractsArt("CloakEscrowDropPremium.sol", "CloakPremiumEscrowDropFactory");
  const escrowDropFactory = await deploy("CloakEscrowDropFactory (premium)", EF, [prem.config, premium]);

  // ── 7. $CLOAK: the buyback and the governor ─────────────────────────────────────────────────────────────
  const b = TI.buyback;
  const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback");
  const buyback = await deploy("CloakBuyback (tCLOAK's pool)", BB, [{
    cloak: T.cloak, treasury: OWNER, burner: T.burner, poolManager: G.poolManager, whype: G.whype, keeper: BUYBACK_KEEPER,
    poolFee: TI.pool.fee, poolTickSpacing: TI.pool.tickSpacing, poolHooks: zeroAddress, sellHookA: prem.hook, sellHookB: zeroAddress, sellHookC: zeroAddress, ramsesSeeder: zeroAddress,
    maxPerBuy: BigInt(b.maxPerBuy), maxPerDay: BigInt(b.maxPerDay), minGap: b.minGap, maxImpactBps: b.maxImpactBps,
    maxDeviationBps: b.maxDeviationBps, maxSlippageBps: b.maxSlippageBps, obsGap: b.obsGap, window: b.window, minObs: b.minObs,
  }]);
  const GOV = ourArtifact("CloakGovernor.sol", "CloakGovernor");
  const govR = await deployR("CloakGovernor (post-quantum vault, lockers earn HYPE)", GOV, [T.cloak, PQ.pqVault, T.burner, OWNER, govParams, BigInt(g.maxLocked)]);
  const governor = govR.contractAddress;

  // ── 8. the router ───────────────────────────────────────────────────────────────────────────────────────
  const ST = ourArtifact("CloakRouterSettings.sol", "CloakRouterSettings");
  const settings = await deploy("CloakRouterSettings (the premium hook)", ST, [OWNER, [prem.hook], [], [], [], [], []]); // no Ramses on testnet
  const TF = ourArtifact("CloakTradeFee.sol", "CloakTradeFee");
  const tradeFee = await deploy("CloakTradeFee (0.5% on sales out of Cloak's vaults, to the buyback)", TF, [OWNER, buyback, 50]);
  const buyFee = await deploy("CloakBuyFee (CloakTradeFee again: 0.25% on swaps out of the post-quantum vault, to the buyback)", TF, [OWNER, buyback, 25]);
  const routePools = await deploy("CloakRoutePools (library)", ourArtifact("CloakRoutePools.sol", "CloakRoutePools"));
  const RT = linkLibrary(ourArtifact("CloakRouter.sol", "CloakRouter"), "src/CloakRoutePools.sol:CloakRoutePools", routePools);
  const vaults = { launchVault, launchVault2: zeroAddress, ecosystemVault, ecosystemVault2: zeroAddress, gloamVault: PQ.pqVault };
  const routerR = await deployR("CloakRouter", RT, [vaults, G.poolManager, G.whype, prem.hook, tradeFee, buyFee, settings]);
  const router = routerR.contractAddress;
  const QT = ourArtifact("CloakQuoter.sol", "CloakQuoter");
  const quoter = await deploy("CloakQuoter", QT, [G.poolManager]);

  // ── 9. escrows ──────────────────────────────────────────────────────────────────────────────────────────
  const r = G.batcherV4Rounds;
  const BT = ourArtifact("CloakBatcher.sol", "CloakBatcher");
  const batcherR = await deployR("CloakBatcher", BT, [launchVault, PQ.pqVault, prem.factory, BigInt(r.roundSecs), BigInt(r.maxSlippageBps), BigInt(r.refundAfter), tradeFee]);
  const RCV = ourArtifact("CloakReceive.sol", "CloakReceive");
  const receive = await deploy("CloakReceive", RCV, [PQ.pqVault, launchVault]);
  const BD = ourArtifact("CloakBids.sol", "CloakBids");
  const bids = await deploy("CloakBids", BD, [launchVault, PQ.pqVault]);
  const endBlock = await pub.getBlockNumber();

  // ── read back ───────────────────────────────────────────────────────────────────────────────────────────
  const A = parseAbi([
    "function verifier() view returns (address)", "function shieldVerifier() view returns (address)", "function vaultA() view returns (address)", "function vaultB() view returns (address)",
    "function vault() view returns (address)", "function hypeVault() view returns (address)", "function launchFactory() view returns (address)", "function tradeFees() view returns (address)",
    "function poolManager() view returns (address)", "function cloak() view returns (address)", "function burner() view returns (address)", "function guardian() view returns (address)",
    "function maxLocked() view returns (uint256)", "function treasury() view returns (address)", "function keeper() view returns (address)",
  ]);
  const vaultOk = async (v, abi, guard) =>
    same(await read(v, A, "verifier"), PQ.dualProofVerifier) && same(await read(v, A, "shieldVerifier"), PQ.pqInputChecks.shield) &&
    (await read(v, abi, "setupMode")) === false && Number(await read(v, abi, "withdrawFeeBps")) === WITHDRAW_FEE_BPS &&
    same(await read(v, abi, "owner"), guard) && same(await read(guard, guardArt.abi, "controller"), OWNER);
  // a public struct reads back as a list: [submissionDeposit, decisionDeposit, decideTimeout, votingPeriod, confirmPeriod, enactDelay, lockPeriod, ...]
  const gp = await read(governor, GOV.abi, "params");
  const checks = {
    "holder gate: Gloam's funds verifier, the post-quantum vault and the launch vault": same(await read(fundsGate, A, "verifier"), fundsVerifier) && same(await read(fundsGate, A, "vaultA"), PQ.pqVault) && same(await read(fundsGate, A, "vaultB"), launchVault),
    "receipt check: Gloam's receipt verifier and the same two vaults": same(await read(receiptCheck, A, "verifier"), receiptVerifier) && same(await read(receiptCheck, A, "vaultA"), PQ.pqVault) && same(await read(receiptCheck, A, "vaultB"), launchVault),
    "premium: 15% for 1M tCLOAK, through the new holder gate, owned by the main wallet": (await read(premium, PC.abi, "current"))[0] === PREMIUM.boostBps && (await read(premium, PC.abi, "current"))[1] === PREMIUM.threshold && same(await read(premium, PC.abi, "gate"), fundsGate) && same(await read(premium, PC.abi, "owner"), OWNER),
    "launch vault: the premium factory only, caps, admin and pauser, on the post-quantum proof checks, setup ended, under its guard":
      (await read(launchVault, LV.abi, "isFactory", [prem.factory])) && Number(await read(launchVault, LV.abi, "factoriesCount")) === 1 && (await read(launchVault, LV.abi, "launchPerDeposit")) === LAUNCH_CAPS.per &&
      (await read(launchVault, LV.abi, "launchTotal")) === LAUNCH_CAPS.total && same(await read(launchVault, LV.abi, "admin"), OWNER) && same(await read(launchVault, LV.abi, "launchPauser"), OWNER) &&
      (await vaultOk(launchVault, LV.abi, launchVaultGuard)),
    "ecosystem vault: its neighbours, on the post-quantum proof checks, setup ended, under its guard":
      same(await read(ecosystemVault, EV.abi, "launchVault"), launchVault) && same(await read(ecosystemVault, EV.abi, "gloamVault"), PQ.pqVault) &&
      same(await read(ecosystemVault, EV.abi, "launchVault2"), zeroAddress) && same(await read(ecosystemVault, EV.abi, "ecosystemVault1"), zeroAddress) && (await vaultOk(ecosystemVault, EV.abi, ecosystemVaultGuard)),
    "drops: both premium factories on the new config and premium settings": same(await read(dropR.contractAddress, DF.abi, "config"), prem.config) && same(await read(dropR.contractAddress, DF.abi, "premium"), premium) && same(await read(escrowDropFactory, EF.abi, "config"), prem.config) && same(await read(escrowDropFactory, EF.abi, "premium"), premium),
    "buyback: tCLOAK, the kept burner, the main wallet as treasury, the relay's wallet as keeper": same(await read(buyback, A, "cloak"), T.cloak) && same(await read(buyback, A, "burner"), T.burner) && same(await read(buyback, A, "treasury"), OWNER) && same(await read(buyback, A, "keeper"), BUYBACK_KEEPER),
    "governor: tCLOAK, the post-quantum vault, the kept burner, testnet's rules and cap": same(await read(governor, A, "cloak"), T.cloak) && same(await read(governor, A, "vault"), PQ.pqVault) && same(await read(governor, A, "burner"), T.burner) && same(await read(governor, A, "guardian"), OWNER) && (await read(governor, A, "maxLocked")) === BigInt(g.maxLocked) && gp[1] === govParams.decisionDeposit && Number(gp[3]) === g.votingPeriod && Number(gp[6]) === g.lockPeriod,
    "settings: the premium hook approved, 3 hops, the main wallet as admin": (await read(settings, ST.abi, "hookApproved", [prem.hook])) && Number(await read(settings, ST.abi, "maxHops")) === 3 && same(await read(settings, ST.abi, "admin"), OWNER),
    "trade fee: 0.5% to the buyback": same((await read(tradeFee, TF.abi, "current"))[1], buyback) && Number((await read(tradeFee, TF.abi, "current"))[0]) === 50,
    "buy fee: 0.25% to the buyback": same((await read(buyFee, TF.abi, "current"))[1], buyback) && Number((await read(buyFee, TF.abi, "current"))[0]) === 25 && same(await read(router, RT.abi, "buyFees"), buyFee),
    "router: the new launch and ecosystem vaults, the post-quantum vault, no old vaults, the PoolManager, WHYPE, the premium hook, the fee and the settings":
      same(await read(router, RT.abi, "vault"), launchVault) && same(await read(router, RT.abi, "ecosystemVault"), ecosystemVault) && same(await read(router, RT.abi, "gloamVault"), PQ.pqVault) &&
      same(await read(router, RT.abi, "launchVault2"), zeroAddress) && same(await read(router, RT.abi, "ecosystemVault2"), zeroAddress) && same(await read(router, RT.abi, "poolManager"), G.poolManager) &&
      same(await read(router, RT.abi, "weth"), G.whype) && same(await read(router, RT.abi, "allowedHook"), prem.hook) && same(await read(router, RT.abi, "tradeFees"), tradeFee) && same(await read(router, RT.abi, "settings"), settings),
    "router: HYPE, test USDC, test KNTQ and tCLOAK live in the post-quantum vault": (await Promise.all(PQ.assets.map((a) => read(router, RT.abi, "vaultFor", [a.address])))).every((v) => same(v, PQ.pqVault)),
    "quoter: the PoolManager": same(await read(quoter, A, "poolManager"), G.poolManager),
    "batcher: the launch vault, HYPE in the post-quantum vault, the premium factory, the trade fee": same(await read(batcherR.contractAddress, A, "vault"), launchVault) && same(await read(batcherR.contractAddress, A, "hypeVault"), PQ.pqVault) && same(await read(batcherR.contractAddress, A, "launchFactory"), prem.factory) && same(await read(batcherR.contractAddress, A, "tradeFees"), tradeFee),
    "receive: the post-quantum vault and the launch vault": same(await read(receive, A, "vaultA"), PQ.pqVault) && same(await read(receive, A, "vaultB"), launchVault),
    "bids: the launch vault, HYPE from the post-quantum vault": same(await read(bids, A, "vault"), launchVault) && same(await read(bids, A, "hypeVault"), PQ.pqVault),
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  // ── 10. record ──────────────────────────────────────────────────────────────────────────────────────────
  const out = {
    chainId: CHAIN_ID,
    note: "Cloak's post-quantum baseline on Elysium testnet (docs/POSTQUANTUM-MIGRATION.md): every Cloak contract new, under its baseline name, on Cloak's copy of Gloam's post-quantum vault (elysium-testnet-pq.json). Kept: tCLOAK and its burner, PoolManager, WHYPE, the memo board. Legacy: the HYPE pool v1 and the test vault (v2), moving into the post-quantum vault.",
    deployer: me.address,
    owner: OWNER,
    block: Number(block),
    endBlock: Number(endBlock),
    gloamVault: PQ.pqVault,
    gloamVaultBlock: PQ.pqDeployBlock,
    moveRouter: PQ.pqRouter,
    proofStage: PQ.proofStage,
    poseidon2: PQ.poseidon2,
    pqVerifier: PQ.dualProofVerifier,
    pqShieldVerifier: PQ.pqInputChecks.shield,
    CloakLaunchVault: launchVault,
    CloakLaunchVaultBlock: Number(lvR.blockNumber),
    CloakLaunchVaultGuard: launchVaultGuard,
    launchCaps: { perDeposit: String(LAUNCH_CAPS.per), total: String(LAUNCH_CAPS.total), maxPerDeposit: String(LAUNCH_CAPS.per * 10n), maxTotal: String(LAUNCH_CAPS.total * 10n) },
    CloakEcosystemVault: ecosystemVault,
    CloakEcosystemVaultBlock: Number(ecoR.blockNumber),
    CloakEcosystemVaultGuard: ecosystemVaultGuard,
    withdrawFeeBps: WITHDRAW_FEE_BPS,
    CloakFactory: prem.factory,
    CloakFactoryBlock: Number(prem.factoryBlock),
    CloakConfig: prem.config,
    CloakV4Hook: prem.hook,
    CloakVestingDeployer: prem.vestingDeployer,
    CloakPremiumConfig: premium,
    premium: { boostBps: PREMIUM.boostBps, threshold: String(PREMIUM.threshold) },
    CloakDropFactory: dropR.contractAddress,
    CloakDropFactoryBlock: Number(dropR.blockNumber),
    CloakEscrowDropFactory: escrowDropFactory,
    CloakFundsGate: fundsGate,
    GloamFundsVerifierFinal: fundsVerifier,
    CloakReceiptCheck: receiptCheck,
    GloamReceiptVerifierFinal: receiptVerifier,
    CloakRouter: router,
    CloakRouterBlock: Number(routerR.blockNumber),
    CloakRoutePools: routePools,
    CloakRouterSettings: settings,
    CloakQuoter: quoter,
    CloakTradeFee: tradeFee,
    tradeFeeBps: 50,
    CloakBuyFee: buyFee,
    buyFeeBps: 25,
    CloakBatcher: batcherR.contractAddress,
    CloakBatcherBlock: Number(batcherR.blockNumber),
    batcherRounds: r,
    CloakReceive: receive,
    CloakBids: bids,
    cloak: T.cloak,
    CloakBurner: T.burner,
    CloakBuyback: buyback,
    CloakGovernor: governor,
    CloakGovernorBlock: Number(govR.blockNumber),
    governorRules: { ...g, rewards: "D-17: lockers earn the HYPE" },
    poolManager: G.poolManager,
    whype: G.whype,
    memoBoard: G.memoBoard,
    legacy: { hypePoolV1: "0x3ACB22829bb422446caaDd8546e65ab530A53031", testVault: PQ.oldVault },
    costHype: formatEther(start - (await pub.getBalance({ address: me.address }))),
  };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
    console.log("wrote deployments/elysium-testnet.json");
  } else if (process.env.REHEARSAL_OUT) writeFileSync(process.env.REHEARSAL_OUT, JSON.stringify(out, null, 1) + "\n");
  else console.log("rehearsal: nothing written");
} finally {
  anvil?.stop();
}
process.exit(0);
