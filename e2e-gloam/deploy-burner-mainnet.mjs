// CloakBurner on Elysium mainnet, for the real $CLOAK (D-11, docs/token/BURNER.md). Only the burner: no owner, no
// settings, nothing else of the token stack goes to mainnet before testnet battle-testing (D-08).
//
//   node e2e-gloam/deploy-burner-mainnet.mjs --rehearse
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/deploy-burner-mainnet.mjs
//
// --rehearse deploys on a local fork of mainnet, then moves real $CLOAK from a holder (the PoolManager, impersonated)
// into the burner and calls burn(), checking that the total supply falls by exactly that much. Nothing is written.
//
// Key: MAINNET_DEPLOYER_PK, the mainnet wallet. Never DEPLOYER_PK: that is the testnet wallet, a different one.
// The rehearsal uses a throwaway anvil key. Writes deployments/elysium-mainnet-burner.json. Never prints the key.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseAbi, parseEther } from "viem";
import { ANVIL_KEYS, REPO, clients, ourArtifact, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const REHEARSE = process.argv.includes("--rehearse");
const CHAIN = 99901;
const RPC = "https://rpc.elysium.kinetiq.xyz";
const CLOAK = "0x5ded55d1b995088658fd9cd7c4df7d7005a8d877";
const POOL_MANAGER = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1"; // holds $CLOAK for the Montra pool; fork only
const RECORD = join(REPO, "deployments/elysium-mainnet-burner.json");

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)", "function transfer(address, uint256) returns (bool)", "function symbol() view returns (string)"]);
const BURNER = parseAbi(["function token() view returns (address)", "function burn() returns (uint256, uint256)", "function totalBurned() view returns (uint256)", "function burnedFromSupply() view returns (uint256)", "function sentToDead() view returns (uint256)", "function pending() view returns (uint256)"]);

if (!REHEARSE && existsSync(RECORD)) throw new Error(`${RECORD} exists: the mainnet burner is already deployed. Nothing was sent.`);

let rpcUrl = RPC;
let anvil;
if (REHEARSE) {
  anvil = await startAnvil({ port: 8594, forkUrl: RPC, chainId: CHAIN });
  rpcUrl = anvil.rpcUrl;
}
const raw = REHEARSE ? ANVIL_KEYS[0] : process.env.MAINNET_DEPLOYER_PK?.trim();
const pk = raw && !raw.startsWith("0x") ? `0x${raw}` : raw;
if (!pk) throw new Error("set MAINNET_DEPLOYER_PK (the mainnet wallet's key; DEPLOYER_PK is the testnet wallet and isn't used here)");
if (!REHEARSE && process.env.DEPLOYER_PK && pk.toLowerCase() === (process.env.DEPLOYER_PK.trim().startsWith("0x") ? process.env.DEPLOYER_PK.trim() : `0x${process.env.DEPLOYER_PK.trim()}`).toLowerCase()) throw new Error("MAINNET_DEPLOYER_PK is the testnet key. Nothing was sent.");
const { pub, wallet, account } = clients(rpcUrl, pk, CHAIN);
if (REHEARSE) await rpc(rpcUrl, "anvil_setBalance", [account.address, "0x" + parseEther("1").toString(16)]);
const rd = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

try {
  if ((await pub.getChainId()) !== CHAIN) throw new Error("the RPC isn't Elysium mainnet");
  if (((await pub.getCode({ address: CLOAK })) ?? "0x") === "0x") throw new Error("$CLOAK has no code");
  const start = await pub.getBalance({ address: account.address });
  console.log(`CloakBurner on ${REHEARSE ? "a fork of " : ""}mainnet, from ${account.address} (${formatEther(start)} HYPE)`);

  const receipt = await sendAndLog(pub, "deploy CloakBurner", wallet.deployContract({ ...ourArtifact("CloakBurner.sol", "CloakBurner"), args: [CLOAK], account }));
  const burner = receipt.contractAddress;
  if ((await rd(burner, BURNER, "token")).toLowerCase() !== CLOAK) throw new Error("the burner names the wrong token");
  const spent = start - (await pub.getBalance({ address: account.address }));
  console.log(`burner ${burner}, block ${receipt.blockNumber}, gas ${receipt.gasUsed}, cost ${formatEther(spent)} HYPE`);

  if (REHEARSE) {
    // A real burn of real $CLOAK on the fork: 0.5% of the supply, as the launch burn will be.
    const supply0 = await rd(CLOAK, ERC20, "totalSupply");
    const amount = supply0 / 200n;
    await rpc(rpcUrl, "anvil_impersonateAccount", [POOL_MANAGER]);
    await rpc(rpcUrl, "anvil_setBalance", [POOL_MANAGER, "0x" + parseEther("1").toString(16)]);
    const pmBal = await rd(CLOAK, ERC20, "balanceOf", [POOL_MANAGER]);
    const amt = amount < pmBal ? amount : pmBal / 2n;
    const h = await wallet.writeContract({ address: CLOAK, abi: ERC20, functionName: "transfer", args: [burner, amt], account: POOL_MANAGER });
    await pub.waitForTransactionReceipt({ hash: h });
    if ((await rd(burner, BURNER, "pending")) !== amt) throw new Error("pending() doesn't show what was sent");
    const r = await sendAndLog(pub, "burn()", wallet.writeContract({ address: burner, abi: BURNER, functionName: "burn", account }));
    const supply1 = await rd(CLOAK, ERC20, "totalSupply");
    const fromSupply = await rd(burner, BURNER, "burnedFromSupply");
    const toDead = await rd(burner, BURNER, "sentToDead");
    console.log(`burned ${formatEther(amt)} $CLOAK (gas ${r.gasUsed}): supply ${formatEther(supply0)} -> ${formatEther(supply1)}, burnedFromSupply ${formatEther(fromSupply)}, sentToDead ${formatEther(toDead)}`);
    if (supply0 - supply1 !== amt || fromSupply !== amt || toDead !== 0n) throw new Error("the burn didn't take the supply down by exactly the amount");
    if ((await rd(burner, BURNER, "pending")) !== 0n) throw new Error("the burner still holds $CLOAK");
    console.log("rehearsal passed: the real token's burn() lowers the supply by exactly what the burner held");
  } else {
    writeFileSync(RECORD, JSON.stringify({ chainId: CHAIN, cloak: CLOAK, burner, deployer: account.address, block: Number(receipt.blockNumber), tx: receipt.transactionHash, deployedAt: new Date().toISOString(), decision: "D-11" }, null, 2) + "\n");
    console.log(`wrote ${RECORD}`);
  }
} finally {
  anvil?.stop();
}
