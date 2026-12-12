// CloakPremiumEscrowDropFactory on Elysium testnet (D-19): auctions of existing NFTs with $CLOAK holders' premium bids,
// over v2's drops config and the premium settings already on testnet (15% for 1M tCLOAK, the live funds gate).
//
//   node e2e-gloam/deploy-premium-escrow.mjs --rehearse                          # a fork of testnet, writes nothing
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK=... node e2e-gloam/deploy-premium-escrow.mjs  # testnet, writes deployments/elysium-testnet-premium-escrow.json
//
// The compiled factory is committed in deployments/artifacts/CloakPremiumEscrowDropFactory.json (built from
// contracts/src, solc 0.8.24, the build the tests use), so the real deploy needs only Node; the rehearsal needs anvil.
// The factory has no owner; the testnet main wallet deploys it, as with the rest.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseAbi, parseEther } from "viem";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const P = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.input.json"), "utf8"));
const PREMIUM = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.json"), "utf8")).premium;
const DEPLOYER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
const CHAIN = 99801;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const F = parseAbi(["function config() view returns (address)", "function premium() view returns (address)", "function dropsCount() view returns (uint256)", "function codeChunks() view returns (address[])"]);

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8605, forkUrl: rpcUrl, chainId: CHAIN });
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
  for (const [k, a] of [["drops config", P.dropsConfig], ["premium config", PREMIUM]]) if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} has no code`);
  const start = await pub.getBalance({ address: me.address });
  const committed = join(REPO, "deployments/artifacts/CloakPremiumEscrowDropFactory.json");
  const art = existsSync(committed)
    ? (({ abi, bytecode }) => ({ abi, bytecode }))(JSON.parse(readFileSync(committed, "utf8")))
    : (({ abi, bytecode }) => ({ abi, bytecode: bytecode.object }))(JSON.parse(readFileSync(join(REPO, "contracts/out/CloakEscrowDropPremium.sol/CloakPremiumEscrowDropFactory.json"), "utf8")));
  const r = await sendAndLog(pub, "deploy CloakPremiumEscrowDropFactory", wallet.deployContract({ ...art, args: [P.dropsConfig, PREMIUM], account: wallet.account }));
  const factory = r.contractAddress;
  const chunks = await pub.readContract({ address: factory, abi: F, functionName: "codeChunks" });
  const checks = {
    "config() is v2's drops config": same(await pub.readContract({ address: factory, abi: F, functionName: "config" }), P.dropsConfig),
    "premium() is the testnet premium settings": same(await pub.readContract({ address: factory, abi: F, functionName: "premium" }), PREMIUM),
    "no auctions yet": (await pub.readContract({ address: factory, abi: F, functionName: "dropsCount" })) === 0n,
    "its creation code is stored (CodeStore chunks)": chunks.length > 0,
  };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");
  const out = { chainId: CHAIN, note: "CloakPremiumEscrowDropFactory: auctions of existing NFTs with $CLOAK holders' premium bids (D-19).", premiumEscrowDropFactory: factory, block: Number(r.blockNumber), dropsConfig: P.dropsConfig, premium: PREMIUM, costHype: formatEther(start - (await pub.getBalance({ address: me.address }))) };
  console.log(JSON.stringify(out, null, 1));
  if (!REHEARSE) {
    writeFileSync(join(REPO, "deployments/elysium-testnet-premium-escrow.json"), JSON.stringify(out, null, 1) + "\n");
    console.log("wrote deployments/elysium-testnet-premium-escrow.json");
  }
} finally {
  anvil?.stop();
}
process.exit(0);
