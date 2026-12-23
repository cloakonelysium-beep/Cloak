// The SDK's mainnet entry (packages/sdk/src/deployments.ts, chain 99901) in the baseline layout, built from the mainnet
// deploy's record, so nothing is copied by hand on launch day:
//   node scripts/mainnet-record.mjs                       # print the entry, from deployments/elysium-mainnet.json
//   node scripts/mainnet-record.mjs --from deployments/elysium-mainnet-baseline.rehearsal.json   # from a rehearsal
//   node scripts/mainnet-record.mjs --write               # put it into deployments.ts in place of today's entry
// e2e-gloam/mainnet-baseline-flows.mjs builds its record with the same function, so what's tested is what ships.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const rd = (f) => JSON.parse(readFileSync(join(REPO, f), "utf8"));

/**
 * The mainnet record in the baseline layout. `R`: the deploy's record (deploy-baseline-mainnet.mjs). `M`: today's
 * mainnet entry (what stays: the earlier factory, $CLOAK, assets, the relayer). `GM`: deployments/elysium-mainnet-gloam.json.
 */
export function buildMainnetRecord(R, M, GM = rd("deployments/elysium-mainnet-gloam.json")) {
  const B = (x) => BigInt(x);
  // a redeploy of the baseline: the vaults it replaced are post-quantum too, with their own blocks, and Gloam's old vault
  // is the one the entry already lists. The first time (Dec 13), all three were from before the baseline
  const again = R.legacy.pq === true;
  const gloamOld = again ? M.gloam.baseline.legacyVaults.find((v) => v.pool.toLowerCase() === R.legacy.gloamOldVault.toLowerCase()) : { pool: M.gloam.gloamVault, poolBlock: M.gloam.block };
  if (!gloamOld) throw new Error("the SDK's mainnet entry doesn't list Gloam's old vault");
  const oldBlock = (k) => B(again ? R.legacy[`${k}Block`] : GM.block);
  const pq = again ? { pq: true } : {};
  return {
    ...M,
    layout: "baseline",
    // the earlier factory stays: its launches are listed, opened and admitted to the new launch vault
    factory: R.CloakFactory,
    token: { governor: R.CloakGovernor, governorBlock: B(R.CloakGovernorBlock), buyback: R.CloakBuyback, burner: R.CloakBurner },
    // premium drops beside the earlier drop contracts (which stay listed)
    premiumDropFactory: R.CloakDropFactory,
    premiumEscrowDropFactory: R.CloakEscrowDropFactory,
    // Cloak OTC (made by the same deploy, Bob, Dec 12)
    ...(R.otc ? { otc: { tokenList: R.otc.tokenList, saleFactory: R.otc.saleFactory, dealLink: R.otc.dealLink, wantedPost: R.otc.wantedPost, block: B(R.otc.block) } } : {}),
    gloam: {
      gloamVault: R.gloamVault,
      memoBoard: M.gloam.memoBoard,
      block: B(R.gloamVaultBlock),
      launchVault: R.CloakLaunchVault,
      launchVaultBlock: B(R.CloakLaunchVaultBlock),
      ecosystemVault: R.CloakEcosystemVault,
      ecosystemVaultBlock: B(R.CloakEcosystemVaultBlock),
      batcherV4: R.CloakBatcher,
      receive: R.CloakReceive,
      bids: R.CloakBids,
      fundsGate: R.CloakFundsGate,
      receiptCheck: R.CloakReceiptCheck,
      whype: M.whype,
      baseline: {
        router: R.CloakRouter,
        routerBlock: B(R.CloakRouterBlock),
        ...(R.previousRouters?.length ? { previousRouters: R.previousRouters.map((r) => ({ address: r.address, block: B(r.block) })) } : {}),
        settings: R.CloakRouterSettings,
        tradeFee: R.CloakTradeFee,
        ...(R.CloakBuyFee ? { buyFee: R.CloakBuyFee } : {}),
        quoter: R.CloakQuoter,
        launchHook: R.CloakV4HookPremium,
        proofStage: R.proofStage,
        moveRouter: R.moveRouter,
        premiumLaunchFactory: R.CloakFactoryPremium,
        premiumLaunchFactoryBlock: B(R.CloakFactoryPremiumBlock),
        ramsesLaunchFactory: R.CloakFactoryRamses,
        ramsesSeeder: R.CloakRamsesSeeder,
        // audit round 3 M-01: the backup hook a griefed Ramses launch opens on, from this deployment's own record
        ...(R.CloakV4HookRamsesBackup ? { ramsesBackupHook: R.CloakV4HookRamsesBackup } : {}),
        ramsesQuoter: "0xAdAe75447D112cfC401C952744de3E6d32456465",
        ramsesWhype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81",
        legacyVaults: [
          { pool: gloamOld.pool, poolBlock: gloamOld.poolBlock, label: "Gloam's old vault", moveRouter: R.moveRouter },
          { pool: R.legacy.launchVault, poolBlock: oldBlock("launchVault"), label: "Cloak's old launch vault", moveRouter: R.CloakVaultMove.launchVault, ...pq },
          { pool: R.legacy.ecosystemVault, poolBlock: oldBlock("ecosystemVault"), label: "Cloak's old ecosystem vault", moveRouter: R.CloakVaultMove.ecosystemVault, ...pq },
        ],
      },
    },
  };
}

/** The record as TypeScript for deployments.ts (bigints as `123n`). */
export function toTs(obj, indent = 4) {
  const pad = (n) => " ".repeat(n);
  const v = (x, n) => {
    if (typeof x === "bigint") return `${x}n`;
    if (typeof x === "string") return JSON.stringify(x);
    if (typeof x === "number" || typeof x === "boolean") return String(x);
    if (x === null || x === undefined) return "undefined";
    if (Array.isArray(x)) return `[${x.map((y) => v(y, n)).join(", ")}]`;
    const ks = Object.entries(x).filter(([, y]) => y !== undefined);
    return `{\n${ks.map(([k, y]) => `${pad(n + 2)}${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${v(y, n + 2)},`).join("\n")}\n${pad(n)}}`;
  };
  return v(obj, indent);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const from = process.argv.includes("--from") ? process.argv[process.argv.indexOf("--from") + 1] : "deployments/elysium-mainnet.json";
  const R = rd(from);
  if (R.chainId !== 99901) throw new Error(`${from} isn't a mainnet record`);
  const { deployments } = await import(join(REPO, "packages/sdk/dist/index.js"));
  const M = deployments[99901];
  // a redeploy replaces the entry of the set before it, and never its own
  if (M.gloam.launchVault.toLowerCase() === R.CloakLaunchVault.toLowerCase()) throw new Error("the SDK's mainnet entry is already this deploy's");
  if (M.layout === "baseline" && M.gloam.launchVault.toLowerCase() !== R.legacy.launchVault.toLowerCase()) throw new Error("the record's old launch vault isn't the one the SDK's mainnet entry uses");
  const rec = buildMainnetRecord(R, M);
  const ts = `  99901: ${toTs(rec, 2)},`;
  if (process.argv.includes("--write")) {
    if (/REHEARSAL/.test(R.note ?? "")) throw new Error("refusing to write a rehearsal's addresses into the SDK");
    const p = join(REPO, "packages/sdk/src/deployments.ts");
    const s = readFileSync(p, "utf8").replace(/  \/\/ Cloak's post-quantum baseline on Elysium mainnet \(.*\n(?=  99901: \{)/, "");
    const start = s.indexOf("  99901: {");
    const end = s.indexOf("\n  },\n", start) + "\n  },\n".length;
    if (start < 0 || end <= start) throw new Error("couldn't find the 99901 entry in deployments.ts");
    writeFileSync(p, s.slice(0, start) + `  // Cloak's post-quantum baseline on Elysium mainnet (${from}, deploy-baseline-mainnet.mjs), on Gloam's post-quantum vault\n` + ts + "\n" + s.slice(end));
    console.log("wrote the 99901 entry into packages/sdk/src/deployments.ts: rebuild the SDK");
  } else console.log(ts);
}
