// Live post-quantum stress on Elysium testnet (chain 99801): fresh accounts, test KNTQ (anyone can mint it), the
// baseline's post-quantum vault with post-quantum proofs, and the live testnet relay (cloak-testnet-keeper). Nothing
// here touches mainnet.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/live-pq-stress.mjs     (TESTNET_KEEPER_PK funds the accounts' gas)
//
//   1. N fresh accounts get a little HYPE for gas, mint test KNTQ and shield it (each shield's memo by the relay).
//   2. Every account sends to the next one's post-quantum address, all at once, through the relay.
//   3. Every account sends to the one after that's retired classic address, all at once.
//   4. Poison memos on the board: bytes that aren't text, cut and garbage tickets, someone else's ticket.
//   5. Every balance must come out exact, and an account restored from its signature alone must match.
// The relay's answers (refused, busy, out of budget) are counted, not hidden. The accounts' keys go to the scratchpad
// given in STRESS_KEYS_OUT, never into the repository.
import { createPublicClient, createWalletClient, http, parseEther, parseUnits, formatUnits, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { writeFileSync } from "node:fs";
import { GLOAM_MEMO_ABI, GloamCore, deployments, gloamPqProvers, gloamRelaySubmitter, isBaseline } from "@cloakely/sdk";
import { ELYSIUM_TESTNET_ID, ERC20_ABI, GLOAM, assert, finalProver } from "./lib.mjs";

const N = Number(process.env.STRESS_N ?? 6);
const RPC = "https://testnet-rpc.elysium.kinetiq.xyz";
const D = deployments[ELYSIUM_TESTNET_ID];
const G = D.gloam;
const kntq = D.assets.find((a) => a.symbol === "KNTQ").token; // the test KNTQ, listed in the post-quantum vault
const relayUrl = D.relayerUrl;
const chain = { id: ELYSIUM_TESTNET_ID, name: "Elysium testnet", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 12, retryDelay: 3000, timeout: 30_000 }) });
const walletOf = (pk) => createWalletClient({ chain, account: privateKeyToAccount(pk), transport: http(RPC, { timeout: 30_000 }) });
const fpk = process.env.TESTNET_KEEPER_PK;
if (!fpk) throw new Error("TESTNET_KEEPER_PK is not set");
const funder = walletOf(fpk.startsWith("0x") ? fpk : `0x${fpk}`);
const t0 = performance.now();
const out = { n: N, relay: relayUrl, relayErrors: {}, timingsMs: {} };
const relayErr = (e) => {
  const m = String(e?.message ?? e).slice(0, 80);
  out.relayErrors[m] = (out.relayErrors[m] ?? 0) + 1;
};
const time = async (label, f) => {
  const t = performance.now();
  try {
    return await f();
  } finally {
    out.timingsMs[label] = Math.round(performance.now() - t);
  }
};
const relay = gloamRelaySubmitter(relayUrl);
const submit = async (call) => {
  try {
    return await relay(call);
  } catch (e) {
    relayErr(e);
    throw e;
  }
};
// the baseline's vault checks post-quantum proofs (before it, Gloam's Groth16 final keys)
const PQ = isBaseline(D);
const provers = PQ ? gloamPqProvers([`file://${GLOAM}/app/public/circuits`]) : { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
const cfg = { publicClient: pub, chainId: ELYSIUM_TESTNET_ID, pool: G.gloamVault, poolBlock: G.block, payMemo: G.memoBoard, provers, submit, pq: PQ, logChunk: 2_000_000n };
const wait = (hash) => pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
const unit = (x) => parseUnits(String(x), 18);

console.log(`Live post-quantum stress on testnet: ${N} accounts, test KNTQ ${kntq}, vault ${G.gloamVault}, relay ${relayUrl}`);
// ── 1. accounts ───────────────────────────────────────────────────────────────────────────────────────────────
const keys = Array.from({ length: N }, () => generatePrivateKey());
// written down before anything is funded, so a failed run's HYPE can be taken back
writeFileSync(process.env.STRESS_KEYS_OUT ?? "/tmp/cloak-pq-stress-keys.json", JSON.stringify(keys), { mode: 0o600 });
const W = keys.map(walletOf);
await time("fund gas", async () => {
  for (const w of W) await wait(await funder.sendTransaction({ to: w.account.address, value: parseEther(process.env.STRESS_GAS ?? "0.006") }));
});
const SHIELD = unit(300);
await time("mint", () => Promise.all(W.map(async (w) => wait(await w.writeContract({ address: kntq, abi: ERC20_ABI, functionName: "mint", args: [w.account.address, SHIELD] })))));
const A = await Promise.all(W.map((w) => GloamCore.unlock(w, cfg)));
await time("shield (all at once)", () => Promise.all(A.map((a, i) => a.shield(W[i], kntq, SHIELD))));
const pq = await Promise.all(A.map((a) => a.address()));
const classic = await Promise.all(A.map((a) => a.address({ classic: true })));
assert(pq.every((x) => x.startsWith("gloamr2.")) && classic.every((x) => x.startsWith("gloamr1.")), `${N} accounts, each with a gloamr2 and its retired gloamr1`);
await time("first sync (all)", () => Promise.all(A.map((a) => a.sync())));
const bal = async (a) => (await a.balances()).get(kntq) ?? 0n;
for (let i = 0; i < N; i++) assert((await bal(A[i])) === SHIELD, `account ${i} holds 300 KNTQ privately`);

// ── 2 and 3. sends, all at once ───────────────────────────────────────────────────────────────────────────────
const AMT = unit(10);
const round = async (label, to) => {
  const r = await time(label, () => Promise.allSettled(A.map((a, i) => a.send(kntq, to(i), AMT))));
  const ok = r.filter((x) => x.status === "fulfilled").length;
  for (const x of r) if (x.status === "rejected") relayErr(x.reason);
  out[label] = `${ok} of ${N}`;
  return r.map((x) => x.status === "fulfilled");
};
const sent2 = await round("sends to gloamr2", (i) => pq[(i + 1) % N]);
const sent1 = await round("sends to retired gloamr1", (i) => classic[(i + 2) % N]);

// ── 4. poison memos ───────────────────────────────────────────────────────────────────────────────────────────
const { generateReceiveKey, sealToReceiveTag } = await import("@gloamtrade/sdk");
const other = await generateReceiveKey();
const someoneElses = await sealToReceiveTag("not for anyone here", other.tag);
const poison = [
  new Uint8Array([0xff, 0xfe, 0xc0, 0x80, 0xed, 0xa0, 0x80, 0x0a, 0xf8, 0x88]),
  new TextEncoder().encode([someoneElses, someoneElses.slice(0, 40), "gloam2t." + "_".repeat(1700), "hello"].join("\n")),
];
for (const p of poison) await wait(await funder.writeContract({ address: G.memoBoard, abi: GLOAM_MEMO_ABI, functionName: "postMemo", args: [toHex(crypto.getRandomValues(new Uint8Array(32))), toHex(p)] }));
out.poisonMemos = poison.length;

// ── 5. balances ───────────────────────────────────────────────────────────────────────────────────────────────
await time("sync after (all)", () => Promise.all(A.map((a) => a.sync())));
await time("second sync (sweeps finish)", () => Promise.all(A.map((a) => a.sync())));
const expect = (i) => SHIELD - (sent2[i] ? AMT : 0n) - (sent1[i] ? AMT : 0n) + (sent2[(i - 1 + N) % N] ? AMT : 0n) + (sent1[(i - 2 + N) % N] ? AMT : 0n);
out.balances = [];
for (let i = 0; i < N; i++) {
  const b = (await bal(A[i])) + ((await A[i].pending()).get(kntq) ?? 0n);
  out.balances.push(formatUnits(b, 18));
  assert(b === expect(i), `account ${i}: ${formatUnits(b, 18)} KNTQ, exactly what was sent and received`);
}
const R = await GloamCore.unlock(W[0], cfg);
await time("restore from the signature (cold sync)", () => R.sync());
const rb = (await bal(R)) + ((await R.pending()).get(kntq) ?? 0n);
assert(rb === expect(0), `account 0 restored on a new device from its signature alone: ${formatUnits(rb, 18)} KNTQ`);

out.seconds = Math.round((performance.now() - t0) / 1000);
console.log("\n" + JSON.stringify(out, null, 2));
console.log(`\nLive post-quantum stress passed in ${out.seconds} s`);
process.exit(0);
