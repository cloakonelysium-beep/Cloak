// The three baseline flows that had only run on a mainnet fork, now live on Elysium testnet through the live keeper
// (Bob, Dec 12: everything on testnet goes to mainnet, and each flow runs live on testnet first):
//   1. a receive address: paid publicly from a wallet, collected into the private balance by the live relay;
//   2. a batch round: a private buy order in standard sizes on a launch token, settled by the live keeper's loop, the
//      tokens back as a private note;
//   3. the buyback: income split 40 / 60, price samples 5 minutes apart, then a buy that burns 75% of the $CLOAK.
// OTC runs live in otc-live.mjs. Every check reads the chain.
//
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" NODE_USE_ENV_PROXY=1 node e2e-gloam/live-testnet-flows.mjs
// ONLY_BATCH=1 runs part 2 alone (with SKIP_BUYBACK=1). SKIP_BUYBACK=1 leaves out part 3 (since Dec 22 the buyback's keeper is the live relay's wallet, so its Saturday round runs it).
// DEPLOYER_PK is the testnet main wallet (it funds the throwaway accounts and is the testnet buyback's keeper). Takes
// about 40 minutes (the buyback's samples need real time); spends about 0.05 test HYPE.
import { writeFileSync } from "node:fs";
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { GloamPrivate, deployments, gloamPqProvers, gloamRelaySubmitter, privateConfigFor } from "../packages/sdk/dist/index.js";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, clients, sendAndLog } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const main = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const pub = main.pub;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  log.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const t0 = Date.now();
const cfg = (records) => ({
  ...privateConfigFor(D),
  publicClient: pub,
  chainId: ELYSIUM_TESTNET_ID,
  provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
  submit: gloamRelaySubmitter(D.relayerUrl), // the live keeper's relay, as the site sends
  logChunk: 2_000_000n,
  ...(records ? { records } : {}),
});
const fresh = async (hype) => {
  const c = clients(ELYSIUM_TESTNET_RPC, generatePrivateKey(), ELYSIUM_TESTNET_ID);
  await sendAndLog(pub, "gas for a throwaway account", main.wallet.sendTransaction({ to: c.account.address, value: parseEther(hype), account: main.account }));
  return c;
};
const byRelay = async (h, ...not) => !not.map((x) => x.toLowerCase()).includes((await pub.getTransaction({ hash: h })).from.toLowerCase());

try {
  console.log(`Live testnet flows through ${D.relayerUrl}. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE.`);

  // ── 1. a receive address ───────────────────────────────────────────────────────────────────────────────
  if (process.env.ONLY_BATCH !== "1") {
    const b = await fresh("0.002");
    const B = await GloamPrivate.unlock(b.wallet, cfg(), { checkStable: false, search: false });
    const rAddr = await B.receiveAddress(0);
    await B.syncAll();
    const before = await B.balance(zeroAddress);
    await sendAndLog(pub, "someone pays B's receive address", main.wallet.sendTransaction({ to: rAddr, value: parseEther("0.01"), account: main.account }));
    const col = await B.collectReceived(0);
    await B.syncAll();
    const got = (await B.balance(zeroAddress)) - before;
    check("a receive address paid 0.01 HYPE from a wallet, collected into the private balance", got === parseEther("0.01"), `${formatEther(got)} HYPE, ${col.length} collect(s)`);
    check("the collect was sent by the live relay, not by B or the payer", col.length > 0 && (await byRelay(col[0].txHash, b.account.address, main.account.address)), col[0]?.txHash ?? "");
  }

  // ── 2. a batch round ───────────────────────────────────────────────────────────────────────────────────
  {
    const a = await fresh("0.017");
    let saved = [];
    const A = await GloamPrivate.unlock(a.wallet, cfg({ load: () => saved, save: (x) => (saved = x) }), { checkStable: false, search: false });
    await A.loadMarkets();
    const BA = parseAbi(["function marketOf(address) view returns (address)", "function roundSecs() view returns (uint256)"]);
    const batcher = D.gloam.batcherV4;
    let token = null;
    for (const m of A.markets ?? []) {
      const t = m.token ?? m.address;
      if (t && (await pub.readContract({ address: batcher, abi: BA, functionName: "marketOf", args: [t] }).catch(() => zeroAddress)) !== zeroAddress) {
        if ((await A.batchRoom(t, "buy").catch(() => 0n)) > 0n) {
          token = t;
          break;
        }
      }
    }
    check("a launch token with a batch market the live keeper registered", !!token, token ?? "none found");
    if (token) {
      await A.shieldHype(a.wallet, parseEther("0.012"));
      await A.syncAll();
      const room = await A.batchRoom(token, "buy");
      const amount = room < parseEther("0.01") ? room : parseEther("0.01");
      const lv = A.cores.find((c) => c.config.pool.toLowerCase() === D.gloam.launchVault.toLowerCase());
      await lv.sync();
      const held0 = lv.ownNotes(token).reduce((x, n) => x + n.amount, 0n);
      const b = await A.batch(token, "buy", amount);
      check(`${b.orders.length} standard-size buy order(s) placed in round ${b.orders[0]?.round}, sent by the live relay`, b.orders.length > 0 && (await byRelay(b.orders[0].txHash, a.account.address)), `${formatEther(b.orders.reduce((x, o) => x + o.size, 0n))} HYPE`);
      const secs = Number(await pub.readContract({ address: batcher, abi: BA, functionName: "roundSecs" }));
      // the live keeper's loop settles the round once it's over; then the payout is opened as a note
      let won = 0n;
      for (let i = 0; i < 30 && won === 0n; i++) {
        await sleep(Math.max(secs, 30) * 1000);
        await A.finishPending().catch(() => {});
        await lv.sync();
        won = lv.ownNotes(token).reduce((x, n) => x + n.amount, 0n) - held0;
      }
      check("the live keeper settled the round, and the tokens came back as a private note in the launch vault", won > 0n, `${formatEther(won)} tokens`);
    }
  }

  // ── 3. the buyback ─────────────────────────────────────────────────────────────────────────────────────
  if (process.env.SKIP_BUYBACK !== "1") {
    const BB = parseAbi(["function observe() returns (bool)", "function buy() returns (uint256, uint256)", "function split() returns (uint256)", "function nextBuy() view returns (uint256, uint256)", "function keeper() view returns (address)", "function obsGap() view returns (uint256)", "function minObs() view returns (uint256)", "function treasury() view returns (address)"]);
    const bb = D.token.buyback;
    check("the main wallet is the testnet buyback's keeper", (await pub.readContract({ address: bb, abi: BB, functionName: "keeper" })).toLowerCase() === main.account.address.toLowerCase());
    await sendAndLog(pub, "income reaches the buyback", main.wallet.sendTransaction({ to: bb, value: parseEther("0.02"), account: main.account }));
    const treasury = await pub.readContract({ address: bb, abi: BB, functionName: "treasury" });
    const in0 = await pub.getBalance({ address: bb });
    const tre0 = await pub.getBalance({ address: treasury });
    const sr = await sendAndLog(pub, "split", main.wallet.writeContract({ address: bb, abi: BB, functionName: "split", account: main.account }));
    // on testnet the treasury is the main wallet, which also paid the split's gas: add that back
    const paid = treasury.toLowerCase() === main.account.address.toLowerCase() ? sr.gasUsed * sr.effectiveGasPrice : 0n;
    const toTre = (await pub.getBalance({ address: treasury })) - tre0 + paid;
    check("the split: 40% to the treasury, 60% to the buying budget", toTre === (in0 * 4000n) / 10_000n, `${formatEther(toTre)} of ${formatEther(in0)} HYPE`);
    const gap = Number(await pub.readContract({ address: bb, abi: BB, functionName: "obsGap" }));
    const need = Number(await pub.readContract({ address: bb, abi: BB, functionName: "minObs" }));
    for (let i = 0; i <= need; i++) {
      await sendAndLog(pub, `price sample ${i + 1}`, main.wallet.writeContract({ address: bb, abi: BB, functionName: "observe", account: main.account }));
      if (i < need) await sleep((gap + 5) * 1000);
    }
    const [amt] = await pub.readContract({ address: bb, abi: BB, functionName: "nextBuy" });
    const SUP = parseAbi(["function totalSupply() view returns (uint256)"]);
    const sup0 = await pub.readContract({ address: D.cloak.token, abi: SUP, functionName: "totalSupply" });
    const sim = await pub.simulateContract({ address: bb, abi: BB, functionName: "buy", account: main.account }).catch((e) => e);
    if (sim instanceof Error) check("buy() would go through", false, sim.shortMessage ?? sim.message);
    else {
      const r = await sendAndLog(pub, "buy", main.wallet.writeContract({ address: bb, abi: BB, functionName: "buy", account: main.account, gas: 3_000_000n }));
      const sup1 = await pub.readContract({ address: D.cloak.token, abi: SUP, functionName: "totalSupply" });
      check("the keeper's buy spent HYPE on tCLOAK and burned part of it at once", amt > 0n && sup1 < sup0 && r.status === "success", `${formatEther(amt)} HYPE, ${formatEther(sup0 - sup1)} tCLOAK burned`);
    }
  }
} catch (e) {
  check("ran to the end", false, e.shortMessage ?? e.message);
}
writeFileSync(new URL("./live-testnet-flows.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), minutes: Math.round((Date.now() - t0) / 60000), log }, null, 1));
console.log(`\n${log.length - failed} of ${log.length} passed in ${Math.round((Date.now() - t0) / 60000)} min.`);
process.exit(failed ? 1 : 0);
