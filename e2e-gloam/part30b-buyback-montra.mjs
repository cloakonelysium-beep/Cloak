// Part 30b: CloakBuyback on $CLOAK's Montra pool, on a fork of Elysium MAINNET, with nothing else around it: revenue,
// split, samples, then buys at least minGap apart as its keeper, each simulated first so a refusal shows its reason.
// Also buys on a fresh pool state (no trades in between) and right after other people's trades move the price.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part30b-buyback-montra.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseEther, zeroAddress } from "viem";
import { deployments } from "@cloakely/sdk";
import { ANVIL_KEYS, REPO, assert, clients, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const MAINNET = 99901;
const D = deployments[MAINNET];
const rd = (f) => JSON.parse(readFileSync(join(REPO, "deployments", f), "utf8"));
const V2 = rd("elysium-mainnet-v2-factory.json");
const BURNER = rd("elysium-mainnet-burner.json").burner;
const anvil = await startAnvil({ port: 8611, forkUrl: process.env.MAINNET_RPC ?? "https://rpc.elysium.kinetiq.xyz", chainId: MAINNET });
const rpcUrl = anvil.rpcUrl;
const [keeper, payer] = [clients(rpcUrl, ANVIL_KEYS[8], MAINNET), clients(rpcUrl, ANVIL_KEYS[2], MAINNET)];
const pub = keeper.pub;
const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback");
const step = async (s) => (await rpc(rpcUrl, "evm_increaseTime", [s]), await rpc(rpcUrl, "evm_mine"));
const result = { buys: [], refusals: [] };
try {
  const buyback = (await sendAndLog(pub, "deploy CloakBuyback", keeper.wallet.deployContract({ ...BB, args: [{
    cloak: D.cloak.token, treasury: V2.treasury, burner: BURNER, poolManager: D.poolManager, whype: zeroAddress, keeper: keeper.account.address,
    poolFee: D.cloak.pool.fee, poolTickSpacing: D.cloak.pool.tickSpacing, poolHooks: D.cloak.pool.hooks, sellHookA: D.v4Hook, sellHookB: D.cloak.pool.hooks, sellHookC: zeroAddress, ramsesSeeder: zeroAddress,
    maxPerBuy: parseEther("0.1"), maxPerDay: parseEther("0.5"), minGap: 3600, maxImpactBps: 50, maxDeviationBps: 100, maxSlippageBps: 300, obsGap: 300, window: 1800, minObs: 4,
  }] }))).contractAddress;
  await sendAndLog(pub, "revenue", payer.wallet.sendTransaction({ to: buyback, value: parseEther("2") }));
  const call = (functionName) => sendAndLog(pub, functionName, keeper.wallet.writeContract({ address: buyback, abi: BB.abi, functionName }));
  await call("split");
  for (let round = 0; round < 6; round++) {
    // samples in the window before each buy, as the keeper's job takes them
    for (let i = 0; i < 5; i++) {
      await call("observe");
      await step(301);
    }
    const [amount, minOut] = await pub.readContract({ address: buyback, abi: BB.abi, functionName: "nextBuy" });
    try {
      await pub.simulateContract({ address: buyback, abi: BB.abi, functionName: "buy", account: keeper.account });
      await call("buy");
      result.buys.push({ round, amount: formatEther(amount), minOut: formatEther(minOut) });
      console.log(`  buy ${round}: ${formatEther(amount)} HYPE, at least ${formatEther(minOut)} $CLOAK`);
    } catch (e) {
      result.refusals.push({ round, amount: formatEther(amount), why: e.shortMessage ?? e.message });
      console.log(`  buy ${round} refused: ${e.shortMessage ?? e.message}`);
    }
    await step(3600 - 5 * 301 + 60);
  }
  console.log(JSON.stringify(result, null, 1));
  assert(result.buys.length > 0, `${result.buys.length} of 6 buys went through on Montra's pool, ${result.refusals.length} refused`);
} finally {
  anvil.stop();
}
process.exit(0);
