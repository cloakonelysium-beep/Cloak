// Premium bids on Elysium testnet (docs/token/PREMIUM-BIDS.md): CloakPremiumConfig (15%, 1M tCLOAK, the funds gate) and
// CloakPremiumDropFactory. Premium launches wait (PREMIUM-BIDS.md section 5: the launch vault trusts one factory).
//
//   node e2e-gloam/deploy-premium.mjs --config deployments/elysium-testnet-premium.input.json --rehearse
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/deploy-premium.mjs --config deployments/elysium-testnet-premium.input.json
//
// Built from contracts/out (run forge build in contracts first). Key: DEPLOYER_PK (the testnet main wallet). The
// rehearsal runs on a fork as that wallet and also makes a drop through the new factory to check it opens its gate.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseEther } from "viem";
import { REPO, chainFor, clients, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const cfg = JSON.parse(readFileSync(process.argv[process.argv.indexOf("--config") + 1], "utf8"));
if (cfg.chainId !== 99801) throw new Error("testnet only");
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const art = (file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};

let rpcUrl = cfg.rpcUrl;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8594, forkUrl: rpcUrl, chainId: cfg.chainId });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [cfg.deployer]);
  await rpc(rpcUrl, "anvil_setBalance", [cfg.deployer, "0x" + parseEther("100").toString(16)]);
  const base = clients(rpcUrl, "0x" + "11".repeat(32), cfg.chainId);
  me = { pub: base.pub, wallet: createWalletClient({ chain: chainFor(rpcUrl, cfg.chainId), account: cfg.deployer, transport: http(rpcUrl) }), address: cfg.deployer };
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK");
  const c = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, cfg.chainId);
  me = { pub: c.pub, wallet: c.wallet, address: c.account.address };
}
const { pub, wallet } = me;
const rd = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const deploy = async (label, a, args) => (await sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...a, args, account: wallet.account }))).contractAddress;

try {
  if (!same(me.address, cfg.deployer)) throw new Error(`the key is ${me.address}, the config expects ${cfg.deployer}`);
  for (const k of ["cloak", "fundsGate", "dropsConfig"]) if (((await pub.getCode({ address: cfg[k] })) ?? "0x") === "0x") throw new Error(`${k} has no code`);
  const start = await pub.getBalance({ address: me.address });
  const block = await pub.getBlockNumber();
  console.log(`premium bids on ${REHEARSE ? "a fork of " : ""}testnet from ${me.address}, block ${block}`);

  const PC = art("CloakPremiumConfig.sol", "CloakPremiumConfig");
  const premium = await deploy("CloakPremiumConfig", PC, [cfg.cloak, cfg.fundsGate, cfg.owner, cfg.boostBps, BigInt(cfg.threshold)]);
  const DF = art("CloakDropPremium.sol", "CloakPremiumDropFactory");
  const dropFactory = await deploy("CloakPremiumDropFactory", DF, [cfg.dropsConfig, premium, cfg.defaultBaseURI]);
  const dropFactoryBlock = await pub.getBlockNumber();

  const [boost, threshold] = await rd(premium, PC.abi, "current");
  const checks = {
    "premium: 15% boost, 1M tCLOAK, the funds gate, the owner": Number(boost) === cfg.boostBps && threshold === BigInt(cfg.threshold) && same(await rd(premium, PC.abi, "gate"), cfg.fundsGate) && same(await rd(premium, PC.abi, "token"), cfg.cloak) && same(await rd(premium, PC.abi, "owner"), cfg.owner),
    "drop factory: the drops config and the premium settings": same(await rd(dropFactory, DF.abi, "config"), cfg.dropsConfig) && same(await rd(dropFactory, DF.abi, "premium"), premium),
  };
  if (REHEARSE) {
    const now = Number((await pub.getBlock()).timestamp);
    const p = { creator: cfg.deployer, supply: 10, maxPerBid: 2, numTicks: 10, wlBoostBps: 0, royaltyBps: 0, gtdEnd: BigInt(now + 60), commitEnd: BigInt(now + 3600), revealEnd: BigInt(now + 7200), tlockRound: 0n, floor: parseEther("0.01"), tickSize: parseEther("0.001"), gtdPrice: 0n, gtdRoot: "0x" + "00".repeat(32), wlRoot: "0x" + "00".repeat(32) };
    const r = await sendAndLog(pub, "a test drop", wallet.writeContract({ address: dropFactory, abi: DF.abi, functionName: "createDrop", args: [p, "Premium test", "PRM", "", "{}"], account: wallet.account }));
    const drop = await rd(dropFactory, DF.abi, "drops", [0n]);
    const DP = art("CloakDropPremium.sol", "CloakDropPremium");
    const gateId = await rd(drop, DP.abi, "holderGateId");
    const GATE = [{ type: "function", name: "gates", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }, { type: "address" }, { type: "uint128" }, { type: "uint64" }, { type: "uint32" }, { type: "uint32" }] }];
    const [gc, asset, th, closes] = await rd(cfg.fundsGate, GATE, "gates", [gateId]);
    checks["rehearsal: a drop opens its own holder gate on the real funds gate"] = r.status === "success" && same(gc, drop) && same(asset, cfg.cloak) && th === BigInt(cfg.threshold) && closes === p.commitEnd - 1n;
  }
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  const out = { chainId: cfg.chainId, note: "Premium bids on testnet: CloakPremiumConfig and CloakPremiumDropFactory. Premium launches wait (docs/token/PREMIUM-BIDS.md section 5).", block: Number(block), premium, dropFactory, dropFactoryBlock: Number(dropFactoryBlock), cloak: cfg.cloak, fundsGate: cfg.fundsGate, owner: cfg.owner, boostBps: cfg.boostBps, threshold: cfg.threshold, costHype: formatEther(start - (await pub.getBalance({ address: me.address }))) };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(join(REPO, `deployments/${cfg.name}.json`), JSON.stringify(out, null, 1) + "\n");
    console.log(`wrote deployments/${cfg.name}.json`);
  }
} finally {
  anvil?.stop();
}
