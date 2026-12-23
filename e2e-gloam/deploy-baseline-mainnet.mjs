// Cloak's post-quantum baseline on Elysium MAINNET (docs/POSTQUANTUM-MIGRATION.md sections 2, 3 and 9), on Gloam's live
// post-quantum vault (0x10c4…87e1, its move router and GloamProofStage). Mainnet keeps what holds no proofs: today's
// CloakFactory, CloakConfig and hook (its launches stay listed), the drop contracts, the $CLOAK burner, the memo board,
// WHYPE and the PoolManager. Everything with proofs is new, under its baseline name. Cloak's old launch and ecosystem
// vaults stay open for withdrawals and moves (CloakVaultMove, an instance of Gloam's GloamVaultMigrate, unchanged).
//
// Roles as mainnet has them: the deploy wallet (0xBCB8) deploys and ends with no power; the owner wallet (0x430c) is
// admin, pauser, guardian and every guard's controller, and accepts each two-step ownership; the treasury (0xBB5D) takes
// the fees; the keeper (0x4039) runs the buyback. Cloak's own vaults charge 0% (docs/RULES.md).
//
// In order, each step read back:
//   1. inputs: every address has code; Gloam's post-quantum vault reads the recorded proof checks, setup ended, $CLOAK listed;
//   2. Gloam's Groth16 funds and receipt verifiers (section 4);
//   3. CloakFundsGate, made for the launch vault's address-to-be (the run stops if the vault lands anywhere else);
//   4. premium launches: CloakPremiumConfig, CloakFactory (premium) and CloakFactory (Ramses), on copies of today's rules;
//   5. CloakLaunchVault (today's factory, premium, Ramses) and CloakEcosystemVault, under guards; CloakReceiptCheck;
//   6. moves: CloakVaultMove for the old launch vault and for the old ecosystem vault;
//   7. premium drops;
//   8. $CLOAK: CloakBuyback (Montra's pool) and CloakGovernor (lockers earn HYPE) on Gloam's post-quantum vault;
//   9. the router (premium, today's and Montra's hooks, Ramses V3), CloakTradeFee 0.5% on sales out of Cloak's vaults and CloakBuyFee 0.25% on swaps out of Gloam's, both to the buyback, CloakQuoter;
//  10. escrows: CloakBatcher, CloakReceive, CloakBids;
//  10b. Cloak OTC: the token list ($CLOAK, USDC, KNTQ), the token-sale factory, deal links and wanted posts (Bob, Dec 12:
//      everything on testnet goes to mainnet), owned by the owner wallet, fees to the buyback;
//  11. the owner wallet accepts what it's offered; the deploy wallet holds nothing.
//
//   node e2e-gloam/deploy-baseline-mainnet.mjs --plan       # every contract and argument, sends nothing
//   node e2e-gloam/deploy-baseline-mainnet.mjs --rehearse   # a fork of mainnet, impersonating the wallets, writes a rehearsal record
//   The real deploy needs Bob's go-ahead, his key in DEPLOYER_PK and CLOAK_MAINNET_GO=1, after a clean rehearsal.
//
// The governor's rules, the 300M lockable cap, the buyback's limits and batch rounds for new launches: confirmed by Bob, Dec 11.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeFunctionData, formatEther, getContractAddress, http, parseAbi, parseEther, zeroAddress } from "viem";
import { deployRamsesSeeders, deployV2Factory } from "./v2factory.mjs";
import { REPO, chainFor, clients, gasLog, gloamArtifact, linkLibrary, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const PLAN = process.argv.includes("--plan");
const CHAIN_ID = 99901;
const MAINNET_RPC = process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";
const rd = (f) => JSON.parse(readFileSync(join(REPO, f), "utf8"));
const GM = rd("deployments/elysium-mainnet-gloam.json");
const V2 = rd("deployments/elysium-mainnet-v2-factory.json");
const BURNER = rd("deployments/elysium-mainnet-burner.json");
const DROPS_URI = rd("deployments/elysium-mainnet-drops.input.json").defaultBaseURI;
const PQP = rd("vendor/gloam/contracts/deployments/pq-plan.json").networks["elysium-mainnet"];
// the set live on mainnet today, which this run replaces: its vaults are the old ones people move out of
const PREV = rd("deployments/elysium-mainnet.json");
if (PREV.chainId !== 99901 || !PREV.CloakLaunchVault || /REHEARSAL/.test(PREV.note ?? "")) throw new Error("deployments/elysium-mainnet.json isn't the live set's record");
const OUT = process.env.REHEARSAL_OUT ?? join(REPO, REHEARSE ? "deployments/elysium-mainnet-baseline.rehearsal.json" : "deployments/elysium-mainnet.json");

const SCRIPT_HASH = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex").slice(0, 16);
const GLOAM_COMMIT = execFileSync("git", ["-C", join(REPO, "vendor/gloam"), "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
// what's deployed is what's committed (final sweep FS-Q-7): a real deploy refuses uncommitted contract changes, and every
// tree is built here first, so a stale out/ folder can't ship old bytecode
if (!REHEARSE && !PLAN) {
  const dirty = execFileSync("git", ["-C", REPO, "status", "--porcelain", "--", "contracts", "contracts-v4", "contracts-gloam"], { encoding: "utf8" }).trim();
  if (dirty) throw new Error(`uncommitted contract changes, deploy from a clean checkout of the frozen commit:\n${dirty}`);
}
if (!PLAN) for (const d of ["contracts", "contracts-v4", "contracts-gloam", "vendor/gloam/contracts"]) {
  try {
    execFileSync("forge", ["build", "--offline", "--root", join(REPO, d)], { stdio: "pipe", maxBuffer: 1 << 28 });
  } catch (e) {
    throw new Error(`forge build failed in ${d}:\n${String(e.stderr ?? e.message).slice(-4000)}`);
  }
}
/** Each source tree's compiler settings, read from its foundry.toml (section 10). */
const COMPILER = Object.fromEntries(["contracts-gloam", "contracts", "contracts-v4", "vendor/gloam/contracts"].map((d) => {
  const all = readFileSync(join(REPO, d, "foundry.toml"), "utf8");
  const t = all.slice(Math.max(0, all.indexOf("[profile.default]"))).split(/\n\[/)[0];
  const get = (k) => t.match(new RegExp(`^${k}\\s*=\\s*"?([^"\\n]+)"?`, "m"))?.[1];
  // files built with their own settings (contracts-gloam builds CloakGovernor with via-IR, final sweep FS-Q-19)
  const viaIrFiles = [...all.matchAll(/paths\s*=\s*"([^"]+)"\s*,\s*via_ir\s*=\s*true/g)].map((m) => m[1]);
  return [d, { solc: get("solc_version") ?? get("solc"), optimizer: get("optimizer"), runs: get("optimizer_runs"), viaIR: get("via_ir") ?? "false", ...(viaIrFiles.length ? { viaIROnly: viaIrFiles } : {}), evm: get("evm_version") }];
}));
const DEPLOYER = V2.hookAdmin; // 0xBCB8, the mainnet deploy wallet
const OWNER = V2.owner; // 0x430c, the owner wallet
const TREASURY = V2.treasury; // 0xBB5D
const KEEPER = "0x4039f9dd5198108e417a6e568d53b4a8fd0f5442"; // the mainnet keeper (elysium-mainnet-partner.json)
const CLOAK = BURNER.cloak;
const MONTRA_HOOK = "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC";
const CLOAK_POOL = { fee: 0x800000, tickSpacing: 200 };
const WHYPE = GM.whype ?? "0x6521f9729d6c65e5e743de144f5546f334ea7d15"; // Cloak's fixed WHYPE
const RAMSES = { factory: "0x29cd8852FF040CfE74fb20277A121eD1293AFb41", positions: "0x6F17dB548544a19162E82b20c67aBee99960a89a", quoter: "0xAdAe75447D112cfC401C952744de3E6d32456465", whype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81" };
const PQ = { vault: PQP.pqVault, block: PQP.pqDeployBlock, moveRouter: PQP.pqRouter, poseidon2: PQP.poseidon2, proofStage: "0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2", oldVault: PQP.oldVault };
const OLD = { launchVault: PREV.CloakLaunchVault, launchVaultBlock: PREV.CloakLaunchVaultBlock, ecosystemVault: PREV.CloakEcosystemVault, ecosystemVaultBlock: PREV.CloakEcosystemVaultBlock };
const WITHDRAW_FEE_BPS = 0; // mainnet: Cloak's own vaults charge nothing (docs/RULES.md)
const ONE = 10n ** 18n;
const PREMIUM = { boostBps: 1500, threshold: 1_000_000n * ONE };
// docs/GOVERNANCE.md's rules (Bob, Dec 11: they look right); the cap on what the governor holds: 30% of $CLOAK's 1B supply (Bob)
const GOV = { submissionDeposit: 10_000n * ONE, decisionDeposit: 500_000n * ONE, decideTimeout: 3 * 86400, votingPeriod: 7 * 86400, confirmPeriod: 86400, enactDelay: 86400, lockPeriod: 7 * 86400, maxDeciding: 3, minApprovalBps: 5000, minSupportBps: 100 };
const GOV_MAX_LOCKED = 300_000_000n * ONE;
const OTC_FEES = { sale: 100, deal: 50, wanted: 50 };
// confirmed by Bob, Dec 11 (small pieces against a shallow pool; docs/token/BUYBACK.md)
const BUYBACK = { maxPerBuy: parseEther("0.1"), maxPerDay: parseEther("0.5"), minGap: 3600, maxImpactBps: 50, maxDeviationBps: 100, maxSlippageBps: 300, obsGap: 300, window: 1800, minObs: 4 };
const ROUNDS = GM.batcherV4Rounds ?? { roundSecs: 60, maxSlippageBps: 200, refundAfter: 600 };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const contractsArt = (file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};

const inputs = {
  "Gloam's post-quantum vault": PQ.vault,
  "its move router (Gloam's old vault to it)": PQ.moveRouter,
  Poseidon2: PQ.poseidon2,
  GloamProofStage: PQ.proofStage,
  "Gloam's old vault": PQ.oldVault,
  $CLOAK: CLOAK,
  "the $CLOAK burner": BURNER.burner,
  "Montra's hook": MONTRA_HOOK,
  PoolManager: V2.poolManager,
  WHYPE,
  "the memo board": GM.memoBoard,
  "today's CloakConfig": V2.config,
  "today's CloakFactory": V2.factory,
  "today's v4 hook": V2.v4Hook,
  "Cloak's old launch vault": OLD.launchVault,
  "Cloak's old ecosystem vault": OLD.ecosystemVault,
  "Ramses V3 factory": RAMSES.factory,
  "Ramses positions": RAMSES.positions,
};

if (PLAN) {
  console.log(JSON.stringify({
    network: "Elysium mainnet (99901)", deployer: DEPLOYER, owner: OWNER, treasury: TREASURY, keeper: KEEPER, inputs,
    vaults: { withdrawFeeBps: WITHDRAW_FEE_BPS, launchVaultFactories: ["today's CloakFactory", "CloakFactory (premium)", "CloakFactory (Ramses)"], ecosystemVault: { launchVault2: `the live launch vault (${OLD.launchVault})`, ecosystemVault1: `the live ecosystem vault (${OLD.ecosystemVault})` } },
    moves: { CloakVaultMove: [`live launch vault ${OLD.launchVault} -> new`, `live ecosystem vault ${OLD.ecosystemVault} -> new`], surplusTo: "CloakBuyback" },
    revenue: "every fee to CloakBuyback: launch, launch pool and drop fees (both new configs), the trade fee, move surplus, vault fees (0%)",
    premium: { ...PREMIUM, threshold: String(PREMIUM.threshold), token: CLOAK, rulesFrom: V2.config },
    governor: { vault: PQ.vault, ...Object.fromEntries(Object.entries(GOV).map(([k, v]) => [k, String(v)])), maxLocked: String(GOV_MAX_LOCKED), status: "confirmed (Bob, Dec 11)" },
    buyback: { pool: "Montra", ...Object.fromEntries(Object.entries(BUYBACK).map(([k, v]) => [k, String(v)])), status: "confirmed (Bob, Dec 11)" },
    router: { gloamVault: PQ.vault, hooks: ["premium", "today's v4 hook", "Montra"], ramses: RAMSES.factory, tradeFeeBps: 50, buyFeeBps: 25, feesTo: "CloakBuyback" },
    batcher: { ...ROUNDS, launchFactory: "CloakFactory (premium)" },
    otc: { listed: ["$CLOAK", "USDC", "KNTQ"], fees: OTC_FEES, owner: "the owner wallet", feesTo: "CloakBuyback", config: "CloakConfig (premium)" },
  }, null, 1));
  process.exit(0);
}

let rpcUrl = MAINNET_RPC;
let anvil;
let dep;
let own;
if (REHEARSE) {
  // FORK_RPC: deploy into a fork a flow test already started (mainnet-baseline-flows.mjs), and leave it running
  if (process.env.FORK_RPC) rpcUrl = process.env.FORK_RPC;
  else {
    // FORK_BLOCK: fork from an earlier block. With REPLAY_AS_REAL=1 the run is the real deploy replayed at the block before
    // it landed: same deployer nonces, so the same addresses, and the owner wallet doesn't sign (as on the day). It rebuilds
    // the record when a real run stopped after its contracts landed
    anvil = await startAnvil({ port: 8621, forkUrl: rpcUrl, forkBlock: process.env.FORK_BLOCK, chainId: CHAIN_ID });
    rpcUrl = anvil.rpcUrl;
  }
  const as = async (a) => {
    await rpc(rpcUrl, "anvil_impersonateAccount", [a]);
    await rpc(rpcUrl, "anvil_setBalance", [a, "0x" + parseEther("1000").toString(16)]);
    return createWalletClient({ chain: chainFor(rpcUrl, CHAIN_ID), account: a, transport: http(rpcUrl) });
  };
  dep = await as(DEPLOYER);
  own = process.env.REPLAY_AS_REAL === "1" ? null : await as(OWNER);
} else {
  if (process.env.CLOAK_MAINNET_GO !== "1") throw new Error("the mainnet deploy needs Bob's go-ahead: CLOAK_MAINNET_GO=1, after a clean --rehearse");
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK (the mainnet deploy wallet, from the environment, never pasted)");
  dep = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN_ID).wallet;
  own = null; // the owner wallet accepts its offers itself, after the run (the record lists them)
}
const pub = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN_ID).pub;
// every contract as it lands, so a run that stops part way leaves the addresses it made (review Q-5). Nothing points at
// a half-made set, so a stopped run costs only its gas: the next run starts again from the top
const PARTIAL = OUT.replace(/\.json$/, ".partial.json");
const landed = [];
const deployR = async (label, a, args = []) => {
  const r = await sendAndLog(pub, `deploy ${label}`, dep.deployContract({ ...a, args, account: dep.account }));
  landed.push({ label, address: r.contractAddress, block: Number(r.blockNumber), tx: r.transactionHash });
  writeFileSync(PARTIAL, JSON.stringify({ note: "a deploy that hasn't finished: the record is written at the end", landed }, null, 1) + "\n");
  return r;
};
const deploy = async (label, a, args = []) => (await deployR(label, a, args)).contractAddress;
const write = (w, address, abi, functionName, args = []) => sendAndLog(pub, functionName, w.writeContract({ address, abi, functionName, args, account: w.account }));
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const nonceNow = () => pub.getTransactionCount({ address: dep.account.address, blockTag: "pending" });
const pendingForOwner = [];

try {
  if (!same(dep.account.address, DEPLOYER)) throw new Error(`the key is ${dep.account.address}, the mainnet deploy wallet is ${DEPLOYER}`);
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error("not mainnet");

  // ── 1. inputs ────────────────────────────────────────────────────────────────────────────────────────────
  for (const [k, a] of Object.entries(inputs)) if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} has no code at ${a}`);
  const VR = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function verifier() view returns (address)", "function shieldVerifier() view returns (address)", "function setupMode() view returns (bool)"]);
  const pqVerifier = await read(PQ.vault, VR, "verifier");
  const pqShield = await read(PQ.vault, VR, "shieldVerifier");
  if ((await read(PQ.vault, VR, "setupMode")) !== false) throw new Error("Gloam's post-quantum vault is still in setup");
  // the hash contract both new vaults are given is the one Gloam's own vault uses, and has code (second pass)
  const P2 = parseAbi(["function poseidon2() view returns (address)"]);
  if (!same(await read(PQ.vault, P2, "poseidon2"), PQ.poseidon2)) throw new Error(`pq-plan.json's poseidon2 ${PQ.poseidon2} isn't the one Gloam's vault uses`);
  if (((await pub.getCode({ address: PQ.poseidon2 })) ?? "0x") === "0x") throw new Error("the poseidon2 contract has no code");
  // the vault's code is Gloam's published ShieldPoolPayments (vendor/gloam), byte for byte once its immutables are set
  // aside (review Q-8, section 9 step 1 of docs/POSTQUANTUM-MIGRATION.md)
  gloamArtifact("ShieldPoolPayments.sol", "ShieldPoolPayments"); // builds vendor/gloam if it isn't yet
  const SPP = JSON.parse(readFileSync(join(REPO, "vendor/gloam/contracts/out/ShieldPoolPayments.sol/ShieldPoolPayments.json"), "utf8")).deployedBytecode;
  const mask = (hex) => {
    const c = hex.slice(2).split("");
    for (const r of Object.values(SPP.immutableReferences ?? {}).flat()) for (let i = r.start * 2; i < (r.start + r.length) * 2; i++) c[i] = "0";
    return c.join("");
  };
  if (mask((await pub.getCode({ address: PQ.vault })) ?? "0x") !== mask(SPP.object)) throw new Error("Gloam's post-quantum vault's code isn't the ShieldPoolPayments in vendor/gloam");
  if ((await read(PQ.vault, VR, "depositLimit", [CLOAK]))[1] === 0n) throw new Error("$CLOAK isn't listed in Gloam's post-quantum vault");
  const LC = parseAbi(["function launchPerDeposit() view returns (uint128)", "function launchTotal() view returns (uint128)"]);
  // the new launch vault copies the old one's caps: if they can't be read, stop rather than guess (review Q-6)
  const per = await read(OLD.launchVault, LC, "launchPerDeposit");
  const total = await read(OLD.launchVault, LC, "launchTotal");
  // launches made on the factories this run replaces would drop off the site, the relay and the new launch vault
  const LC2 = parseAbi(["function launchesCount() view returns (uint256)", "function launches(uint256) view returns (address auction, address token, address creator, address launchpad, uint256 creatorAlloc, address vesting)"]);
  for (const f of [PREV.CloakFactoryPremium, PREV.CloakFactoryRamses]) {
    const n = await read(f, LC2, "launchesCount");
    if (n > 0n) throw new Error(`the live factory ${f} has ${n} launch(es): decide how the new set carries them before replacing it`);
  }
  // the vaults before the live ones leave the site and the relay with this run: they should be empty
  const BAL = parseAbi(["function balanceOf(address) view returns (uint256)"]);
  const nLaunches = Number(await read(V2.factory, LC2, "launchesCount"));
  const launched = await Promise.all(Array.from({ length: nLaunches }, async (_, i) => (await read(V2.factory, LC2, "launches", [BigInt(i)]))[1]));
  for (const v of [PREV.legacy.launchVault, PREV.legacy.ecosystemVault]) for (const t of [...launched, CLOAK, ...GM.assets.map((a) => a.token)]) {
    const left = same(t, zeroAddress) ? await pub.getBalance({ address: v }) : await read(t, BAL, "balanceOf", [v]);
    if (left > 0n) console.warn(`  WARNING: the earlier vault ${v} still holds ${left} of ${t}, and this run's site and relay no longer list it`);
  }
  const start = await pub.getBalance({ address: DEPLOYER });
  // enough HYPE for the whole run, from the gas the last rehearsal used (not its cost, which a fork's drifting base fee
  // understates, review Q-4), at today's gas price, with half again as margin
  if (!REHEARSE) {
    const R = existsSync(join(REPO, "deployments/elysium-mainnet-baseline.rehearsal.json")) ? rd("deployments/elysium-mainnet-baseline.rehearsal.json") : {};
    if (!R.gasUsed) throw new Error("run --rehearse first: its record gives the gas this deploy needs");
    // the rehearsal must come from this version of the script, or its gas figure may be out of date (second pass)
    if (R.scriptHash !== SCRIPT_HASH) throw new Error("the rehearsal record was made by another version of this script: run --rehearse again");
    const price = await pub.getGasPrice();
    const need = (BigInt(R.gasUsed) * price * 3n) / 2n;
    if (start < need) throw new Error(`the deploy wallet holds ${formatEther(start)} HYPE and the run needs about ${formatEther(need)} (${R.gasUsed} gas at ${formatEther(price * 10n ** 9n)} gwei, plus half): top it up first`);
  }
  const block = await pub.getBlockNumber();
  console.log(`Cloak's post-quantum baseline on ${REHEARSE ? "a fork of " : ""}MAINNET, from ${DEPLOYER} (${formatEther(start)} HYPE), block ${block}. Gloam's post-quantum vault ${PQ.vault}: proof checks ${pqVerifier} and ${pqShield}`);

  // ── 2. holder and receipt proof checks ──────────────────────────────────────────────────────────────────
  const fundsVerifier = await deploy("GloamFundsVerifierFinal", ourArtifact("GloamFundsVerifierFinal.sol", "GloamFundsVerifierFinal"));
  const receiptVerifier = await deploy("GloamReceiptVerifierFinal", ourArtifact("GloamReceiptVerifierFinal.sol", "GloamReceiptVerifierFinal"));

  // ── 3. the funds gate, for the launch vault's address-to-be ─────────────────────────────────────────────
  // between the gate and the launch vault: the premium settings (1), then two deployV2Factory runs (the premium and the
  // Ramses factory), each: CloakConfig, setFees, (turnOnDepositLimits, setAuctionLimit if caps are on), setLaunchFloors, the hook or
  // seeder, the vesting deployer, the factory, the vesting deployer's setFactory (audit H-04), the seeder's setFactory,
  // addLaunchFactory, register the launch vault (audit L-05), endSetup, transferOwnership to the owner
  const capsOn = await read(V2.config, parseAbi(["function depositLimitsOn() view returns (bool)"]), "depositLimitsOn");
  const perFactory = 12 + (capsOn ? 2 : 0);
  // plus 2 inside the premium run: the buyback, then setFees pointing that config's fees at it; plus 2 for the Ramses
  // factory: its v4 backup hook and the backup's setFactory (audit H-04). The Ramses seeder and its backup are made
  // inside the premium run, just before the buyback, which names them: the total is the same
  const between = 1 + 2 * perFactory + 2 + 2;
  const gateNonce = await nonceNow();
  const launchVaultAt = getContractAddress({ from: DEPLOYER, nonce: BigInt(gateNonce + 1 + between) });
  const GATE = ourArtifact("CloakFundsGate.sol", "CloakFundsGate");
  const fundsGate = await deploy("CloakFundsGate (Gloam's post-quantum vault, launch vault to be)", GATE, [fundsVerifier, PQ.vault, launchVaultAt]);

  // ── 4. premium launches ─────────────────────────────────────────────────────────────────────────────────
  const PC = contractsArt("CloakPremiumConfig.sol", "CloakPremiumConfig");
  const premium = await deploy("CloakPremiumConfig (15%, 1M $CLOAK)", PC, [CLOAK, fundsGate, OWNER, PREMIUM.boostBps, PREMIUM.threshold]);
  // every revenue goes to the buyback (D-06, Bob Dec 12): launch fees, launch pools' fees and drop fees all read their
  // config's feeRecipient. The buyback sells swept tokens through the premium hook, Montra's and the Ramses factory's
  // backup hook, and sends a launch that opened on Ramses to the treasury whole (it asks the Ramses seeder). So those are
  // made first, inside the premium run once its hook exists, and that config's fees point at the buyback before its setup
  // ends. The Ramses config starts with it. Its WHYPE is Ramses' own, the one that could be sent to it by mistake.
  const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback");
  let buyback;
  let ramsesSeeders;
  const prem = await deployV2Factory({
    pub, wallet: dep, treasury: TREASURY, copyFrom: V2.config, owner: OWNER, poolManager: V2.poolManager, vaultVerifier: pqVerifier, premium, launchVault: launchVaultAt,
    feeRecipientAfterHook: async (hook) => {
      ramsesSeeders = await deployRamsesSeeders({ pub, wallet: dep, ramses: RAMSES, poolManager: V2.poolManager });
      buyback = await deploy("CloakBuyback ($CLOAK's Montra pool)", BB, [{
        cloak: CLOAK, treasury: TREASURY, burner: BURNER.burner, poolManager: V2.poolManager, whype: RAMSES.whype, keeper: KEEPER,
        poolFee: CLOAK_POOL.fee, poolTickSpacing: CLOAK_POOL.tickSpacing, poolHooks: MONTRA_HOOK,
        sellHookA: hook, sellHookB: MONTRA_HOOK, sellHookC: ramsesSeeders.backup, ramsesSeeder: ramsesSeeders.seeder, ...BUYBACK,
      }]);
      return buyback;
    },
  });
  const ram = await deployV2Factory({ pub, wallet: dep, treasury: buyback, copyFrom: V2.config, owner: OWNER, vaultVerifier: pqVerifier, premium, ramses: RAMSES, ramsesSeeders, poolManager: V2.poolManager, launchVault: launchVaultAt });
  pendingForOwner.push({ contract: prem.config, call: "acceptOwnership", what: "CloakConfig (premium)" }, { contract: ram.config, call: "acceptOwnership", what: "CloakConfig (Ramses)" });

  // ── 5. the vaults, on Gloam's post-quantum proof checks, each under its guard ───────────────────────────
  const LV = ourArtifact("CloakLaunchVault.sol", "CloakLaunchVault");
  const EV = ourArtifact("CloakEcosystemVault.sol", "CloakEcosystemVault");
  const guardArt = gloamArtifact("VaultOwnerGuard.sol", "VaultOwnerGuard");
  if ((await nonceNow()) !== gateNonce + 1 + between) throw new Error(`the launch vault won't land at ${launchVaultAt}: ${(await nonceNow()) - gateNonce - 1} sends since the gate, ${between} expected`);
  const factories = [V2.factory, prem.factory, ram.factory];
  const lvR = await deployR("CloakLaunchVault (today's factory, premium, Ramses)", LV, [PQ.poseidon2, pqVerifier, OWNER, OWNER, factories, per, total, per * 10n, total * 10n]);
  const launchVault = lvR.contractAddress;
  if (!same(launchVault, launchVaultAt)) throw new Error(`the launch vault is at ${launchVault}, the gate was made for ${launchVaultAt}`);
  async function wireAndGuard(v, abi, label) {
    await write(dep, v, abi, "setShieldVerifier", [pqShield]);
    await write(dep, v, abi, "setWithdrawFee", [WITHDRAW_FEE_BPS, buyback]);
    await write(dep, v, abi, "turnOnDepositLimits");
    await write(dep, v, abi, "endSetup");
    const guard = await deploy(`VaultOwnerGuard (${label})`, guardArt, [v, OWNER]);
    await write(dep, v, abi, "transferOwnership", [guard]);
    if (own) await write(own, guard, guardArt.abi, "acceptVaultOwnership");
    else pendingForOwner.push({ contract: guard, call: "acceptVaultOwnership", what: `VaultOwnerGuard (${label})` });
    return guard;
  }
  const launchVaultGuard = await wireAndGuard(launchVault, LV.abi, "launch vault");
  const ecoR = await deployR("CloakEcosystemVault", EV, [PQ.poseidon2, pqVerifier, launchVault, OLD.launchVault, OLD.ecosystemVault, PQ.vault, OWNER]);
  const ecosystemVault = ecoR.contractAddress;
  const ecosystemVaultGuard = await wireAndGuard(ecosystemVault, EV.abi, "ecosystem vault");
  const RC = ourArtifact("CloakReceiptCheck.sol", "CloakReceiptCheck");
  const receiptCheck = await deploy("CloakReceiptCheck", RC, [receiptVerifier, PQ.vault, launchVault]);

  // ── 6. moves out of Cloak's old vaults: Gloam's GloamVaultMigrate, unchanged ────────────────────────────
  const MV = gloamArtifact("GloamVaultMigrate.sol", "GloamVaultMigrate");
  // a move's surplus (fees changed while it waited) is Cloak's: to the buyback
  const moveLaunch = await deploy("CloakVaultMove (old launch vault -> new)", MV, [OLD.launchVault, launchVault, buyback]);
  const moveEco = await deploy("CloakVaultMove (old ecosystem vault -> new)", MV, [OLD.ecosystemVault, ecosystemVault, buyback]);

  // ── 7. premium drops ────────────────────────────────────────────────────────────────────────────────────
  const DF = contractsArt("CloakDropPremium.sol", "CloakPremiumDropFactory");
  const dropR = await deployR("CloakDropFactory (premium)", DF, [prem.config, premium, DROPS_URI]);
  const EF = contractsArt("CloakEscrowDropPremium.sol", "CloakPremiumEscrowDropFactory");
  const escrowDropFactory = await deploy("CloakEscrowDropFactory (premium)", EF, [prem.config, premium]);

  // ── 8. $CLOAK: the buyback (Montra's pool) and the governor ─────────────────────────────────────────────
  // (the buyback is made with the premium launches, above)
  const GOVA = ourArtifact("CloakGovernor.sol", "CloakGovernor");
  const govR = await deployR("CloakGovernor (Gloam's post-quantum vault, lockers earn HYPE)", GOVA, [CLOAK, PQ.vault, BURNER.burner, OWNER, GOV, GOV_MAX_LOCKED]);
  const governor = govR.contractAddress;

  // ── 9. the router ───────────────────────────────────────────────────────────────────────────────────────
  const ST = ourArtifact("CloakRouterSettings.sol", "CloakRouterSettings");
  const settings = await deploy("CloakRouterSettings (premium, today's and Montra's hooks, the Ramses backup hook, Ramses V3)", ST, [OWNER, [prem.hook, V2.v4Hook, MONTRA_HOOK, ram.backupHook], [], [], [RAMSES.factory], [1], [RAMSES.whype]]);
  const TF = ourArtifact("CloakTradeFee.sol", "CloakTradeFee");
  const tradeFee = await deploy("CloakTradeFee (0.5% on sales out of Cloak's vaults, to the buyback)", TF, [OWNER, buyback, 50]);
  const buyFee = await deploy("CloakBuyFee (CloakTradeFee again: 0.25% on swaps out of Gloam's vault, to the buyback)", TF, [OWNER, buyback, 25]);
  const routePools = await deploy("CloakRoutePools (library)", ourArtifact("CloakRoutePools.sol", "CloakRoutePools"));
  const RT = linkLibrary(ourArtifact("CloakRouter.sol", "CloakRouter"), "src/CloakRoutePools.sol:CloakRoutePools", routePools);
  const vaults = { launchVault, launchVault2: zeroAddress, ecosystemVault, ecosystemVault2: zeroAddress, gloamVault: PQ.vault };
  const routerR = await deployR("CloakRouter", RT, [vaults, V2.poolManager, WHYPE, prem.hook, tradeFee, buyFee, settings]);
  const router = routerR.contractAddress;
  const QT = ourArtifact("CloakQuoter.sol", "CloakQuoter");
  const quoter = await deploy("CloakQuoter", QT, [V2.poolManager]);

  // ── 10. escrows ─────────────────────────────────────────────────────────────────────────────────────────
  const BT = ourArtifact("CloakBatcher.sol", "CloakBatcher");
  const batcherR = await deployR("CloakBatcher", BT, [launchVault, PQ.vault, prem.factory, BigInt(ROUNDS.roundSecs), BigInt(ROUNDS.maxSlippageBps), BigInt(ROUNDS.refundAfter), tradeFee]);
  const receive = await deploy("CloakReceive", ourArtifact("CloakReceive.sol", "CloakReceive"), [PQ.vault, launchVault]);
  const bids = await deploy("CloakBids", ourArtifact("CloakBids.sol", "CloakBids"), [launchVault, PQ.vault]);

  // ── 10b. Cloak OTC (docs/specs/OTC.md), as on testnet (e2e-gloam/deploy-otc.mjs): listed at birth $CLOAK and Gloam's
  // USDC and KNTQ (Cloak launches and listed tokens only until the audit, Bob, Dec 9); fees 1% token sales, 0.5% deal links
  // and wanted posts (Bob, Dec 9); the owner wallet lists tokens and sets fees, and the fees go to the buyback (D-27)
  const OTC_LISTED = [CLOAK, ...GM.assets.filter((a) => ["USDC", "KNTQ"].includes(a.symbol)).map((a) => a.token)];
  if (OTC_LISTED.length !== 3) throw new Error("OTC: $CLOAK, USDC and KNTQ expected in the listing");
  const tokenList = await deploy("CloakOtcTokenList ($CLOAK, USDC, KNTQ)", contractsArt("CloakOtcTokenList.sol", "CloakOtcTokenList"), [OWNER, OTC_LISTED]);
  const otcSaleR = await deployR("CloakOtcTokenSaleFactory (1%)", contractsArt("CloakOtcTokenSale.sol", "CloakOtcTokenSaleFactory"), [prem.config, premium, tokenList, OWNER, buyback, OTC_FEES.sale]);
  const dealLink = await deploy("CloakDealLink (0.5%)", contractsArt("CloakDealLink.sol", "CloakDealLink"), [tokenList, OWNER, buyback, OTC_FEES.deal]);
  const wantedPost = await deploy("CloakWantedPost (0.5%)", contractsArt("CloakWantedPost.sol", "CloakWantedPost"), [tokenList, OWNER, buyback, OTC_FEES.wanted]);
  const otc = { tokenList, saleFactory: otcSaleR.contractAddress, dealLink, wantedPost, block: Number(otcSaleR.blockNumber), listed: OTC_LISTED, fees: OTC_FEES };
  const endBlock = await pub.getBlockNumber();

  // ── 11. the owner wallet accepts what it's offered ──────────────────────────────────────────────────────
  const OWN = parseAbi(["function acceptOwnership()", "function owner() view returns (address)", "function pendingOwner() view returns (address)"]);
  if (own) for (const c of [prem.config, ram.config]) await write(own, c, OWN, "acceptOwnership");

  // ── read back ───────────────────────────────────────────────────────────────────────────────────────────
  const A = parseAbi([
    "function verifier() view returns (address)", "function shieldVerifier() view returns (address)", "function vaultA() view returns (address)", "function vaultB() view returns (address)",
    "function vault() view returns (address)", "function hypeVault() view returns (address)", "function launchFactory() view returns (address)", "function tradeFees() view returns (address)",
    "function poolManager() view returns (address)", "function cloak() view returns (address)", "function burner() view returns (address)", "function guardian() view returns (address)",
    "function maxLocked() view returns (uint256)", "function treasury() view returns (address)", "function keeper() view returns (address)", "function from() view returns (address)", "function to() view returns (address)",
    "function controller() view returns (address)", "function owner() view returns (address)",
  ]);
  // on the day the owner wallet hasn't signed yet: the vault is offered to its guard (owner still the deploy wallet, the
  // guard pending) until it calls acceptVaultOwnership. The guard answers to the owner wallet from its constructor
  const PO = parseAbi(["function pendingOwner() view returns (address)"]);
  const handedOk = async (v, abi, guard) =>
    own ? same(await read(v, abi, "owner"), guard) : same(await read(v, abi, "owner"), DEPLOYER) && same(await read(v, PO, "pendingOwner"), guard);
  const vaultOk = async (v, abi, guard) =>
    same(await read(v, A, "verifier"), pqVerifier) && same(await read(v, A, "shieldVerifier"), pqShield) && (await read(v, abi, "setupMode")) === false &&
    Number(await read(v, abi, "withdrawFeeBps")) === WITHDRAW_FEE_BPS && (await handedOk(v, abi, guard)) && same(await read(guard, A, "controller"), OWNER);
  const VDA = parseAbi(["function vestingDeployer() view returns (address)", "function doorAdmin() view returns (address)"]);
  const OTCA = parseAbi(["function allowed(address) view returns (bool)", "function owner() view returns (address)", "function config() view returns (address)", "function premium() view returns (address)", "function codeChunks() view returns (address[])", "function feeBps() view returns (uint16)", "function tokens() view returns (address)", "function feeOwner() view returns (address)", "function feeRecipient() view returns (address)"]);
  const CFG = parseAbi(["function feeRecipient() view returns (address)", "function launchFloors() view returns (uint128 minRaise, uint16 minLpBps)"]);
  const A2 = parseAbi(["function sellHookA() view returns (address)", "function sellHookB() view returns (address)", "function sellHookC() view returns (address)", "function ramsesSeeder() view returns (address)", "function whype() view returns (address)"]);
  const gp = await read(governor, GOVA.abi, "params");
  const checks = {
    "holder gate: Gloam's funds verifier, Gloam's post-quantum vault and the new launch vault": same(await read(fundsGate, A, "verifier"), fundsVerifier) && same(await read(fundsGate, A, "vaultA"), PQ.vault) && same(await read(fundsGate, A, "vaultB"), launchVault),
    "receipt check: the same two vaults": same(await read(receiptCheck, A, "verifier"), receiptVerifier) && same(await read(receiptCheck, A, "vaultA"), PQ.vault) && same(await read(receiptCheck, A, "vaultB"), launchVault),
    "premium: 15% for 1M $CLOAK through the new gate, owned by the owner wallet": (await read(premium, PC.abi, "current"))[0] === PREMIUM.boostBps && same(await read(premium, PC.abi, "gate"), fundsGate) && same(await read(premium, PC.abi, "owner"), OWNER),
    "launch vault: today's, premium and Ramses factories, today's caps, the owner wallet as admin and pauser, 0% fee, on Gloam's proof checks, under its guard":
      (await Promise.all(factories.map((f) => read(launchVault, LV.abi, "isFactory", [f])))).every(Boolean) && Number(await read(launchVault, LV.abi, "factoriesCount")) === 3 &&
      (await read(launchVault, LV.abi, "launchPerDeposit")) === per && same(await read(launchVault, LV.abi, "admin"), OWNER) && same(await read(launchVault, LV.abi, "launchPauser"), OWNER) && (await vaultOk(launchVault, LV.abi, launchVaultGuard)),
    "ecosystem vault: the new launch vault, the old launch and ecosystem vaults as neighbours, Gloam's vault, 0% fee, under its guard":
      same(await read(ecosystemVault, EV.abi, "launchVault"), launchVault) && same(await read(ecosystemVault, EV.abi, "launchVault2"), OLD.launchVault) && same(await read(ecosystemVault, EV.abi, "ecosystemVault1"), OLD.ecosystemVault) &&
      same(await read(ecosystemVault, EV.abi, "gloamVault"), PQ.vault) && (await vaultOk(ecosystemVault, EV.abi, ecosystemVaultGuard)),
    "the old vaults are the live ones people hold money in, not the ones before them": same(OLD.launchVault, PREV.CloakLaunchVault) && !same(OLD.launchVault, GM.launchVault) && !same(OLD.ecosystemVault, GM.ecosystemVault) &&
      same(await read(OLD.launchVault, A, "verifier"), pqVerifier) && same(await read(OLD.ecosystemVault, A, "verifier"), pqVerifier) && [OLD.launchVaultBlock, OLD.ecosystemVaultBlock].every((b) => b > 0),
    "moves: old launch vault to new, old ecosystem vault to new": same(await read(moveLaunch, A, "from"), OLD.launchVault) && same(await read(moveLaunch, A, "to"), launchVault) && same(await read(moveEco, A, "from"), OLD.ecosystemVault) && same(await read(moveEco, A, "to"), ecosystemVault),
    "drops: both premium factories on the premium config and settings": same(await read(dropR.contractAddress, DF.abi, "config"), prem.config) && same(await read(dropR.contractAddress, DF.abi, "premium"), premium) && same(await read(escrowDropFactory, EF.abi, "premium"), premium),
    "buyback: $CLOAK, the burner, the treasury, the mainnet keeper": same(await read(buyback, A, "cloak"), CLOAK) && same(await read(buyback, A, "burner"), BURNER.burner) && same(await read(buyback, A, "treasury"), TREASURY) && same(await read(buyback, A, "keeper"), KEEPER),
    "governor: $CLOAK, Gloam's post-quantum vault, the burner, the owner wallet as guardian, mainnet's rules": same(await read(governor, A, "cloak"), CLOAK) && same(await read(governor, A, "vault"), PQ.vault) && same(await read(governor, A, "burner"), BURNER.burner) && same(await read(governor, A, "guardian"), OWNER) && (await read(governor, A, "maxLocked")) === GOV_MAX_LOCKED && gp[1] === GOV.decisionDeposit && Number(gp[3]) === GOV.votingPeriod && Number(gp[6]) === GOV.lockPeriod,
    "settings: premium, today's and Montra's hooks approved, the owner wallet as admin": (await read(settings, ST.abi, "hookApproved", [prem.hook])) && (await read(settings, ST.abi, "hookApproved", [V2.v4Hook])) && (await read(settings, ST.abi, "hookApproved", [MONTRA_HOOK])) && same(await read(settings, ST.abi, "admin"), OWNER),
    "revenue: both new configs, both moves and both vaults pay the buyback": same(await read(prem.config, CFG, "feeRecipient"), buyback) && same(await read(ram.config, CFG, "feeRecipient"), buyback) &&
      same(await read(moveLaunch, A, "treasury"), buyback) && same(await read(moveEco, A, "treasury"), buyback) &&
      same(await read(launchVault, LV.abi, "feeRecipient"), buyback) && same(await read(ecosystemVault, EV.abi, "feeRecipient"), buyback),
    "buyback: sells through the premium hook, Montra's and the Ramses backup hook, knows the Ramses seeder, unwraps Ramses' WHYPE":
      same(await read(buyback, A2, "sellHookA"), prem.hook) && same(await read(buyback, A2, "sellHookB"), MONTRA_HOOK) && same(await read(buyback, A2, "sellHookC"), ram.backupHook) &&
      same(await read(buyback, A2, "ramsesSeeder"), ram.hook) && same(await read(buyback, A2, "whype"), RAMSES.whype),
    "trade fee: 0.5% on sales out of Cloak's vaults, to the buyback": same((await read(tradeFee, TF.abi, "current"))[1], buyback) && Number((await read(tradeFee, TF.abi, "current"))[0]) === 50,
    "buy fee: 0.25% on swaps out of Gloam's vault, to the buyback, the owner wallet's": same((await read(buyFee, TF.abi, "current"))[1], buyback) && Number((await read(buyFee, TF.abi, "current"))[0]) === 25 && same(await read(buyFee, TF.abi, "owner"), OWNER) &&
      same(await read(router, RT.abi, "buyFees"), buyFee) && same((await read(router, RT.abi, "inputFee", [zeroAddress, CLOAK, 10_000n]))[1], buyback) && (await read(router, RT.abi, "inputFee", [zeroAddress, CLOAK, 10_000n]))[0] === 25n,
    "router: the new vaults and Gloam's post-quantum vault, no old vaults, the PoolManager, WHYPE, the fee and settings":
      same(await read(router, RT.abi, "vault"), launchVault) && same(await read(router, RT.abi, "ecosystemVault"), ecosystemVault) && same(await read(router, RT.abi, "gloamVault"), PQ.vault) &&
      same(await read(router, RT.abi, "launchVault2"), zeroAddress) && same(await read(router, RT.abi, "poolManager"), V2.poolManager) && same(await read(router, RT.abi, "weth"), WHYPE) &&
      same(await read(router, RT.abi, "tradeFees"), tradeFee) && same(await read(router, RT.abi, "settings"), settings),
    "router: HYPE and $CLOAK live in Gloam's post-quantum vault": same(await read(router, RT.abi, "vaultFor", [zeroAddress]), PQ.vault) && same(await read(router, RT.abi, "vaultFor", [CLOAK]), PQ.vault),
    "vesting: each new factory uses its own vesting deployer": same(await read(prem.factory, VDA, "vestingDeployer"), prem.vestingDeployer) && same(await read(ram.factory, VDA, "vestingDeployer"), ram.vestingDeployer) && !same(prem.vestingDeployer, ram.vestingDeployer),
    "launch floors: at least half of every raise goes into its pool, on both new configs": (await Promise.all([prem.config, ram.config].map((c) => read(c, CFG, "launchFloors")))).every((f) => Number(f[1]) >= 5_000),
    "vesting: nobody holds a one-time door on the new token deployers": (await Promise.all([prem.vestingDeployer, ram.vestingDeployer].map((v) => read(v, VDA, "doorAdmin")))).every((a) => same(a, zeroAddress)),
    "otc: $CLOAK, USDC and KNTQ listed, the owner wallet owns the list, the sale factory on the premium config": (await Promise.all(otc.listed.map((t) => read(otc.tokenList, OTCA, "allowed", [t])))).every(Boolean) && same(await read(otc.tokenList, OTCA, "owner"), OWNER) && same(await read(otc.saleFactory, OTCA, "config"), prem.config) && same(await read(otc.saleFactory, OTCA, "premium"), premium) && (await read(otc.saleFactory, OTCA, "codeChunks")).length > 0,
    "otc: fees 1%, 0.5% and 0.5%, set by the owner wallet, paid to the buyback": (await Promise.all([[otc.saleFactory, 100], [otc.dealLink, 50], [otc.wantedPost, 50]].map(async ([a, bps]) => Number(await read(a, OTCA, "feeBps")) === bps && same(await read(a, OTCA, "tokens"), otc.tokenList) && same(await read(a, OTCA, "feeOwner"), OWNER) && same(await read(a, OTCA, "feeRecipient"), buyback)))).every(Boolean),
    "batcher: the launch vault, HYPE in Gloam's vault, the premium factory, the trade fee": same(await read(batcherR.contractAddress, A, "vault"), launchVault) && same(await read(batcherR.contractAddress, A, "hypeVault"), PQ.vault) && same(await read(batcherR.contractAddress, A, "launchFactory"), prem.factory) && same(await read(batcherR.contractAddress, A, "tradeFees"), tradeFee),
    "receive and bids: Gloam's post-quantum vault and the launch vault": same(await read(receive, A, "vaultA"), PQ.vault) && same(await read(receive, A, "vaultB"), launchVault) && same(await read(bids, A, "vault"), launchVault) && same(await read(bids, A, "hypeVault"), PQ.vault),
    ...(own ? { "the owner wallet owns both new CloakConfigs": same(await read(prem.config, OWN, "owner"), OWNER) && same(await read(ram.config, OWN, "owner"), OWNER) } : {}),
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  const out = {
    chainId: CHAIN_ID,
    note: `Cloak's post-quantum baseline on Elysium mainnet${REHEARSE ? " (REHEARSAL on a fork: not deployed)" : ""}, on Gloam's post-quantum vault. Kept: today's CloakFactory, CloakConfig and hook, the drop contracts, the burner, the memo board, WHYPE, the PoolManager. Legacy: the launch and ecosystem vaults this set replaced (post-quantum too, moves through CloakVaultMove) and Gloam's old vault (Gloam's move router).`,
    deployer: DEPLOYER, owner: OWNER, treasury: TREASURY, keeper: KEEPER, block: Number(block), endBlock: Number(endBlock),
    gloamVault: PQ.vault, gloamVaultBlock: PQ.block, moveRouter: PQ.moveRouter, proofStage: PQ.proofStage, poseidon2: PQ.poseidon2, pqVerifier, pqShieldVerifier: pqShield,
    CloakLaunchVault: launchVault, CloakLaunchVaultBlock: Number(lvR.blockNumber), CloakLaunchVaultGuard: launchVaultGuard,
    CloakEcosystemVault: ecosystemVault, CloakEcosystemVaultBlock: Number(ecoR.blockNumber), CloakEcosystemVaultGuard: ecosystemVaultGuard,
    CloakVaultMove: { launchVault: moveLaunch, ecosystemVault: moveEco }, withdrawFeeBps: WITHDRAW_FEE_BPS,
    CloakFactory: V2.factory, CloakFactoryPremium: prem.factory, CloakFactoryPremiumBlock: Number(prem.factoryBlock), CloakConfigPremium: prem.config, CloakV4HookPremium: prem.hook,
    CloakFactoryRamses: ram.factory, CloakRamsesSeeder: ram.hook, CloakV4HookRamsesBackup: ram.backupHook, CloakConfigRamses: ram.config, CloakPremiumConfig: premium,
    // each new factory's own vesting deployer (final sweep FS-Q-4: made, but missing from the record and the checks)
    CloakVestingDeployerPremium: prem.vestingDeployer, CloakVestingDeployerRamses: ram.vestingDeployer,
    CloakDropFactory: dropR.contractAddress, CloakDropFactoryBlock: Number(dropR.blockNumber), CloakEscrowDropFactory: escrowDropFactory,
    CloakFundsGate: fundsGate, GloamFundsVerifierFinal: fundsVerifier, CloakReceiptCheck: receiptCheck, GloamReceiptVerifierFinal: receiptVerifier,
    CloakRouter: router, CloakRouterBlock: Number(routerR.blockNumber), CloakRoutePools: routePools, CloakRouterSettings: settings, CloakQuoter: quoter, CloakTradeFee: tradeFee, CloakBuyFee: buyFee,
    otc,
    CloakBatcher: batcherR.contractAddress, CloakBatcherBlock: Number(batcherR.blockNumber), batcherRounds: ROUNDS, CloakReceive: receive, CloakBids: bids,
    cloak: CLOAK, CloakBurner: BURNER.burner, CloakBuyback: buyback, CloakGovernor: governor, CloakGovernorBlock: Number(govR.blockNumber),
    governorRules: { ...Object.fromEntries(Object.entries(GOV).map(([k, v]) => [k, String(v)])), maxLocked: String(GOV_MAX_LOCKED), status: "confirmed (Bob, Dec 11)" },
    buybackLimits: { ...Object.fromEntries(Object.entries(BUYBACK).map(([k, v]) => [k, String(v)])), status: "confirmed (Bob, Dec 11)" },
    // the vaults this set replaced (`pq`: their notes are post-quantum ones, so they're spent with those proofs)
    legacy: { gloamOldVault: PQ.oldVault, ...OLD, pq: true },
    // the replaced set's contracts, for their users' exits (the relay and the site), newest first, and its whole record
    previousRouters: [{ address: PREV.CloakRouter, block: PREV.CloakRouterBlock }, ...(PREV.previousRouters ?? [])],
    previousGovernors: [{ address: PREV.CloakGovernor, block: PREV.CloakGovernorBlock }, ...(PREV.previousGovernors ?? [])],
    previousEscrows: [PREV.CloakBatcher, PREV.CloakBids, PREV.CloakReceive, PREV.CloakFundsGate, ...(PREV.previousEscrows ?? [])],
    replaced: { ...PREV, replaced: undefined },
    ownerStillToAccept: own ? [] : pendingForOwner,
    costHype: formatEther(start - (await pub.getBalance({ address: DEPLOYER }))),
    // the gas itself, and what it costs at mainnet's 0.5 gwei base fee: a fork's cost drifts with its base fee
    gasUsed: gasLog.reduce((a, g) => a + g.gas, 0),
    // which version of this script made the record (the real deploy refuses a rehearsal from another)
    scriptHash: SCRIPT_HASH,
    // how each part was built, for source verification (docs/POSTQUANTUM-MIGRATION.md section 10)
    compiler: COMPILER,
    gloamVaultCode: `ShieldPoolPayments, vendor/gloam ${GLOAM_COMMIT}, matches byte for byte (immutables aside)`,
    costAt05Gwei: formatEther(BigInt(gasLog.reduce((a, g) => a + g.gas, 0)) * 500_000_000n),
  };
  writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
  rmSync(PARTIAL, { force: true });
  console.log(`\n${Object.keys(checks).length} of ${Object.keys(checks).length} checks passed. ${out.gasUsed} gas, ${out.costAt05Gwei} HYPE at 0.5 gwei. Wrote ${OUT.replace(REPO + "/", "")}`);
} finally {
  anvil?.stop();
}
process.exit(0);
