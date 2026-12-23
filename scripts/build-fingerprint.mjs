// One fingerprint of the compiled contracts a mainnet deploy sends, so the machine that deploys is shown to have built
// exactly what was rehearsed. Build first (forge build in contracts, contracts-v4, contracts-gloam and vendor/gloam/contracts):
//   node scripts/build-fingerprint.mjs              # prints it
//   node scripts/build-fingerprint.mjs <expected>   # fails when it isn't that one
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIST = {
  "contracts-gloam": ["CloakRouter", "CloakRoutePools", "CloakRouterSettings", "CloakTradeFee", "CloakQuoter", "CloakBatcher", "CloakBuyback", "CloakGovernor", "CloakLaunchVault", "CloakEcosystemVault", "CloakFundsGate", "CloakReceiptCheck", "GloamFundsVerifierFinal", "GloamReceiptVerifierFinal", "CloakReceive", "CloakBids"],
  contracts: ["CloakConfig", "CloakPremiumConfig", "CloakPremiumFactory", "CloakRamsesSeeder", "CloakVestingDeployer:CloakVesting", "CloakPremiumDropFactory:CloakDropPremium", "CloakPremiumEscrowDropFactory:CloakEscrowDropPremium", "CloakOtcTokenList", "CloakOtcTokenSaleFactory:CloakOtcTokenSale", "CloakDealLink", "CloakWantedPost"],
  "contracts-v4": ["CloakV4Hook"],
  "vendor/gloam/contracts": ["VaultOwnerGuard", "GloamVaultMigrate"],
};
const all = createHash("sha256");
for (const [tree, names] of Object.entries(LIST)) {
  for (const n of names) {
    const [name, file = name] = n.split(":");
    const code = JSON.parse(readFileSync(join(REPO, tree, "out", `${file}.sol`, `${name}.json`), "utf8")).bytecode.object;
    if (!code || code.length < 10) throw new Error(`${name} has no bytecode`);
    const h = createHash("sha256").update(code).digest("hex");
    all.update(`${name}:${h}\n`);
    if (process.env.SHOW) console.log(name, h.slice(0, 16));
  }
}
const got = all.digest("hex");
console.log(got);
if (process.argv[2] && process.argv[2] !== got) {
  console.error(`not the rehearsed build: expected ${process.argv[2]}`);
  process.exit(1);
}
