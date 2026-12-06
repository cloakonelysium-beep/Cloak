// Run B probe: what the testnet fork holds for the stress runs (read-only, on a local fork).
import { parseAbi, formatEther, zeroAddress } from "viem";
import { deployments, CLOAK_GOVERNOR_ABI } from "@cloakely/sdk";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, ELYSIUM_TESTNET_USDC, clients, ANVIL_KEYS, startAnvil } from "./lib.mjs";
const D = deployments[ELYSIUM_TESTNET_ID]; const G = D.gloam; const V5 = G.v5;
const anvil = await startAnvil({ port: 8790, forkUrl: ELYSIUM_TESTNET_RPC });
const { pub } = clients(anvil.rpcUrl, ANVIL_KEYS[0], ELYSIUM_TESTNET_ID);
const E = parseAbi(["function balanceOf(address) view returns (uint256)","function totalSupply() view returns (uint256)","function depositLimit(address) view returns (uint128,uint128)","function vaultFor(address) view returns (address)","function settings() view returns (address)","function tradeFees() view returns (address)","function feeBps() view returns (uint16)","function feeBps() view returns (uint256)"]);
const r = (address, functionName, args = [], abi = E) => pub.readContract({ address, abi, functionName, args }).catch((e) => "ERR " + (e.shortMessage ?? e.message).slice(0, 80));
try {
  const T = D.cloak.token; const OWNER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
  console.log("block", await pub.getBlockNumber(), "tCLOAK", T, "supply", formatEther(await r(T, "totalSupply")));
  console.log("owner tCLOAK", formatEther(await r(T, "balanceOf", [OWNER])), "owner HYPE", formatEther(await pub.getBalance({ address: OWNER })));
  for (const [n, a] of [["HYPE", zeroAddress], ["USDC", ELYSIUM_TESTNET_USDC], ["tCLOAK", T]]) console.log("test vault limit", n, String(await r(G.gloamVault, "depositLimit", [a])));
  const gov = D.cloak.governor ?? "0x31ffd5cce54aaa6d4c2d2c17cd2214d9e3851478";
  console.log("gov cloak", await r(gov, "cloak", [], CLOAK_GOVERNOR_ABI), "params", JSON.stringify(await r(gov, "params", [], CLOAK_GOVERNOR_ABI), (_, v) => typeof v === "bigint" ? v.toString() : v));
  console.log("gov proposals", String(await r(gov, "proposalCount", [], CLOAK_GOVERNOR_ABI)), "maxLocked", String(await r(gov, "maxLocked", [], CLOAK_GOVERNOR_ABI)), "circulating", String(await r(gov, "circulating", [], CLOAK_GOVERNOR_ABI)));
  console.log("router", V5.router, "vaultFor HYPE", await r(V5.router, "vaultFor", [zeroAddress]), "vaultFor tCLOAK", await r(V5.router, "vaultFor", [T]), "vaultFor USDC", await r(V5.router, "vaultFor", [ELYSIUM_TESTNET_USDC]));
  console.log("router tradeFees", await r(V5.router, "tradeFees"), "record tradeFee", V5.tradeFee);
  console.log("D.cloak keys", Object.keys(D.cloak), "governor", D.cloak.governor);
  console.log("v5 keys", Object.keys(V5));
} finally { anvil.stop(); }
process.exit(0);
