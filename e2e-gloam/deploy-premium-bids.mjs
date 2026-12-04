// A second CloakGloamBids on Elysium testnet, bound to CloakLaunchVault2 (router V5's launch vault, where premium
// launches are admitted), with HYPE from Cloak's test vault as the first one. Private bids on premium launches go
// through it, so the tokens they win come back into launch vault 2 as notes. Same contract as the first one, no owner.
//
//   node e2e-gloam/deploy-premium-bids.mjs --rehearse                          # a fork of testnet, writes nothing
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK=... node e2e-gloam/deploy-premium-bids.mjs  # testnet, writes deployments/elysium-testnet-premium-bids.json
//
// The contract's compiled code is committed in deployments/artifacts/CloakGloamBids.json (built from
// contracts-gloam/src, solc 0.8.24, the same build the tests use), so the real deploy needs only Node; the rehearsal
// needs anvil (Foundry). Any key may deploy it (nothing is owned); the testnet main
// wallet does, as with the rest.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseAbi, parseEther } from "viem";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const V5 = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-router-v5.json"), "utf8"));
const DEPLOYER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
const CHAIN = 99801;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const BIDS = parseAbi(["function vault() view returns (address)", "function hypeVault() view returns (address)"]);

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8602, forkUrl: rpcUrl, chainId: CHAIN });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [DEPLOYER]);
  await rpc(rpcUrl, "anvil_setBalance", [DEPLOYER, "0x" + parseEther("100").toString(16)]);
  const base = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN);
  me = { pub: base.pub, wallet: createWalletClient({ chain: chainFor(rpcUrl, CHAIN), account: DEPLOYER, transport: http(rpcUrl) }), address: DEPLOYER };
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK");
  const c = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN);
  me = { pub: c.pub, wallet: c.wallet, address: c.account.address };
}
const { pub, wallet } = me;

try {
  if (!same(me.address, DEPLOYER)) throw new Error(`the key is ${me.address}, expected the testnet main wallet ${DEPLOYER}`);
  const lv2 = V5.launchVault2;
  const hype = V5.vaults.gloamVault;
  for (const [k, a] of [["launch vault 2", lv2], ["test vault", hype]]) if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} has no code`);
  const start = await pub.getBalance({ address: me.address });
  // the compiled contract committed in deployments/artifacts (so a deploy session needs no Foundry), else built here
  const committed = join(REPO, "deployments/artifacts/CloakGloamBids.json");
  const art = existsSync(committed) ? (({ abi, bytecode }) => ({ abi, bytecode }))(JSON.parse(readFileSync(committed, "utf8"))) : ourArtifact("CloakGloamBids.sol", "CloakGloamBids");
  const r = await sendAndLog(pub, "deploy CloakGloamBids (launch vault 2)", wallet.deployContract({ ...art, args: [lv2, hype], account: wallet.account }));
  const bids = r.contractAddress;
  const checks = {
    "vault() is launch vault 2": same(await pub.readContract({ address: bids, abi: BIDS, functionName: "vault" }), lv2),
    "hypeVault() is the test vault": same(await pub.readContract({ address: bids, abi: BIDS, functionName: "hypeVault" }), hype),
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");
  const out = { chainId: CHAIN, note: "CloakGloamBids bound to CloakLaunchVault2, HYPE from the test vault: private bids on premium launches.", premiumBids: bids, block: Number(r.blockNumber), vault: lv2, hypeVault: hype, costHype: formatEther(start - (await pub.getBalance({ address: me.address }))) };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(join(REPO, "deployments/elysium-testnet-premium-bids.json"), JSON.stringify(out, null, 1) + "\n");
    console.log("wrote deployments/elysium-testnet-premium-bids.json");
  }
} finally {
  anvil?.stop();
}
process.exit(0);
