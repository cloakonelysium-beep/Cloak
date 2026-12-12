// Part 27: the app's private trades through the live CloakRouterV5 on a fork of Elysium testnet, sent through the
// keeper's relay (services/keeper/gloam.mjs) as the app sends them. Executes tCLOAK's queued listing first (as the
// main wallet, impersonated: no key). Then, with GloamPrivate's `routerV5` set:
//   - HYPE to a v2 launch token (Cloak's hook pool, launch vault) and back;
//   - HYPE to tCLOAK (its plain pool, the test vault) and back;
//   - a launch token straight to tCLOAK, two pools through HYPE in one swap.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part27-router-v5-live.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { GloamPrivate, deployments } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, REPO, assert, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const G = D.gloam;
const V5 = G.v5;
const T = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.json"), "utf8"));
const OWNER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
const TCLOAK = D.cloak.token;
const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);
const ROUTER = parseAbi(["function vaultFor(address) view returns (address)"]);

const t0 = performance.now();
const anvil = await startAnvil({ port: 8601, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, keeper] = [who(1), who(8)];
const pub = alice.pub;
const out = {};

try {
  console.log("Part 27 on a fork of Elysium testnet: private trades through the live router V5, via the relay");
  // tCLOAK's listing, as the main wallet will run it after Dec 6
  const [, listed] = await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [TCLOAK] });
  if (listed === 0n) {
    await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
    await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
    const now = Number((await pub.getBlock()).timestamp);
    if (now <= T.listing.executableAfter) {
      await rpc(rpcUrl, "evm_increaseTime", [T.listing.executableAfter - now + 1]);
      await rpc(rpcUrl, "evm_mine");
    }
    await sendAndLog(pub, "execute tCLOAK's listing", alice.wallet.writeContract({ address: T.listing.guard, abi: parseAbi(["function executeChange(bytes call)"]), functionName: "executeChange", args: [T.listing.call], account: OWNER }));
  }
  assert((await pub.readContract({ address: V5.router, abi: ROUTER, functionName: "vaultFor", args: [TCLOAK] })).toLowerCase() === G.gloamVault.toLowerCase(), "router V5 finds tCLOAK in the test vault");

  // the keeper's relay, as render.yaml sets it up: router V5 among the escrows, its two vaults among the vaults
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, extraVaults: [V5.launchVault2, V5.ecosystemVault2], memoBoard: G.memoBoard, escrows: [V5.router], hourlySpendWei: parseEther("5") });
  let saved = [];
  const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const A = await GloamPrivate.unlock(alice.wallet, {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: G.gloamVault, poolBlock: G.block },
    launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock ?? G.block },
    ecosystemVault: { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock ?? G.block },
    launchVault2: { pool: V5.launchVault2, poolBlock: V5.launchVault2Block },
    ecosystemVault2: { pool: V5.ecosystemVault2, poolBlock: V5.ecosystemVault2Block },
    payMemo: G.memoBoard,
    provers,
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: D.whype,
    router: G.router,
    routerV5: V5.router,
    launchSwapV4: G.launchSwapV4,
    poolManager: D.poolManager,
    logChunk: 1_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  });
  await A.loadMarkets();
  A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
  const launch = A.markets.find((m) => m.v4 && m.pair && !m.hypeKey && !m.ecoKey);
  assert(!!launch, `a v2 launch to trade: ${launch?.symbol}`);
  const core = (v) => A.cores.find((c) => c.config.pool.toLowerCase() === v.toLowerCase());
  const held = async (v, asset) => {
    const c = core(v);
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };
  await A.shieldHype(alice.wallet, parseEther("2"));
  assert((await held(G.gloamVault, zeroAddress)) === parseEther("2"), "2 HYPE private in the test vault, where router V5 takes HYPE from");

  // 1. HYPE to the launch token and back (Cloak's hook pool; the token lives in the launch vault)
  const r1 = await A.trade(D.whype, launch.token, parseEther("0.05"));
  const l1 = await held(G.launchVault, launch.token);
  assert(l1 === r1.amountOut && l1 > 0n, `0.05 HYPE bought ${formatEther(l1)} ${launch.symbol} through router V5`);
  const tx1 = await pub.getTransaction({ hash: r1.txHash });
  assert(tx1.to.toLowerCase() === V5.router.toLowerCase() && tx1.from.toLowerCase() === keeper.account.address.toLowerCase(), "sent to router V5 by the relay, not by Alice's wallet");
  const h1 = await held(G.gloamVault, zeroAddress);
  const r2 = await A.trade(launch.token, D.whype, l1 / 2n);
  assert((await held(G.gloamVault, zeroAddress)) === h1 + r2.amountOut && r2.amountOut > 0n, `half sold back for ${formatEther(r2.amountOut)} HYPE`);

  // 2. HYPE to tCLOAK and back (its plain pool; tCLOAK lives in the test vault)
  const r3 = await A.trade(D.whype, TCLOAK, parseEther("0.05"));
  const c3 = await held(G.gloamVault, TCLOAK);
  assert(c3 === r3.amountOut && c3 > 0n, `0.05 HYPE bought ${formatEther(c3)} tCLOAK through router V5`);
  const h3 = await held(G.gloamVault, zeroAddress);
  const r4 = await A.trade(TCLOAK, D.whype, c3 / 2n);
  assert((await held(G.gloamVault, zeroAddress)) === h3 + r4.amountOut, `half sold back for ${formatEther(r4.amountOut)} HYPE`);

  // 3. the launch token straight to tCLOAK: two pools through HYPE, one swap, no HYPE note on the way
  const h5 = await held(G.gloamVault, zeroAddress);
  const c5 = await held(G.gloamVault, TCLOAK);
  const l5 = await held(G.launchVault, launch.token);
  const r5 = await A.trade(launch.token, TCLOAK, l5 / 2n);
  assert((await held(G.gloamVault, TCLOAK)) === c5 + r5.amountOut && r5.amountOut > 0n, `${formatEther(l5 / 2n)} ${launch.symbol} became ${formatEther(r5.amountOut)} tCLOAK in one swap`);
  assert((await held(G.gloamVault, zeroAddress)) === h5, "HYPE only passed through the pools: no HYPE note made or spent");
  assert(saved.length === 0, "every swap's leftover came back at once (no record left waiting)");

  Object.assign(out, { launch: launch.symbol, hypeToLaunch: formatEther(l1), hypeToTcloak: formatEther(c3), launchToTcloak: formatEther(r5.amountOut) });
  writeMeasurements("part27-router-v5-live", { ...out, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 27 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
