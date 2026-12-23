// Several notes in one trade, on a local copy of testnet with the router that has pockets (CloakSwapBase, SwapPocket),
// real post-quantum proofs and the keeper's relay:
//   buy     three HYPE notes, one swap, one new note
//   sell    three $CLOAK notes, one swap, one new note
//   refund  two 10 HYPE notes of a trade that can't finish come back at once, over the vault's per-deposit cap
//   failed  a note whose send failed is back as a fresh one
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/fork-many-notes.mjs [buy sell refund failed]   (each part alone, own anvil: PORT)
// It never touches the live network: it only reads it to make the copy.
import { writeFileSync } from "node:fs";
import { createPublicClient, decodeFunctionData, formatEther, http, parseAbi, parseEther, parseEventLogs, toFunctionSelector, zeroAddress } from "viem";
import { CLOAK_LAUNCH_SWAP_ABI, GloamPrivate, deployments, gloamPqProvers, privateConfigFor } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID as ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, linkLibrary, ourArtifact, startAnvil } from "./lib.mjs";
import { readFileSync } from "node:fs";

const parts = process.argv.slice(2).length ? process.argv.slice(2) : ["buy", "sell", "refund", "failed"];
const D = deployments[ID];
const R = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet.json", import.meta.url), "utf8"));
const CLOAK = R.cloak;
const anvil = await startAnvil({ port: Number(process.env.PORT ?? 8650), forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC, chainId: ID });
const out = { at: new Date().toISOString(), parts: {} };
try {
  const dep = clients(anvil.rpcUrl, ANVIL_KEYS[0], ID);
  const pub = dep.pub;
  const keeper = clients(anvil.rpcUrl, ANVIL_KEYS[8], ID);
  const user = clients(anvil.rpcUrl, ANVIL_KEYS[parts[0] === "sell" ? 2 : parts[0] === "refund" ? 3 : parts[0] === "failed" ? 4 : 1], ID);
  const wait = async (h) => {
    const r = await pub.waitForTransactionReceipt({ hash: h });
    if (r.status !== "success") throw new Error(`reverted ${h}`);
    return r;
  };

  // the new router next to today's, with exactly today's settings, read from the deployed one
  const g = (n) => pub.readContract({ address: R.CloakRouter, abi: parseAbi([`function ${n}() view returns (address)`]), functionName: n });
  const [v, lv2, ev, ev2, gv, pm, weth, hook, fees, settings] = await Promise.all(["vault", "launchVault2", "ecosystemVault", "ecosystemVault2", "gloamVault", "poolManager", "weth", "allowedHook", "tradeFees", "settings"].map(g));
  const A = linkLibrary(ourArtifact("CloakRouter.sol", "CloakRouter"), "src/CloakRoutePools.sol:CloakRoutePools", R.CloakRoutePools);
  const TF = ourArtifact("CloakTradeFee.sol", "CloakTradeFee");
  const [, feeTo] = await pub.readContract({ address: fees, abi: TF.abi, functionName: "current" });
  const buyFee = (await wait(await dep.wallet.deployContract({ abi: TF.abi, bytecode: TF.bytecode, args: [dep.account.address, feeTo, 25], account: dep.account, chain: dep.chain }))).contractAddress;
  const router = (await wait(await dep.wallet.deployContract({ abi: A.abi, bytecode: A.bytecode, args: [{ launchVault: v, launchVault2: lv2, ecosystemVault: ev, ecosystemVault2: ev2, gloamVault: gv }, pm, weth, hook, fees, buyFee, settings], account: dep.account, chain: dep.chain }))).contractAddress;
  console.log(`  router with pockets ${router}, ${((await pub.getCode({ address: router })).length - 2) / 2} bytes`);

  const sent = [];
  const keeperPub = createPublicClient({ chain: dep.chain, transport: http(anvil.rpcUrl), pollingInterval: 250 });
  const relay = createGloamRelay({
    publicClient: keeperPub, walletClient: keeper.wallet, vault: R.gloamVault, launchVault: R.CloakLaunchVault, ecosystemVault: R.CloakEcosystemVault,
    memoBoard: R.memoBoard, escrows: [router, R.CloakRouter], gloamEscrows: [R.moveRouter, R.proofStage], hourlySpendWei: parseEther("50"), log: () => {},
  });
  const SWAP = toFunctionSelector(CLOAK_LAUNCH_SWAP_ABI.find((x) => x.name === "swap"));
  /** `onSwap(call)` stands in for what the relay answers to a swap */
  const account = async (at, onSwap) => {
    let recs = [];
    const P = await GloamPrivate.unlock(user.wallet, {
      ...privateConfigFor(D), routerV5: at, publicClient: pub, chainId: ID, logChunk: 2_000_000n,
      provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
      records: { load: () => recs, save: (r) => (recs = r) },
      submit: async (c) => {
        if (onSwap && c.data.startsWith(SWAP)) return onSwap(c);
        const h = await relay({ kind: c.kind, to: c.to, data: c.data });
        const r = await pub.getTransactionReceipt({ hash: h });
        sent.push({ kind: c.kind, call: c.data.slice(0, 10), gas: Number(r.gasUsed), hash: h });
        return h;
      },
    }, { checkStable: false, search: false });
    await P.loadMarkets();
    P.addAsset({ symbol: "tCLOAK", token: CLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
    return { P, recs: () => recs };
  };
  const own = async (P, asset) => {
    await P.syncAll(() => {}, { sweep: false });
    return P.cores.flatMap((c) => c.ownNotes(asset));
  };
  const sum = (ns) => ns.reduce((a, n) => a + n.amount, 0n);
  const bps = await pub.readContract({ address: R.gloamVault, abi: parseAbi(["function withdrawFeeBps() view returns (uint16)"]), functionName: "withdrawFeeBps" });
  const after = (x) => x - (x * BigInt(bps)) / 10_000n;
  const timed = async (f) => {
    const t = performance.now();
    const r = await f();
    return [r, +((performance.now() - t) / 1000).toFixed(1)];
  };
  const loose = { maxImpactBps: 10_000, slippageBps: 300 };

  const run = {
    async buy() {
      const { P, recs } = await account(router);
      for (let i = 0; i < 3; i++) await P.shieldHype(user.wallet, parseEther("0.1"));
      const plan = await P.tradePlanWhy(zeroAddress, CLOAK, parseEther("0.28"));
      assert(plan.parts.length === 1 && plan.spends === 3, `the plan is one trade of three notes (${plan.parts.length}, ${plan.spends})`);
      sent.length = 0;
      const [r, s] = await timed(() => P.trade(zeroAddress, CLOAK, parseEther("0.28"), loose));
      const swaps = sent.filter((x) => x.call === SWAP);
      assert(swaps.length === 1 && !r.pieces, "one swap on chain");
      const got = await own(P, CLOAK);
      assert(got.length === 1 && got[0].amount === r.amountOut, `one new note of exactly the output (${formatEther(got[0].amount)} CLOAK)`);
      const left = await own(P, zeroAddress);
      const [ev] = parseEventLogs({ abi: parseAbi(["event LaunchSwap(bytes32 indexed id, address indexed assetIn, address indexed assetOut, uint256 amountIn, uint256 amountOut, uint256 leftover)"]), logs: (await pub.getTransactionReceipt({ hash: r.txHash })).logs });
      const paid = parseEventLogs({ abi: parseAbi(["event TradeFeePaid(bytes32 indexed id, address indexed asset, address indexed to, uint256 amount)"]), logs: (await pub.getTransactionReceipt({ hash: r.txHash })).logs });
      const arrived = 2n * after(parseEther("0.1")) + after(parseEther("0.08"));
      const cut = (arrived * 25n) / 10_000n;
      assert(paid.length === 1 && paid[0].args.amount === cut && paid[0].args.asset === zeroAddress && paid[0].args.to.toLowerCase() === feeTo.toLowerCase(), `Cloak's 0.25% went to the buyback, once (${formatEther(cut)} HYPE)`);
      assert(ev.args.amountIn + ev.args.leftover === arrived - cut, `the swap had all three notes, less the vault's fee and Cloak's (${formatEther(arrived - cut)} HYPE)`);
      assert(sum(left) === parseEther("0.02") + ev.args.leftover, `the unspent 0.02 and exactly the swap's leftover are back (${formatEther(ev.args.leftover)})`);
      assert(recs().length === 0, "nothing left to finish");
      return { seconds: s, sends: sent.map(({ kind, call, gas }) => ({ kind, call, gas })) };
    },
    async sell() {
      const { P, recs } = await account(router);
      await P.shieldHype(user.wallet, parseEther("0.4"));
      for (let i = 0; i < 3; i++) await P.trade(zeroAddress, CLOAK, parseEther("0.1"), loose);
      const notes = await own(P, CLOAK);
      assert(notes.length === 3, "three token notes");
      const h0 = sum(await own(P, zeroAddress));
      sent.length = 0;
      const [r, s] = await timed(() => P.trade(CLOAK, zeroAddress, sum(notes), loose));
      assert(sent.filter((x) => x.call === SWAP).length === 1, "one swap on chain for all three");
      assert(sum(await own(P, zeroAddress)) - h0 === r.amountOut, `exactly the output came in (${formatEther(r.amountOut)} HYPE)`);
      assert(recs().length === 0, "nothing left to finish");
      return { seconds: s, sends: sent.map(({ kind, call, gas }) => ({ kind, call, gas })) };
    },
    async refund() {
      const no = Object.assign(new Error("this call would fail: the price moved"), { neverSent: true });
      const { P, recs } = await account(router, () => { throw no; });
      const [per] = await pub.readContract({ address: R.gloamVault, abi: parseAbi(["function depositLimit(address) view returns (uint128,uint128)"]), functionName: "depositLimit", args: [zeroAddress] });
      const one = per === 0n || per > parseEther("10") ? parseEther("10") : per;
      for (let i = 0; i < 3; i++) await P.shieldHype(user.wallet, one);
      const from = P.cores.find((c) => c.config.pool.toLowerCase() === R.gloamVault.toLowerCase());
      const { launchSwap } = await import("../packages/sdk/dist/index.js");
      sent.length = 0;
      // straight to launchSwap: testnet's pool is far too small to quote 30 HYPE, and this trade is meant to fail
      const to = P.cores.find((c) => c.config.pool.toLowerCase() === v.toLowerCase()) ?? from;
      const deadline = (await pub.getBlock()).timestamp + 600n;
      let err;
      await launchSwap(from, { router, route: "0x00", assetIn: zeroAddress, amountIn: 3n * one, assetOut: CLOAK, amountOut: 1n, deadline, to }, () => {}, (r) => P.remember(r)).catch((e) => (err = e));
      assert(err === no && recs().length === 1 && recs()[0].tried.length === 3, "the swap was refused after two notes had gone in");
      const [fin, s] = await timed(() => P.finishPending());
      if (fin.errors.length) throw new Error(fin.errors.map((e) => e.error).join());
      const cancel = toFunctionSelector(CLOAK_LAUNCH_SWAP_ABI.find((x) => x.name === "cancel"));
      assert(sent.some((x) => x.call === cancel), "cancelled at once, with no wait for the deadline");
      const back = await own(P, zeroAddress);
      assert(sum(back) === one + 2n * after(one), `both notes are back, less only the vault's fee (${formatEther(sum(back))} HYPE in ${back.length} notes)`);
      assert(per === 0n || back.every((n) => n.amount <= per), `every note fits the vault's cap (${formatEther(per)})`);
      assert((await P.finishPending()).done.length === 0 && recs().length === 0, "and it's done once");
      return { seconds: s, perDeposit: formatEther(per), notes: back.map((n) => formatEther(n.amount)), sends: sent.map(({ kind, call, gas }) => ({ kind, call, gas })) };
    },
    async failed() {
      const res = {};
      for (const [name, at] of [["new", router]]) {
        let kept;
        const { P, recs } = await account(at, (c) => {
          kept = c;
          throw new Error("reverted on chain (0x00)"); // what the relay answers after a send that failed
        });
        const buyer = await account(at);
        await buyer.P.shieldHype(user.wallet, parseEther("0.1"));
        await buyer.P.trade(zeroAddress, CLOAK, parseEther("0.1"), loose);
        const held = await own(P, CLOAK);
        const [note] = held;
        let err;
        const [, s] = await timed(() => P.trade(CLOAK, zeroAddress, note.amount, loose).catch((e) => (err = e)));
        assert(/reverted on chain/.test(err?.message ?? ""), `${name}: the trade reports its failure`);
        const now = await own(P, CLOAK);
        assert(sum(now) === sum(held) && now.length === held.length && now.some((n) => n.amount === note.amount) && now.every((n) => n.nullifier !== note.nullifier), `${name}: the same amount, in a fresh note`);
        assert(recs().length === 0, `${name}: nothing left to finish`);
        // the kept call is spent
        const [sp] = decodeFunctionData({ abi: CLOAK_LAUNCH_SWAP_ABI, data: kept.data }).args;
        const pool = await pub.readContract({ address: at, abi: parseAbi(["function vaultFor(address) view returns (address)"]), functionName: "vaultFor", args: [CLOAK] });
        const gone = await pub.simulateContract({ account: keeper.account, address: pool, abi: parseAbi(["function unshield(bytes,bytes32,bytes32,address,address,uint256)", "error AlreadySpent()"]), functionName: "unshield", args: [sp.proof, sp.root, sp.nullifier, sp.asset, user.account.address, sp.amount] }).then(() => "accepted", (e) => String(e));
        assert(/AlreadySpent/.test(gone), `${name}: the old spend is used up`);
        res[name] = { seconds: s };
        // leave no token note for the next round
        await buyer.P.trade(CLOAK, zeroAddress, note.amount, loose);
      }
      return res;
    },
  };
  for (const p of parts) {
    console.log(`${p}`);
    out.parts[p] = await run[p]();
  }
  console.log(JSON.stringify(out.parts));
  if (process.env.OUT) writeFileSync(process.env.OUT, `${JSON.stringify(out, null, 2)}\n`);
} finally {
  anvil.stop?.();
}
process.exit(process.exitCode ?? 0);
