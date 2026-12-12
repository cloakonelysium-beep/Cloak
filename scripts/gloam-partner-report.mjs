// Gloam partner report: Cloak's withdrawals from Gloam's vaults on Elysium, and the half of Gloam's vault fee that is
// Cloak's under the partner deal (the partner note, kept privately, Plan 1).
//
// The rule: a withdrawal is Cloak's when its transaction was sent by one of Cloak's keeper wallets, or called one of
// Cloak's contracts (both listed in deployments/elysium-mainnet-partner.json, each from the block it started). The fee
// is the vault's own WithdrawFee event for that withdrawal, never an estimate.
//
// Read-only, no key, no dependencies: plain Node 22 and any Elysium RPC. Anyone can run it and get the same rows.
//
//   node scripts/gloam-partner-report.mjs --backpay                       # Cloak's launch block to now
//   node scripts/gloam-partner-report.mjs --month 2026-12                 # one calendar month (UTC)
//   node scripts/gloam-partner-report.mjs --from 6038202 --to 20799724    # any block range
//   ... --rpc https://rpc.elysium.kinetiq.xyz                             # another RPC (default: Elysium's public one)
//   ... --dashboard gloam-export.csv                                      # merge Gloam's dashboard export (month end)
//
// Month end, without double counting (the partner note, kept privately, "Counting at month end"): every withdrawal is
// one transaction, and each is counted once by its hash. The rule finds what Cloak's keeper sent and what called
// Cloak's contracts. Gloam's dashboard has what Gloam's partner relay sent with Cloak's key. --dashboard reads any CSV
// export of it (the column holding 0x + 64 hex transaction hashes), checks each of those transactions on chain, adds
// the ones the rule didn't already find (route "Gloam's relay"), and marks the ones both found (counted once).
//
// Writes reports/gloam-partner/<period>.csv and <period>.md (the totals), and prints the totals.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const CFG = JSON.parse(readFileSync(join(REPO, "deployments/elysium-mainnet-partner.json"), "utf8"));
const TOPIC_UNSHIELDED = "0x30b76ac0da56cfe7d189cac50fddb8605587482a710e09bbf79ef47e5ef8c300"; // Unshielded(bytes32,address,address,uint256)
const TOPIC_FEE = "0xb2fce2f2a2eefb486ade31debe78d22da1eb7e613fc63cc13cf494f89fee7731"; // WithdrawFee(bytes32,address,uint256)
// GloamProofStage (post-quantum, Dec 10): a note spend too large for one transaction is sent as
// forward(target, data, at, parts), so its transaction goes to the stage, and the contract it calls is `target`
const PROOF_STAGE = "0x2c00706190ea23f8c56fe6f8706e83b5f9d177d2";
const FORWARD = "0x2d6d93d6"; // forward(address,bytes,uint256,address[])
const CHUNK = 2_000_000n; // blocks per eth_getLogs (Elysium allows a wide range, capped at 10,000 logs)

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const RPC = arg("--rpc") ?? process.env.RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";

let rpcId = 0;
async function rpc(method, params, tries = 4) {
  for (let t = 1; ; t++) {
    try {
      const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
      const j = await res.json();
      if (j.error) throw new Error(`${method}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      if (t >= tries) throw e;
      await new Promise((r) => setTimeout(r, 1000 * t));
    }
  }
}
const hex = (n) => `0x${BigInt(n).toString(16)}`;
const lc = (a) => a.toLowerCase();
const blockTime = async (n) => Number(BigInt((await rpc("eth_getBlockByNumber", [hex(n), false])).timestamp));

/** The first block at or after a unix time. */
async function blockAt(ts, lo = 1n, hi) {
  hi ??= BigInt(await rpc("eth_blockNumber", []));
  if ((await blockTime(hi)) < ts) return hi + 1n;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if ((await blockTime(mid)) < ts) lo = mid + 1n;
    else hi = mid;
  }
  return lo;
}

async function range() {
  const head = BigInt(await rpc("eth_blockNumber", []));
  if (process.argv.includes("--backpay")) return { from: BigInt(CFG.launchBlock), to: head, period: `backpay-to-${head}` };
  const month = arg("--month");
  if (month) {
    const [y, m] = month.split("-").map(Number);
    const start = Date.UTC(y, m - 1, 1) / 1000;
    const end = Date.UTC(y, m, 1) / 1000;
    const from = await blockAt(start, 1n, head);
    const to = (await blockAt(end, from, head)) - 1n;
    return { from, to: to > head ? head : to, period: month };
  }
  const from = BigInt(arg("--from") ?? CFG.launchBlock);
  const to = arg("--to") ? BigInt(arg("--to")) : head;
  return { from, to, period: `blocks-${from}-${to}` };
}

async function logs(address, topic, from, to) {
  const out = [];
  for (let a = from; a <= to; a += CHUNK) {
    const b = a + CHUNK - 1n < to ? a + CHUNK - 1n : to;
    out.push(...(await rpc("eth_getLogs", [{ address, topics: [topic], fromBlock: hex(a), toBlock: hex(b) }])));
  }
  return out;
}

async function inBatches(items, n, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += n) out.push(...(await Promise.all(items.slice(i, i + n).map(fn))));
  return out;
}

const fmt = (v, d) => {
  const s = v.toString().padStart(d + 1, "0");
  const int = s.slice(0, s.length - d);
  const frac = s.slice(s.length - d).replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
};

const { from, to, period } = await range();
const assets = new Map(CFG.assets.map((a) => [lc(a.address), a]));
const keepers = CFG.keepers.map((k) => ({ ...k, address: lc(k.address) }));
const contracts = CFG.contracts.map((c) => ({ ...c, address: lc(c.address) }));
console.log(`Gloam partner report, ${period}: blocks ${from} to ${to}, RPC ${RPC}`);

const rows = [];
const others = new Map(); // asset -> { n, amount, fee } of withdrawals that aren't Cloak's, for context
for (const v of CFG.gloamVaults) {
  const a = from > BigInt(v.fromBlock) ? from : BigInt(v.fromBlock);
  if (a > to) continue;
  const [outs, fees] = await Promise.all([logs(v.address, TOPIC_UNSHIELDED, a, to), logs(v.address, TOPIC_FEE, a, to)]);
  console.log(`${v.name}: ${outs.length} withdrawals, ${fees.length} fee records`);
  const feeBy = new Map(fees.map((l) => [`${l.transactionHash}:${l.topics[1]}`, BigInt(l.data)]));
  const txs = new Map();
  await inBatches([...new Set(outs.map((l) => l.transactionHash))], 20, async (h) => txs.set(h, await rpc("eth_getTransactionByHash", [h])));
  const times = new Map();
  for (const l of outs) {
    const tx = txs.get(l.transactionHash);
    const block = BigInt(l.blockNumber);
    const sender = lc(tx.from);
    let target = lc(tx.to ?? "0x");
    // a staged send: the call goes on to forward()'s first argument
    if (target === PROOF_STAGE && tx.input?.startsWith(FORWARD)) target = lc(`0x${tx.input.slice(10 + 24, 10 + 64)}`);
    const keeper = keepers.find((k) => k.address === sender && block >= BigInt(k.fromBlock));
    const contract = contracts.find((c) => c.address === target && block >= BigInt(c.fromBlock));
    const asset = lc(`0x${l.topics[2].slice(26)}`);
    const amount = BigInt(`0x${l.data.slice(2, 66)}`);
    const fee = feeBy.get(`${l.transactionHash}:${l.topics[1]}`) ?? 0n;
    if (!keeper && !contract) {
      const o = others.get(asset) ?? { n: 0, amount: 0n, fee: 0n };
      o.n++;
      o.amount += amount;
      o.fee += fee;
      others.set(asset, o);
      continue;
    }
    if (!times.has(block)) times.set(block, await blockTime(block));
    rows.push({ vault: v.name, block, time: times.get(block), tx: l.transactionHash, why: keeper ? `sent by the ${keeper.name}` : `called the ${contract.name}`, asset, amount, fee, half: fee / 2n });
  }
}
rows.sort((x, y) => (x.block < y.block ? -1 : x.block > y.block ? 1 : 0));

// Gloam's dashboard export: each of its transactions is checked on chain and counted once (rows are keyed by hash)
const DASH = arg("--dashboard");
let dashOnly = 0;
let dashBoth = 0;
if (DASH) {
  const text = readFileSync(DASH, "utf8");
  const hashes = [...new Set((text.match(/0x[0-9a-fA-F]{64}/g) ?? []).map(lc))];
  const seen = new Set(rows.map((r) => lc(r.tx)));
  const vaults = new Map(CFG.gloamVaults.map((v) => [lc(v.address), v.name]));
  for (const h of hashes) {
    if (seen.has(h)) {
      dashBoth++;
      for (const r of rows) if (lc(r.tx) === h) r.why += ", also on Gloam's dashboard (counted once)";
      continue;
    }
    const rc = await rpc("eth_getTransactionReceipt", [h]);
    if (!rc || rc.status !== "0x1") continue;
    const block = BigInt(rc.blockNumber);
    if (block < from || block > to) continue; // another period's
    for (const l of rc.logs) {
      const vault = vaults.get(lc(l.address));
      if (!vault || l.topics[0] !== TOPIC_UNSHIELDED) continue;
      const fee = rc.logs.find((f) => lc(f.address) === lc(l.address) && f.topics[0] === TOPIC_FEE && f.topics[1] === l.topics[1]);
      const feeAmt = fee ? BigInt(fee.data) : 0n;
      const asset = lc(`0x${l.topics[2].slice(26)}`);
      rows.push({ vault, block, time: await blockTime(block), tx: rc.transactionHash, why: "sent by Gloam's partner relay (on Gloam's dashboard)", asset, amount: BigInt(`0x${l.data.slice(2, 66)}`), fee: feeAmt, half: feeAmt / 2n });
      dashOnly++;
    }
  }
  rows.sort((x, y) => (x.block < y.block ? -1 : x.block > y.block ? 1 : 0));
  console.log(`Gloam's dashboard: ${hashes.length} transactions, ${dashOnly} withdrawals added, ${dashBoth} already counted by the rule (counted once)`);
}

const sym = (a) => assets.get(a)?.symbol ?? a;
const dec = (a) => assets.get(a)?.decimals ?? 18;
const totals = new Map();
for (const r of rows) {
  const t = totals.get(r.asset) ?? { n: 0, amount: 0n, fee: 0n, half: 0n };
  t.n++;
  t.amount += r.amount;
  t.fee += r.fee;
  t.half += r.half;
  totals.set(r.asset, t);
}

const dir = join(REPO, "reports/gloam-partner");
mkdirSync(dir, { recursive: true });
const csv = [
  "date_utc,block,transaction,why_cloak,vault,asset,amount,gloam_fee,cloak_half",
  ...rows.map((r) => [new Date(r.time * 1000).toISOString(), r.block, r.tx, r.why, r.vault, sym(r.asset), fmt(r.amount, dec(r.asset)), fmt(r.fee, dec(r.asset)), fmt(r.half, dec(r.asset))].map((x) => `"${x}"`).join(",")),
].join("\n");
writeFileSync(join(dir, `${period}.csv`), csv + "\n");

const lines = [
  `# Gloam partner report: ${period}`,
  "",
  `Blocks ${from} to ${to} on Elysium (99901). Made by \`node scripts/gloam-partner-report.mjs\` with the same arguments;`,
  "anyone can run it against any Elysium RPC and get the same rows. The rule and the addresses are in",
  "`deployments/elysium-mainnet-partner.json`. Fees are the vault's own `WithdrawFee` records.",
  "",
  "## Cloak's withdrawals",
  "",
  "| Asset | Withdrawals | Amount | Gloam's fee | Cloak's half |",
  "|---|---|---|---|---|",
  ...[...totals].map(([a, t]) => `| ${sym(a)} | ${t.n} | ${fmt(t.amount, dec(a))} | ${fmt(t.fee, dec(a))} | **${fmt(t.half, dec(a))}** |`),
  ...(totals.size ? [] : ["| none | 0 | | | |"]),
  "",
  "Paid in the asset each fee was taken in. Every row, with its transaction, is in the CSV next to this file.",
  ...(CFG.payoutAddress ? ["", "**Pay Cloak's half to Cloak's Gloam address on Elysium:**", "", "`" + CFG.payoutAddress + "`"] : []),
  ...(DASH ? ["", `Gloam's dashboard export merged: ${dashOnly} withdrawals sent by Gloam's partner relay added, ${dashBoth} found by both and counted once. Every transaction appears once.`] : []),
  "",
  "## For context: other withdrawals in the same blocks (not counted)",
  "",
  "| Asset | Withdrawals | Amount | Gloam's fee |",
  "|---|---|---|---|",
  ...[...others].map(([a, o]) => `| ${sym(a)} | ${o.n} | ${fmt(o.amount, dec(a))} | ${fmt(o.fee, dec(a))} |`),
  "",
  "Not counted: a Cloak user who builds and sends a withdrawal from their own wallet, outside Cloak's keeper and",
  "contracts. It looks like anyone else's on chain.",
  "",
];
writeFileSync(join(dir, `${period}.md`), lines.join("\n"));
console.log("\n" + lines.slice(6, 10 + totals.size + (totals.size ? 0 : 1)).join("\n"));
console.log(`\nWrote reports/gloam-partner/${period}.csv and .md (${rows.length} rows)`);
