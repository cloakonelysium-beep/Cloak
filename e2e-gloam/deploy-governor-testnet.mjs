// Redeploys CloakGovernor on Elysium testnet next to the rest of the $CLOAK stack, after a rules change. Dec 11:
// several holders can seed the decision deposit (Bob, Dec 9), and testnet timings are short enough to test in an hour
// or two (1 h to seed, 1 h voting, 10 min confirming, 1 h lock periods, the shortest the governor takes). The token, burner
// and buyback stay; the record keeps the old governor under `previousGovernors`.
//
//   node e2e-gloam/deploy-governor-testnet.mjs --rehearse
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/deploy-governor-testnet.mjs
//
// Key: DEPLOYER_PK (the testnet main wallet). Never prints the key.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseEther } from "viem";
import { REPO, chainFor, clients, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const RECORD = join(REPO, "deployments/elysium-testnet-token.json");
const cfg = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.input.json"), "utf8"));
const rec = JSON.parse(readFileSync(RECORD, "utf8"));
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
if (cfg.chainId !== 99801 || rec.chainId !== 99801) throw new Error("testnet only");

let rpcUrl = cfg.rpcUrl;
let anvil;
let pub, wallet, address;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8595, forkUrl: rpcUrl, chainId: cfg.chainId });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [cfg.deployer]);
  await rpc(rpcUrl, "anvil_setBalance", [cfg.deployer, "0x" + parseEther("10").toString(16)]);
  pub = clients(rpcUrl, "0x" + "11".repeat(32), cfg.chainId).pub;
  wallet = createWalletClient({ chain: chainFor(rpcUrl, cfg.chainId), account: cfg.deployer, transport: http(rpcUrl) });
  address = cfg.deployer;
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  const pk = raw && !raw.startsWith("0x") ? `0x${raw}` : raw;
  if (!pk) throw new Error("set DEPLOYER_PK (the testnet main wallet's key)");
  const c = clients(rpcUrl, pk, cfg.chainId);
  pub = c.pub;
  wallet = c.wallet;
  address = c.account.address;
}
const rd = (a, abi, fn, args = []) => pub.readContract({ address: a, abi, functionName: fn, args });

try {
  if ((await pub.getChainId()) !== 99801) throw new Error("the RPC isn't Elysium testnet");
  if (!same(address, cfg.deployer)) throw new Error(`the key is ${address}, the config expects ${cfg.deployer}`);
  const start = await pub.getBalance({ address });
  console.log(`CloakGovernor on ${REHEARSE ? "a fork of " : ""}testnet, from ${address} (${formatEther(start)} HYPE)`);
  const g = cfg.governor;
  const params = {
    submissionDeposit: BigInt(g.submissionDeposit), decisionDeposit: BigInt(g.decisionDeposit), decideTimeout: g.decideTimeout,
    votingPeriod: g.votingPeriod, confirmPeriod: g.confirmPeriod, enactDelay: g.enactDelay, lockPeriod: g.lockPeriod,
    maxDeciding: g.maxDeciding, minApprovalBps: g.minApprovalBps, minSupportBps: g.minSupportBps,
  };
  const art = ourArtifact("CloakGovernor.sol", "CloakGovernor");
  const governorBlock = await pub.getBlockNumber();
  const r = await sendAndLog(pub, "deploy CloakGovernor", wallet.deployContract({ ...art, args: [rec.cloak, cfg.testVault, rec.burner, rec.buyback, cfg.guardian, params, BigInt(g.maxLocked)], account: wallet.account }));
  const governor = r.contractAddress;
  const ok = same(await rd(governor, art.abi, "cloak"), rec.cloak) && same(await rd(governor, art.abi, "burner"), rec.burner) && same(await rd(governor, art.abi, "rewardsTo"), rec.buyback) && same(await rd(governor, art.abi, "guardian"), cfg.guardian) && same(await rd(governor, art.abi, "vault"), cfg.testVault) && (await rd(governor, art.abi, "maxLocked")) === BigInt(g.maxLocked);
  if (!ok) throw new Error("the new governor's settings don't read back");
  const cost = start - (await pub.getBalance({ address }));
  console.log(`governor ${governor} (block ${r.blockNumber}), settings read back, cost ${formatEther(cost)} HYPE`);
  if (!REHEARSE) {
    rec.previousGovernors = [...(rec.previousGovernors ?? []), { address: rec.governor, block: rec.governorBlock, why: process.env.WHY ?? "replaced" }];
    rec.governor = governor;
    rec.governorBlock = Number(governorBlock);
    rec.governorRules = process.env.RULES ?? rec.governorRules;
    writeFileSync(RECORD, JSON.stringify(rec, null, 1) + "\n");
    console.log(`updated ${RECORD}`);
  }
} finally {
  anvil?.stop();
}
