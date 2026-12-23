// Replaces only mainnet's Ramses launch parts (docs/MAINNET-LAUNCH.md, "Ramses launches, a new set"): CloakConfig,
// CloakRamsesSeeder, its v4 backup hook, CloakVestingDeployer and CloakPremiumFactory. Everything else stays as it is, and
// nobody's money moves. Launch rules are copied from the live Ramses config. Fees go to the treasury, not to CloakBuyback:
// the buyback only knows the seeder and backup hook it was made with, so tokens from this set would wait there unsold.
//
//   node e2e-gloam/deploy-ramses-mainnet.mjs --rehearse   # a copy of mainnet: the deploy, the owner's steps, a sale, the wait
//   RESUME=<factory>: a run that stopped after its five contracts landed: does only the steps still missing on that set.
//   The real deploy needs Bob's go-ahead, his key in DEPLOYER_PK and CLOAK_MAINNET_GO=1, after a clean rehearsal.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeFunctionData, formatEther, http, keccak256, maxUint128, parseAbi, parseEther, parseEventLogs, toHex } from "viem";
import { LAUNCH_VAULT_KIND, deployV2Factory } from "./v2factory.mjs";
import { cloakConfigAbi, cloakV4HookAbi } from "@cloakely/sdk";
import { REPO, assert, chainFor, clients, gasLog, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const CHAIN_ID = 99901;
const rd = (f) => JSON.parse(readFileSync(join(REPO, f), "utf8"));
const LIVE = rd("deployments/elysium-mainnet.json");
const V2 = rd("deployments/elysium-mainnet-v2-factory.json");
const OUT = process.env.REHEARSAL_OUT ?? join(REPO, REHEARSE ? "deployments/elysium-mainnet-ramses.rehearsal.json" : "deployments/elysium-mainnet-ramses.json");
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

if (!REHEARSE) {
  if (process.env.CLOAK_MAINNET_GO !== "1") throw new Error("the mainnet deploy needs Bob's go-ahead: CLOAK_MAINNET_GO=1, after a clean --rehearse");
  if (!process.env.DEPLOYER_PK?.trim()) throw new Error("set DEPLOYER_PK (the mainnet deploy wallet, from the environment, never pasted)");
  const dirty = execFileSync("git", ["-C", REPO, "status", "--porcelain", "--", "contracts", "contracts-v4"], { encoding: "utf8" }).trim();
  if (dirty) throw new Error(`uncommitted contract changes, deploy from a clean checkout of the checked commit:\n${dirty}`);
}
for (const d of ["contracts", "contracts-v4"]) execFileSync("forge", ["build", "--offline", "--skip", "test", "--root", join(REPO, d)], { stdio: "pipe", maxBuffer: 1 << 28 });

let rpcUrl = process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";
let anvil;
let dep;
let own;
const as = async (a) => {
  await rpc(rpcUrl, "anvil_impersonateAccount", [a]);
  await rpc(rpcUrl, "anvil_setBalance", [a, toHex(parseEther("1000"))]);
  return createWalletClient({ chain: chainFor(rpcUrl, CHAIN_ID), account: a, transport: http(rpcUrl) });
};
if (REHEARSE) {
  anvil = await startAnvil({ port: 8631, forkUrl: rpcUrl, chainId: CHAIN_ID });
  rpcUrl = anvil.rpcUrl;
  [dep, own] = [await as(LIVE.deployer), await as(LIVE.owner)];
} else {
  const raw = process.env.DEPLOYER_PK.trim();
  dep = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN_ID).wallet;
}
const pub = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN_ID).pub;
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

const SEEDER = parseAbi(["function ramsesFactory() view returns (address)", "function positions() view returns (address)", "function whype() view returns (address)"]);
const HOOK = parseAbi(["function poolManager() view returns (address)"]);
const CONFIG = parseAbi(["function acceptOwnership()", "function owner() view returns (address)", "function feeRecipient() view returns (address)", "function raiseLaunchFloors(uint128,uint16)", "function launchFloors() view returns (uint128,uint16)"]);
const DELAYED = parseAbi(["function queueSetting(bytes) returns (bytes32,uint256)", "function applySetting(bytes)", "function addFactory(address)", "function addHook(address)", "function removeFactory(address)", "function removeHook(address)", "function isFactory(address) view returns (bool)", "function hookApproved(address) view returns (bool)", "function admitLaunch(address,uint256) returns (address)", "function isLaunchToken(address) view returns (bool)"]);

const SETUP = parseAbi(["function setFactory(address)", "function factory() view returns (address)", "function config() view returns (address)", "function seeder() view returns (address)", "function backupSeeder() view returns (address)", "function vestingDeployer() view returns (address)", "function pendingOwner() view returns (address)"]);

/** Finish a set whose five contracts landed: each step only if the chain says it's missing, then everything read back. */
async function resume(f, poolManager, ramses) {
  const [config, seeder, backup, vd] = await Promise.all(["config", "seeder", "backupSeeder", "vestingDeployer"].map((k) => read(f, SETUP, k)));
  const cfg = (functionName, args = []) => read(config, cloakConfigAbi, functionName, args);
  const send = (address, abi, functionName, args = []) => sendAndLog(pub, functionName, dep.writeContract({ address, abi, functionName, args }));
  for (const a of [vd, seeder, backup]) {
    const now = await read(a, SETUP, "factory");
    if (/^0x0+$/.test(now)) await send(a, SETUP, "setFactory", [f]);
    else if (!same(now, f)) throw new Error(`${a} belongs to another factory`);
  }
  if (await cfg("setupMode")) {
    if (!(await cfg("isLaunchFactory", [f]))) await send(config, cloakConfigAbi, "addLaunchFactory", [f]);
    if (!same(await cfg("current", [LAUNCH_VAULT_KIND]).catch(() => "0x"), LIVE.CloakLaunchVault)) await send(config, cloakConfigAbi, "register", [LAUNCH_VAULT_KIND, LIVE.CloakLaunchVault, 2, await pub.getBlockNumber()]);
    await send(config, cloakConfigAbi, "endSetup");
  }
  if (same(await cfg("owner"), LIVE.deployer) && !same(await read(config, SETUP, "pendingOwner"), LIVE.owner)) await send(config, cloakConfigAbi, "transferOwnership", [LIVE.owner]);

  const old = (functionName) => read(LIVE.CloakConfigRamses, cloakConfigAbi, functionName);
  for (const k of ["launchFeeBps", "auctionLimit", "depositLimitsOn"]) if (String(await cfg(k)) !== String(await old(k))) throw new Error(`${k} isn't the live set's`);
  const floors = await cfg("launchFloors");
  if (Number(floors[1]) < 5000 || floors[0] !== (await old("launchFloors"))[0]) throw new Error("launch floors misread");
  if (await cfg("setupMode")) throw new Error("setup is still open");
  if (!same(await cfg("feeRecipient"), LIVE.treasury) || !(await cfg("isLaunchFactory", [f])) || !same(await cfg("current", [LAUNCH_VAULT_KIND]), LIVE.CloakLaunchVault)) throw new Error("config misconfigured");
  for (const a of [vd, seeder, backup]) if (!same(await read(a, SETUP, "factory"), f)) throw new Error(`${a} isn't tied to the factory`);
  if (!same(await read(seeder, SEEDER, "ramsesFactory"), ramses.factory) || !same(await read(seeder, SEEDER, "positions"), ramses.positions) || !same(await read(seeder, SEEDER, "whype"), ramses.whype)) throw new Error("seeder misconfigured");
  if (!same(await read(backup, HOOK, "poolManager"), poolManager)) throw new Error("backup hook misconfigured");
  if (!same(await read(config, SETUP, "pendingOwner"), LIVE.owner)) throw new Error("ownership wasn't offered to the owner wallet");
  console.log("  read back: the five contracts name each other, same rules as the live set, setup ended, ownership offered to the owner wallet");
  // the factory's own block: the first one with its code
  let [lo, hi] = [BigInt(LIVE.endBlock), await pub.getBlockNumber()];
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (((await pub.getCode({ address: f, blockNumber: mid })) ?? "0x") === "0x") lo = mid + 1n;
    else hi = mid;
  }
  return { config, factory: f, factoryBlock: lo, seeder, backupHook: backup, vestingDeployer: vd };
}

try {
  if (!same(dep.account.address, LIVE.deployer)) throw new Error(`the key is ${dep.account.address}, the mainnet deploy wallet is ${LIVE.deployer}`);
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error("not mainnet");
  const [factory, positions, whype] = await Promise.all(["ramsesFactory", "positions", "whype"].map((f) => read(LIVE.CloakRamsesSeeder, SEEDER, f)));
  const poolManager = await read(LIVE.CloakV4HookRamsesBackup, HOOK, "poolManager");

  const r = process.env.RESUME ? await resume(process.env.RESUME, poolManager, { factory, positions, whype }) : await deployV2Factory({
    pub, wallet: dep, treasury: LIVE.treasury, copyFrom: LIVE.CloakConfigRamses, owner: LIVE.owner, vaultVerifier: LIVE.pqVerifier,
    premium: LIVE.CloakPremiumConfig, ramses: { factory, positions, whype }, poolManager, launchVault: LIVE.CloakLaunchVault,
  });
  const gas = gasLog.reduce((s, g) => s + BigInt(g.gas ?? g.gasUsed ?? 0), 0n);
  const price = await clients(process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz", "0x" + "11".repeat(32), CHAIN_ID).pub.getGasPrice();

  // The owner wallet's calls. Removing the old set drops whatever is queued on that contract, so removals come first
  const add = encodeFunctionData({ abi: DELAYED, functionName: "addFactory", args: [r.factory] });
  const hook = encodeFunctionData({ abi: DELAYED, functionName: "addHook", args: [r.backupHook] });
  const owner = [
    { to: r.config, what: "own the new launch rules", abi: CONFIG, functionName: "acceptOwnership", args: [] },
    { to: LIVE.CloakConfigRamses, what: "close the old Ramses factory: no launch can meet this minimum", abi: CONFIG, functionName: "raiseLaunchFloors", args: [maxUint128, 10_000] },
    { to: LIVE.CloakLaunchVault, what: "drop the old factory", abi: DELAYED, functionName: "removeFactory", args: [LIVE.CloakFactoryRamses] },
    { to: LIVE.CloakRouterSettings, what: "drop the old backup hook", abi: DELAYED, functionName: "removeHook", args: [LIVE.CloakV4HookRamsesBackup] },
    { to: LIVE.CloakLaunchVault, what: "queue the new factory (3 days)", abi: DELAYED, functionName: "queueSetting", args: [add] },
    { to: LIVE.CloakRouterSettings, what: "queue the new backup hook (3 days)", abi: DELAYED, functionName: "queueSetting", args: [hook] },
  ];
  const record = {
    chainId: CHAIN_ID, note: REHEARSE ? "REHEARSAL on a copy of mainnet" : "Mainnet's Ramses launch parts, replaced", CloakFactoryRamses: r.factory, CloakFactoryRamsesBlock: Number(r.factoryBlock),
    CloakRamsesSeeder: r.seeder, CloakV4HookRamsesBackup: r.backupHook, CloakConfigRamses: r.config, CloakVestingDeployerRamses: r.vestingDeployer, feesTo: LIVE.treasury,
    replaced: Object.fromEntries(["CloakFactoryRamses", "CloakRamsesSeeder", "CloakV4HookRamsesBackup", "CloakConfigRamses", "CloakVestingDeployerRamses"].map((k) => [k, LIVE[k]])),
    ownerCalls: owner.map((c) => ({ to: c.to, what: c.what, data: encodeFunctionData(c) })),
    afterThreeDays: [{ to: LIVE.CloakLaunchVault, data: encodeFunctionData({ abi: DELAYED, functionName: "applySetting", args: [add] }) }, { to: LIVE.CloakRouterSettings, data: encodeFunctionData({ abi: DELAYED, functionName: "applySetting", args: [hook] }) }],
  };
  writeFileSync(OUT, JSON.stringify(record, null, 1) + "\n");
  console.log(`  deploy: ${gas} gas, about ${formatEther(gas * price)} HYPE at mainnet's price now`);

  if (REHEARSE) {
    const refused = async (label, p) => assert(await p.then(() => false, () => true), label);
    for (const c of owner) await sendAndLog(pub, `owner: ${c.what}`, own.writeContract({ address: c.to, abi: c.abi, functionName: c.functionName, args: c.args }));
    assert(same(await read(r.config, CONFIG, "owner"), LIVE.owner), "the owner wallet owns the new rules");
    assert(same(await read(r.config, CONFIG, "feeRecipient"), LIVE.treasury), "fees go to the treasury");
    assert(!(await read(LIVE.CloakLaunchVault, DELAYED, "isFactory", [LIVE.CloakFactoryRamses])) && !(await read(LIVE.CloakRouterSettings, DELAYED, "hookApproved", [LIVE.CloakV4HookRamsesBackup])), "the old set is dropped");
    assert(await read(LIVE.CloakLaunchVault, DELAYED, "isFactory", [LIVE.CloakFactoryPremium]), "Uniswap launches are untouched");

    // a sale straight away, during the wait
    const art = (f, n) => JSON.parse(readFileSync(join(REPO, `contracts/out/${f}.sol/${n}.json`), "utf8")).abi;
    const [FA, AA] = [art("CloakPremiumFactory", "CloakPremiumFactory"), art("CloakAuctionPremium", "CloakAuctionPremium")];
    const user = await as("0x00000000000000000000000000000000000b0b01");
    const me = user.account.address;
    const E = 10n ** 18n;
    const now = async () => (await pub.getBlock()).timestamp;
    const jump = async (to) => { await rpc(rpcUrl, "evm_setNextBlockTimestamp", [Number(to)]); await rpc(rpcUrl, "evm_mine"); };
    const sale = async (f) => {
      const t = await now();
      const p = { creator: me, saleSupply: 100_000n * E, lpReserve: 100_000n * E, minPrice: E / 10_000n, tickSize: E / 10_000n, numTicks: 100, commitEnd: t + 3600n, revealEnd: t + 7200n, lpBps: 5000, noRevealPenaltyBps: 2000, lpLockUntil: 0n, tlockRound: 0n, minRaise: 0n };
      const rc = await sendAndLog(pub, "createLaunch", user.writeContract({ address: f, abi: FA, functionName: "createLaunch", args: ["Rehearsal", "RHS", 0n, 0n, p, ""] }));
      return { p, rc };
    };
    await refused("the old factory takes no more launches", sale(LIVE.CloakFactoryRamses));
    const { p, rc } = await sale(r.factory);
    const auction = parseEventLogs({ abi: FA, logs: rc.logs }).map((l) => l.args.auction).find(Boolean);
    const salt = keccak256(toHex("rehearsal"));
    const h = await read(auction, AA, "commitmentOf", [me, 9, 100_000n * E, salt]);
    await sendAndLog(pub, "bid", user.writeContract({ address: auction, abi: AA, functionName: "commit", args: [h, "0x"], value: 100n * E }));
    await jump(p.commitEnd + 1n);
    await sendAndLog(pub, "reveal", user.writeContract({ address: auction, abi: AA, functionName: "reveal", args: [0n, 9, 100_000n * E, salt] }));
    await jump(p.revealEnd + 1n);
    await sendAndLog(pub, "settle", user.writeContract({ address: auction, abi: AA, functionName: "settle", args: [], gas: 30_000_000n }));
    assert((await read(auction, AA, "settled")) && !(await read(auction, AA, "failed")), "a launch works during the wait, on Ramses");
    const token = await read(auction, AA, "token");
    const admit = () => sendAndLog(pub, "admitLaunch", user.writeContract({ address: LIVE.CloakLaunchVault, abi: DELAYED, functionName: "admitLaunch", args: [r.factory, 0n] }));
    const apply = (to, data) => sendAndLog(pub, "applySetting", user.writeContract({ address: to, abi: DELAYED, functionName: "applySetting", args: [data] }));
    await refused("private trading of it waits", admit());
    await refused("the wait can't be skipped", apply(LIVE.CloakLaunchVault, add));
    await jump((await now()) + 3n * 86_400n);
    await apply(LIVE.CloakLaunchVault, add);
    await apply(LIVE.CloakRouterSettings, hook);
    await admit();
    assert(await read(LIVE.CloakLaunchVault, DELAYED, "isLaunchToken", [token]), "after 3 days the launch made during the wait trades privately");
    assert(await read(LIVE.CloakRouterSettings, DELAYED, "hookApproved", [r.backupHook]), "and the router knows the new backup pool");
    console.log("\n  rehearsal passed");
  }
} finally {
  anvil?.stop?.();
}
process.exit(0);
