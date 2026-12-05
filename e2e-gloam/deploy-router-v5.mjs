// Router V5 on Elysium testnet (docs/specs/VAULTS-AND-ROUTER.md sections 2, 3 and 3.3):
//   1. premium launches: a CloakConfig copied from v2's, a new CloakV4Hook at a flagged address and CloakPremiumFactory
//      (reading the premium settings already on testnet: 15% boost for 1M tCLOAK);
//   2. CloakLaunchVault2, admitting v2's factory and the premium factory, under its own VaultOwnerGuard;
//   3. CloakEcosystemVault2 (lists like Gloam's vault, 3-day timelock), under its own VaultOwnerGuard;
//   4. CloakRouterSettings (the premium hook approved from the start), a CloakTradeFee paying CloakBuyback, and
//      CloakRouterV5 over every vault.
// Every setting is read back. The deploy wallet is the testnet owner wallet, so it keeps the admin and guard roles.
//
//   node e2e-gloam/deploy-router-v5.mjs --rehearse                  # a fork of testnet, as the owner wallet, writes nothing
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK=$TESTNET_MAIN_PK node e2e-gloam/deploy-router-v5.mjs   # testnet, writes deployments/elysium-testnet-router-v5.json
//
// Build first: forge build in contracts, contracts-v4 and contracts-gloam.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseEther } from "viem";
import { deployV2Factory } from "./v2factory.mjs";
import { linkLibrary } from "./mainnet-v5-stack.mjs";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, gloamArtifact, ourArtifact, refuseRedeploy, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const CHAIN_ID = 99801;
// The new vaults' withdrawal fee. Testnet: 0.5%. MAINNET MUST BE 0: Cloak's launch and ecosystem vaults charge
// nothing to withdraw there (docs/RULES.md, "Withdrawal fee"); Cloak's fee is the trade fee. (Access review, Dec 4.)
const WITHDRAW_FEE_BPS = 50;
const OUT = join(REPO, "deployments/elysium-testnet-router-v5.json");
const rd = (f) => JSON.parse(readFileSync(join(REPO, "deployments", f), "utf8"));
const G = rd("elysium-testnet-gloam.json");
const V2 = rd("elysium-testnet-v2-factory.json");
const P = rd("elysium-testnet-premium.json");
const T = rd("elysium-testnet-token.json");
const OWNER = G.pauser; // the testnet owner wallet
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8595, forkUrl: rpcUrl, chainId: CHAIN_ID });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("1000000000").toString(16)]); // a fork: gas estimates on ArbOS can be large
  const base = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN_ID);
  me = { pub: base.pub, wallet: createWalletClient({ chain: chainFor(rpcUrl, CHAIN_ID), account: OWNER, transport: http(rpcUrl) }), address: OWNER };
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK (the testnet main wallet, from the environment, never pasted)");
  const c = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN_ID);
  me = { pub: c.pub, wallet: c.wallet, address: c.account.address };
}
const { pub, wallet } = me;
const deploy = async (label, a, args = []) => (await sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...a, args, account: wallet.account }))).contractAddress;
const write = (address, abi, functionName, args = []) => sendAndLog(pub, functionName, wallet.writeContract({ address, abi, functionName, args, account: wallet.account }));
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

try {
  if (!same(me.address, OWNER)) throw new Error(`the key is ${me.address}, the testnet owner wallet is ${OWNER}`);
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error("not testnet");
  await refuseRedeploy(pub, OUT, ["router", "launchVault2", "ecosystemVault2"], REHEARSE);
  for (const [k, a] of Object.entries({ gloamVault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, premium: P.premium, buyback: T.buyback, v2Factory: V2.factory, v2Config: V2.config })) {
    if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} has no code at ${a}`);
  }
  const start = await pub.getBalance({ address: me.address });
  const block = await pub.getBlockNumber();
  console.log(`router V5 on ${REHEARSE ? "a fork of " : ""}testnet from ${me.address}, block ${block}`);

  // 1. premium launches: their own config (copied from v2's), hook and factory
  const prem = await deployV2Factory({ pub, wallet, treasury: OWNER, copyFrom: V2.config, owner: OWNER, poolManager: G.poolManager, vaultVerifier: G.verifier, premium: P.premium });

  // 2. launch vault 2: v2's factory and the premium factory, the first vault's caps, hard bounds at 10 times.
  //    v2's factory was removed from it on Dec 4 (premium launches only, Bob): on MAINNET, list the premium factory alone.
  const LV2 = ourArtifact("CloakLaunchVault2.sol", "CloakLaunchVault2");
  const per = parseEther("1000000000");
  const total = parseEther("100000000000");
  const lv2 = await deploy("CloakLaunchVault2", LV2, [G.poseidon, G.verifier, OWNER, OWNER, [V2.factory, prem.factory], per, total, per * 10n, total * 10n]);
  const guardArt = gloamArtifact("VaultOwnerGuard.sol", "VaultOwnerGuard");
  async function wireAndGuard(v, abi, label) {
    await write(v, abi, "setShieldVerifier", [G.shieldVerifier]);
    await write(v, abi, "setWithdrawFee", [WITHDRAW_FEE_BPS, OWNER]);
    await write(v, abi, "turnOnDepositLimits");
    await write(v, abi, "endSetup");
    const g = await deploy(`VaultOwnerGuard (${label})`, guardArt, [v, OWNER]);
    await write(v, abi, "transferOwnership", [g]);
    await write(g, guardArt.abi, "acceptVaultOwnership");
    return g;
  }
  const lv2Guard = await wireAndGuard(lv2, LV2.abi, "launch vault 2");
  const lv2Block = await pub.getBlockNumber();

  // 3. ecosystem vault 2: lists like Gloam's
  const EV2 = ourArtifact("CloakEcosystemVault2.sol", "CloakEcosystemVault2");
  const ev2 = await deploy("CloakEcosystemVault2", EV2, [G.poseidon, G.verifier, G.launchVault, lv2, G.ecosystemVault, G.gloamVault, OWNER]);
  const ev2Guard = await wireAndGuard(ev2, EV2.abi, "ecosystem vault 2");
  const ev2Block = await pub.getBlockNumber();

  // 4. the router's settings, Cloak's fee to the buyback, and the router
  const ST = ourArtifact("CloakRouterSettings.sol", "CloakRouterSettings");
  const settings = await deploy("CloakRouterSettings", ST, [OWNER, [prem.hook], [], [], [], [], []]); // no CL factory: Ramses has no testnet
  const TF = ourArtifact("CloakTradeFee.sol", "CloakTradeFee");
  const tradeFee = await deploy("CloakTradeFee (to the buyback)", TF, [OWNER, T.buyback, 25]);
  // the router's V2 and CL swaps are a linked library (CloakRoutePools), deployed first
  const routePools = await deploy("CloakRoutePools (library)", ourArtifact("CloakRoutePools.sol", "CloakRoutePools"));
  const RV = linkLibrary(ourArtifact("CloakRouterV5.sol", "CloakRouterV5"), "src/CloakRoutePools.sol:CloakRoutePools", routePools);
  const vaults = { launchVault: G.launchVault, launchVault2: lv2, ecosystemVault: G.ecosystemVault, ecosystemVault2: ev2, gloamVault: G.gloamVault };
  const router = await deploy("CloakRouterV5", RV, [vaults, G.poolManager, G.whype, G.v4Hook, tradeFee, settings]);
  const routerBlock = await pub.getBlockNumber();

  // read back
  const checks = {
    "launch vault 2: both factories, caps, admin and pauser, setup ended, owned by its guard":
      (await read(lv2, LV2.abi, "isFactory", [V2.factory])) &&
      (await read(lv2, LV2.abi, "isFactory", [prem.factory])) &&
      (await read(lv2, LV2.abi, "launchPerDeposit")) === per &&
      (await read(lv2, LV2.abi, "launchTotal")) === total &&
      same(await read(lv2, LV2.abi, "admin"), OWNER) &&
      same(await read(lv2, LV2.abi, "launchPauser"), OWNER) &&
      (await read(lv2, LV2.abi, "setupMode")) === false &&
      same(await read(lv2, LV2.abi, "owner"), lv2Guard),
    "ecosystem vault 2: its neighbours, pauser, setup ended, owned by its guard":
      same(await read(ev2, EV2.abi, "launchVault"), G.launchVault) &&
      same(await read(ev2, EV2.abi, "launchVault2"), lv2) &&
      same(await read(ev2, EV2.abi, "ecosystemVault1"), G.ecosystemVault) &&
      same(await read(ev2, EV2.abi, "gloamVault"), G.gloamVault) &&
      (await read(ev2, EV2.abi, "setupMode")) === false &&
      same(await read(ev2, EV2.abi, "owner"), ev2Guard),
    "settings: the premium hook approved, 3 hops, the owner as admin":
      (await read(settings, ST.abi, "hookApproved", [prem.hook])) && Number(await read(settings, ST.abi, "maxHops")) === 3 && same(await read(settings, ST.abi, "admin"), OWNER),
    "trade fee: 0.25% to the buyback": same((await read(tradeFee, TF.abi, "current"))[1], T.buyback) && Number((await read(tradeFee, TF.abi, "current"))[0]) === 25,
    "router: every vault, the pool manager, WHYPE, Cloak's hook, the fee and the settings":
      same(await read(router, RV.abi, "vault"), G.launchVault) &&
      same(await read(router, RV.abi, "launchVault2"), lv2) &&
      same(await read(router, RV.abi, "ecosystemVault"), G.ecosystemVault) &&
      same(await read(router, RV.abi, "ecosystemVault2"), ev2) &&
      same(await read(router, RV.abi, "gloamVault"), G.gloamVault) &&
      same(await read(router, RV.abi, "poolManager"), G.poolManager) &&
      same(await read(router, RV.abi, "weth"), G.whype) &&
      same(await read(router, RV.abi, "allowedHook"), G.v4Hook) &&
      same(await read(router, RV.abi, "tradeFees"), tradeFee) &&
      same(await read(router, RV.abi, "settings"), settings),
    "router: HYPE lives in the test vault": same(await read(router, RV.abi, "vaultFor", ["0x0000000000000000000000000000000000000000"]), G.gloamVault),
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  const out = {
    chainId: CHAIN_ID,
    note: "Router V5 on testnet (docs/specs/VAULTS-AND-ROUTER.md): premium launches (their own config, hook and CloakPremiumFactory), CloakLaunchVault2 (v2's factory and the premium factory), CloakEcosystemVault2 (lists through its 3-day timelock), CloakRouterSettings, a CloakTradeFee paying CloakBuyback, and CloakRouterV5 over every vault. Testnet only.",
    block: Number(block),
    premiumLaunches: { config: prem.config, factory: prem.factory, factoryBlock: Number(prem.factoryBlock), v4Hook: prem.hook, vestingDeployer: prem.vestingDeployer, premium: P.premium },
    launchVault2: lv2,
    launchVault2Guard: lv2Guard,
    launchVault2Block: Number(lv2Block),
    launchCaps: { perDeposit: String(per), total: String(total), maxPerDeposit: String(per * 10n), maxTotal: String(total * 10n) },
    ecosystemVault2: ev2,
    ecosystemVault2Guard: ev2Guard,
    ecosystemVault2Block: Number(ev2Block),
    routerSettings: settings,
    tradeFee: { address: tradeFee, bps: 25, treasury: T.buyback },
    router,
    routerBlock: Number(routerBlock),
    vaults,
    poolManager: G.poolManager,
    whype: G.whype,
    cloakHook: G.v4Hook,
    owner: OWNER,
    costHype: formatEther(start - (await pub.getBalance({ address: me.address }))),
  };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
    console.log("wrote deployments/elysium-testnet-router-v5.json");
  } else console.log("rehearsal: nothing written");
} finally {
  anvil?.stop();
}
process.exit(0);
