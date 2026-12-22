// Audit round 3, M-01, end to end on a fork of Elysium MAINNET with the fixed stack (deploy-baseline-mainnet.mjs
// --rehearse) and real post-quantum proofs: a Ramses launch whose Ramses pools can't be used settles on the Ramses
// factory's backup hook (CloakV4HookRamsesBackup), and then
//   1. the SDK classifies it as a v4 launch on that backup hook (not Ramses);
//   2. the backup hook is in the private trading hooks, and a private buy of the token goes through the relay;
//   3. its creator fees are read and claimed through the backup hook;
//   4. the keeper's selling job (sellTokens.mjs) with the real buyback: it sells the backup launch's token through the
//      backup hook and USDC in its live pool, sends the token of a launch that did open on Ramses to the treasury whole,
//      and unwraps Ramses' WHYPE sent to the buyback.
// Both Ramses tiers are made unusable the way the forge test does it (contracts-v4/test/RamsesGasV4.t.sol): just before
// settlement the fork's Ramses factory is replaced by code that always reverts, so every Ramses attempt fails. That
// stands in for an outsider griefing both pools; only a fork can do it.
//
//   NODE_USE_ENV_PROXY=1 SCRATCH=<dir> node e2e-gloam/part36-ramses-backup.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseAbi, parseEther, zeroAddress } from "viem";
import { Cloak, GloamPrivate, deployments, drandRoundTime, gloamPqProvers, privateConfigFor } from "@cloakely/sdk";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { buildMainnetRecord } from "../scripts/mainnet-record.mjs";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createSellJob } from "../services/keeper/sellTokens.mjs";
import { createSaleCheck, saleFactoriesOf } from "../services/keeper/sales.mjs";
import { ANVIL_KEYS, GLOAM, REPO, assert, chainFor, clients, finalProver, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHAIN = 99901;
const t0 = performance.now();
const anvil = await startAnvil({ port: 8641, forkUrl: process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz", chainId: CHAIN });
const rpcUrl = anvil.rpcUrl;
const S = process.env.SCRATCH ?? "/tmp";
const OUTF = join(S, "part36.deploy.json");
const out = { at: new Date().toISOString(), checks: [] };
try {
  console.log("Audit round 3 M-01: a Ramses launch on the backup hook, on a fork of mainnet with the fixed stack");
  execFileSync("node", [join(REPO, "e2e-gloam/deploy-baseline-mainnet.mjs"), "--rehearse"], { env: { ...process.env, FORK_RPC: rpcUrl, REHEARSAL_OUT: OUTF }, stdio: ["ignore", "ignore", "inherit"], maxBuffer: 64 << 20 });
  const R = JSON.parse(readFileSync(OUTF, "utf8"));
  const M = deployments[CHAIN];
  const GM = JSON.parse(readFileSync(join(REPO, "deployments/elysium-mainnet-gloam.json"), "utf8"));
  const D = buildMainnetRecord(R, M, GM);
  const backup = D.gloam.baseline.ramsesBackupHook;
  assert(!!backup && backup.toLowerCase() === R.CloakV4HookRamsesBackup.toLowerCase(), `the SDK record carries the Ramses backup hook from the deploy's own record (${backup})`);
  const pc = privateConfigFor(D);
  assert(pc.launchHooks.some((h) => h.toLowerCase() === backup.toLowerCase()), "the backup hook is one of the private trading hooks");

  const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], CHAIN);
  const [alice, bob, keeper, creatorW] = [who(1), who(2), who(8), who(4)];
  const pub = alice.pub;
  const relay = createGloamRelay({ isCloakSale: createSaleCheck({ publicClient: pub, ...saleFactoriesOf(D) }),
    publicClient: pub, walletClient: keeper.wallet, vault: R.gloamVault, launchVault: R.CloakLaunchVault, ecosystemVault: R.CloakEcosystemVault,
    extraVaults: [R.legacy.gloamOldVault, R.legacy.launchVault, R.legacy.ecosystemVault], memoBoard: M.gloam.memoBoard,
    escrows: [R.CloakRouter, R.CloakBatcher, R.CloakBids, R.CloakReceive, R.CloakFundsGate, R.CloakGovernor],
    gloamEscrows: [R.moveRouter, R.CloakVaultMove.launchVault, R.CloakVaultMove.ecosystemVault, R.proofStage], hourlySpendWei: parseEther("50"),
  });
  const legacyProvers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const cfg = () => ({ ...privateConfigFor(D, { legacyProvers }), publicClient: pub, chainId: CHAIN, provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]), submit: (c) => relay({ kind: c.kind, to: c.to, data: c.data }), logChunk: 5_000_000n });
  const A = await GloamPrivate.unlock(alice.wallet, cfg(), { checkStable: false, search: false });
  await A.shieldHype(alice.wallet, parseEther("2"));

  // a Ramses launch, creator fees on (locked forever), one public bid that clears it
  const creator = Cloak.forNetwork(pub, creatorW.wallet, D);
  const now = Number((await pub.getBlock()).timestamp);
  const unit = 10n ** 9n;
  const l = await creator.createLaunch({ ramses: true, name: "Fork Backup", symbol: "FBAK", saleSupply: 1_000_000n * 10n ** 18n, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 120, revealEnd: now + 120 + 330, lpBps: 8000, lpLockUntil: "fees" });
  console.log(`  Ramses launch ${l.token} (auction ${l.auction})`);
  // a second one that Ramses will take, for the buyback's checks
  const good = await creator.createLaunch({ ramses: true, name: "Fork Ramses", symbol: "FRAM", saleSupply: 1_000_000n * 10n ** 18n, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 120, revealEnd: now + 120 + 330, lpBps: 8000, lpLockUntil: "fees" });
  await new Cloak(pub, bob.wallet).bid(good.auction, { maxPrice: unit * 10n, quantity: 900_000n * 10n ** 18n });
  await new Cloak(pub, bob.wallet).bid(l.auction, { maxPrice: unit * 10n, quantity: 900_000n * 10n ** 18n });
  const s0 = await creator.getAuction(l.auction);
  const mine = () => rpc(rpcUrl, "evm_mine");
  while (Number((await pub.getBlock()).timestamp) < s0.commitEnd) (await mine(), await sleep(1000));
  while (Date.now() / 1000 < drandRoundTime(s0.tlockRound) + 1) await sleep(500);
  await creator.revealAll(l.auction, { fromBlock: l.block });
  await creator.revealAll(good.auction, { fromBlock: good.block });
  const g0 = await creator.getAuction(good.auction);
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [Math.max(s0.revealEnd, g0.revealEnd) + 1]);
  await mine();

  // both Ramses tiers unusable: the fork's Ramses factory now always reverts
  const RS = parseAbi(["function ramsesFactory() view returns (address)", "function launchOf(address) view returns ((address pool, uint256 tokenId, address feeTo, uint64 listedAt))"]);
  await creator.settle(good.auction);
  assert((await pub.readContract({ address: R.CloakRamsesSeeder, abi: RS, functionName: "launchOf", args: [good.token] })).pool !== zeroAddress, "the other launch opened on Ramses");
  const rf = await pub.readContract({ address: R.CloakRamsesSeeder, abi: RS, functionName: "ramsesFactory" });
  await rpc(rpcUrl, "anvil_setCode", [rf, "0x60006000fd"]);
  const st = await creator.settle(l.auction);
  console.log(`  settled ${st}`);
  const listed = await pub.readContract({ address: R.CloakRamsesSeeder, abi: RS, functionName: "launchOf", args: [l.token] });
  assert(listed.pool === zeroAddress, "the Ramses seeder holds no pool for it (every Ramses attempt failed)");
  const HK = parseAbi(["function poolIdOf(address) view returns (bytes32)"]);
  const pid = await pub.readContract({ address: backup, abi: HK, functionName: "poolIdOf", args: [l.token] });
  assert(pid !== "0x" + "00".repeat(32), "settlement opened its market on the backup hook");

  // 1. the SDK's classification (the M-01 fix)
  const s1 = await creator.getAuction(l.auction);
  assert(s1.pool === "v4" && s1.hook?.toLowerCase() === backup.toLowerCase(), `getAuction says v4 on the backup hook (pool ${s1.pool}, hook ${s1.hook})`);

  // 2. a private buy through the relay
  const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (c) => (await sendAndLog(pub, c.functionName, keeper.wallet.writeContract(c))).transactionHash, launchVault2: R.CloakLaunchVault, launchVault2Factories: [R.CloakFactoryPremium, R.CloakFactoryRamses, R.CloakFactory] });
  const t1 = await loop.tick();
  assert(t1.admitted?.some((x) => x.token.toLowerCase() === l.token.toLowerCase()), "the keeper's loop admitted it to the launch vault");
  await A.loadMarkets();
  const buy = await A.trade(M.whype, l.token, parseEther("0.2"), { slippageBps: 500, maxImpactBps: 10_000 });
  const lv = A.cores.find((c) => c.config.pool.toLowerCase() === R.CloakLaunchVault.toLowerCase());
  await lv.sync();
  const got = lv.ownNotes(l.token).reduce((a, n) => a + n.amount, 0n);
  assert(got > 0n && got >= buy.minOut, `a private buy of ${formatEther(got)} FBAK through the relay, on the backup hook's pool`);

  // 3. creator fees through the backup hook
  const fees = await creator.creatorFees(l.auction);
  assert(!!fees, "creator fees are read for it (through the backup hook, not the Ramses seeder)");
  const claim = await creator.claimCreatorFees(l.auction);
  assert(!!claim, `the creator's fees claimed through the backup hook (${claim})`);

  // 4. the buyback sells what it earned
  const E = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function deposit() payable"]);
  const BB = parseAbi(["function toSell(address) view returns (uint256)", "function budget() view returns (uint256)", "function onRamses(address) view returns (bool)"]);
  const as = async (a) => {
    await rpc(rpcUrl, "anvil_impersonateAccount", [a]);
    await rpc(rpcUrl, "anvil_setBalance", [a, "0x" + parseEther("10").toString(16)]);
    return createWalletClient({ chain: chainFor(rpcUrl, CHAIN), account: a, transport: http(rpcUrl) });
  };
  const bal = (t, a) => pub.readContract({ address: t, abi: E, functionName: "balanceOf", args: [a] });
  const bb = (functionName, args = []) => pub.readContract({ address: R.CloakBuyback, abi: BB, functionName, args });
  for (const x of [l, good]) await creator.claimAll(x.auction, { fromBlock: x.block });
  const give = (w, token, n) => sendAndLog(pub, "fee tokens to the buyback (stand-in)", w.writeContract({ address: token, abi: E, functionName: "transfer", args: [R.CloakBuyback, n], account: w.account }));
  const some = 1000n * 10n ** 18n;
  await give(bob.wallet, l.token, some);
  await give(bob.wallet, good.token, some);
  const USDC = M.assets.find((a) => a.symbol === "USDC");
  await give(await as(M.poolManager), USDC.token, 100_000_000n);
  const RW = D.gloam.baseline.ramsesWhype;
  await sendAndLog(pub, "wrap", bob.wallet.writeContract({ address: RW, abi: E, functionName: "deposit", value: parseEther("0.1") }));
  await give(bob.wallet, RW, parseEther("0.1"));
  const kw = await as(R.keeper);
  const job = createSellJob({
    publicClient: pub, account: R.keeper, send: (c) => kw.writeContract(c), buyback: R.CloakBuyback, log: (m) => console.log(`  ${m}`),
    tokens: async () => [USDC.token, l.token, good.token], hooks: [D.gloam.baseline.launchHook, backup, D.v4Hook], plainPools: { [USDC.token]: USDC.pool },
    minValue: 1n, // this launch's pool is a few thousandths of a HYPE deep
  });
  // the launch pool's opening fee has worn off, then four prices, five minutes apart
  let at = Number((await pub.getBlock()).timestamp) + 7200;
  const go = async (t) => (await rpc(rpcUrl, "evm_setNextBlockTimestamp", [t]), await mine());
  for (let i = 0; i < 5; i++, at += 301) (await go(at), await job.sample(at));
  const treasury = R.treasury;
  const [t0Good, t0Backup] = [await bal(good.token, treasury), await bal(l.token, treasury)];
  const budget0 = await bb("budget");
  const did = await job.sell(at);
  const said = (what, t) => did.some((d) => d[0] === what && d[1] === t.toLowerCase());
  assert(said("split", l.token) && said("sold", l.token), "the job split the backup launch's token and sold some through the backup hook");
  assert((await bal(l.token, treasury)) - t0Backup === (some * 4n) / 10n && (await bb("toSell", [l.token])) < (some * 6n) / 10n, "40% of it to the treasury, and the rest is being sold");
  assert(said("sold", USDC.token), "USDC sold for HYPE in its live pool");
  assert((await bb("onRamses", [good.token])) && !(await bb("onRamses", [l.token])), "the buyback knows which launch opened on Ramses");
  assert(said("sent to the treasury", good.token) && (await bal(good.token, treasury)) - t0Good === some && (await bb("toSell", [good.token])) === 0n, "the Ramses launch's token went to the treasury whole");
  assert(said("unwrapped", RW) && (await bal(RW, R.CloakBuyback)) === 0n, "Ramses' WHYPE sent to the buyback was unwrapped");
  const budget1 = await bb("budget");
  assert(budget1 > budget0, `the sales added ${formatEther(budget1 - budget0)} HYPE to the buying budget`);
  assert((await job.sell(at + 60)).length === 0, "a minute later there's nothing to do: one piece an hour");
  out.ok = true;
} catch (e) {
  out.error = e.shortMessage ?? e.message;
  console.log("  FAIL", out.error);
  process.exitCode = 1;
} finally {
  out.secs = Math.round((performance.now() - t0) / 1000);
  writeFileSync(join(REPO, "e2e-gloam/part36-ramses-backup.last.json"), JSON.stringify(out, null, 1) + "\n");
  anvil.stop();
}
