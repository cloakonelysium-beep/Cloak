// Source-verifies every contract deploy-baseline.mjs put on Elysium testnet, on the testnet explorer (Blockscout), from
// the same builds it deployed: contracts-gloam, contracts (launch side), contracts-v4 (the hook) and Gloam's guard
// (vendor/gloam/contracts). Constructor arguments are read from each creation transaction (the hook, made through the
// CREATE2 deployer, gets them spelled out). A contract already verified is reported and skipped.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/verify-baseline.mjs
//   NET=mainnet NODE_USE_ENV_PROXY=1 node e2e-gloam/verify-baseline.mjs   # deploy-baseline-mainnet.mjs's contracts
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, encodeAbiParameters, http, parseAbi } from "viem";
import { DEFAULT_HOOK_FEES } from "./v2factory.mjs";
import { ELYSIUM_TESTNET_RPC, ENV_PATH, GLOAM_CONTRACTS, REPO } from "./lib.mjs";

const MAINNET = process.env.NET === "mainnet";
const CHAIN = MAINNET ? "99901" : "99801";
const RPC = process.env.RPC_URL ?? (MAINNET ? "https://rpc.elysium.kinetiq.xyz" : ELYSIUM_TESTNET_RPC);
const D = JSON.parse(readFileSync(join(REPO, MAINNET ? "deployments/elysium-mainnet.json" : "deployments/elysium-testnet.json"), "utf8"));
if (MAINNET && (!D.CloakRouter || /REHEARSAL/.test(D.note ?? ""))) throw new Error("deployments/elysium-mainnet.json isn't the post-quantum deploy's record yet");
const EXPLORER_API = MAINNET ? "https://elysium.kinetiq.xyz/explorer/api/" : "https://elysium.kinetiq.xyz/testnet-explorer/api/";
const G = join(REPO, "contracts-gloam");
const C = join(REPO, "contracts");
const V4 = join(REPO, "contracts-v4");
const hookArgs = MAINNET ? null : encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "uint24" }, { type: "uint32" }], [D.poolManager, D.deployer, DEFAULT_HOOK_FEES.baseFee, DEFAULT_HOOK_FEES.startFee, DEFAULT_HOOK_FEES.decaySecs]);
const Z = "0x0000000000000000000000000000000000000000";
const VAULTS = { type: "tuple", components: ["launchVault", "launchVault2", "ecosystemVault", "ecosystemVault2", "gloamVault"].map((name) => ({ name, type: "address" })) };
const routerArgs = MAINNET ? null : encodeAbiParameters([VAULTS, ...Array(6).fill({ type: "address" })], [
  { launchVault: D.CloakLaunchVault, launchVault2: Z, ecosystemVault: D.CloakEcosystemVault, ecosystemVault2: Z, gloamVault: D.gloamVault },
  D.poolManager, D.whype, D.CloakV4Hook, D.CloakTradeFee, D.CloakBuyFee, D.CloakRouterSettings,
]);
const ONLY = process.argv[2]; // one key, to retry it alone

// mainnet: the premium hook (made through the CREATE2 deployer, its arguments read back from its own immutables), the
// router's arguments as deploy-baseline-mainnet.mjs passed them, and the contracts only mainnet's baseline has
const mainnetList = async () => {
  const pub = createPublicClient({ transport: http(RPC) });
  const H = parseAbi(["function poolManager() view returns (address)", "function deployer() view returns (address)", "function baseFee() view returns (uint24)", "function startFee() view returns (uint24)", "function decaySecs() view returns (uint32)"]);
  const hookArgsOf = async (hook) => {
    const r = (fn) => pub.readContract({ address: hook, abi: H, functionName: fn });
    return encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "uint24" }, { type: "uint32" }], [await r("poolManager"), await r("deployer"), await r("baseFee"), await r("startFee"), await r("decaySecs")]);
  };
  const premHookArgs = await hookArgsOf(D.CloakV4HookPremium);
  const pm = await pub.readContract({ address: D.CloakV4HookPremium, abi: H, functionName: "poolManager" });
  const GM = JSON.parse(readFileSync(join(REPO, "deployments/elysium-mainnet-gloam.json"), "utf8"));
  const mRouterArgs = encodeAbiParameters([VAULTS, ...Array(6).fill({ type: "address" })], [
    { launchVault: D.CloakLaunchVault, launchVault2: Z, ecosystemVault: D.CloakEcosystemVault, ecosystemVault2: Z, gloamVault: D.gloamVault },
    pm, GM.whype ?? "0x6521f9729d6c65e5e743de144f5546f334ea7d15", D.CloakV4HookPremium, D.CloakTradeFee, D.CloakBuyFee, D.CloakRouterSettings,
  ]);
  return [
    ["GloamFundsVerifierFinal", G, "src/GloamFundsVerifierFinal.sol:GloamFundsVerifierFinal"],
    ["GloamReceiptVerifierFinal", G, "src/GloamReceiptVerifierFinal.sol:GloamReceiptVerifierFinal"],
    ["CloakFundsGate", G, "src/CloakFundsGate.sol:CloakFundsGate"],
    ["CloakReceiptCheck", G, "src/CloakReceiptCheck.sol:CloakReceiptCheck"],
    ["CloakPremiumConfig", C, "src/CloakPremiumConfig.sol:CloakPremiumConfig"],
    ["CloakConfigPremium", C, "src/CloakConfig.sol:CloakConfig"],
    ["CloakV4HookPremium", V4, "src/CloakV4Hook.sol:CloakV4Hook", { args: premHookArgs }],
    ...(D.CloakV4HookRamsesBackup ? [["CloakV4HookRamsesBackup", V4, "src/CloakV4Hook.sol:CloakV4Hook", { args: await hookArgsOf(D.CloakV4HookRamsesBackup) }]] : []),
    ["CloakFactoryPremium", C, "src/CloakPremiumFactory.sol:CloakPremiumFactory"],
    ["CloakConfigRamses", C, "src/CloakConfig.sol:CloakConfig"],
    ["CloakRamsesSeeder", C, "src/CloakRamsesSeeder.sol:CloakRamsesSeeder"],
    ["CloakFactoryRamses", C, "src/CloakPremiumFactory.sol:CloakPremiumFactory"],
    ["CloakVestingDeployerPremium", C, "src/CloakVesting.sol:CloakVestingDeployer"],
    ["CloakVestingDeployerRamses", C, "src/CloakVesting.sol:CloakVestingDeployer"],
    ["CloakLaunchVault", G, "src/CloakLaunchVault.sol:CloakLaunchVault"],
    ["CloakLaunchVaultGuard", GLOAM_CONTRACTS, "src/VaultOwnerGuard.sol:VaultOwnerGuard"],
    ["CloakEcosystemVault", G, "src/CloakEcosystemVault.sol:CloakEcosystemVault"],
    ["CloakEcosystemVaultGuard", GLOAM_CONTRACTS, "src/VaultOwnerGuard.sol:VaultOwnerGuard"],
    ["CloakVaultMove.launchVault", GLOAM_CONTRACTS, "src/pq/GloamVaultMigrate.sol:GloamVaultMigrate"],
    ["CloakVaultMove.ecosystemVault", GLOAM_CONTRACTS, "src/pq/GloamVaultMigrate.sol:GloamVaultMigrate"],
    ["CloakDropFactory", C, "src/CloakDropPremium.sol:CloakPremiumDropFactory"],
    ["CloakEscrowDropFactory", C, "src/CloakEscrowDropPremium.sol:CloakPremiumEscrowDropFactory"],
    ["CloakBuyback", G, "src/CloakBuyback.sol:CloakBuyback"],
    ["CloakGovernor", G, "src/CloakGovernor.sol:CloakGovernor"],
    ["CloakRouterSettings", G, "src/CloakRouterSettings.sol:CloakRouterSettings"],
    ["CloakTradeFee", G, "src/CloakTradeFee.sol:CloakTradeFee"],
    ["CloakBuyFee", G, "src/CloakTradeFee.sol:CloakTradeFee"],
    ["CloakRoutePools", G, "src/CloakRoutePools.sol:CloakRoutePools"],
    ["CloakRouter", G, "src/CloakRouter.sol:CloakRouter", { libs: [`src/CloakRoutePools.sol:CloakRoutePools:${D.CloakRoutePools}`], args: mRouterArgs }],
    ["CloakQuoter", G, "src/CloakQuoter.sol:CloakQuoter"],
    ["CloakBatcher", G, "src/CloakBatcher.sol:CloakBatcher"],
    ["CloakReceive", G, "src/CloakReceive.sol:CloakReceive"],
    ["CloakBids", G, "src/CloakBids.sol:CloakBids"],
    // OTC, step 10b of the mainnet deploy
    ["otc.tokenList", C, "src/CloakOtcTokenList.sol:CloakOtcTokenList"],
    ["otc.saleFactory", C, "src/CloakOtcTokenSale.sol:CloakOtcTokenSaleFactory"],
    ["otc.dealLink", C, "src/CloakDealLink.sol:CloakDealLink"],
    ["otc.wantedPost", C, "src/CloakWantedPost.sol:CloakWantedPost"],
  ];
};

const list = MAINNET ? await mainnetList() : [
  ["GloamFundsVerifierFinal", G, "src/GloamFundsVerifierFinal.sol:GloamFundsVerifierFinal"],
  ["GloamReceiptVerifierFinal", G, "src/GloamReceiptVerifierFinal.sol:GloamReceiptVerifierFinal"],
  ["CloakFundsGate", G, "src/CloakFundsGate.sol:CloakFundsGate"],
  ["CloakReceiptCheck", G, "src/CloakReceiptCheck.sol:CloakReceiptCheck"],
  ["CloakPremiumConfig", C, "src/CloakPremiumConfig.sol:CloakPremiumConfig"],
  ["CloakConfig", C, "src/CloakConfig.sol:CloakConfig"],
  ["CloakV4Hook", V4, "src/CloakV4Hook.sol:CloakV4Hook", { args: hookArgs }],
  ["CloakVestingDeployer", C, "src/CloakVesting.sol:CloakVestingDeployer"],
  ["CloakFactory", C, "src/CloakPremiumFactory.sol:CloakPremiumFactory"],
  ["CloakLaunchVault", G, "src/CloakLaunchVault.sol:CloakLaunchVault"],
  ["CloakLaunchVaultGuard", GLOAM_CONTRACTS, "src/VaultOwnerGuard.sol:VaultOwnerGuard"],
  ["CloakEcosystemVault", G, "src/CloakEcosystemVault.sol:CloakEcosystemVault"],
  ["CloakEcosystemVaultGuard", GLOAM_CONTRACTS, "src/VaultOwnerGuard.sol:VaultOwnerGuard"],
  ["CloakDropFactory", C, "src/CloakDropPremium.sol:CloakPremiumDropFactory"],
  ["CloakEscrowDropFactory", C, "src/CloakEscrowDropPremium.sol:CloakPremiumEscrowDropFactory"],
  ["CloakBuyback", G, "src/CloakBuyback.sol:CloakBuyback"],
  ["CloakGovernor", G, "src/CloakGovernor.sol:CloakGovernor"],
  ["CloakRouterSettings", G, "src/CloakRouterSettings.sol:CloakRouterSettings"],
  ["CloakTradeFee", G, "src/CloakTradeFee.sol:CloakTradeFee"],
    ["CloakBuyFee", G, "src/CloakTradeFee.sol:CloakTradeFee"],
  ["CloakRoutePools", G, "src/CloakRoutePools.sol:CloakRoutePools"],
  // linked to CloakRoutePools: arguments spelled out, since forge's own compare (when guessing them) compiles with the
  // library set and so differs from the deployed code in its metadata
  ["CloakRouter", G, "src/CloakRouter.sol:CloakRouter", { libs: [`src/CloakRoutePools.sol:CloakRoutePools:${D.CloakRoutePools}`], args: routerArgs }],
  ["CloakQuoter", G, "src/CloakQuoter.sol:CloakQuoter"],
  ["CloakBatcher", G, "src/CloakBatcher.sol:CloakBatcher"],
  ["CloakReceive", G, "src/CloakReceive.sol:CloakReceive"],
  ["CloakBids", G, "src/CloakBids.sol:CloakBids"],
  // Cloak OTC (deploy-otc.mjs --baseline)
  ["otc.tokenList", C, "src/CloakOtcTokenList.sol:CloakOtcTokenList"],
  ["otc.saleFactory", C, "src/CloakOtcTokenSale.sol:CloakOtcTokenSaleFactory"],
  ["otc.dealLink", C, "src/CloakDealLink.sol:CloakDealLink"],
  ["otc.wantedPost", C, "src/CloakWantedPost.sol:CloakWantedPost"],
];

const env = { ...process.env, PATH: ENV_PATH };
let ok = 0;
const failed = [];
for (const [key, root, target, o = {}] of list) {
  if (ONLY && key !== ONLY) continue;
  const address = key.split(".").reduce((o, k) => o?.[k], D);
  if (!address) continue;
  const args = ["verify-contract", address, target, "--root", root, "--chain", CHAIN, "--verifier", "blockscout", "--verifier-url", EXPLORER_API, "--watch"];
  if (o.args) args.push("--constructor-args", o.args);
  else args.push("--guess-constructor-args", "--rpc-url", RPC);
  for (const l of o.libs ?? []) args.push("--libraries", l);
  try {
    const out = execFileSync("forge", args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const done = /Pass - Verified|already verified|Contract successfully verified/i.test(out);
    console.log(`  ${done ? "ok  " : "??  "} ${key} ${address}${done ? "" : `\n${out.trim().split("\n").slice(-3).join("\n")}`}`);
    if (done) ok++;
    else failed.push(key);
  } catch (e) {
    const text = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    if (/already verified/i.test(text)) {
      console.log(`  ok   ${key} ${address} (already verified)`);
      ok++;
    } else {
      console.log(`  FAIL ${key} ${address}\n${text.trim().split("\n").slice(-4).join("\n")}`);
      failed.push(key);
    }
  }
}
console.log(`\n${ok} of ${ONLY ? 1 : list.length} verified${failed.length ? `; not: ${failed.join(", ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
