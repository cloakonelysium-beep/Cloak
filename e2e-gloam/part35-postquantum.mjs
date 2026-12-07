// Part 35: post-quantum addresses (Gloam SDK 0.12, docs/research/16-BUILD-BRIEF-SDK-0.12.md), end to end on anvil as
// chain 99801 with Gloam's final keys.
//
//   node e2e-gloam/part35-postquantum.mjs
//
//   1. Cloak pays a Gloam gloamr2 address (a key from Gloam's own generateReceiveKey): the memo opens with Gloam's SDK
//      into the exact note in the vault.
//   2. A payment to Cloak's gloamr2, sealed with Gloam's own functions as Gloam's app does, is found and swept by Cloak.
//   3. Cloak (0.12) pays a gloamr1 address: Gloam's SDK 0.7.0 opens it, and refuses a post-quantum ticket instead of
//      misreading it.
//   4. A sweep over a board full of mixed and malformed tickets: payments to the gloamr2 and the gloamr1 form, someone
//      else's post-quantum ticket, a cut one, garbage, all for one account. The balance is exactly what was paid to it.
//   5. Memos: a post-quantum memo's size and gas, measured.
import { parseEther, toHex, zeroAddress } from "viem";
import { GLOAM_MEMO_ABI, GloamCore, walletCoreSubmitter } from "@cloakely/sdk";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, assert, clients, finalProver, localGloam, rejects, sendAndLog, writeMeasurements } from "./lib.mjs";

const g12 = await import("@gloamtrade/sdk");
const g07 = await import("gloam-sdk-07");
const t0 = performance.now();
const L = await localGloam();
const { rpcUrl, stack, poolBlock } = L;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, bob, carol, relayer] = [who(1), who(2), who(5), who(7)];
const pub = L.dep.pub;
const submit = walletCoreSubmitter(pub, relayer.wallet);
const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
const cfg = { publicClient: pub, chainId: ELYSIUM_TESTNET_ID, pool: stack.pool, poolBlock, payMemo: stack.payMemo, provers, submit };
const sum = (m, a) => m.get(a) ?? 0n;
const out = {};
const memosFor = async (commitment) =>
  (await pub.getContractEvents({ address: stack.payMemo, abi: GLOAM_MEMO_ABI, eventName: "PaymentMemo", fromBlock: poolBlock })).filter((l) => !commitment || l.args.paymentCommitment === commitment);
const ticketsOf = (log) => new TextDecoder().decode(Buffer.from(log.args.memo.slice(2), "hex")).split("\n").filter(Boolean);
const post = (commitment, text) => sendAndLog(pub, "post a memo by hand", carol.wallet.writeContract({ address: stack.payMemo, abi: GLOAM_MEMO_ABI, functionName: "postMemo", args: [commitment, toHex(new TextEncoder().encode(text))] }));

try {
  console.log("Part 35 on anvil (chain 99801): post-quantum addresses, vault", stack.pool);
  const A = await GloamCore.unlock(alice.wallet, cfg);
  await A.shield(alice.wallet, zeroAddress, parseEther("10"));
  await A.sync();
  assert((await A.address()).startsWith("gloamr2.") && (await A.address()).length === 1674, "Alice's address is a 1,674-character gloamr2");

  // ── 1. Cloak pays a Gloam gloamr2 ──────────────────────────────────────────────────────────────────────
  const gKey = await g12.generateReceiveKey();
  assert(g12.isPostQuantumReceiveTag(gKey.tag), "a Gloam app's own post-quantum key (generateReceiveKey)");
  const s1 = await A.send(zeroAddress, gKey.tag, parseEther("1"));
  void s1;
  const memo1 = (await memosFor()).at(-1);
  const t1 = ticketsOf(memo1);
  out.pqMemoBytes = (memo1.args.memo.length - 2) / 2;
  out.pqMemoGas = Number((await pub.getTransactionReceipt({ hash: memo1.transactionHash })).gasUsed);
  let opened = null;
  for (const t of t1) opened ??= await g12.openSealedTicket(t, gKey).catch(() => null);
  assert(!!opened, "Gloam's SDK opens Cloak's payment with the Gloam key");
  const pkg = g12.decodeNotePackage(opened);
  const seen = await pub.readContract({ address: stack.pool, abi: [{ type: "function", name: "commitmentSeen", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "bool" }] }], functionName: "commitmentSeen", args: [pkg.commitment] });
  assert(BigInt(pkg.amountWei) === parseEther("1") && seen, "it is a note of exactly 1 HYPE, in the vault");
  await rejects(g12.openSealedTicket(t1.find((t) => g12.isPostQuantumTicket(t)) ?? t1[0], gKey.privateJwk), "the P-256 key alone can't open it (post-quantum sealing needs both keys)");

  // no silent downgrade (Gloam d197d7f3): a gloamr2 whose ML-KEM half is broken is refused, never paid as its gloamr1
  {
    const b = Buffer.from(gKey.tag.slice("gloamr2.".length), "base64url");
    b.fill(0xff, 65, 65 + 384);
    const n0 = (await memosFor()).length;
    await rejects(A.send(zeroAddress, "gloamr2." + b.toString("base64url"), parseEther("0.1")), "a send to a broken gloamr2 stops with an error instead of falling back to classic sealing");
    assert((await memosFor()).length === n0, "and nothing was posted");
  }

  // ── 2. a Gloam-style payment to Cloak's gloamr2 ────────────────────────────────────────────────────────
  // Gloam's app: a note for the payee, its package sealed with Gloam's own function, posted on the board
  const B = await GloamCore.unlock(bob.wallet, cfg);
  const bobPq = await B.address();
  const bobClassic = await B.address({ classic: true });
  assert(g12.classicReceiveTag(bobPq) === bobClassic, "Bob's gloamr1 is the classic form of his gloamr2");
  // Gloam's package for a note Alice makes to a fresh secret, sealed by Gloam's sealToReceiveTag to Bob's gloamr2
  const sec = BigInt(toHex(crypto.getRandomValues(new Uint8Array(31))));
  const fresh = await A.payToSecret(zeroAddress, parseEther("0.75"), sec);
  const pkg2 = g12.encodeNotePackage({ pool: stack.pool, asset: zeroAddress, amountWei: parseEther("0.75").toString(), secret: toHex(sec, { size: 32 }), commitment: fresh.commitment, chainId: ELYSIUM_TESTNET_ID });
  await post(fresh.commitment, await g12.sealToReceiveTag(pkg2, bobPq));
  await B.sync();
  assert(sum(await B.balances(), zeroAddress) === parseEther("0.75"), "Cloak finds a payment Gloam's functions sealed to its gloamr2, and sweeps it");

  // ── 3. 0.12 pays a gloamr1: 0.7.0 opens it ─────────────────────────────────────────────────────────────
  const old = await g07.generateReceiveKey();
  assert(old.tag.startsWith("gloamr1."), "a key from Gloam's SDK 0.7.0 (classic)");
  const s3 = await A.send(zeroAddress, old.tag, parseEther("0.5"));
  const t3 = ticketsOf((await memosFor()).at(-1));
  let opened3 = null;
  for (const t of t3) opened3 ??= await g07.openSealedTicket(t, old.privateJwk).catch(() => null);
  assert(!!opened3 && BigInt(g07.decodeNotePackage(opened3).amountWei) === parseEther("0.5"), "Gloam's 0.7.0 opens what 0.12 sent to its gloamr1: older readers keep receiving");
  await rejects(g07.openSealedTicket(t1[0], old.privateJwk), "and 0.7.0 refuses a post-quantum ticket instead of misreading it");
  void s3;

  // ── 4. a sweep over mixed and malformed tickets ────────────────────────────────────────────────────────
  const C = await GloamCore.unlock(who(3).wallet, cfg);
  const cPq = await C.address();
  const cClassic = await C.address({ classic: true });
  await A.send(zeroAddress, cPq, parseEther("0.4"));
  await A.send(zeroAddress, cClassic, parseEther("0.3"));
  {
    const m = (await memosFor()).at(-1);
    out.classicPayeeMemoBytes = (m.args.memo.length - 2) / 2;
    out.classicPayeeMemoGas = Number((await pub.getTransactionReceipt({ hash: m.transactionHash })).gasUsed);
    // the same memo had both tickets been classic (what 0.7 posted): sealed here only to measure, never posted
    const two = [await g12.sealToReceiveTag("x".repeat(300), cClassic), await g12.sealToReceiveTag("x".repeat(160), cClassic)].join("\n");
    out.allClassicMemoBytesApprox = new TextEncoder().encode(two).length;
  }
  const other = await g12.generateReceiveKey();
  const someoneElses = await g12.sealToReceiveTag("not for C", other.tag);
  const forC = await g12.sealToReceiveTag("gloam1.not-a-package", cPq);
  const junk = [
    someoneElses,
    someoneElses.slice(0, Math.floor(someoneElses.length / 2)),
    forC,
    "gloam2t." + "A".repeat(3000),
    "gloam2t.%%%%",
    "hello",
    "\u0000\u0001\u0002",
  ];
  // each on its own memo (one with all of them would pass the board's 8,192 bytes), plus the small ones together
  for (const j of junk) await post(toHex(crypto.getRandomValues(new Uint8Array(32))), j);
  await post(toHex(crypto.getRandomValues(new Uint8Array(32))), junk.slice(4).concat(forC).join("\n"));
  // poison memos (Gloam's fix d197d7f3): bytes that aren't text, and sealed-looking tickets that break the opener,
  // posted ahead of real payments. The scan must skip them and still find what comes after.
  const raw = (bytes) => sendAndLog(pub, "post raw bytes", carol.wallet.writeContract({ address: stack.payMemo, abi: GLOAM_MEMO_ABI, functionName: "postMemo", args: [toHex(crypto.getRandomValues(new Uint8Array(32))), toHex(bytes)] }));
  await raw(new Uint8Array([0xff, 0xfe, 0xc0, 0x80, 0xed, 0xa0, 0x80, 0x0a, 0xf8, 0x88]));
  await post(toHex(crypto.getRandomValues(new Uint8Array(32))), [someoneElses.slice(0, 12) + "\u0000" + someoneElses.slice(12), "gloam2t." + "_".repeat(1700), someoneElses.slice(0, 9)].join("\n"));
  await A.send(zeroAddress, cPq, parseEther("0.05"));
  await C.sync();
  assert(sum(await C.balances(), zeroAddress) === parseEther("0.75"), "poison memos on the board are skipped: a payment posted after them still lands (0.75)");
  await C.sync();
  assert(sum(await C.balances(), zeroAddress) === parseEther("0.75"), "C's sweep over the mixed board: exactly 0.4 + 0.05 (to gloamr2) + 0.3 (to gloamr1), nothing from the junk");
  const C2 = await GloamCore.unlock(who(3).wallet, cfg);
  await C2.sync();
  assert(sum(await C2.balances(), zeroAddress) === parseEther("0.75"), "a second device rebuilds the same 0.75 from the signature (own copies open post-quantum)");

  // ── 5. what a post-quantum memo costs ─────────────────────────────────────────────────────────────────
  console.log(`  memo to a gloamr2 (payee + own change, both post-quantum): ${out.pqMemoBytes} bytes, ${out.pqMemoGas} gas`);
  console.log(`  memo to a gloamr1 (payee classic, own change post-quantum): ${out.classicPayeeMemoBytes} bytes, ${out.classicPayeeMemoGas} gas`);
  console.log(`  the same memo all classic, as before 0.12: about ${out.allClassicMemoBytesApprox} bytes`);
  assert(out.pqMemoBytes <= 8192, "within the board's 8,192 bytes");

  writeMeasurements("part35-postquantum", { ...out, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 35 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  L.stop?.();
}
process.exit(0);
