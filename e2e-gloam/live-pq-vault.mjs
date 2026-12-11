// First live run on Cloak's copy of Gloam's post-quantum vault on Elysium testnet (deployments/elysium-testnet-pq.json,
// docs/POSTQUANTUM-MIGRATION.md 12c): real post-quantum proofs (Gloam's hash-based prover, @cloakely/sdk
// gloamPqProvers), the keeper's relay code sending each note spend in parts through GloamProofStage.
//   - A shields HYPE from their wallet (a 61 KB deposit proof: one transaction);
//   - A sends HYPE privately to B's post-quantum address (a 152 KB proof: written in parts, then forward());
//   - A cashes HYPE out to a fresh address (the same, staged);
//   - B finds the payment; every balance exact; the relay sent every spend, no person's wallet on it.
//
//   DEPLOYER_PK=… PQ_KEYS=<scratch>/pq-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/live-pq-vault.mjs
// Spends about 0.03 test HYPE (0.02 shielded, kept by the throwaway people) plus gas.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { formatEther, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { GloamPrivate, gloamPqProvers, PROOF_STAGE_ADDRESS } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients, sendAndLog, GLOAM } from "./lib.mjs";
import { D, G, OWNER, same } from "./stressB-common.mjs";

const PQ = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet-pq.json", import.meta.url), "utf8"));
const HYPE = "0x0000000000000000000000000000000000000000";
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const main = clients(ELYSIUM_TESTNET_RPC, raw.startsWith("0x") ? raw : `0x${raw}`, ELYSIUM_TESTNET_ID);
const pub = main.pub;
if (!same(main.account.address, OWNER)) throw new Error("DEPLOYER_PK isn't the testnet main wallet");
const log = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  log.push({ name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const fee = (x) => (x / 10_000n) * 50n + ((x % 10_000n) * 50n) / 10_000n;
const relayLog = [];
const relay = createGloamRelay({ publicClient: pub, walletClient: main.wallet, vault: PQ.pqVault, memoBoard: G.memoBoard, hourlySpendWei: parseEther("1"), log: (x) => (relayLog.push(x), console.log(`    ${x}`)) });
const provers = gloamPqProvers([`file://${GLOAM}/app/public/circuits`]);
const KEYS = process.env.PQ_KEYS ?? "/tmp/cloak-pq-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const [a, b] = keys.slice(0, 2).map((k) => clients(ELYSIUM_TESTNET_RPC, k, ELYSIUM_TESTNET_ID));
const out = privateKeyToAccount(keys[2]).address;

async function appFor(w) {
  let saved = [];
  return GloamPrivate.unlock(w, {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: PQ.pqVault, poolBlock: BigInt(PQ.pqDeployBlock), pq: true },
    payMemo: G.memoBoard,
    provers,
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: D.whype,
    logChunk: 2_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  }, { checkStable: false, search: false });
}
const t0 = Date.now();
const gas = {};
const timed = async (k, f) => { const t = Date.now(); const r = await f(); gas[k] = { seconds: Math.round((Date.now() - t) / 1000) }; return r; };
try {
  console.log(`Post-quantum vault ${PQ.pqVault} on live testnet. Main wallet ${formatEther(await pub.getBalance({ address: OWNER }))} HYPE.`);
  if ((await pub.getBalance({ address: b.account.address })) < parseEther("0.001")) await sendAndLog(pub, "gas for B", main.wallet.sendTransaction({ to: b.account.address, value: parseEther("0.002"), account: main.account }));
  const A = await appFor(a.wallet);
  const B = await appFor(b.wallet);
  const SHIELD = parseEther("0.02");
  await A.syncAll();
  if ((await A.balance(HYPE)) === 0n) {
    if ((await pub.getBalance({ address: a.account.address })) < parseEther("0.022")) await sendAndLog(pub, "HYPE for A", main.wallet.sendTransaction({ to: a.account.address, value: parseEther("0.025"), account: main.account }));
    const hs = await timed("shield", () => A.shieldHype(a.wallet, SHIELD));
    const rs = await pub.getTransactionReceipt({ hash: hs });
    gas.shield = { ...gas.shield, gas: Number(rs.gasUsed) };
    await A.syncAll();
  }
  const bal = await A.balance(HYPE);
  check("A shielded 0.02 HYPE into the post-quantum vault from their wallet (one transaction)", bal === SHIELD, `balance ${formatEther(bal)}${gas.shield ? `, ${gas.shield.gas} gas` : ", shielded in an earlier run"}`);

  const SEND = parseEther("0.006");
  const to = await B.address();
  check("B's address is post-quantum (gloamr2)", /gloamr2\./.test(to));
  const n0 = relayLog.length;
  const hsend = await timed("send", () => A.send(HYPE, to, SEND));
  const tsend = await pub.getTransaction({ hash: hsend });
  const rsend = await pub.getTransactionReceipt({ hash: hsend });
  gas.send.gas = Number(rsend.gasUsed);
  check("the private send went through GloamProofStage, sent by the relay", same(tsend.to, PROOF_STAGE_ADDRESS) && same(tsend.from, OWNER), relayLog.slice(n0).find((x) => /staged part/.test(x)) ?? "");
  await B.syncAll();
  check("B found 0.006 HYPE in the post-quantum vault", (await B.balance(HYPE)) === SEND);
  await A.syncAll();
  check("A has 0.014 HYPE left privately", (await A.balance(HYPE)) === SHIELD - SEND);

  const OUT = parseEther("0.005");
  const before = await pub.getBalance({ address: out });
  const hout = await timed("cashOut", () => A.unshieldHype(out, OUT));
  const tout = await pub.getTransaction({ hash: hout });
  const rout = await pub.getTransactionReceipt({ hash: hout });
  gas.cashOut.gas = Number(rout.gasUsed);
  check("the cash out went through GloamProofStage, sent by the relay", same(tout.to, PROOF_STAGE_ADDRESS) && same(tout.from, OWNER));
  check("0.005 HYPE less the vault's 0.5% arrived at a fresh address", (await pub.getBalance({ address: out })) - before === OUT - fee(OUT), formatEther((await pub.getBalance({ address: out })) - before));
  await A.syncAll();
  check("A has 0.009 HYPE left privately", (await A.balance(HYPE)) === SHIELD - SEND - OUT);
  console.log(JSON.stringify(gas));
} catch (e) {
  console.error(e);
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 400));
} finally {
  console.log(`\nPost-quantum vault live: ${log.length - failed} of ${log.length} passed in ${Math.round((Date.now() - t0) / 60000)} min`);
  writeFileSync(new URL("./live-pq-vault.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), vault: PQ.pqVault, gas, relay: relayLog, log }, null, 1));
  process.exit(failed ? 1 : 0);
}
