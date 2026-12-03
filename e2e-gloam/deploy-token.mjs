// The $CLOAK stack on Elysium testnet (D-05, docs/token/TESTNET.md): test $CLOAK, its HYPE / tCLOAK pool, CloakBurner,
// CloakBuyback, CloakGovernor, and tCLOAK's listing in Cloak's test vault queued behind the vault's 3-day timelock.
//
//   node e2e-gloam/deploy-token.mjs --config deployments/elysium-testnet-token.input.json --rehearse
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/deploy-token.mjs --config deployments/elysium-testnet-token.input.json
//
// --rehearse runs everything on a local fork of testnet AS the main wallet (anvil impersonates it, no key needed), then
// jumps 3 days, executes the listing, and runs one buyback round end to end: revenue in, the split, price samples, a
// keeper buy, the burn. Nothing is written on a rehearsal.
//
// Key: DEPLOYER_PK, which must be the config's `deployer` (the testnet main wallet: the test vault guard's controller).
// Writes deployments/<name>.json. Never prints the key.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeFunctionData, formatEther, http, parseAbi, parseEther, zeroAddress } from "viem";
import { REPO, chainFor, clients, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const ci = process.argv.indexOf("--config");
if (ci < 0) throw new Error("--config <file> is required");
const cfg = JSON.parse(readFileSync(process.argv[ci + 1], "utf8"));
const isAddr = (v) => /^0x[0-9a-fA-F]{40}$/.test(v ?? "");
for (const k of ["deployer", "treasury", "keeper", "guardian", "testVault", "testVaultGuard", "poolManager", "whype"]) if (!isAddr(cfg[k])) throw new Error(`config: ${k} must be an address`);
if (cfg.chainId !== 99801) throw new Error("this script is for Elysium testnet (99801) only");
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)", "function approve(address, uint256) returns (bool)", "function transfer(address, uint256) returns (bool)", "function symbol() view returns (string)"]);
const GUARD = parseAbi(["function queueChange(bytes call) returns (bytes32, uint256)", "function executeChange(bytes call)", "function controller() view returns (address)", "function vault() view returns (address)"]);
const VAULT = parseAbi(["function setDepositLimit(address asset, uint128 perDeposit, uint128 total)", "function depositLimit(address) view returns (uint128, uint128)"]);
const SEEDER = parseAbi(["function seed((address,address,uint24,int24,address) key, uint160 sqrtPriceX96, int256 liquidity, bool open) payable"]);

let rpcUrl = cfg.rpcUrl;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8593, forkUrl: rpcUrl, chainId: cfg.chainId });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [cfg.deployer]);
  await rpc(rpcUrl, "anvil_setBalance", [cfg.deployer, "0x" + parseEther("100").toString(16)]);
  const chain = chainFor(rpcUrl, cfg.chainId);
  const base = clients(rpcUrl, "0x" + "11".repeat(32), cfg.chainId); // for its steady public client only
  me = { pub: base.pub, wallet: createWalletClient({ chain, account: cfg.deployer, transport: http(rpcUrl) }), address: cfg.deployer };
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  const pk = raw && !raw.startsWith("0x") ? `0x${raw}` : raw;
  if (!pk) throw new Error("set DEPLOYER_PK (the testnet main wallet's key)");
  const c = clients(rpcUrl, pk, cfg.chainId);
  me = { pub: c.pub, wallet: c.wallet, address: c.account.address };
}
const { pub, wallet } = me;
const rd = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const deploy = async (label, file, name, args) => (await sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...ourArtifact(file, name), args, account: wallet.account }))).contractAddress;
const send = (label, address, abi, functionName, args = [], value) => sendAndLog(pub, label, wallet.writeContract({ address, abi, functionName, args, value, account: wallet.account }));

try {
  if ((await pub.getChainId()) !== cfg.chainId) throw new Error(`the RPC is chain ${await pub.getChainId()}, the config says ${cfg.chainId}`);
  if (!same(me.address, cfg.deployer)) throw new Error(`DEPLOYER_PK is ${me.address}, the config expects ${cfg.deployer}`);
  if (!same(await rd(cfg.testVaultGuard, GUARD, "controller"), cfg.deployer)) throw new Error("the deployer isn't the test vault guard's controller");
  if (!same(await rd(cfg.testVaultGuard, GUARD, "vault"), cfg.testVault)) throw new Error("the guard doesn't name the test vault");
  for (const k of ["testVault", "poolManager", "whype"]) if (((await pub.getCode({ address: cfg[k] })) ?? "0x") === "0x") throw new Error(`${k} has no code`);
  const start = await pub.getBalance({ address: me.address });
  const block = await pub.getBlockNumber();
  console.log(`$CLOAK stack on ${REHEARSE ? "a fork of " : ""}testnet, from ${me.address} (${formatEther(start)} HYPE), block ${block}`);

  // 1. test $CLOAK: 500M to the deployer, the rest from its faucet
  const cloak = await deploy("TestCloak", "TestToken.sol", "TestCloak", []);

  // 2. its listing in the test vault, queued now (the vault's 3-day public timelock)
  const listCall = encodeFunctionData({ abi: VAULT, functionName: "setDepositLimit", args: [cloak, BigInt(cfg.listing.perDeposit), BigInt(cfg.listing.total)] });
  await send("queue tCLOAK's listing", cfg.testVaultGuard, GUARD, "queueChange", [listCall]);
  const listableAt = Number((await pub.getBlock()).timestamp) + 3 * 86_400;

  // 3. the HYPE / tCLOAK pool, no hook
  const key = [zeroAddress, cloak, cfg.pool.fee, cfg.pool.tickSpacing, zeroAddress];
  const seeder = await deploy("TestPoolSeeder", "TestPoolSeeder.sol", "TestPoolSeeder", [cfg.poolManager]);
  await send("approve the seeder", cloak, ERC20, "approve", [seeder, 2n ** 255n]);
  await send("open the pool", seeder, SEEDER, "seed", [key, BigInt(cfg.pool.sqrtPriceX96), BigInt(cfg.pool.liquidity), true], parseEther(cfg.pool.hype));
  await send("approve back to zero", cloak, ERC20, "approve", [seeder, 0n]);

  // 4. the burner, the buyback, the governor
  const burner = await deploy("CloakBurner", "CloakBurner.sol", "CloakBurner", [cloak]);
  const b = cfg.buyback;
  const bbConfig = {
    cloak, treasury: cfg.treasury, burner, poolManager: cfg.poolManager, whype: cfg.whype, keeper: cfg.keeper,
    poolFee: cfg.pool.fee, poolTickSpacing: cfg.pool.tickSpacing, poolHooks: zeroAddress, sellHookA: zeroAddress, sellHookB: zeroAddress,
    maxPerBuy: BigInt(b.maxPerBuy), maxPerDay: BigInt(b.maxPerDay), minGap: b.minGap, maxImpactBps: b.maxImpactBps,
    maxDeviationBps: b.maxDeviationBps, maxSlippageBps: b.maxSlippageBps, obsGap: b.obsGap, window: b.window, minObs: b.minObs,
  };
  const buyback = await deploy("CloakBuyback", "CloakBuyback.sol", "CloakBuyback", [bbConfig]);
  const g = cfg.governor;
  const params = {
    submissionDeposit: BigInt(g.submissionDeposit), decisionDeposit: BigInt(g.decisionDeposit), decideTimeout: g.decideTimeout,
    votingPeriod: g.votingPeriod, confirmPeriod: g.confirmPeriod, enactDelay: g.enactDelay, lockPeriod: g.lockPeriod,
    maxDeciding: g.maxDeciding, minApprovalBps: g.minApprovalBps, minSupportBps: g.minSupportBps,
  };
  const governorBlock = await pub.getBlockNumber();
  const governor = await deploy("CloakGovernor", "CloakGovernor.sol", "CloakGovernor", [cloak, cfg.testVault, burner, buyback, cfg.guardian, params, BigInt(g.maxLocked)]);

  // 5. read everything back
  const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback").abi;
  const GOV = ourArtifact("CloakGovernor.sol", "CloakGovernor").abi;
  const BURN = ourArtifact("CloakBurner.sol", "CloakBurner").abi;
  const [sp, liq] = await rd(buyback, BB, "poolState");
  const checks = {
    "tCLOAK: 500M minted to the deployer, less what seeded the pool": (await rd(cloak, ERC20, "totalSupply")) === parseEther("500000000"),
    "the burner burns tCLOAK and has no owner": same(await rd(burner, BURN, "token"), cloak),
    "the buyback's pool is open at the configured price": sp === BigInt(cfg.pool.sqrtPriceX96) && liq === BigInt(cfg.pool.liquidity),
    "the buyback's treasury, burner, keeper and token": same(await rd(buyback, BB, "treasury"), cfg.treasury) && same(await rd(buyback, BB, "burner"), burner) && same(await rd(buyback, BB, "keeper"), cfg.keeper) && same(await rd(buyback, BB, "cloak"), cloak),
    "the buyback's limits": (await rd(buyback, BB, "maxPerBuy")) === BigInt(b.maxPerBuy) && (await rd(buyback, BB, "maxPerDay")) === BigInt(b.maxPerDay) && Number(await rd(buyback, BB, "minObs")) === b.minObs,
    "the governor's token, vault, burner, rewards and guardian": same(await rd(governor, GOV, "cloak"), cloak) && same(await rd(governor, GOV, "vault"), cfg.testVault) && same(await rd(governor, GOV, "burner"), burner) && same(await rd(governor, GOV, "rewardsTo"), buyback) && same(await rd(governor, GOV, "guardian"), cfg.guardian),
    "the governor's cap": (await rd(governor, GOV, "maxLocked")) === BigInt(g.maxLocked),
    "tCLOAK isn't listed yet (queued)": (await rd(cfg.testVault, VAULT, "depositLimit", [cloak]))[1] === 0n,
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  // 6. a rehearsal goes on: the listing after 3 days, and one buyback round
  if (REHEARSE) {
    await rpc(rpcUrl, "evm_increaseTime", [3 * 86_400 + 1]);
    await rpc(rpcUrl, "evm_mine", []);
    await send("execute tCLOAK's listing", cfg.testVaultGuard, GUARD, "executeChange", [listCall]);
    const [per, total] = await rd(cfg.testVault, VAULT, "depositLimit", [cloak]);
    console.log(`  ${per === BigInt(cfg.listing.perDeposit) && total === BigInt(cfg.listing.total) ? "ok  " : "FAIL"} tCLOAK listed after 3 days`);
    await sendAndLog(pub, "revenue in", wallet.sendTransaction({ to: buyback, value: parseEther("1"), account: wallet.account }));
    await send("split", buyback, BB, "split");
    const budget = await rd(buyback, BB, "budget");
    console.log(`  ${budget === parseEther("0.6") ? "ok  " : "FAIL"} split: 0.6 HYPE budget, 0.4 to the treasury`);
    for (let i = 0; i < 4; i++) {
      await send(`sample ${i + 1}`, buyback, BB, "observe");
      await rpc(rpcUrl, "evm_increaseTime", [b.obsGap]);
      await rpc(rpcUrl, "evm_mine", []);
    }
    const supply0 = await rd(cloak, ERC20, "totalSupply");
    const [amount, minOut] = await rd(buyback, BB, "nextBuy");
    await send("keeper buys", buyback, BB, "buy");
    const bought = await rd(buyback, BB, "cloakBought");
    const burned = supply0 - (await rd(cloak, ERC20, "totalSupply"));
    console.log(`  ${bought >= minOut && amount > 0n ? "ok  " : "FAIL"} bought ${formatEther(bought)} tCLOAK for ${formatEther(amount)} HYPE (at least ${formatEther(minOut)})`);
    console.log(`  ${burned === (bought * 7500n) / 10000n ? "ok  " : "FAIL"} 75% burned at once: ${formatEther(burned)} tCLOAK, supply down by exactly that`);
    const toTreasury = await rd(buyback, BB, "hypeToTreasury");
    console.log(`  ${toTreasury === parseEther("0.4") ? "ok  " : "FAIL"} the treasury got 0.4 HYPE of the 1 HYPE revenue`);
  }

  const end = await pub.getBalance({ address: me.address });
  const out = {
    chainId: cfg.chainId,
    note: "The $CLOAK stack on testnet (docs/token/TESTNET.md): test $CLOAK, its HYPE / tCLOAK pool, CloakBurner, CloakBuyback, CloakGovernor. tCLOAK's listing in the test vault was queued at deploy and executes after the vault's 3-day timelock.",
    block: Number(block),
    deployer: me.address,
    cloak,
    pool: { poolManager: cfg.poolManager, fee: cfg.pool.fee, tickSpacing: cfg.pool.tickSpacing, hooks: zeroAddress, sqrtPriceX96: cfg.pool.sqrtPriceX96, seeder },
    burner,
    buyback,
    governor,
    governorBlock: Number(governorBlock),
    treasury: cfg.treasury,
    keeper: cfg.keeper,
    guardian: cfg.guardian,
    listing: { vault: cfg.testVault, guard: cfg.testVaultGuard, call: listCall, executableAfter: listableAt },
    costHype: formatEther(start - end),
  };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(join(REPO, `deployments/${cfg.name}.json`), JSON.stringify(out, null, 1) + "\n");
    console.log(`wrote deployments/${cfg.name}.json. In 3 days: executeChange(listing.call) on the guard, from ${cfg.deployer}.`);
  }
} finally {
  anvil?.stop();
}
