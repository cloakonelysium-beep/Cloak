// Audit round 3, M-01, end to end on a fork of Elysium MAINNET with the fixed stack (deploy-baseline-mainnet.mjs
// --rehearse) and real post-quantum proofs: a Ramses launch whose Ramses pools can't be used settles on the Ramses
// factory's backup hook (CloakV4HookRamsesBackup), and then
//   1. the SDK classifies it as a v4 launch on that backup hook (not Ramses);
//   2. the backup hook is in the private trading hooks, and a private buy of the token goes through the relay;
//   3. its creator fees are read and claimed through the backup hook.
// Both Ramses tiers are made unusable the way the forge test does it (contracts-v4/test/RamsesGasV4.t.sol): just before
// settlement the fork's Ramses factory is replaced by code that always reverts, so every Ramses attempt fails. That
// stands in for an outsider griefing both pools; only a fork can do it.
//
//   NODE_USE_ENV_PROXY=1 SCRATCH=<dir> node e2e-gloam/part36-ramses-backup.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { Cloak, GloamPrivate, deployments, drandRoundTime, gloamPqProvers, privateConfigFor } from "@cloakely/sdk";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { buildMainnetRecord } from "../scripts/mainnet-record.mjs";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createSaleCheck, saleFactoriesOf } from "../services/keeper/sales.mjs";
import { ANVIL_KEYS, GLOAM, REPO, assert, clients, finalProver, rpc, sendAndLog, startAnvil } from "./lib.mjs";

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
    extraVaults: [M.gloam.gloamVault, R.legacy.launchVault, R.legacy.ecosystemVault], memoBoard: M.gloam.memoBoard,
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
  await new Cloak(pub, bob.wallet).bid(l.auction, { maxPrice: unit * 10n, quantity: 900_000n * 10n ** 18n });
  const s0 = await creator.getAuction(l.auction);
  const mine = () => rpc(rpcUrl, "evm_mine");
  while (Number((await pub.getBlock()).timestamp) < s0.commitEnd) (await mine(), await sleep(1000));
  while (Date.now() / 1000 < drandRoundTime(s0.tlockRound) + 1) await sleep(500);
  await creator.revealAll(l.auction, { fromBlock: l.block });
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [s0.revealEnd + 1]);
  await mine();

  // both Ramses tiers unusable: the fork's Ramses factory now always reverts
  const RS = parseAbi(["function ramsesFactory() view returns (address)", "function launchOf(address) view returns ((address pool, uint256 tokenId, address feeTo, uint64 listedAt))"]);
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
