// Router V5 with the concentrated-liquidity route (branch `ramses`, docs/specs/RAMSES-LAUNCHES.md part 3), on testnet:
//   1. CloakRoutePools, the router's linked library for V2 and CL swaps (kept apart for the 24 KB limit);
//   2. new CloakRouterSettings: the premium hook as before, and no CL factory (Ramses has no testnet deployment, so its
//      routes are tested on a mainnet fork instead, Bob Dec 5);
//   3. a new CloakRouterV5 over the same vaults and the same CloakTradeFee (neither knows the router).
// Every setting is read back. The vaults, the premium factory and the trade fee stay as they are
// (deployments/elysium-testnet-router-v5.json). After a real run: point the SDK's testnet record (gloam.v5.router,
// routerBlock, settings) and the keeper's relay allowlist (GLOAM_ESCROWS) at the new router.
//
//   node e2e-gloam/deploy-router-v5-cl.mjs --rehearse                  # a fork of testnet, as the owner wallet, writes nothing
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK=$TESTNET_MAIN_PK node e2e-gloam/deploy-router-v5-cl.mjs   # testnet, writes deployments/elysium-testnet-router-v5-cl.json
//
// Build first: forge build in contracts-gloam.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseEther, zeroAddress } from "viem";
import { linkLibrary } from "./mainnet-v5-stack.mjs";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, ourArtifact, refuseRedeploy, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const CHAIN_ID = 99801;
const OUT = join(REPO, "deployments/elysium-testnet-router-v5-cl.json");
const rd = (f) => JSON.parse(readFileSync(join(REPO, "deployments", f), "utf8"));
const G = rd("elysium-testnet-gloam.json");
const V5 = rd("elysium-testnet-router-v5.json");
const OWNER = G.pauser; // the testnet owner wallet
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8596, forkUrl: rpcUrl, chainId: CHAIN_ID });
  rpcUrl = anvil.rpcUrl;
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
const deploy = async (label, a, args = []) => (await sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...a, args, account: wallet.account }))).contractAddress;
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

try {
  if (!same(me.address, OWNER)) throw new Error(`the key is ${me.address}, the testnet owner wallet is ${OWNER}`);
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error("not testnet");
  await refuseRedeploy(pub, OUT, ["router"], REHEARSE);
  for (const [k, a] of Object.entries({ ...V5.vaults, tradeFee: V5.tradeFee.address, premiumHook: V5.premiumLaunches.v4Hook, poolManager: V5.poolManager, whype: V5.whype })) {
    if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} has no code at ${a}`);
  }
  const start = await pub.getBalance({ address: me.address });
  const block = await pub.getBlockNumber();
  console.log(`router V5 (CL route) on ${REHEARSE ? "a fork of " : ""}testnet from ${me.address}, block ${block}`);

  const POOLS = ourArtifact("CloakRoutePools.sol", "CloakRoutePools");
  const routePools = await deploy("CloakRoutePools (library)", POOLS);
  const ST = ourArtifact("CloakRouterSettings.sol", "CloakRouterSettings");
  const settings = await deploy("CloakRouterSettings (premium hook, no CL factory on testnet)", ST, [OWNER, [V5.premiumLaunches.v4Hook], [], [], [], [], []]);
  const RV = linkLibrary(ourArtifact("CloakRouterV5.sol", "CloakRouterV5"), "src/CloakRoutePools.sol:CloakRoutePools", routePools);
  const router = await deploy("CloakRouterV5", RV, [V5.vaults, V5.poolManager, V5.whype, V5.cloakHook, V5.tradeFee.address, settings]);
  const routerBlock = await pub.getBlockNumber();

  const checks = {
    "settings: the premium hook approved, no CL factory, 3 hops, the owner as admin":
      (await read(settings, ST.abi, "hookApproved", [V5.premiumLaunches.v4Hook])) &&
      Number(await read(settings, ST.abi, "clFactoriesCount")) === 0 &&
      Number(await read(settings, ST.abi, "maxHops")) === 3 &&
      same(await read(settings, ST.abi, "admin"), OWNER),
    "router: the same vaults, pool manager, WHYPE, hook and trade fee, the new settings":
      same(await read(router, RV.abi, "vault"), V5.vaults.launchVault) &&
      same(await read(router, RV.abi, "launchVault2"), V5.vaults.launchVault2) &&
      same(await read(router, RV.abi, "ecosystemVault"), V5.vaults.ecosystemVault) &&
      same(await read(router, RV.abi, "ecosystemVault2"), V5.vaults.ecosystemVault2) &&
      same(await read(router, RV.abi, "gloamVault"), V5.vaults.gloamVault) &&
      same(await read(router, RV.abi, "poolManager"), V5.poolManager) &&
      same(await read(router, RV.abi, "weth"), V5.whype) &&
      same(await read(router, RV.abi, "allowedHook"), V5.cloakHook) &&
      same(await read(router, RV.abi, "tradeFees"), V5.tradeFee.address) &&
      same(await read(router, RV.abi, "settings"), settings),
    "router: HYPE lives in the test vault": same(await read(router, RV.abi, "vaultFor", [zeroAddress]), V5.vaults.gloamVault),
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  const out = {
    chainId: CHAIN_ID,
    note: "Router V5 with the CL route (branch ramses): CloakRoutePools (linked library), CloakRouterSettings (premium hook, no CL factory: Ramses has no testnet) and CloakRouterV5 over router-v5's vaults and trade fee. Testnet only.",
    block: Number(block),
    routePools,
    routerSettings: settings,
    router,
    routerBlock: Number(routerBlock),
    replaces: { router: V5.router, routerSettings: V5.routerSettings },
    owner: OWNER,
    costHype: formatEther(start - (await pub.getBalance({ address: me.address }))),
  };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
    console.log("wrote deployments/elysium-testnet-router-v5-cl.json");
  } else console.log("rehearsal: nothing written");
} finally {
  anvil?.stop();
}
process.exit(0);
