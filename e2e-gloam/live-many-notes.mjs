// One private sell that takes several small $CLOAK notes in a single swap, on the router with pockets, with the live
// baseline test account (its notes come from live-baseline.mjs).
//   MODE=fork   on a local copy of testnet, measuring what the relay would pay at testnet's gas price (sends nothing live)
//   MODE=live   through the live relay, as the site sends. Needs MAX_HYPE, and FORK_HYPE from the fork run: it won't
//               start when that is over the cap at today's gas price
//   MODE=notes  only lists the notes
//   BASELINE_KEYS=<scratch>/baseline-keys.json NOTES=8 MODE=fork NODE_USE_ENV_PROXY=1 node e2e-gloam/live-many-notes.mjs
import { readFileSync } from "node:fs";
import { createPublicClient, formatEther, http, parseAbi, parseEther, parseEventLogs, toFunctionSelector, zeroAddress } from "viem";
import { CLOAK_LAUNCH_SWAP_ABI, GloamPrivate, deployments, gloamPqProvers, gloamRelaySubmitter, privateConfigFor } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID as ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, startAnvil } from "./lib.mjs";

const MODE = process.env.MODE ?? "notes";
const N = Number(process.env.NOTES ?? 8);
const D = deployments[ID];
const R = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet.json", import.meta.url), "utf8"));
const key = JSON.parse(readFileSync(process.env.BASELINE_KEYS, "utf8"))[0];
const live = createPublicClient({ transport: http(ELYSIUM_TESTNET_RPC) });
const gasPrice = await live.getGasPrice();
const anvil = MODE === "fork" ? await startAnvil({ port: Number(process.env.PORT ?? 8660), forkUrl: ELYSIUM_TESTNET_RPC, chainId: ID }) : null;
try {
  const RPC = anvil?.rpcUrl ?? ELYSIUM_TESTNET_RPC;
  const me = clients(RPC, key, ID);
  const pub = me.pub;
  const sent = [];
  let send;
  if (anvil) {
    const keeper = clients(RPC, ANVIL_KEYS[8], ID);
    const relay = createGloamRelay({
      publicClient: pub, walletClient: keeper.wallet, vault: R.gloamVault, launchVault: R.CloakLaunchVault, ecosystemVault: R.CloakEcosystemVault,
      memoBoard: R.memoBoard, escrows: [R.CloakRouter], gloamEscrows: [R.moveRouter, R.proofStage], hourlySpendWei: parseEther("50"), log: () => {},
    });
    send = (c) => relay({ kind: c.kind, to: c.to, data: c.data });
  } else send = gloamRelaySubmitter(D.relayerUrl);
  let recs = [];
  const P = await GloamPrivate.unlock(me.wallet, {
    ...privateConfigFor(D), publicClient: pub, chainId: ID, logChunk: 2_000_000n, provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
    records: { load: () => recs, save: (r) => (recs = r) },
    submit: async (c, ...rest) => {
      const h = await send(c, ...rest);
      const r = await pub.waitForTransactionReceipt({ hash: h });
      const tx = await pub.getTransaction({ hash: h });
      sent.push({ kind: c.kind, call: c.data.slice(0, 10), to: tx.to, from: tx.from, gas: r.gasUsed, cost: r.gasUsed * (anvil ? gasPrice : r.effectiveGasPrice), hash: h, block: r.blockNumber });
      return h;
    },
  }, { checkStable: false, search: false });
  await P.loadMarkets();
  const T = D.cloak.token;
  P.addAsset({ symbol: "tCLOAK", token: T, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
  const own = async (a) => (await P.syncAll(() => {}, { sweep: false }), P.cores.flatMap((c) => c.ownNotes(a)));
  const sum = (x) => x.reduce((s, n) => s + n.amount, 0n);
  const notes = (await own(T)).sort((a, b) => (a.amount < b.amount ? 1 : -1));
  const hype = await own(zeroAddress);
  console.log(`${me.account.address}: ${notes.length} tCLOAK notes, ${formatEther(sum(notes))} in all, largest ${notes.slice(0, 10).map((n) => Number(formatEther(n.amount)).toFixed(2)).join(" ")}; ${formatEther(sum(hype))} HYPE in ${hype.length} notes; gas price ${Number(gasPrice) / 1e9} gwei`);
  if (MODE !== "notes") {
    const amount = sum(notes.slice(0, N));
    const plan = await P.tradePlanWhy(T, zeroAddress, amount);
    console.log(`plan: ${formatEther(amount)} tCLOAK, ${plan.parts?.length} trade(s), ${plan.spends} notes${plan.why ? `, ${plan.why}` : ""}`);
    assert(plan.parts?.length === 1 && plan.spends === N, `one trade of ${N} notes`);
    if (!anvil) {
      const [cap, est] = [parseEther(process.env.MAX_HYPE ?? "0"), parseEther(process.env.FORK_HYPE ?? "0")];
      assert(est > 0n && est <= cap, `the measured ${formatEther(est)} HYPE is within ${formatEther(cap)}`);
      assert(gasPrice <= BigInt(process.env.FORK_GAS_PRICE ?? "0"), "gas is no dearer than when it was measured");
    }
    const t = performance.now();
    let r, err;
    try { r = await P.trade(T, zeroAddress, amount, { slippageBps: 300, maxImpactBps: 10_000 }); } catch (e) { err = e; }
    const secs = ((performance.now() - t) / 1000).toFixed(1);
    for (const x of sent) console.log(`  ${x.kind} ${x.call} gas ${x.gas} ${formatEther(x.cost)} HYPE ${x.hash}`);
    if (err) { console.log(`FAILED after ${secs}s: ${err.message}\nunfinished records: ${recs.length}`); throw err; }
    const SWAP = toFunctionSelector(CLOAK_LAUNCH_SWAP_ABI.find((x) => x.name === "swap"));
    const swaps = sent.filter((x) => x.call === SWAP);
    assert(swaps.length === 1, "one swap on chain");
    const [ev] = parseEventLogs({ abi: parseAbi(["event LaunchSwap(bytes32 indexed id, address indexed assetIn, address indexed assetOut, uint256 amountIn, uint256 amountOut, uint256 leftover)"]), logs: (await pub.getTransactionReceipt({ hash: swaps[0].hash })).logs });
    assert(ev.address.toLowerCase() === R.CloakRouter.toLowerCase(), "it went through the new router");
    const [t1, h1] = [await own(T), await own(zeroAddress)];
    assert(sum(h1) - sum(hype) === r.amountOut, `exactly the output came in: ${formatEther(r.amountOut)} HYPE`);
    assert(sum(notes) - sum(t1) === amount - ev.args.leftover, `tCLOAK fell by the trade: ${formatEther(sum(t1))} left in ${t1.length} notes`);
    assert(sent.every((x) => x.from.toLowerCase() !== me.account.address.toLowerCase()), `the account's wallet is on none of the sends (${[...new Set(sent.map((x) => x.from))].join()})`);
    assert(recs.length === 0, "nothing left to finish");
    // every transaction the relay's wallet made, not only the last one of each send: the parts cost gas too
    const relayer = sent[0].from;
    let total = 0n, count = 0;
    for (let b = sent[0].block - (anvil ? 200n : 0n); anvil && b <= sent.at(-1).block; b++) {
      const bl = await pub.getBlock({ blockNumber: b, includeTransactions: true }).catch(() => null);
      for (const x of bl?.transactions ?? []) if (x.from.toLowerCase() === relayer.toLowerCase()) { const rc = await pub.getTransactionReceipt({ hash: x.hash }); total += rc.gasUsed * gasPrice; count++; }
    }
    console.log(`done in ${secs}s, ${sent.length} sends${anvil ? `, ${count} transactions, ${formatEther(total)} HYPE at ${gasPrice} wei gas` : ""}; swap ${swaps[0].hash}`);
  }
} finally {
  anvil?.stop?.();
}
process.exit(process.exitCode ?? 0);
