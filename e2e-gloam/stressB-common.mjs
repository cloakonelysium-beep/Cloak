// Run B (Dec 6): shared setup for the stress runs on a local fork of live Elysium testnet. Nothing here sends to a live
// chain: anvil forks testnet, and every write goes to the fork. Wallets are throwaway keys funded on the fork.
//
// anvil 1.5.1 deadlocks on a fork under many requests at once (part 31), so the fork sits behind a gate that hands it
// one request at a time. The people in a run still act at once: the relay's queue, nonces and shared tree reads are
// what's tested.
import { createServer } from "node:http";
import { keccak256, parseAbi, parseEther, toHex } from "viem";
import { GloamPrivate, deployments } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients, finalProver, rpc, startAnvil } from "./lib.mjs";

export const D = deployments[ELYSIUM_TESTNET_ID];
/**
 * These runs (and governor part C, still being released) are on testnet's stack from before the post-quantum
 * baseline: the test vault (now legacy), the first launch and ecosystem vaults, router V5 and the governor at GOVERNOR.
 * The SDK's record is the baseline's now, so that stack is pinned here as it was (commit fd2654e^).
 */
export const G = {
  gloamVault: "0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678",
  memoBoard: "0x7612118bDE6e371a79A909dF6abCD981e5320cbC",
  block: 28358841n,
  launchVault: "0x0b7b1b12fb05fa433ec157d0d097f20fe1270f56",
  launchVaultBlock: 28359290n,
  launchSwapV4: "0x3a100249a9cd1757fedf7740ffa583cb0300c218",
  router: "0x79da9a53d719e420b13d260e13061d85b6edc867",
  ecosystemVault: "0x5235f1e5a1c3f284f67ba6361846b71e9f3ea336",
  ecosystemVaultBlock: 28359290n,
  batcherV4: "0x5f96d587364b90da6ef03704c19f688f43759baf",
  receive: "0x11ef5ff51002f7dc1adb7d60b8c569d61486c9f6",
  bids: "0xf356b11b723a2a497b4ffaf83ba2548dbc92bcfb",
  fundsGate: "0xe2e5c9531348197e7913a0464961c7fdd2a23deb",
  whype: "0xe44b27113D4b947c0B1bDf4a93878D0e115f4bdD",
  v5: {
    router: "0x2b6603ebcc685997b08e4d7d23206bae53172ed1",
    routerBlock: 34486332n,
    launchVault2: "0xde0ee791f0c9c89111bceedb54f1e767508709c2",
    launchVault2Block: 33869579n,
    ecosystemVault2: "0x65c8c9b2b4a1fc47ffc41910a97dea646efa1cc0",
    ecosystemVault2Block: 33869609n,
    premiumLaunchFactory: "0x4a862d6498d915231ab5b9e53731ca447df86f98",
    premiumHook: "0x93EF85014e65C5F06E890d707F403C644251aA80",
    premiumBids: "0x629ef526b0844c541940161d333ea1d85aa41156",
    settings: "0xaaf2a38221cdc60679718561a0f891672530cb96",
    tradeFee: "0xb9c2b863c4fbf2fb3badffce78b7cf73b33f04af",
  },
};
export const V5 = G.v5;
export const TCLOAK = D.cloak.token;
export const OWNER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
export const GOVERNOR = "0xde689841e8f3b17e4a3d08ae8f944a6b1f5ce663";
export const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function totalSupply() view returns (uint256)"]);
export const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
export const ms = (t) => Math.round(performance.now() - t);

export async function startFork(port) {
  const anvil = await startAnvil({ port, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
  let line = Promise.resolve();
  const gate = createServer((req, res) => {
    const parts = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => {
      line = line.then(async () => {
        try {
          const r = await fetch(anvil.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(parts) });
          res.writeHead(r.status, { "content-type": "application/json" }).end(Buffer.from(await r.arrayBuffer()));
        } catch (e) {
          res.writeHead(502).end(String(e));
        }
      });
    });
  });
  await new Promise((ok) => gate.listen(port + 1, "127.0.0.1", ok));
  const rpcUrl = `http://127.0.0.1:${gate.address().port}`;
  return { rpcUrl, stop: () => (gate.close(), anvil.stop()) };
}

/** A throwaway wallet with `hype` HYPE on the fork. */
export async function person(rpcUrl, tag, hype = "20") {
  const c = clients(rpcUrl, keccak256(toHex(`cloak-stressB-${tag}`)), ELYSIUM_TESTNET_ID);
  await rpc(rpcUrl, "anvil_setBalance", [c.account.address, "0x" + parseEther(hype).toString(16)]);
  return c;
}

/** The keeper's relay as render.yaml runs it on testnet, sending from anvil's key 8 (funded by anvil). */
export function relayFor(rpcUrl) {
  const keeper = clients(rpcUrl, ANVIL_KEYS[8], ELYSIUM_TESTNET_ID);
  const relay = createGloamRelay({
    publicClient: keeper.pub,
    walletClient: keeper.wallet,
    vault: G.gloamVault,
    launchVault: G.launchVault,
    ecosystemVault: G.ecosystemVault,
    extraVaults: [V5.launchVault2, V5.ecosystemVault2],
    memoBoard: G.memoBoard,
    escrows: [G.launchSwapV4, G.router, G.batcherV4, G.bids, G.receive, G.fundsGate, GOVERNOR, V5.router],
    hourlySpendWei: parseEther("100"),
  });
  return { keeper, relay };
}

let provers;
export async function getProvers() {
  provers ??= { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  return provers;
}

/** The app's private account for a wallet, configured as the testnet site configures it. */
export async function app(pub, wallet, relay, extra = {}) {
  let saved = [];
  const A = await GloamPrivate.unlock(wallet, {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: G.gloamVault, poolBlock: G.block },
    launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock ?? G.block },
    ecosystemVault: { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock ?? G.block },
    launchVault2: { pool: V5.launchVault2, poolBlock: V5.launchVault2Block },
    ecosystemVault2: { pool: V5.ecosystemVault2, poolBlock: V5.ecosystemVault2Block },
    payMemo: G.memoBoard,
    provers: await getProvers(),
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: D.whype,
    router: G.router,
    routerV5: V5.router,
    launchSwapV4: G.launchSwapV4,
    poolManager: D.poolManager,
    logChunk: 2_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
    ...extra,
  });
  await A.loadMarkets();
  A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
  A.saved = () => saved;
  return A;
}

/** tCLOAK to a wallet on the fork, from the testnet owner wallet (impersonated: no key). */
export async function giveTcloak(rpcUrl, pub, to, amount) {
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
  const hash = await rpc(rpcUrl, "eth_sendTransaction", [{ from: OWNER, to: TCLOAK, data: "0xa9059cbb" + to.slice(2).toLowerCase().padStart(64, "0") + amount.toString(16).padStart(64, "0") }]);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error("tCLOAK transfer reverted");
}

export const results = [];
export function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}
