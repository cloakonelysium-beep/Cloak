// Cloak OTC on Elysium testnet (docs/specs/OTC.md): the token list, the token-sale factory, deal links and wanted
// posts, over the drops config and the premium settings already on testnet (15% for 1M tCLOAK, the live funds gate).
//
//   node e2e-gloam/deploy-otc.mjs --rehearse                          # a fork of testnet, writes nothing
//   FORK_RPC=... REHEARSAL_OUT=<file> ... --rehearse --baseline       # over deploy-baseline.mjs's rehearsal in <file>
//   NODE_USE_ENV_PROXY=1 DEPLOYER_PK=... node e2e-gloam/deploy-otc.mjs  # testnet, writes deployments/elysium-testnet-otc.json
//   add --baseline for the post-quantum baseline (deployments/elysium-testnet.json, recorded there under `otc`)
//
// Listed at birth: tCLOAK and the test vault's USDC and KNTQ (Cloak launches and listed tokens only until the audit,
// Bob, Dec 9). Fees (Bob, Dec 9): 1% token sales, 0.5% deal links and wanted posts. The testnet main wallet owns the
// list and the fees and receives the fees. Every setting is read back.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, parseAbi, parseEther } from "viem";
import { ELYSIUM_TESTNET_RPC, REPO, chainFor, clients, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const CHAIN = 99801;
const DEPLOYER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
// --baseline: over the post-quantum baseline's CloakConfig and premium settings (deployments/elysium-testnet.json), and
// recorded there under `otc`; without it, over the earlier testnet stack, as first deployed on Dec 9
const BASELINE = process.argv.includes("--baseline");
const REHEARSAL = REHEARSE ? process.env.REHEARSAL_OUT : undefined;
const BASE_FILE = REHEARSAL ?? join(REPO, "deployments/elysium-testnet.json");
const BASE = BASELINE ? JSON.parse(readFileSync(BASE_FILE, "utf8")) : null;
const DROPS_CONFIG = BASE ? BASE.CloakConfig : JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.input.json"), "utf8")).dropsConfig;
const PREMIUM = BASE ? BASE.CloakPremiumConfig : JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.json"), "utf8")).premium;
const TCLOAK = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.json"), "utf8")).cloak;
const VAULT_ASSETS = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-test-vault.json"), "utf8")).assets.filter((a) => a.symbol !== "HYPE").map((a) => a.token);
const LISTED = [TCLOAK, ...VAULT_ASSETS];
const FEES = { sale: 100, deal: 50, wanted: 50 };
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const art = (file, name) => (({ abi, bytecode }) => ({ abi, bytecode: bytecode.object }))(JSON.parse(readFileSync(join(REPO, `contracts/out/${file}/${name}.json`), "utf8")));

let rpcUrl = process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC;
let anvil;
let me;
if (REHEARSE) {
  if (process.env.FORK_RPC) rpcUrl = process.env.FORK_RPC;
  else {
    anvil = await startAnvil({ port: 8606, forkUrl: rpcUrl, chainId: CHAIN });
    rpcUrl = anvil.rpcUrl;
  }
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
const R = parseAbi([
  "function allowed(address) view returns (bool)",
  "function owner() view returns (address)",
  "function feeBps() view returns (uint16)",
  "function feeOwner() view returns (address)",
  "function feeRecipient() view returns (address)",
  "function tokens() view returns (address)",
  "function config() view returns (address)",
  "function premium() view returns (address)",
  "function codeChunks() view returns (address[])",
]);
const rd = (address, functionName) => pub.readContract({ address, abi: R, functionName });
try {
  if (!same(me.address, DEPLOYER)) throw new Error(`the key is ${me.address}, expected the testnet main wallet ${DEPLOYER}`);
  for (const [k, a] of [["drops config", DROPS_CONFIG], ["premium settings", PREMIUM], ...LISTED.map((t) => ["listed token", t])]) if (((await pub.getCode({ address: a })) ?? "0x") === "0x") throw new Error(`${k} ${a} has no code`);
  const start = await pub.getBalance({ address: me.address });
  const deploy = async (label, a, args) => (await sendAndLog(pub, `deploy ${label}`, wallet.deployContract({ ...a, args, account: wallet.account }))).contractAddress;

  const tokenList = await deploy("CloakOtcTokenList", art("CloakOtcTokenList.sol", "CloakOtcTokenList"), [DEPLOYER, LISTED]);
  const r = await sendAndLog(pub, "deploy CloakOtcTokenSaleFactory", wallet.deployContract({ ...art("CloakOtcTokenSale.sol", "CloakOtcTokenSaleFactory"), args: [DROPS_CONFIG, PREMIUM, tokenList, DEPLOYER, DEPLOYER, FEES.sale], account: wallet.account }));
  const saleFactory = r.contractAddress;
  const block = Number(r.blockNumber);
  const dealLink = await deploy("CloakDealLink", art("CloakDealLink.sol", "CloakDealLink"), [tokenList, DEPLOYER, DEPLOYER, FEES.deal]);
  const wantedPost = await deploy("CloakWantedPost", art("CloakWantedPost.sol", "CloakWantedPost"), [tokenList, DEPLOYER, DEPLOYER, FEES.wanted]);

  const checks = { "the list's owner is the main wallet": same(await rd(tokenList, "owner"), DEPLOYER) };
  for (const t of LISTED) checks[`${t} is listed`] = await pub.readContract({ address: tokenList, abi: R, functionName: "allowed", args: [t] });
  checks["sale factory: drops config"] = same(await rd(saleFactory, "config"), DROPS_CONFIG);
  checks["sale factory: premium settings"] = same(await rd(saleFactory, "premium"), PREMIUM);
  checks["sale factory: creation code stored"] = (await rd(saleFactory, "codeChunks")).length > 0;
  for (const [k, a, bps] of [["sale factory", saleFactory, FEES.sale], ["deal links", dealLink, FEES.deal], ["wanted posts", wantedPost, FEES.wanted]]) {
    checks[`${k}: token list`] = same(await rd(a, "tokens"), tokenList);
    checks[`${k}: fee ${bps / 100}%`] = Number(await rd(a, "feeBps")) === bps;
    checks[`${k}: fee owner and recipient are the main wallet`] = same(await rd(a, "feeOwner"), DEPLOYER) && same(await rd(a, "feeRecipient"), DEPLOYER);
  }
  for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? "ok  " : "FAIL"} ${k}`);
  if (Object.values(checks).some((ok) => !ok)) throw new Error("a check failed");

  const out = { chainId: CHAIN, note: "Cloak OTC on testnet (docs/specs/OTC.md): token list, token-sale factory, deal links, wanted posts.", tokenList, saleFactory, dealLink, wantedPost, block, listed: LISTED, fees: FEES, dropsConfig: DROPS_CONFIG, premium: PREMIUM, owner: DEPLOYER, costHype: formatEther(start - (await pub.getBalance({ address: me.address }))) };
  console.log(JSON.stringify(out, null, 2));
  if ((!REHEARSE || REHEARSAL) && BASE) writeFileSync(BASE_FILE, JSON.stringify({ ...BASE, otc: out }, null, 1) + "\n");
  else if (!REHEARSE) writeFileSync(join(REPO, "deployments/elysium-testnet-otc.json"), JSON.stringify(out, null, 2) + "\n");
} finally {
  anvil?.stop();
}
