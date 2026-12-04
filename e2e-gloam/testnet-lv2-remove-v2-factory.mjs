// Launch vault 2 on Elysium testnet admits premium launches only (Bob, Dec 4): remove v2's launch factory from its list.
// CloakLaunchVault2.removeFactory is instant and one-way tightening (adding a factory back would wait 3 days in public).
// From the main wallet (the vault's admin). Nothing else changes: launch vault 1 keeps admitting v2's launches.
//
//   node e2e-gloam/testnet-lv2-remove-v2-factory.mjs --rehearse                          # a fork of testnet
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK=... node e2e-gloam/testnet-lv2-remove-v2-factory.mjs  # testnet
import { createWalletClient, http, parseAbi, parseEther } from "viem";
import { deployments } from "@cloakely/sdk";
import { ELYSIUM_TESTNET_RPC, chainFor, clients, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const CHAIN = 99801;
const D = deployments[CHAIN];
const LV2 = D.gloam.v5.launchVault2;
const V2_FACTORY = D.factory;
const PREMIUM_FACTORY = D.gloam.v5.premiumLaunchFactory;
const ADMIN = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
const A = parseAbi(["function removeFactory(address)", "function isFactory(address) view returns (bool)", "function admin() view returns (address)"]);

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8606, forkUrl: rpcUrl, chainId: CHAIN });
  rpcUrl = anvil.rpcUrl;
  await rpc(rpcUrl, "anvil_impersonateAccount", [ADMIN]);
  await rpc(rpcUrl, "anvil_setBalance", [ADMIN, "0x" + parseEther("10").toString(16)]);
  const base = clients(rpcUrl, "0x" + "11".repeat(32), CHAIN);
  me = { pub: base.pub, wallet: createWalletClient({ chain: chainFor(rpcUrl, CHAIN), account: ADMIN, transport: http(rpcUrl) }), address: ADMIN };
} else {
  const raw = process.env.DEPLOYER_PK?.trim();
  if (!raw) throw new Error("set DEPLOYER_PK");
  const c = clients(rpcUrl, raw.startsWith("0x") ? raw : `0x${raw}`, CHAIN);
  me = { pub: c.pub, wallet: c.wallet, address: c.account.address };
}
const { pub, wallet } = me;
const read = (functionName, args = []) => pub.readContract({ address: LV2, abi: A, functionName, args });

try {
  if (me.address.toLowerCase() !== ADMIN.toLowerCase()) throw new Error(`the key is ${me.address}, expected the main wallet ${ADMIN}`);
  if ((await read("admin")).toLowerCase() !== ADMIN.toLowerCase()) throw new Error("the main wallet isn't launch vault 2's admin");
  if (!(await read("isFactory", [V2_FACTORY]))) {
    console.log("v2's factory is already off launch vault 2's list: nothing to do");
  } else {
    const r = await sendAndLog(pub, "removeFactory(v2's launch factory)", wallet.writeContract({ address: LV2, abi: A, functionName: "removeFactory", args: [V2_FACTORY], account: wallet.account }));
    console.log("tx", r.transactionHash);
  }
  const checks = { "v2's launch factory is off launch vault 2's list": !(await read("isFactory", [V2_FACTORY])), "the premium launch factory is still on it": await read("isFactory", [PREMIUM_FACTORY]) };
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");
} finally {
  anvil?.stop();
}
process.exit(0);
