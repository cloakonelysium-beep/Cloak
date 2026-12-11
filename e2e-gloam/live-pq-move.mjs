// The move out of the old test vault into the post-quantum vault, live on Elysium testnet (docs/POSTQUANTUM-MIGRATION.md
// section 3, Phase 1 "the move out of each old test vault"). Cloak's SDK (GloamPrivate.moveToPostQuantum) moves each
// note through the move router deployed with Cloak's copy of Gloam's stack (deployments/elysium-testnet-pq.json): the
// old note's unshield (Groth16) and the new note's deposit (post-quantum) in one transaction, sent by the keeper's
// relay code.
//   - a fresh person puts 0.02 HYPE and 1,000 tCLOAK into the OLD test vault, the old way;
//   - the SDK lists both as legacy, moves both, and the old vault's 0.5% comes off on the way;
//   - the post-quantum balance is exact, nothing is left in the old vault, a second device finds the moved notes, and
//     moving again moves nothing.
//
//   DEPLOYER_PK=… PQ_MOVE_KEYS=<scratch>/pq-move-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/live-pq-move.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { formatEther, parseAbi, parseEther } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { GloamPrivate, gloamPqProvers, moveAmountOf } from "../packages/sdk/dist/index.js";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients, finalProver, sendAndLog, GLOAM } from "./lib.mjs";
import { D, G, OWNER, TCLOAK, same } from "./stressB-common.mjs";

const PQ = JSON.parse(readFileSync(new URL("../deployments/elysium-testnet-pq.json", import.meta.url), "utf8"));
const HYPE = "0x0000000000000000000000000000000000000000";
const ERC = parseAbi(["function transfer(address,uint256) returns (bool)"]);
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
const relayLog = [];
const relay = createGloamRelay({ publicClient: pub, walletClient: main.wallet, vault: PQ.pqVault, extraVaults: [], gloamEscrows: [PQ.pqRouter], memoBoard: G.memoBoard, hourlySpendWei: parseEther("1"), log: (x) => (relayLog.push(x), console.log(`    ${x}`)) });
const groth = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
const pq = gloamPqProvers([`file://${GLOAM}/app/public/circuits`]);
const KEYS = process.env.PQ_MOVE_KEYS ?? "/tmp/cloak-pq-move-keys.json";
const keys = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : [generatePrivateKey()];
writeFileSync(KEYS, JSON.stringify(keys), { mode: 0o600 });
const c = clients(ELYSIUM_TESTNET_RPC, keys[0], ELYSIUM_TESTNET_ID);
const tcloak = { symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } };
const submit = (call) => relay({ kind: call.kind, to: call.to, data: call.data });
const memory = () => { let saved = []; return { load: () => saved, save: (x) => (saved = x) }; };

/** The account as the site will have it after the switch: the post-quantum vault, and the old one as legacy. */
async function newApp() {
  const A = await GloamPrivate.unlock(c.wallet, {
    publicClient: pub, chainId: ELYSIUM_TESTNET_ID, payMemo: G.memoBoard, provers: groth, submit, whype: D.whype, logChunk: 2_000_000n, records: memory(),
    gloamVault: { pool: PQ.pqVault, poolBlock: BigInt(PQ.pqDeployBlock), pq: true, provers: pq },
    legacyVaults: [{ pool: PQ.oldVault, poolBlock: BigInt(G.block), router: PQ.pqRouter }],
  }, { checkStable: false, search: false });
  A.addAsset(tcloak);
  return A;
}

const t0 = Date.now();
try {
  console.log(`Move from the old test vault ${PQ.oldVault} to the post-quantum vault ${PQ.pqVault} through ${PQ.pqRouter}.`);
  // 1. the old way: HYPE and tCLOAK into the old test vault
  const old = await GloamPrivate.unlock(c.wallet, { publicClient: pub, chainId: ELYSIUM_TESTNET_ID, payMemo: G.memoBoard, provers: groth, submit, whype: D.whype, logChunk: 2_000_000n, records: memory(), gloamVault: { pool: PQ.oldVault, poolBlock: BigInt(G.block) } }, { checkStable: false, search: false });
  old.addAsset(tcloak);
  const H = parseEther("0.02");
  const T = parseEther("1000");
  if ((await old.balance(HYPE)) === 0n) {
    if ((await pub.getBalance({ address: c.account.address })) < parseEther("0.022")) await sendAndLog(pub, "HYPE", main.wallet.sendTransaction({ to: c.account.address, value: parseEther("0.025"), account: main.account }));
    await sendAndLog(pub, "tCLOAK", main.wallet.writeContract({ address: TCLOAK, abi: ERC, functionName: "transfer", args: [c.account.address, T], account: main.account }));
    await old.shieldHype(c.wallet, H);
    await old.shieldToken(c.wallet, TCLOAK, T);
  }
  check("0.02 HYPE and 1,000 tCLOAK in the old test vault", (await old.balance(HYPE)) === H && (await old.balance(TCLOAK)) === T);

  // 2. listed as legacy, then moved
  const A = await newApp();
  const leg = await A.legacyBalances();
  check("the SDK lists both as legacy (old vault), and none of it counts in the post-quantum balance", leg.length === 2 && (await A.balance(HYPE)) === 0n, leg.map((x) => `${formatEther(x.amount)} of ${x.asset.slice(0, 8)}`).join(", "));
  const t = Date.now();
  const r = await A.moveToPostQuantum((s) => console.log(`    … ${s}`));
  const secs = Math.round((Date.now() - t) / 1000);
  const fee = Number(await pub.readContract({ address: PQ.oldVault, abi: parseAbi(["function withdrawFeeBps() view returns (uint16)"]), functionName: "withdrawFeeBps" }));
  const wantH = moveAmountOf(H, fee);
  const wantT = moveAmountOf(T, fee);
  const gas = [];
  for (const m of r.moved) {
    const tx = await pub.getTransaction({ hash: m.txHash });
    const rc = await pub.getTransactionReceipt({ hash: m.txHash });
    gas.push(Number(rc.gasUsed));
    if (!same(tx.to, PQ.pqRouter) || !same(tx.from, OWNER)) check(`move ${m.txHash} sent to the router by the relay`, false);
  }
  check("2 notes moved, each in one transaction to the move router, sent by the relay", r.moved.length === 2 && r.unlisted.length === 0, `${gas.join(" and ")} gas, ${secs} s`);
  check("the post-quantum balance is exact: what moved less the old vault's 0.5%", (await A.balance(HYPE)) === wantH && (await A.balance(TCLOAK)) === wantT, `${formatEther(await A.balance(HYPE))} HYPE, ${formatEther(await A.balance(TCLOAK))} tCLOAK`);
  check("nothing left in the old vault", (await A.legacyBalances()).length === 0);

  // 3. another device, and moving again
  const B = await newApp();
  check("a second device finds the moved notes from the seed and the memos", (await B.balance(HYPE)) === wantH && (await B.balance(TCLOAK)) === wantT);
  const again = await B.moveToPostQuantum();
  check("moving again moves nothing", again.moved.length === 0);
  log.push({ gas, seconds: secs });
} catch (e) {
  console.error(e);
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 400));
} finally {
  console.log(`\nMove to the post-quantum vault, live: ${log.filter((x) => "ok" in x).length - failed} of ${log.filter((x) => "ok" in x).length} passed in ${Math.round((Date.now() - t0) / 60000)} min`);
  writeFileSync(new URL("./live-pq-move.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), router: PQ.pqRouter, relay: relayLog, log }, null, 1));
  process.exit(failed ? 1 : 0);
}
