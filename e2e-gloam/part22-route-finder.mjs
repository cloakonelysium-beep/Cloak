// Part 22: the SDK's route finder for CloakRouterV5 on a fork of Elysium mainnet. Deploys CloakRouterSettings (with
// Montra's hook approved) and CloakRouterV5 over Cloak's mainnet vaults on the fork, then asks the SDK for $CLOAK's
// pools and the cheapest route from HYPE to an exact amount of $CLOAK, and checks the quote against Montra's own.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part22-route-finder.mjs
//
// Build first: forge build in contracts-gloam, and pnpm --filter @cloakely/sdk build.
import { linkLibrary } from "./mainnet-v5-stack.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAbi, parseEther, zeroAddress } from "viem";
import { deployments, findRouteV5, poolsForToken, quoteV4ExactOut } from "@cloakely/sdk";
import { ANVIL_KEYS, REPO, assert, clients, ourArtifact, sendAndLog, startAnvil } from "./lib.mjs";

const MAINNET_RPC = process.env.MAINNET_RPC ?? "https://rpc.elysium.kinetiq.xyz";
const M = JSON.parse(readFileSync(join(REPO, "deployments/elysium-mainnet-gloam.json"), "utf8"));
const CLOAK = deployments[99901].cloak.token;
const MONTRA_ROUTER = "0xc6E9a8E1a99023B67067B8A3605403b8d7B3A157";
const TOKEN_ABI = parseAbi(["function hook() view returns (address)"]);
const MONTRA_ABI = parseAbi(["function quoteExactIn((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, bool zeroForOne, uint128 amountIn) returns (uint256)"]);

const anvil = await startAnvil({ port: 8596, forkUrl: MAINNET_RPC, chainId: 99901 });
try {
  const me = clients(anvil.rpcUrl, ANVIL_KEYS[0], 99901);
  const { pub } = me;
  const deploy = async (label, art, args) => (await sendAndLog(pub, `deploy ${label}`, me.wallet.deployContract({ ...art, args }))).contractAddress;
  const montraHook = await pub.readContract({ address: CLOAK, abi: TOKEN_ABI, functionName: "hook" });
  const settings = await deploy("CloakRouterSettings", ourArtifact("CloakRouterSettings.sol", "CloakRouterSettings"), [me.account.address, [montraHook], [], [], [], [], []]);
  const routePools = await deploy("CloakRoutePools (library)", ourArtifact("CloakRoutePools.sol", "CloakRoutePools"), []);
  const router = await deploy("CloakRouterV5", linkLibrary(ourArtifact("CloakRouterV5.sol", "CloakRouterV5"), "src/CloakRoutePools.sol:CloakRoutePools", routePools), [
    { launchVault: M.launchVault, launchVault2: zeroAddress, ecosystemVault: M.ecosystemVault, ecosystemVault2: zeroAddress, gloamVault: M.gloamVault },
    M.poolManager,
    M.whype,
    M.v4Hook,
    zeroAddress,
    settings,
  ]);

  const pools = await poolsForToken(pub, { router, token: CLOAK, weth: M.whype, cloakHooks: [M.v4Hook] });
  console.log(`  $CLOAK's pools the router may use: ${pools.v4.length} v4, ${pools.v2.length} V2`);
  assert(pools.v4.length === 1 && pools.v4.some((k) => k.hooks.toLowerCase() === montraHook.toLowerCase()), "the finder found $CLOAK's Montra pool");

  const amountOut = parseEther("100000");
  const found = await findRouteV5(pub, { router, assetIn: zeroAddress, assetOut: CLOAK, amountOut, pools });
  assert(found && found.kind === "v4" && found.hops === 1, "a one-hop v4 route through Montra's pool");
  console.log(`  HYPE for exactly 100,000 $CLOAK: ${Number(found.amountIn) / 1e18} HYPE`);

  // Montra's own quote for that much HYPE gives back at least the amount asked (exact in vs exact out, same pool)
  const key = pools.v4.find((k) => k.hooks.toLowerCase() === montraHook.toLowerCase());
  const { result: back } = await pub.simulateContract({ address: MONTRA_ROUTER, abi: MONTRA_ABI, functionName: "quoteExactIn", args: [key, key.currency0 === zeroAddress, found.amountIn] });
  console.log(`  Montra quotes ${Number(back) / 1e18} $CLOAK for that HYPE`);
  assert(back >= amountOut && back <= (amountOut * 1001n) / 1000n, "Montra's exact-in quote agrees within 0.1%");

  // deployed and deployless quotes agree
  const q = await deploy("CloakQuoterV5", ourArtifact("CloakQuoterV5.sol", "CloakQuoterV5"), [M.poolManager]);
  const viaDeployed = await quoteV4ExactOut(pub, { poolManager: M.poolManager, weth: M.whype, keys: [key], assetIn: zeroAddress, assetOut: CLOAK, amountOut, quoter: q });
  assert(viaDeployed === found.amountIn, "the deployed quoter and the deployless one agree");
  console.log("part 22: ok");
} finally {
  anvil.stop();
}
process.exit(0);
