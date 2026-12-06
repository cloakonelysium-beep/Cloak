// The CI branch's new stack on a fork of Elysium MAINNET, as mainnet will have it (shared by part30 and the stress run):
// Gloam lists $CLOAK in its real vault (its timelock made due, so the chain clock stays on drand's real time), then
// CloakPremiumConfig, premium launches, the premium drop and escrow factories, launch vault 2 (premium factory only) and
// ecosystem vault 2 at 0% under their guards, CloakBuyback on $CLOAK's Montra pool, CloakRouterSettings (the premium
// hook and Montra's hook), CloakTradeFee (0.25% to the buyback), CloakRouterV5 and the second CloakGloamBids, with
// mainnet's roles, every setting read back.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeAbiParameters, encodeFunctionData, http, keccak256, parseAbi, parseEther, toHex, zeroAddress } from "viem";
import { deployments } from "@cloakely/sdk";
import { deployV2Factory } from "./v2factory.mjs";
import { REPO, assert, chainFor, gloamArtifact, ourArtifact, rpc, sendAndLog } from "./lib.mjs";

export const MAINNET = 99901;
export const D = deployments[MAINNET];
export const G = D.gloam;
const rd = (f) => JSON.parse(readFileSync(join(REPO, "deployments", f), "utf8"));
export const GM = rd("elysium-mainnet-gloam.json");
export const V2 = rd("elysium-mainnet-v2-factory.json");
export const BURNER = rd("elysium-mainnet-burner.json").burner;
export const DEPLOYER = V2.hookAdmin; // the mainnet deploy wallet (0xBCB8)
export const OWNER = V2.owner; // mainnet's owner wallet (0x430c): admin, pauser, guard controller
export const TREASURY = V2.treasury; // 0xBB5D
export const CLOAK = D.cloak.token;
export const MONTRA_HOOK = D.cloak.pool.hooks;
export const USDC = D.assets.find((a) => a.symbol === "USDC").token;
export const KNTQ = D.assets.find((a) => a.symbol === "KNTQ").token;
export const GLOAM_GUARD = "0x268D7CAd645282D1e77461b5B2dd997bd54eFAf5";
export const ONE = 10n ** 18n;
/** Ramses V3 on Elysium mainnet (https://www.ramses.xyz/docs/contract-addresses, checked on chain Dec 5). */
export const RAMSES = {
  factory: "0x29cd8852FF040CfE74fb20277A121eD1293AFb41",
  positions: "0x6F17dB548544a19162E82b20c67aBee99960a89a",
  quoter: "0xAdAe75447D112cfC401C952744de3E6d32456465",
  whype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81",
};
/** An artifact with a library's address put in place of its link placeholder (`file:Name`, as solc keys it). */
export function linkLibrary(a, fqName, address) {
  const placeholder = "__$" + keccak256(toHex(fqName)).slice(2, 36) + "$__";
  if (!a.bytecode.includes(placeholder)) throw new Error(`no link placeholder for ${fqName}`);
  return { ...a, bytecode: a.bytecode.split(placeholder).join(address.slice(2).toLowerCase()) };
}
export const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
export const v1 = (file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};
export const ERC20 = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)"]);
const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)", "function setDepositLimit(address asset, uint128 perDeposit, uint128 total)"]);
const GGUARD = parseAbi(["function queueChange(bytes call) returns (bytes32, uint256)", "function executeChange(bytes call)"]);

/** Impersonate `addr` on the fork, with gas money. */
export async function impersonate(rpcUrl, addr) {
  await rpc(rpcUrl, "anvil_impersonateAccount", [addr]);
  await rpc(rpcUrl, "anvil_setBalance", [addr, "0x" + parseEther("1000").toString(16)]);
  return createWalletClient({ chain: chainFor(rpcUrl, MAINNET), account: addr, transport: http(rpcUrl) });
}

/** Deploy the stack on the fork at `rpcUrl` (keeper: the buyback's keeper). Returns every address. */
export async function deployMainnetV5({ pub, rpcUrl, keeper, timings = {}, ramses = false }) {
  const as = (a) => impersonate(rpcUrl, a);
  // ── 1. Gloam lists $CLOAK in its vault (what Bob and Gloam are arranging), through its own timelock ──────────────
  const gloam = await as((await pub.readContract({ address: GLOAM_GUARD, abi: parseAbi(["function controller() view returns (address)"]), functionName: "controller" })));
  const listCall = encodeFunctionData({ abi: LIMIT, functionName: "setDepositLimit", args: [CLOAK, 5_000_000n * ONE, 500_000_000n * ONE] });
  if ((await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [CLOAK] }))[1] === 0n) {
    await sendAndLog(pub, "Gloam queues $CLOAK's listing", gloam.writeContract({ address: GLOAM_GUARD, abi: GGUARD, functionName: "queueChange", args: [listCall] }));
    const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [keccak256(listCall), 1n])); // changeEta, slot 1
    await rpc(rpcUrl, "anvil_setStorageAt", [G.gloamVault, slot, "0x" + BigInt(Number((await pub.getBlock()).timestamp) - 60).toString(16).padStart(64, "0")]);
    await sendAndLog(pub, "Gloam executes it", gloam.writeContract({ address: GLOAM_GUARD, abi: GGUARD, functionName: "executeChange", args: [listCall] }));
  }
  assert((await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [CLOAK] }))[1] > 0n, "$CLOAK is listed in Gloam's real vault (on the fork), chain clock still on real time");

  // ── 2. the new stack, with mainnet's settings ────────────────────────────────────────────────────────────────
  const t1 = performance.now();
  const dep = await as(DEPLOYER);
  const deploy = async (label, a, args = []) => (await sendAndLog(pub, `deploy ${label}`, dep.deployContract({ ...a, args }))).contractAddress;
  const write = (w, address, abi, functionName, args = []) => sendAndLog(pub, functionName, w.writeContract({ address, abi, functionName, args }));
  const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

  const PC = v1("CloakPremiumConfig.sol", "CloakPremiumConfig");
  const premium = await deploy("CloakPremiumConfig (15%, 1M $CLOAK)", PC, [CLOAK, G.fundsGate, OWNER, 1500, 1_000_000n * ONE]);
  const prem = await deployV2Factory({ pub, wallet: dep, treasury: TREASURY, copyFrom: V2.config, owner: OWNER, poolManager: D.poolManager, vaultVerifier: GM.verifier, premium });
  // `ramses`: the second premium factory, launching into 2% Ramses pools (docs/specs/RAMSES-LAUNCHES.md), deployed before
  // launch vault 2 so the vault lists it from the start (on mainnet, adding it later waits 3 days in public)
  const ram = ramses ? await deployV2Factory({ pub, wallet: dep, treasury: TREASURY, copyFrom: V2.config, owner: OWNER, vaultVerifier: GM.verifier, premium, ramses: RAMSES }) : null;
  const lv2Factories = ram ? [prem.factory, ram.factory] : [prem.factory];
  const dropFactory = await deploy("CloakPremiumDropFactory", v1("CloakDropPremium.sol", "CloakPremiumDropFactory"), [V2.config, premium, "https://oncloak.xyz/api/nft/"]);
  const escrowFactory = await deploy("CloakPremiumEscrowDropFactory", v1("CloakEscrowDropPremium.sol", "CloakPremiumEscrowDropFactory"), [V2.config, premium]);

  const LV2 = ourArtifact("CloakLaunchVault2.sol", "CloakLaunchVault2");
  const EV2 = ourArtifact("CloakEcosystemVault2.sol", "CloakEcosystemVault2");
  const guardArt = gloamArtifact("VaultOwnerGuard.sol", "VaultOwnerGuard");
  // the first launch vault's per-launch caps, read from the chain, hard bounds at 10 times
  const per = parseEther("1000000000");
  const total = parseEther("100000000000");
  const lv2 = await deploy(ram ? "CloakLaunchVault2 (premium and Ramses factories)" : "CloakLaunchVault2 (premium factory only)", LV2, [GM.poseidon, GM.verifier, OWNER, OWNER, lv2Factories, per, total, per * 10n, total * 10n]);
  const ev2 = await deploy("CloakEcosystemVault2", EV2, [GM.poseidon, GM.verifier, G.launchVault, lv2, G.ecosystemVault, G.gloamVault, OWNER]);
  const guards = {};
  const ownerW = await as(OWNER);
  for (const [v, abi, label] of [[lv2, LV2.abi, "launch vault 2"], [ev2, EV2.abi, "ecosystem vault 2"]]) {
    await write(dep, v, abi, "setShieldVerifier", [GM.shieldVerifier]);
    await write(dep, v, abi, "setWithdrawFee", [0, TREASURY]); // mainnet: 0% (RULES.md)
    await write(dep, v, abi, "turnOnDepositLimits");
    await write(dep, v, abi, "endSetup");
    const g = await deploy(`VaultOwnerGuard (${label})`, guardArt, [v, OWNER]);
    await write(dep, v, abi, "transferOwnership", [g]);
    await write(ownerW, g, guardArt.abi, "acceptVaultOwnership"); // the guard's controller, the owner wallet
    guards[label] = g;
  }
  const lv2Block = await pub.getBlockNumber();

  const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback");
  const buyback = await deploy("CloakBuyback (Montra pool)", BB, [
    {
      cloak: CLOAK, treasury: TREASURY, burner: BURNER, poolManager: D.poolManager, whype: zeroAddress, keeper: keeper.account.address,
      poolFee: D.cloak.pool.fee, poolTickSpacing: D.cloak.pool.tickSpacing, poolHooks: MONTRA_HOOK, sellHookA: prem.hook, sellHookB: MONTRA_HOOK,
      maxPerBuy: parseEther("0.1"), maxPerDay: parseEther("0.5"), minGap: 3600, maxImpactBps: 50, maxDeviationBps: 100, maxSlippageBps: 300, obsGap: 300, window: 1800, minObs: 4,
    },
  ]);
  const ST = ourArtifact("CloakRouterSettings.sol", "CloakRouterSettings");
  // Ramses' V3 factory approved from the start, its pools found by tick spacing (docs/specs/RAMSES-LAUNCHES.md, part 3)
  const settings = await deploy("CloakRouterSettings (premium hook, Montra's hook, Ramses V3)", ST, [OWNER, [prem.hook, MONTRA_HOOK], [], [], [RAMSES.factory], [1], [RAMSES.whype]]);
  const TF = ourArtifact("CloakTradeFee.sol", "CloakTradeFee");
  const tradeFee = await deploy("CloakTradeFee (0.25%, to the buyback)", TF, [OWNER, buyback, 25]);
  // the router's V2 and CL swaps live in a linked library (CloakRoutePools), deployed first and linked in
  const POOLS = ourArtifact("CloakRoutePools.sol", "CloakRoutePools");
  const routePools = await deploy("CloakRoutePools (library)", POOLS);
  const RV = linkLibrary(ourArtifact("CloakRouterV5.sol", "CloakRouterV5"), "src/CloakRoutePools.sol:CloakRoutePools", routePools);
  const vaults = { launchVault: G.launchVault, launchVault2: lv2, ecosystemVault: G.ecosystemVault, ecosystemVault2: ev2, gloamVault: G.gloamVault };
  const router = await deploy("CloakRouterV5", RV, [vaults, D.poolManager, G.whype, D.v4Hook, tradeFee, settings]);
  const routerBlock = await pub.getBlockNumber();
  const premiumBids = await deploy("CloakGloamBids (launch vault 2)", ourArtifact("CloakGloamBids.sol", "CloakGloamBids"), [lv2, G.gloamVault]);
  timings.deploySeconds = Math.round((performance.now() - t1) / 1000);

  const checks = {
    "premium: 15% for 1M $CLOAK, the live funds gate, owned by the owner wallet": (await read(premium, PC.abi, "current"))[0] === 1500 && same(await read(premium, PC.abi, "gate"), G.fundsGate) && same(await read(premium, PC.abi, "owner"), OWNER),
    [`launch vault 2: the premium factory${ram ? " and the Ramses factory" : " only"}, admin and pauser the owner wallet, setup ended, 0% fee, owned by its guard`]:
      (await Promise.all(lv2Factories.map((f) => read(lv2, LV2.abi, "isFactory", [f])))).every(Boolean) && !(await read(lv2, LV2.abi, "isFactory", [V2.factory])) && Number(await read(lv2, LV2.abi, "factoriesCount")) === lv2Factories.length &&
      same(await read(lv2, LV2.abi, "admin"), OWNER) && same(await read(lv2, LV2.abi, "launchPauser"), OWNER) && (await read(lv2, LV2.abi, "setupMode")) === false &&
      Number(await read(lv2, LV2.abi, "withdrawFeeBps")) === 0 && same(await read(lv2, LV2.abi, "owner"), guards["launch vault 2"]),
    "ecosystem vault 2: its neighbours, 0% fee, setup ended, owned by its guard":
      same(await read(ev2, EV2.abi, "gloamVault"), G.gloamVault) && same(await read(ev2, EV2.abi, "launchVault2"), lv2) && Number(await read(ev2, EV2.abi, "withdrawFeeBps")) === 0 &&
      (await read(ev2, EV2.abi, "setupMode")) === false && same(await read(ev2, EV2.abi, "owner"), guards["ecosystem vault 2"]),
    "both guards: the owner wallet controls them": same(await read(guards["launch vault 2"], guardArt.abi, "controller"), OWNER) && same(await read(guards["ecosystem vault 2"], guardArt.abi, "controller"), OWNER),
    "settings: the premium hook and Montra's hook, 3 hops, the owner wallet as admin": (await read(settings, ST.abi, "hookApproved", [prem.hook])) && (await read(settings, ST.abi, "hookApproved", [MONTRA_HOOK])) && Number(await read(settings, ST.abi, "maxHops")) === 3 && same(await read(settings, ST.abi, "admin"), OWNER),
    "trade fee: 0.25% to the buyback, owned by the owner wallet": same((await read(tradeFee, TF.abi, "current"))[1], buyback) && Number((await read(tradeFee, TF.abi, "current"))[0]) === 25 && same(await read(tradeFee, TF.abi, "owner"), OWNER),
    "router: every vault, the PoolManager, Cloak's WHYPE, v2's hook, the fee and the settings":
      same(await read(router, RV.abi, "launchVault2"), lv2) && same(await read(router, RV.abi, "ecosystemVault2"), ev2) && same(await read(router, RV.abi, "gloamVault"), G.gloamVault) &&
      same(await read(router, RV.abi, "weth"), G.whype) && same(await read(router, RV.abi, "tradeFees"), tradeFee) && same(await read(router, RV.abi, "settings"), settings),
    "router: HYPE, USDC, KNTQ and $CLOAK live in Gloam's vault": (await Promise.all([zeroAddress, USDC, KNTQ, CLOAK].map((a) => read(router, RV.abi, "vaultFor", [a])))).every((v) => same(v, G.gloamVault)),
    "router: Montra's $CLOAK pool is allowed": await read(router, RV.abi, "poolAllowed", [{ currency0: zeroAddress, currency1: CLOAK, fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing, hooks: MONTRA_HOOK }]),
  };
  for (const [k, ok] of Object.entries(checks)) assert(ok, k);
  console.log(`  deployed and read back in ${timings.deploySeconds} s`);

  return { premium, prem, ram, dropFactory, escrowFactory, lv2, ev2, lv2Block, guards, buyback, BB, settings, tradeFee, router, routerBlock, premiumBids };
}
