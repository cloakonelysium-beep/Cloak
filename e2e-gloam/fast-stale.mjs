// FAST round 2: a payment from notes held without a sync first (spendFreshMs), when they're out of date. Two devices
// of one account: both synced; B spends; A then pays from what it held a moment ago, which includes the note B spent.
// The relay refuses it ("already spent"), and A syncs and pays again by itself. Then A pays twice in a row (the second
// from the first's change, no sync between) and cashes out, all timed.
//
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" BASELINE_KEYS=<scratch>/baseline-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/fast-stale.mjs
// Spends gas and about 0.002 test HYPE in fees.
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, formatEther, http, parseEther } from "viem";
import { GloamPrivate, deployments, gloamPqProvers, privateConfigFor } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, clients } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const R = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet.json", import.meta.url), "utf8"));
const HYPE = "0x0000000000000000000000000000000000000000";
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const main = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const pub = main.pub;
// every network call the relay makes, timed (TRACE=1), to see where "Sending" goes
const calls = [];
const timed = (obj, label) =>
  new Proxy(obj, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== "function" || process.env.TRACE !== "1") return v;
      return async (...args) => {
        const t0 = performance.now();
        try {
          return await v.apply(t, args);
        } finally {
          calls.push({ call: `${label}.${String(k)}${k === "readContract" ? `:${args[0]?.functionName}` : ""}`, ms: Math.round(performance.now() - t0) });
        }
      };
    },
  });
// the relay's client as the keeper makes it (services/keeper/index.mjs): no test-only retries, receipts polled every
// RELAY_POLL_MS (the keeper's 1,000 today)
const keeperPub = createPublicClient({ chain: main.chain, transport: http(ELYSIUM_TESTNET_RPC), pollingInterval: Number(process.env.RELAY_POLL_MS ?? 1000), batch: { multicall: { wait: 16 } } });
const relay = createGloamRelay({
  publicClient: timed(keeperPub, "pub"),
  walletClient: timed(main.wallet, "wallet"),
  vault: R.gloamVault,
  launchVault: R.CloakLaunchVault,
  ecosystemVault: R.CloakEcosystemVault,
  extraVaults: [R.legacy.testVault],
  memoBoard: R.memoBoard,
  escrows: [R.CloakRouter, R.CloakBatcher, R.CloakBids, R.CloakReceive, R.CloakFundsGate, R.CloakGovernor],
  gloamEscrows: [R.moveRouter, R.proofStage],
  hourlySpendWei: parseEther("1"),
  log: () => {},
});
const keys = JSON.parse(readFileSync(process.env.BASELINE_KEYS ?? "/tmp/cloak-baseline-keys.json", "utf8"));
const a = clients(ELYSIUM_TESTNET_RPC, keys[0], ELYSIUM_TESTNET_ID);

/** A status callback that records how long each step took (until the next status, or `end()`). */
function stopwatch() {
  const steps = [];
  let at = performance.now();
  let name = "start";
  const mark = (next) => {
    const now = performance.now();
    if (steps.length && steps[steps.length - 1].name === name) steps[steps.length - 1].ms += now - at;
    else steps.push({ name, ms: now - at });
    at = now;
    name = next;
  };
  return { status: (s) => mark(s), end: () => (mark("end"), steps.filter((s) => s.ms >= 1).map((s) => ({ step: s.name, s: +(s.ms / 1000).toFixed(2) }))) };
}
const secs = (t0) => +((performance.now() - t0) / 1000).toFixed(2);

const config = () => ({
  ...privateConfigFor(D),
  publicClient: pub,
  chainId: ELYSIUM_TESTNET_ID,
  provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]),
  submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
  logChunk: 2_000_000n,
  records: { load: () => [], save: () => {} },
  memoInBackground: process.env.MEMO_BG === "1", // as the site has it since FAST round 1
});
const out = { at: new Date().toISOString() };
const check = (ok, what) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) process.exitCode = 1;
};
try {
  const AMT = parseEther("0.001");
  const A = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  const B = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  await Promise.all([A.syncAll(() => {}, { sweep: false }), B.syncAll(() => {}, { sweep: false })]);
  const me = await A.address();
  check(A.cores[0].isFresh(), "A has just synced, so it pays from what it holds");

  // B spends the note A would pick (both pick the same: the smallest note that covers the amount)
  const pickA = A.cores[0].plan(HYPE, AMT)[0].note.commitment;
  await B.send(HYPE, me, AMT);
  let w = stopwatch();
  let t = performance.now();
  calls.splice(0);
  await A.send(HYPE, me, AMT, w.status);
  out.stale = { total_s: secs(t), steps: w.end() };
  console.log("stale send", JSON.stringify(out.stale));
  check(!A.cores[0].ownNotes(HYPE).some((n) => n.commitment === pickA), "the note B spent is gone from A");
  check(out.stale.steps.some((s) => s.step === "Reading sealed notes"), "A synced after the relay refused, and paid");

  // two payments in a row: the second from the first's change, no full sync between
  for (const k of ["fresh 1", "fresh 2"]) {
    w = stopwatch();
    t = performance.now();
    await A.send(HYPE, me, AMT, w.status);
    out[k] = { total_s: secs(t), steps: w.end() };
    console.log(k, JSON.stringify(out[k]));
    check(!out[k].steps.some((s) => s.step === "Reading sealed notes"), `${k}: no full sync before or after`);
  }
  w = stopwatch();
  t = performance.now();
  await A.unshieldHype(a.account.address, AMT, w.status);
  out.cashout = { total_s: secs(t), steps: w.end() };
  console.log("cashout", JSON.stringify(out.cashout));
  // a full sync after all of it agrees with what A worked out by itself
  const own = (P) => P.cores.flatMap((c) => c.ownNotes(HYPE)).reduce((s, n) => s + n.amount, 0n);
  const C = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  await C.syncAll(() => {}, { sweep: false });
  out.held = formatEther(own(A));
  out.synced = formatEther(own(C));
  check(own(A) === own(C), `A's own count matches a full sync (A ${out.held}, synced ${out.synced} HYPE)`);
} catch (e) {
  out.error = e.shortMessage ?? e.message;
  check(false, `error: ${out.error}`);
}
writeFileSync(new URL("./fast-stale.last.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
