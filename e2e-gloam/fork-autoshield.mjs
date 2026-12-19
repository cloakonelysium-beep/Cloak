// Auto-shield on open (docs/specs/AUTO-SHIELD.md option 1, BROWSER-RECOVERY.md option B), on a local copy of testnet:
//   1. device 1 hands out receive addresses 0 to 4 and someone pays #4 only (0 to 3 never used);
//   2. device 2 knows no addresses. Its sign-in scan finds #4 from the keys alone, with the money waiting;
//   3. it moves the money into the private balance (real proof, sent by the relay), and the box is then empty;
//   4. a payment to an address past the 50-address gap is not found without the list (the scan's known limit), and is
//      found once the index is in the list.
//
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" BASELINE_KEYS=<scratch>/baseline-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/fork-baseline.mjs fork-autoshield.mjs
// Run it on the local copy only (it refuses live testnet): it pays boxes from the main wallet.
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, formatEther, http, parseEther } from "viem";
import { GloamPrivate, deployments, gloamPqProvers, privateConfigFor } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, clients } from "./lib.mjs";

const RPC = process.env.BASELINE_RPC;
if (!RPC) throw new Error("run it through fork-baseline.mjs (a local copy of testnet), never on live testnet");
const D = deployments[ELYSIUM_TESTNET_ID];
const R = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet.json", import.meta.url), "utf8"));
const HYPE = "0x0000000000000000000000000000000000000000";
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const main = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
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
const keeperPub = createPublicClient({ chain: main.chain, transport: http(RPC), pollingInterval: Number(process.env.RELAY_POLL_MS ?? 1000), batch: { multicall: { wait: 16 } } });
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
const a = clients(RPC, keys[0], ELYSIUM_TESTNET_ID);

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
const own = (P) => P.cores.flatMap((c) => c.ownNotes(HYPE)).reduce((s, n) => s + n.amount, 0n);
const tokens = (D.assets ?? []).map((x) => x.token);
try {
  const PAY = parseEther("0.05");
  const dev1 = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  const box4 = await dev1.receiveAddress(4);
  const paid = await main.wallet.sendTransaction({ account: main.account, chain: main.chain, to: box4, value: PAY });
  await pub.waitForTransactionReceipt({ hash: paid });
  check((await pub.getBalance({ address: box4 })) >= PAY, `someone pays receive address #4 (${box4}) 0.05 HYPE`);

  const dev2 = await GloamPrivate.unlock(a.wallet, config(), { checkStable: false, search: false });
  await dev2.syncAll(() => {}, { sweep: false });
  const before = own(dev2);
  let t = performance.now();
  const found = await dev2.findReceived({ known: [], gap: 50, tokens });
  out.scan_s = secs(t);
  const hit = found.find((f) => f.n === 4);
  check(!!hit?.waiting && hit.address.toLowerCase() === box4.toLowerCase(), `device 2, knowing no addresses, finds #4 with money waiting (scan ${out.scan_s} s, ${found.length} used found)`);

  t = performance.now();
  const moved = await dev2.collectReceived(4);
  out.collect_s = secs(t);
  await dev2.syncAll(() => {}, { sweep: false });
  check(moved.length > 0 && (await pub.getBalance({ address: box4 })) === 0n, `it moves the money in (${moved.length} deposit, ${out.collect_s} s) and the address is empty`);
  check(own(dev2) - before === PAY, `the private balance grew by exactly 0.05 HYPE (${formatEther(own(dev2) - before)})`);
  const again = await dev2.findReceived({ known: [], gap: 50, tokens });
  check(again.some((f) => f.n === 4 && !f.waiting), "a scan after still finds #4 as used (it was collected), with nothing waiting");

  // past the gap: #4 is the last used one, so the scan reads up to #54; #120 is past it
  const far = await dev1.receiveAddress(120);
  await pub.waitForTransactionReceipt({ hash: await main.wallet.sendTransaction({ account: main.account, chain: main.chain, to: far, value: PAY }) });
  const blind = await dev2.findReceived({ known: [], gap: 50, tokens });
  check(!blind.some((f) => f.n === 120), "a payment to #120, past the 50-address gap, isn't found without the list (the known limit)");
  const listed = await dev2.findReceived({ known: [120], gap: 50, tokens });
  check(listed.some((f) => f.n === 120 && f.waiting), "and is found once #120 is in the device's list");
} catch (e) {
  out.error = e.shortMessage ?? e.message;
  check(false, `error: ${out.error}`);
}
writeFileSync(new URL("./fork-autoshield.last.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
