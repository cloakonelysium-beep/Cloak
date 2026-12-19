// FAST, step 1 (docs/specs/FAST.md, "What to measure first"): where the seconds go, on live Elysium testnet with the
// post-quantum baseline and real proofs. Times, per vault and per step:
//   - a cold open (a new device: every vault scanned from scratch) and a warm one (right after, nothing new);
//   - a private send of 0.001 HYPE to this account's own address, step by step;
//   - a cash out of 0.001 HYPE to this account's wallet, step by step.
// Each step is timed from the SDK's own status lines. The relay is the keeper's code, run here (as live-baseline.mjs).
//
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" BASELINE_KEYS=<scratch>/baseline-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/measure-fast.mjs
//   TRACE=1 times every network call the relay makes; RELAY_POLL_MS sets its receipt polling (the keeper: 250);
//   MEMO_BG=1 posts memos in the background, as the site does
// Spends gas and about 0.001 test HYPE in fees (the cash out pays the vault's fee).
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
const out = { at: new Date().toISOString(), sdk: "gloam 0.16.0" };
try {
  // a cold open: a new GloamPrivate, nothing kept; each vault timed on its own, then all together as the app does
  let t = performance.now();
  const A = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  out.unlock_s = secs(t);
  out.cold = [];
  for (const c of A.cores) {
    const w = stopwatch();
    const t1 = performance.now();
    await c.sync(w.status, { sweep: false });
    out.cold.push({ vault: c.config.pool, total_s: secs(t1), steps: w.end(), notes: c.ownNotes().length });
  }
  t = performance.now();
  await A.syncAll(() => {}, { sweep: false });
  out.warm_all_s = secs(t);
  const B = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  t = performance.now();
  await B.syncAll(() => {}, { sweep: false });
  out.cold_all_parallel_s = secs(t);
  out.hype_private = formatEther(await A.balance(HYPE));
  out.hype_notes = A.cores.flatMap((c) => c.ownNotes(HYPE)).map((n) => formatEther(n.amount));
  console.log(JSON.stringify({ unlock_s: out.unlock_s, cold: out.cold.map((c) => [c.vault.slice(0, 8), c.total_s, c.notes]), warm_all_s: out.warm_all_s, cold_all_parallel_s: out.cold_all_parallel_s, hype: out.hype_private, notes: out.hype_notes.length }));

  // a private send of 0.001 HYPE to this account's own address
  const AMT = parseEther("0.001");
  const me = await A.address();
  let w = stopwatch();
  t = performance.now();
  await A.send(HYPE, me, AMT, w.status);
  out.send = { total_s: secs(t), steps: w.end() };
  console.log("send", JSON.stringify(out.send));

  if (process.env.TRACE === "1") {
    out.sendCalls = calls.splice(0);
    console.log("relay calls during the send:", out.sendCalls.length, "total", (out.sendCalls.reduce((s, c) => s + c.ms, 0) / 1000).toFixed(1), "s");
    const by = {};
    for (const c of out.sendCalls) (by[c.call] ??= { n: 0, ms: 0 }), by[c.call].n++, (by[c.call].ms += c.ms);
    console.log(JSON.stringify(Object.entries(by).sort((a, b) => b[1].ms - a[1].ms)));
    const t2 = performance.now();
    await pub.getBlockNumber();
    console.log("one plain RPC round trip:", Math.round(performance.now() - t2), "ms");
  }
  // a cash out of 0.001 HYPE to the wallet
  w = stopwatch();
  t = performance.now();
  await A.unshieldHype(a.account.address, AMT, w.status);
  out.cashout = { total_s: secs(t), steps: w.end() };
  console.log("cashout", JSON.stringify(out.cashout));
} catch (e) {
  out.error = e.shortMessage ?? e.message;
  console.log("error:", out.error);
}
writeFileSync(new URL("./measure-fast.last.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
process.exit(out.error ? 1 : 0);
