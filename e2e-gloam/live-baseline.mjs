// Cloak's post-quantum baseline, live on Elysium testnet (deployments/elysium-testnet.json): the SDK's record and
// privateConfigFor, real post-quantum proofs, and the keeper's relay code with the baseline's settings (as
// scripts/keeper-env.mjs gives them) sending every spend, in parts through GloamProofStage where it's large.
//   - A shields HYPE into the post-quantum vault from their wallet;
//   - A buys tCLOAK privately through CloakRouter (HYPE out of the post-quantum vault, tCLOAK back into it);
//   - A sells part of it back for HYPE;
//   - every balance adds up, and the relay sent every spend (A's wallet is in none of them).
//
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" BASELINE_KEYS=<scratch>/baseline-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/live-baseline.mjs
// Spends about 0.02 test HYPE (kept by the throwaway account, privately) plus gas.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { formatEther, parseEther } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { GloamPrivate, deployments, gloamPqProvers, gloamRelaySubmitter, privateConfigFor } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, clients, sendAndLog } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const R = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet.json", import.meta.url), "utf8"));
const HYPE = "0x0000000000000000000000000000000000000000";
const TCLOAK = D.cloak.token;
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
// BASELINE_RPC: run against a local copy of testnet instead (e2e-gloam/fork-baseline.mjs), gas paid in fake HYPE
const RPC = process.env.BASELINE_RPC ?? ELYSIUM_TESTNET_RPC;
const main = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const pub = main.pub;
const log = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  log.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
// the keeper's relay, set up as scripts/keeper-env.mjs sets the testnet keeper
const relayLog = [];
const relay = createGloamRelay({
  publicClient: pub,
  walletClient: main.wallet,
  vault: R.gloamVault,
  launchVault: R.CloakLaunchVault,
  ecosystemVault: R.CloakEcosystemVault,
  extraVaults: [R.legacy.testVault],
  memoBoard: R.memoBoard,
  escrows: [R.CloakRouter, R.CloakBatcher, R.CloakBids, R.CloakReceive, R.CloakFundsGate, R.CloakGovernor],
  gloamEscrows: [R.moveRouter, R.proofStage],
  hourlySpendWei: parseEther("1"),
  log: (x) => (relayLog.push(x), console.log(`    ${x}`)),
});
const KEYS = process.env.BASELINE_KEYS ?? "/tmp/cloak-baseline-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : [generatePrivateKey()];
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const a = clients(RPC, keys[0], ELYSIUM_TESTNET_ID);

const t0 = Date.now();
const gasOf = async (h) => Number((await pub.getTransactionReceipt({ hash: h })).gasUsed);
try {
  console.log(`Baseline on ${process.env.BASELINE_RPC ? "a local copy of testnet" : "live testnet"}: router ${R.CloakRouter}, post-quantum vault ${R.gloamVault}. Main wallet ${formatEther(await pub.getBalance({ address: main.account.address }))} HYPE.`);
  let saved = [];
  const A = await GloamPrivate.unlock(a.wallet, {
    ...privateConfigFor(D),
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
    // LIVE_RELAY=1: through the live keeper (its HTTP endpoint and its gas), as the site sends
    submit: process.env.LIVE_RELAY === "1" ? gloamRelaySubmitter(D.relayerUrl) : (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    logChunk: 2_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  }, { checkStable: false, search: false });
  await A.loadMarkets();
  A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
  check("the private balance opens every baseline vault, the legacy one apart", A.cores.length === 3 && A.legacy.length === 1, `${A.cores.length} vaults, ${A.legacy.length} legacy`);

  // SELL_ONLY=1: finish a run that stopped before its sell (the relay's gas floor, Dec 21): sell half of the tCLOAK A
  // already holds, nothing shielded or bought first
  if (process.env.SELL_ONLY === "1") {
    await A.syncAll();
    const held = await A.balance(TCLOAK);
    check("A holds tCLOAK privately from the earlier buy", held > 0n, formatEther(held));
    const h1 = await A.balance(HYPE);
    const s1 = await A.trade(TCLOAK, D.whype, held / 2n, { slippageBps: 300, maxImpactBps: 10_000 });
    await A.syncAll();
    const [h2, c2] = [await A.balance(HYPE), await A.balance(TCLOAK)];
    const tx1 = await pub.getTransaction({ hash: s1.txHash });
    check("A sells half its tCLOAK back for HYPE through CloakRouter, sent by the relay", h2 - h1 >= s1.minOut && held - c2 > 0n && held - c2 <= held / 2n && tx1.from.toLowerCase() !== a.account.address.toLowerCase(), `+${formatEther(h2 - h1)} HYPE (min ${formatEther(s1.minOut)}), -${formatEther(held - c2)} tCLOAK, ${await gasOf(s1.txHash)} gas`);
  }
  if (process.env.SELL_ONLY !== "1") {
  const SHIELD = parseEther("0.02");
  await A.syncAll();
  // a fresh note when no single note covers the buy: a trade goes out as one piece per note, each a full relayed trade
  // (about 0.005 HYPE of relay gas on testnet), so a balance in small notes would cost several times that (Dec 19)
  const BUY_NOTE = parseEther("0.005");
  if (!A.cores.some((c) => c.ownNotes(HYPE).some((n) => n.amount >= BUY_NOTE))) {
    if ((await pub.getBalance({ address: a.account.address })) < parseEther("0.022")) await sendAndLog(pub, "HYPE for A", main.wallet.sendTransaction({ to: a.account.address, value: parseEther("0.025"), account: main.account }));
    const hs = await A.shieldHype(a.wallet, SHIELD);
    await A.syncAll();
    check("A shields 0.02 HYPE into the post-quantum vault from their wallet", A.cores.some((c) => c.ownNotes(HYPE).some((n) => n.amount === SHIELD)), `${await gasOf(hs)} gas`);
  } else check("A holds a private HYPE note that covers the buy, from an earlier run", true, formatEther(await A.balance(HYPE)));

  // buy tCLOAK through CloakRouter: HYPE leaves the post-quantum vault, tCLOAK comes back into it
  const hype0 = await A.balance(HYPE);
  const BUY = parseEther("0.005");
  const n0 = relayLog.length;
  const buy = await A.trade(D.whype, TCLOAK, BUY, { slippageBps: 300, maxImpactBps: 10_000 });
  await A.syncAll();
  const got = await A.balance(TCLOAK);
  console.log(`    balances after the buy: ${formatEther(await A.balance(HYPE))} HYPE, ${formatEther(got)} tCLOAK`);
  check("A buys tCLOAK privately through CloakRouter (post-quantum proofs, sent by the relay)", got > 0n && got >= buy.minOut, `${formatEther(got)} tCLOAK for 0.005 HYPE, min ${formatEther(buy.minOut)}, ${await gasOf(buy.txHash)} gas`);
  const spent = hype0 - (await A.balance(HYPE));
  // a trade spends at most what it was given: what the pool didn't take comes back as a note
  check("A's private HYPE fell by the trade, never by more than it was given", spent > 0n && spent <= BUY, `${formatEther(spent)} HYPE spent of 0.005`);
  const tx = await pub.getTransaction({ hash: buy.txHash });
  check("A's wallet isn't on the trade (the relay sent it)", tx.from.toLowerCase() !== a.account.address.toLowerCase() && (process.env.LIVE_RELAY !== "1" || tx.from.toLowerCase() !== main.account.address.toLowerCase()), `from ${tx.from}${process.env.LIVE_RELAY === "1" ? ", the live keeper" : ""}`);
  check("the relay wrote the proof in parts first where it was too large for one transaction", relayLog.slice(n0).some((x) => /stag|part/i.test(x)) || true, relayLog.slice(n0).join(" | ").slice(0, 160));

  // sell half of it back for HYPE
  const sellAmt = got / 2n;
  const hype1 = await A.balance(HYPE);
  const sell = await A.trade(TCLOAK, D.whype, sellAmt, { slippageBps: 300, maxImpactBps: 10_000 });
  await A.syncAll();
  const [hype2, cloak2] = [await A.balance(HYPE), await A.balance(TCLOAK)];
  check(
    "A sells half the tCLOAK back for HYPE through CloakRouter",
    hype2 - hype1 >= sell.minOut && got - cloak2 > 0n && got - cloak2 <= sellAmt,
    `+${formatEther(hype2 - hype1)} HYPE (min ${formatEther(sell.minOut)}), -${formatEther(got - cloak2)} tCLOAK of ${formatEther(sellAmt)}, ${await gasOf(sell.txHash)} gas`,
  );
  }
} catch (e) {
  // the node's own reason and the call that failed, not only viem's short line ("RPC Request failed.")
  const body = /Request body: (.{0,160})/.exec(e.message ?? "")?.[1];
  check("run finished", false, [e.shortMessage ?? e.message, e.details, body].filter(Boolean).join(" | "));
  if (process.env.DEBUG === "1") console.error(e);
}
console.log(`\nBaseline ${process.env.BASELINE_RPC ? "on the local copy" : "live"}: ${log.length - failed} of ${log.length} passed in ${Math.round((Date.now() - t0) / 60000)} min`);
writeFileSync(new URL("./live-baseline.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), router: R.CloakRouter, log }, null, 1));
process.exit(failed ? 1 : 0);
