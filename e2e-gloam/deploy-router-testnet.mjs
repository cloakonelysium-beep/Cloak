// Deploys CloakRouter on Elysium testnet next to the current one, with the same vaults, pools, fee and settings, all
// read from the deployed router itself, and the pools library it links when that changed. The record keeps the old one under `previousRouters`: swaps made there still
// claim through the relay (scripts/keeper-env.mjs lists both). Nothing else changes and no funds move.
//
//   node e2e-gloam/deploy-router-testnet.mjs --rehearse     # a fork of testnet, writes nothing
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK="$TESTNET_KEEPER_PK" node e2e-gloam/deploy-router-testnet.mjs
//
// Build first: forge build in contracts-gloam. Key: DEPLOYER_PK (the testnet main wallet). Never prints the key.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeDeployData, formatEther, http, parseAbi, parseEther, zeroAddress } from "viem";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, linkLibrary, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const ID = 99801;
const RECORD = join(REPO, "deployments/elysium-testnet.json");
const R = JSON.parse(readFileSync(RECORD, "utf8"));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
let rpcUrl = ELYSIUM_TESTNET_RPC;
let anvil, pub, wallet, address;
if (REHEARSE) {
  anvil = await startAnvil({ port: Number(process.env.PORT ?? 8596), forkUrl: rpcUrl, chainId: ID });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [R.deployer]);
  pub = clients(rpcUrl, "0x" + "11".repeat(32), ID).pub;
  wallet = createWalletClient({ chain: chainFor(rpcUrl, ID), account: R.deployer, transport: http(rpcUrl) });
  address = R.deployer;
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK (the testnet main wallet, from the environment, never pasted)");
  const c = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, ID);
  ({ pub, wallet } = c);
  address = c.account.address;
}
try {
  if ((await pub.getChainId()) !== ID) throw new Error("not testnet");
  if (!same(address, R.deployer)) throw new Error(`the key is ${address}, the testnet main wallet is ${R.deployer}`);
  const names = ["vault", "launchVault2", "ecosystemVault", "ecosystemVault2", "gloamVault", "poolManager", "weth", "allowedHook", "tradeFees", "settings"];
  const at = (router) => Promise.all(names.map((n) => pub.readContract({ address: router, abi: parseAbi([`function ${n}() view returns (address)`]), functionName: n })));
  const now = await at(R.CloakRouter);
  // the deployed router must be the one the record describes, and the library it links the one built here
  if (!same(now[0], R.CloakLaunchVault) || !same(now[2], R.CloakEcosystemVault) || !same(now[4], R.gloamVault) || !same(now[8], R.CloakTradeFee) || !same(now[9], R.CloakRouterSettings)) throw new Error("the router on testnet isn't the record's");
  const lib = JSON.parse(readFileSync(join(REPO, "contracts-gloam/out/CloakRoutePools.sol/CloakRoutePools.json"), "utf8")).deployedBytecode.object;
  const code = (await pub.getCode({ address: R.CloakRoutePools })) ?? "0x";
  // a library's code starts with its own address (PUSH20), written at deploy: compared without it
  const libSame = lib.length === code.length && lib.slice(44) === code.slice(44);
  const [v, lv2, ev, ev2, gv, pm, weth, hook, fees, settings] = now;
  const start = await pub.getBalance({ address });
  console.log(`CloakRouter on ${REHEARSE ? "a fork of " : ""}testnet, from ${address} (${formatEther(start)} HYPE)`);
  // the pools library first, when the one built here isn't the one on chain. Only the router uses it
  let pools = R.CloakRoutePools;
  if (!libSame) {
    const L = ourArtifact("CloakRoutePools.sol", "CloakRoutePools");
    pools = (await sendAndLog(pub, "deploy CloakRoutePools", wallet.deployContract({ abi: L.abi, bytecode: L.bytecode, account: wallet.account }))).contractAddress;
    const there = (await pub.getCode({ address: pools })) ?? "0x";
    if (lib.length !== there.length || lib.slice(44) !== there.slice(44)) throw new Error("the new CloakRoutePools isn't what was built");
    console.log(`CloakRoutePools ${pools}`);
  }
  const A = linkLibrary(ourArtifact("CloakRouter.sol", "CloakRouter"), "src/CloakRoutePools.sol:CloakRoutePools", pools);
  // the fee on swaps out of the post-quantum vault: CloakTradeFee again, paid where the sale fee is (made once, kept after)
  const TF = ourArtifact("CloakTradeFee.sol", "CloakTradeFee");
  const FEE = async (a) => { const [bps, to] = await pub.readContract({ address: a, abi: TF.abi, functionName: "current" }); return { bps: Number(bps), to }; };
  const { to: feeTo } = await FEE(fees);
  const buyFee = R.CloakBuyFee ?? (await sendAndLog(pub, "deploy CloakBuyFee", wallet.deployContract({ ...TF, args: [R.deployer, feeTo, 25], account: wallet.account }))).contractAddress;
  const buy = await FEE(buyFee);
  if (buy.bps !== 25 || !same(buy.to, feeTo)) throw new Error("CloakBuyFee doesn't read back as 0.25% to the buyback");
  const args = [{ launchVault: v, launchVault2: lv2, ecosystemVault: ev, ecosystemVault2: ev2, gloamVault: gv }, pm, weth, hook, fees, buyFee, settings];
  const gas = await pub.estimateGas({ account: address, data: encodeDeployData({ ...A, args }) });
  const price = await pub.getGasPrice();
  console.log(`about ${formatEther(gas * price)} HYPE (${gas} gas at ${Number(price) / 1e9} gwei)`);
  if (!REHEARSE && gas * price > parseEther("0.02")) throw new Error("dearer than expected, stopped before sending");
  const r = await sendAndLog(pub, "deploy CloakRouter", wallet.deployContract({ ...A, args, account: wallet.account }));
  const router = r.contractAddress;
  const back = await at(router);
  if (!back.every((x, i) => same(x, now[i]))) throw new Error("the new router's settings don't read back");
  const [cut, cutTo] = await pub.readContract({ address: router, abi: A.abi, functionName: "inputFee", args: [zeroAddress, R.CloakGovernor ? (await pub.readContract({ address: R.CloakGovernor, abi: parseAbi(["function cloak() view returns (address)"]), functionName: "cloak" })) : zeroAddress, 10_000n] });
  if (cut !== 25n || !same(cutTo, feeTo)) throw new Error("the new router doesn't charge the buy fee");
  await pub.readContract({ address: router, abi: parseAbi(["function entries(bytes32) view returns (uint256)"]), functionName: "entries", args: [`0x${"00".repeat(32)}`] });
  const size = ((await pub.getCode({ address: router })).length - 2) / 2;
  if (size > 24_576) throw new Error(`${size} bytes, over the chain's limit`);
  console.log(`router ${router} (block ${r.blockNumber}, tx ${r.transactionHash}), ${size} bytes, all ${names.length} settings the same as ${R.CloakRouter}, cost ${formatEther(start - (await pub.getBalance({ address })))} HYPE`);
  if (!REHEARSE) {
    R.previousRouters = [{ address: R.CloakRouter, block: R.CloakRouterBlock, why: process.env.WHY ?? "replaced" }, ...(R.previousRouters ?? [])];
    R.CloakRoutePools = pools;
    R.CloakBuyFee = buyFee;
    R.buyFeeBps = 25;
    R.CloakRouter = router;
    R.CloakRouterBlock = Number(r.blockNumber);
    writeFileSync(RECORD, `${JSON.stringify(R, null, 1)}\n`);
    console.log(`updated ${RECORD}`);
  }
} finally {
  anvil?.stop?.();
}
process.exit(process.exitCode ?? 0);
