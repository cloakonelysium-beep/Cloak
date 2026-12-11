// Source-verifies every contract deploy-baseline.mjs put on Elysium testnet, on the testnet explorer (Blockscout), from
// the same builds it deployed: contracts-gloam, contracts (launch side), contracts-v4 (the hook) and Gloam's guard
// (vendor/gloam/contracts). Constructor arguments are read from each creation transaction (the hook, made through the
// CREATE2 deployer, gets them spelled out). A contract already verified is reported and skipped.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/verify-baseline.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { encodeAbiParameters } from "viem";
import { DEFAULT_HOOK_FEES } from "./v2factory.mjs";
import { ELYSIUM_TESTNET_RPC, ENV_PATH, GLOAM_CONTRACTS, REPO } from "./lib.mjs";

const D = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet.json"), "utf8"));
const EXPLORER_API = "https://elysium.kinetiq.xyz/testnet-explorer/api/";
const G = join(REPO, "contracts-gloam");
const C = join(REPO, "contracts");
const V4 = join(REPO, "contracts-v4");
const hookArgs = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "uint24" }, { type: "uint32" }], [D.poolManager, D.deployer, DEFAULT_HOOK_FEES.baseFee, DEFAULT_HOOK_FEES.startFee, DEFAULT_HOOK_FEES.decaySecs]);
const Z = "0x0000000000000000000000000000000000000000";
const VAULTS = { type: "tuple", components: ["launchVault", "launchVault2", "ecosystemVault", "ecosystemVault2", "gloamVault"].map((name) => ({ name, type: "address" })) };
const routerArgs = encodeAbiParameters([VAULTS, ...Array(5).fill({ type: "address" })], [
  { launchVault: D.CloakLaunchVault, launchVault2: Z, ecosystemVault: D.CloakEcosystemVault, ecosystemVault2: Z, gloamVault: D.gloamVault },
  D.poolManager, D.whype, D.CloakV4Hook, D.CloakTradeFee, D.CloakRouterSettings,
]);
const ONLY = process.argv[2]; // one key, to retry it alone

const list = [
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
  const args = ["verify-contract", address, target, "--root", root, "--chain", "99801", "--verifier", "blockscout", "--verifier-url", EXPLORER_API, "--watch"];
  if (o.args) args.push("--constructor-args", o.args);
  else args.push("--guess-constructor-args", "--rpc-url", process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC);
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
