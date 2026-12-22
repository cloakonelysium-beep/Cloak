// Deploys Cloak v2's own launch factory (see deploy-v2-factory.mjs). Shared by the deploy script and part 19.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { concat, encodeAbiParameters, getContractAddress, keccak256, pad, stringToHex, toHex, zeroAddress } from "viem";
import { cloakConfigAbi, cloakFactoryAbi, cloakV4HookAbi } from "@cloakely/sdk";
import { REPO, sendAndLog } from "./lib.mjs";

export const CREATE2_DEPLOYER = "0x4e59b44847b379578588920ca78fbf26c0b4956c";
// CloakV4Hook's permissions, as the low bits of its address: beforeInitialize, beforeAdd/RemoveLiquidity, beforeSwap
const HOOK_FLAGS = (1n << 13n) | (1n << 11n) | (1n << 9n) | (1n << 7n);

const art = (dir, file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, dir, "out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};
// A second hook with the same arguments (another factory, same admin and fees) would mine the first one's salt, so an
// address that already has code is skipped.
async function mineHookSalt(pub, initCode) {
  const bytecodeHash = keccak256(initCode);
  for (let i = 0n; i < 5_000_000n; i++) {
    const salt = pad(toHex(i), { size: 32 });
    const a = getContractAddress({ from: CREATE2_DEPLOYER, salt, bytecodeHash, opcode: "CREATE2" });
    if ((BigInt(a) & 0x3fffn) === HOOK_FLAGS && ((await pub.getCode({ address: a })) ?? "0x") === "0x") return { salt, address: a };
  }
  throw new Error("no salt found");
}

/** The hook's fees unless given: 0.3% base, 10% at listing falling to the base over 5 minutes (in pips, 1e6 = 100%). */
export const DEFAULT_HOOK_FEES = { baseFee: 3000, startFee: 100000, decaySecs: 300 };

/**
 * v2's CloakConfig (the launch fee and bid caps, the treasury, setup ended), CloakV4Hook at a flagged address on
 * `poolManager`, and the factory. Every setting is read back.
 *   - `rules`: { launchFeeBps, perBid, total, capsOn } given explicitly (mainnet), or copied from the CloakConfig at
 *     `copyFrom` (testnet: Cloak v1's).
 *   - `hookFees`: { baseFee, startFee, decaySecs }, fixed in the hook for good.
 *   - `owner`: when set and not the deploy wallet, the config's ownership is offered to it (it then calls
 *     acceptOwnership()); the deploy wallet keeps nothing that can change a rule.
 *   - `ramses`: { factory, positions, whype } (Ramses V3 on this chain): the market is a 2% Ramses pool, opened by
 *     CloakRamsesSeeder (docs/specs/RAMSES-LAUNCHES.md), instead of a v4 pool behind CloakV4Hook. `poolManager` and
 *     `hookFees` are then unused.
 *   - `vaultVerifier`: CloakConfig wants a vault verifier (v1's private layer reads it); v2 has no Cloak vaults, so pass
 *     Gloam's (unused).
 */
/** The config entry claimPrivate reads for the launch vault (CloakAuction.LAUNCH_VAULT). */
export const LAUNCH_VAULT_KIND = stringToHex("launchVault", { size: 32 });

async function deployHook({ pub, wallet, poolManager, hookFees }, label) {
  const { baseFee, startFee, decaySecs } = hookFees;
  const addr = wallet.account.address;
  const hookArt = art("contracts-v4", "CloakV4Hook.sol", "CloakV4Hook");
  const initCode = concat([hookArt.bytecode, encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "uint24" }, { type: "uint32" }], [poolManager, addr, baseFee, startFee, decaySecs])]);
  const mined = await mineHookSalt(pub, initCode);
  await sendAndLog(pub, `deploy ${label} (CREATE2)`, wallet.sendTransaction({ to: CREATE2_DEPLOYER, data: concat([mined.salt, initCode]) }));
  if (((await pub.getCode({ address: mined.address })) ?? "0x") === "0x") throw new Error(`${label} not deployed`);
  return mined.address;
}

/**
 * A Ramses factory's two seeders, CloakRamsesSeeder and its v4 backup hook, made before the factory (pass them to
 * deployV2Factory as `ramsesSeeders`): mainnet's buyback names both, and it's made with the premium factory.
 */
export async function deployRamsesSeeders({ pub, wallet, ramses, poolManager, hookFees = DEFAULT_HOOK_FEES }) {
  const { contractAddress: seeder } = await sendAndLog(pub, "deploy CloakRamsesSeeder", wallet.deployContract({ ...art("contracts", "CloakRamsesSeeder.sol", "CloakRamsesSeeder"), args: [ramses.factory, ramses.positions, ramses.whype, wallet.account.address] }));
  // audit H-04: when someone has set up a launch's Ramses pool in advance, the launch opens on a Cloak v4 pool instead
  return { seeder, backup: await deployHook({ pub, wallet, poolManager, hookFees }, "CloakV4Hook (Ramses backup)") };
}

/** The least share of a launch's raise its pool gets, in bps (docs/RULES.md). Every factory deployed here enforces it. */
export const MIN_POOL_BPS = 5_000;

export async function deployV2Factory({ pub, wallet, treasury, copyFrom, rules, hookFees = DEFAULT_HOOK_FEES, owner, poolManager, vaultVerifier, premium, ramses, ramsesSeeders, feeRecipientAfterHook, launchVault, doorAdmin = zeroAddress }) {
  // `doorAdmin`: who gets the token deployer's one-time door (docs/GLOAK-EXPERIMENT.md). Nobody, unless a deploy names one
  // `launchVault`: Cloak's launch vault (or the address it will land at), registered in the config before setup ends so
  // winners can claim straight into it with claimPrivate (audit L-05). One more send when given.
  // `feeRecipientAfterHook(hook)`: where fees go when that needs the hook's address first (mainnet's buyback sells
  // through the premium hook). Called once the hook is up, then set with setFees while setup is still open: one deploy
  // or more by the callback, and one setFees, before the factory
  // `premium`: a CloakPremiumConfig, for CloakPremiumFactory ($CLOAK holders' 15% boost) instead of CloakFactory
  const addr = wallet.account.address;
  const deploy = async (label, a, args = []) => (await sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...a, args }))).contractAddress;
  const write = (address, abi, functionName, args = []) => sendAndLog(pub, functionName, wallet.writeContract({ address, abi, functionName, args }));
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const POOL_MANAGER = poolManager;
  if (ramses) {
    for (const k of ["factory", "positions", "whype"]) if (((await pub.getCode({ address: ramses[k] })) ?? "0x") === "0x") throw new Error(`no Ramses ${k} at ${ramses[k]}`);
    // audit H-04: a Ramses factory gets a Cloak v4 hook as its backup, so it needs the PoolManager too
    if (!POOL_MANAGER || ((await pub.getCode({ address: POOL_MANAGER })) ?? "0x") === "0x") throw new Error(`no PoolManager at ${POOL_MANAGER} (a Ramses factory's v4 backup needs it)`);
    if (((await pub.getCode({ address: CREATE2_DEPLOYER })) ?? "0x") === "0x") throw new Error("no CREATE2 deployer on this chain");
  } else {
    if (((await pub.getCode({ address: POOL_MANAGER })) ?? "0x") === "0x") throw new Error(`no PoolManager at ${POOL_MANAGER}`);
    if (((await pub.getCode({ address: CREATE2_DEPLOYER })) ?? "0x") === "0x") throw new Error("no CREATE2 deployer on this chain");
  }
  // 1. v2's CloakConfig: the launch fee and bid caps (given, or copied from another config), the treasury, then setup ends
  let launchFeeBps, perBid, total, capsOn;
  let given = rules?.launchFloors ?? null; // the launch floors: given, or copied like the rest
  if (rules) ({ launchFeeBps, perBid, total, capsOn } = { launchFeeBps: Number(rules.launchFeeBps), perBid: BigInt(rules.perBid), total: BigInt(rules.total), capsOn: !!rules.capsOn });
  else {
    if (!copyFrom) throw new Error("pass rules, or copyFrom (a CloakConfig to copy them from)");
    const src = { address: copyFrom, abi: cloakConfigAbi };
    let copied;
    [launchFeeBps, [perBid, total], capsOn, copied] = await Promise.all(["launchFeeBps", "auctionLimit", "depositLimitsOn", "launchFloors"].map((functionName) => pub.readContract({ ...src, functionName })));
    given = { minRaise: copied[0], minLpBps: copied[1] };
  }
  if (launchFeeBps > 300) throw new Error("the launch fee can be at most 3% (300 bps)");
  const { baseFee, startFee, decaySecs } = hookFees;
  if (!(baseFee > 0 && startFee >= baseFee && startFee <= 1_000_000 && decaySecs >= 0)) throw new Error("hook fees: 0 < baseFee <= startFee <= 1e6 pips");
  // CloakConfig wants a vault verifier (v1's private layer reads it); v2 has no Cloak vaults, so it names Gloam's, unused
  const config = await deploy("CloakConfig (v2)", art("contracts", "CloakConfig.sol", "CloakConfig"), [vaultVerifier, treasury]);
  await write(config, cloakConfigAbi, "setFees", [0, launchFeeBps, treasury]);
  if (capsOn) {
    await write(config, cloakConfigAbi, "turnOnDepositLimits");
    await write(config, cloakConfigAbi, "setAuctionLimit", [perBid, total]);
  }
  // Cloak's launch floors: every launch names a minimum raise of at least this much HYPE (under it, the launch fails and
  // every deposit comes back) and gives its pool at least this share of the raise. Raising them later is instant;
  // lowering waits 3 days in public. Always set, and never under the 50% pool share docs/RULES.md promises, whatever the
  // rules or the copied config say.
  const floors = { minRaise: BigInt(given?.minRaise ?? 0), minLpBps: Math.max(Number(given?.minLpBps ?? 0), MIN_POOL_BPS) };
  await write(config, cloakConfigAbi, "setLaunchFloors", [floors.minRaise, floors.minLpBps]);

  // 2. the seeder: the hook at a flagged address, on Uniswap's PoolManager, with its fees fixed for good; or, for
  // Ramses launches, CloakRamsesSeeder on Ramses' factory and position manager
  const seederArt = ramses ? art("contracts", "CloakRamsesSeeder.sol", "CloakRamsesSeeder") : null;
  let hook;
  let backup = zeroAddress;
  if (ramses) {
    ({ seeder: hook, backup } = ramsesSeeders ?? (await deployRamsesSeeders({ pub, wallet, ramses, poolManager: POOL_MANAGER, hookFees })));
  } else {
    hook = await deployHook({ pub, wallet, poolManager: POOL_MANAGER, hookFees }, "CloakV4Hook");
  }
  const seederAbi = ramses ? seederArt.abi : cloakV4HookAbi;
  if (feeRecipientAfterHook) {
    treasury = await feeRecipientAfterHook(hook);
    await write(config, cloakConfigAbi, "setFees", [0, launchFeeBps, treasury]);
  }

  // 3. the factory, with its own vesting deployer and no fee locker (the hook pays creators itself)
  const vd = await deploy("CloakVestingDeployer", art("contracts", "CloakVesting.sol", "CloakVestingDeployer"), [doorAdmin]);
  const factory = premium
    ? await deploy("CloakPremiumFactory", art("contracts", "CloakPremiumFactory.sol", "CloakPremiumFactory"), [config, vd, hook, zeroAddress, premium, backup])
    : await deploy("CloakFactory (v2)", art("contracts", "CloakFactory.sol", "CloakFactory"), [config, vd, hook, zeroAddress, backup]);
  const factoryBlock = await pub.getBlockNumber();
  // the deployer makes tokens and vesting for this factory only (audit H-04)
  await write(vd, art("contracts", "CloakVesting.sol", "CloakVestingDeployer").abi, "setFactory", [factory]);
  await write(hook, seederAbi, "setFactory", [factory]);
  if (backup !== zeroAddress) await write(backup, cloakV4HookAbi, "setFactory", [factory]);
  await write(config, cloakConfigAbi, "addLaunchFactory", [factory]);
  if (launchVault) await write(config, cloakConfigAbi, "register", [LAUNCH_VAULT_KIND, launchVault, 2, await pub.getBlockNumber()]);
  await write(config, cloakConfigAbi, "endSetup");
  // the rules' owner: tightening is instant and loosening waits 3 days in public, so it goes to the owner wallet
  if (owner && !same(owner, addr)) await write(config, cloakConfigAbi, "transferOwnership", [owner]);

  // read back
  const hk = { address: hook, abi: seederAbi };
  if (ramses) {
    const [rf, np, wh, fac, timed, dep, spacing] = await Promise.all(["ramsesFactory", "positions", "whype", "factory", "timedLocks", "deployer", "TICK_SPACING"].map((functionName) => pub.readContract({ ...hk, functionName })));
    if (!same(rf, ramses.factory) || !same(np, ramses.positions) || !same(wh, ramses.whype) || !same(fac, factory) || timed !== false || !same(dep, addr) || Number(spacing) !== 200) throw new Error("Ramses seeder misconfigured");
  } else {
    const [pm, fac, timed] = await Promise.all(["poolManager", "factory", "timedLocks"].map((functionName) => pub.readContract({ ...hk, functionName })));
    if (!same(pm, POOL_MANAGER) || !same(fac, factory) || timed !== false) throw new Error("hook misconfigured");
    if ((BigInt(hook) & 0x3fffn) !== HOOK_FLAGS) throw new Error("hook address has the wrong permission bits");
  }
  const f = { address: factory, abi: cloakFactoryAbi };
  const [fConfig, fSeeder, fTimed, fBackup] = await Promise.all(["config", "seeder", "timedLocks", "backupSeeder"].map((functionName) => pub.readContract({ ...f, functionName })));
  if (!same(fConfig, config) || !same(fSeeder, hook) || fTimed !== false || !same(fBackup, backup)) throw new Error("factory misconfigured");
  if (launchVault && !same(await pub.readContract({ address: config, abi: cloakConfigAbi, functionName: "current", args: [LAUNCH_VAULT_KIND] }), launchVault)) throw new Error("the config doesn't name the launch vault");
  if (backup !== zeroAddress) {
    const [bpm, bfac] = await Promise.all(["poolManager", "factory"].map((functionName) => pub.readContract({ address: backup, abi: cloakV4HookAbi, functionName })));
    if (!same(bpm, POOL_MANAGER) || !same(bfac, factory) || (BigInt(backup) & 0x3fffn) !== HOOK_FLAGS) throw new Error("backup hook misconfigured");
  }
  const c = { address: config, abi: cloakConfigAbi };
  const [fee, rec, setup, lim] = await Promise.all(["launchFeeBps", "feeRecipient", "setupMode", "auctionLimit"].map((functionName) => pub.readContract({ ...c, functionName })));
  if (Number(fee) !== Number(launchFeeBps) || !same(rec, treasury) || setup !== false || lim[0] !== perBid || lim[1] !== total) throw new Error("config misconfigured");
  const [r, b] = await pub.readContract({ ...c, functionName: "launchFloors" });
  if (r !== floors.minRaise || Number(b) !== floors.minLpBps || Number(b) < MIN_POOL_BPS) throw new Error("launch floors misread");
  const door = await pub.readContract({ address: vd, abi: art("contracts", "CloakVesting.sol", "CloakVestingDeployer").abi, functionName: "doorAdmin" });
  if (!same(door, doorAdmin)) throw new Error(`the token deployer's one-time door belongs to ${door}, not ${doorAdmin}`);
  if (!ramses) {
    const fees = await Promise.all(["baseFee", "startFee", "decaySecs"].map((functionName) => pub.readContract({ ...hk, functionName })));
    if (Number(fees[0]) !== baseFee || Number(fees[1]) !== startFee || Number(fees[2]) !== decaySecs) throw new Error("hook fees misread");
  }
  if (owner && !same(owner, addr)) {
    const pending = await pub.readContract({ ...c, functionName: "pendingOwner" });
    if (!same(pending, owner)) throw new Error("config ownership wasn't offered to the owner wallet");
  }
  console.log((ramses ? "  read back: Ramses seeder (Ramses' factory, position manager, WHYPE, 2%), seeder → factory," : "  read back: hook flags and fees, hook → factory,") + " factory → config and seeder, config fees, caps, floors, setup ended, " + (doorAdmin === zeroAddress ? "no one-time door" : `one-time door for ${doorAdmin}`) + (owner && !same(owner, addr) ? ", ownership offered to the owner wallet" : ""));

  return { config, factory, factoryBlock, hook, seeder: hook, backupHook: backup === zeroAddress ? null : backup, ramses: ramses ?? null, vestingDeployer: vd, launchFeeBps, perBid, total, capsOn, hookFees: ramses ? null : hookFees, owner: owner ?? addr, doorAdmin, launchFloors: { minRaise: String(floors.minRaise), minLpBps: floors.minLpBps } };
}
