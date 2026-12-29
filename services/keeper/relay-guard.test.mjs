// node --test services/keeper/relay-guard.test.mjs
// What the relay refuses before it pays for anything (review S-1): calls that cost nothing to make up (GloamProofStage
// writes, a round's settle, gate creation, unknown functions), a cancel of a round with no orders, and any send while
// the wallet is under the reserve kept for the keeper's own reveals and settles.
import assert from "node:assert/strict";
import test from "node:test";
import { encodeFunctionData, parseAbi, parseEther, toHex } from "viem";
import { createGloamRelay, ESCROW_SELECTORS } from "./gloam.mjs";
import { inTurn } from "./sendQueue.mjs";

const ESCROW = "0x00000000000000000000000000000000000e5c00";
const STAGE = "0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2";
const TOKEN = "0x0000000000000000000000000000000000007070";
const ME = "0x000000000000000000000000000000000000beef";

function clients({ balance = parseEther("1"), orders = [0n, 0n], bid = {}, gov = { amount: 0n }, balanceFails = false } = {}) {
  const sent = [];
  const publicClient = {
    readContract: async ({ functionName, args }) => {
      if (functionName === "batches") return [orders[0], orders[1], 0n, 0n, 0n, 0n, false, false, 0n, 0n, 0n];
      if (functionName === "accountFor") return "0x00000000000000000000000000000000000acc01";
      if (functionName === "bidIdPlus1") return bid.placed ? 1n : 0n;
      if (functionName === "closed") return !!bid.closed;
      if (functionName === "collection") throw new Error("not an escrow drop");
      if (functionName === "lotSize" && bid.token) return 1n;
      if (functionName === "token" && bid.token) return bid.token;
      if (functionName === "positions") return [0, 0, 0, false, 0n, gov.amount];
      throw new Error(`unexpected read ${functionName}`);
    },
    estimateGas: async () => 100_000n,
    getBalance: async () => { if (balanceFails) throw new Error("rpc down"); return balance; },
    getGasPrice: async () => 100_000_000n,
    getChainId: async () => 99801,
  };
  const walletClient = { account: { address: ME }, chain: { id: 99801 }, sendTransaction: async (tx) => (sent.push(tx), "0x" + "ab".repeat(32)) };
  return { publicClient, walletClient, sent };
}
const relayOf = (c, extra = {}) => createGloamRelay({ ...c, escrows: [ESCROW], gloamEscrows: [STAGE], hourlySpendWei: parseEther("1"), ...extra });

const cancel = (round) => encodeFunctionData({ abi: parseAbi(["function cancel(address,uint64)"]), functionName: "cancel", args: [TOKEN, round] });

test("GloamProofStage writes are refused, even when its address is listed", async () => {
  const c = clients();
  const relay = relayOf(c);
  for (const sig of ["function stage(bytes)", "function stageMany(bytes[])"]) {
    const abi = parseAbi([sig]);
    const data = encodeFunctionData({ abi, functionName: abi[0].name, args: [sig.includes("[]") ? [toHex(new Uint8Array(64))] : toHex(new Uint8Array(64))] });
    await assert.rejects(relay({ to: STAGE, data }, { sender: "a" }), /not a call this relay serves/);
  }
  assert.equal(c.sent.length, 0);
});

test("calls anyone can make for free are refused: settle, checkpoint, gate creation, governor upkeep, unknown", async () => {
  const c = clients();
  const relay = relayOf(c);
  const free = [
    ["function settle(address,uint64)", [TOKEN, 1n]],
    ["function checkpoint(address)", [TOKEN]],
    ["function createGate(address,uint128,uint64)", [TOKEN, 1n, 2n]],
    ["function advance()", []],
    ["function collectHolderRewards()", []],
    ["function finish(uint256)", [1n]],
  ];
  for (const [sig, args] of free) {
    const abi = parseAbi([sig]);
    await assert.rejects(relay({ to: ESCROW, data: encodeFunctionData({ abi, functionName: abi[0].name, args }) }, { sender: "a" }), /not a call this relay serves/, sig);
  }
  await assert.rejects(relay({ to: ESCROW, data: "0xdeadbeef" + "00".repeat(64) }, { sender: "a" }), /not a call this relay serves/);
  assert.equal(c.sent.length, 0);
});

test("a cancel of a round with no orders is refused; one with orders goes on to the simulation", async () => {
  await assert.rejects(relayOf(clients())({ to: ESCROW, data: cancel(7n) }, { sender: "a" }), /no orders to refund/);
  assert.equal(await relayOf(clients({ orders: [5n, 0n] }))({ to: ESCROW, data: cancel(7n) }, { sender: "a", dryRun: true }), null);
  assert.equal(await relayOf(clients({ orders: [0n, 9n] }))({ to: ESCROW, data: cancel(8n) }, { sender: "a", dryRun: true }), null);
});

test("under the reserve the relay sends nothing, and says so", async () => {
  const c = clients({ balance: parseEther("0.04"), orders: [1n, 0n] });
  await assert.rejects(relayOf(c)({ to: ESCROW, data: cancel(9n) }, { sender: "a" }), (e) => e.status === 503 && /low on gas/.test(e.message));
  assert.equal(c.sent.length, 0);
  // the reserve is settable
  const d = clients({ balance: parseEther("0.04"), orders: [1n, 0n] });
  await assert.rejects(relayOf(d, { reserveWei: parseEther("0.05") })({ to: ESCROW, data: cancel(9n) }, { sender: "a" }), /low on gas/);
});

test("every allowed escrow function is one the relay can tell apart (no duplicates, 32 in all: the gate's plain enter left, audit round 3 M-02, and a swap's signed cancel and claimMany came)", () => {
  assert.equal(ESCROW_SELECTORS.size, 32);
});

test("a release on the testnet governor from before D-17 still goes through (governor part C)", () => {
  const abi = parseAbi(["function release((bytes32 nullifier, uint256 amount, address ownerKey, address fallbackTo, uint256 exitAfter, bytes32 action) k, (bytes proof, bytes32 commitment, uint256 amount)[] ds, bytes sig)"]);
  const data = encodeFunctionData({ abi, functionName: "release", args: [{ nullifier: "0x" + "11".repeat(32), amount: 1n, ownerKey: ME, fallbackTo: ME, exitAfter: 1n, action: "0x" + "22".repeat(32) }, [], "0x"] });
  assert.ok(ESCROW_SELECTORS.has(data.slice(0, 10)));
});

// second pass F-21: the three calls that ran with a made-up key
const BID = "(bytes32 nullifier, uint256 amount, address auction, address ownerKey, address fallbackTo, uint256 exitAfter)";
const GOVK = "(bytes32 nullifier, uint256 amount, address ownerKey, address fallbackTo, uint256 exitAfter, bytes32 action)";
const AUCTION = "0x00000000000000000000000000000000000a0c01";
const bidKey = { nullifier: "0x" + "33".repeat(32), amount: 1n, auction: AUCTION, ownerKey: ME, fallbackTo: "0x0000000000000000000000000000000000000f00", exitAfter: 0n };
const bidExit = encodeFunctionData({ abi: parseAbi([`function exitAfterTimeout(${BID} k, address[] tokens)`]), functionName: "exitAfterTimeout", args: [bidKey, [TOKEN]] });
const ownerCall = (target) => encodeFunctionData({ abi: parseAbi([`function ownerCall(${BID} k, address target, uint256 value, bytes data, bytes signature)`]), functionName: "ownerCall", args: [bidKey, target, 0n, "0x12345678", "0x" + "11".repeat(65)] });
const govExit = encodeFunctionData({ abi: parseAbi([`function exitAfterTimeout(${GOVK} k)`]), functionName: "exitAfterTimeout", args: [{ nullifier: "0x" + "44".repeat(32), amount: 1n, ownerKey: ME, fallbackTo: "0x0000000000000000000000000000000000000f00", exitAfter: 0n, action: "0x" + "00".repeat(32) }] });
const sweep = encodeFunctionData({ abi: parseAbi(["function sweep(address,uint256,address,uint256,bytes,bytes)"]), functionName: "sweep", args: [ME, 0n, TOKEN, 0n, "0x12345678", "0x" + "11".repeat(65)] });

test("a bid's timeout exit or owner call with a made-up key (no bid placed) is refused", async () => {
  const c = clients();
  await assert.rejects(relayOf(c)({ to: ESCROW, data: bidExit }, { sender: "a" }), /no open bid/);
  await assert.rejects(relayOf(c)({ to: ESCROW, data: ownerCall(AUCTION) }, { sender: "a" }), /no open bid/);
  await assert.rejects(relayOf(clients({ bid: { placed: true, closed: true } }))({ to: ESCROW, data: bidExit }, { sender: "a" }), /no open bid/);
  assert.equal(c.sent.length, 0);
});

test("a real bid's owner call goes only to its own sale", async () => {
  await assert.rejects(relayOf(clients({ bid: { placed: true } }))({ to: ESCROW, data: ownerCall(TOKEN) }, { sender: "a" }), /only to its own sale/);
  assert.equal(await relayOf(clients({ bid: { placed: true } }))({ to: ESCROW, data: ownerCall(AUCTION) }, { sender: "a", dryRun: true }), null);
  assert.equal(await relayOf(clients({ bid: { placed: true } }))({ to: ESCROW, data: bidExit }, { sender: "a", dryRun: true }), null);
});

test("a private bid that won an OTC token sale can send its tokens out, and nothing else", async () => {
  const call = (target, data, value = 0n) => encodeFunctionData({ abi: parseAbi([`function ownerCall(${BID} k, address target, uint256 value, bytes data, bytes signature)`]), functionName: "ownerCall", args: [bidKey, target, value, data, "0x" + "11".repeat(65)] });
  const send = encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), functionName: "transfer", args: [ME, 5n] });
  const approve = encodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), functionName: "approve", args: [ME, 5n] });
  const go = (bid, data) => relayOf(clients({ bid: { placed: true, ...bid } }))({ to: ESCROW, data }, { sender: "a", dryRun: true });
  assert.equal(await go({ token: TOKEN }, call(TOKEN, send)), null);
  const other = "0x0000000000000000000000000000000000000bad";
  for (const [bid, data] of [
    [{ token: TOKEN }, call(other, send)], // another token
    [{ token: TOKEN }, call(TOKEN, approve)], // not a transfer
    [{ token: TOKEN }, call(TOKEN, send + "00")], // something appended
    [{ token: TOKEN }, call(TOKEN, send, 1n)], // HYPE along with it
    [{}, call(TOKEN, send)], // not a token sale
  ]) await assert.rejects(go(bid, data), /only to its own sale/);
});

test("a governor timeout exit for a key that holds nothing is refused; one that holds goes on", async () => {
  await assert.rejects(relayOf(clients())({ to: ESCROW, data: govExit }, { sender: "a" }), /nothing held/);
  assert.equal(await relayOf(clients({ gov: { amount: 5n } }))({ to: ESCROW, data: govExit }, { sender: "a", dryRun: true }), null);
});

test("a receive box's sweep isn't relayed at all", async () => {
  await assert.rejects(relayOf(clients())({ to: ESCROW, data: sweep }, { sender: "a" }), /not a call this relay serves/);
});

test("the reserve fails closed when the balance can't be read", async () => {
  const c = clients({ balanceFails: true, orders: [1n, 0n] });
  await assert.rejects(relayOf(c)({ to: ESCROW, data: cancel(9n) }, { sender: "a" }), (e) => e.status === 503);
  assert.equal(c.sent.length, 0);
});

// third pass: a fake "placed" bid (a stranger's spent nullifier, a made-up auction) and the reserve race
const SPENDT = "(bytes proof, bytes32 root, bytes32 nullifier, address asset, uint256 amount)";
const place = encodeFunctionData({ abi: parseAbi([`function place(${SPENDT} s, ${BID} k, bytes bidCall, bytes signature)`]), functionName: "place", args: [{ proof: "0x", root: "0x" + "00".repeat(32), nullifier: bidKey.nullifier, asset: "0x0000000000000000000000000000000000000000", amount: 1n }, bidKey, "0x", "0x"] });
const signedExit = encodeFunctionData({ abi: parseAbi([`function exit(${BID} k, address to, address[] tokens, bytes signature)`]), functionName: "exit", args: [bidKey, ME, [], "0x"] });

function bidWorld({ spent = false, sale = true, placed = true } = {}) {
  const c = clients({ bid: { placed } });
  const base = c.publicClient.readContract;
  c.publicClient.readContract = async (q) => {
    if (q.functionName === "hypeVault") return "0x00000000000000000000000000000000000ba017";
    if (q.functionName === "isSpent") return spent;
    if (q.functionName === "holderGate") return GATE;
    if (q.functionName === "holderGateId") return 7n;
    return base(q);
  };
  return { ...c, isCloakSale: async (a) => sale && a.toLowerCase() === AUCTION };
}

test("placing a bid is relayed only when it spends its note in the same call", async () => {
  const w = bidWorld({ spent: true });
  await assert.rejects(relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data: place }, { sender: "a" }), /spends its note in the same call/);
  const u = bidWorld({ spent: false });
  assert.equal(await relayOf(u, { isCloakSale: u.isCloakSale })({ to: ESCROW, data: place }, { sender: "a", dryRun: true }), null);
});

test("a bid on anything but one of Cloak's sales isn't relayed: place, exit, timeout exit, owner call", async () => {
  const w = bidWorld({ sale: false });
  for (const data of [place, signedExit, bidExit, ownerCall(AUCTION)]) {
    await assert.rejects(relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data }, { sender: "a" }), /not a sale this relay serves/);
  }
  assert.equal(w.sent.length, 0);
});

test("the owner-signed exit needs a real open bid too", async () => {
  const w = bidWorld({ placed: false });
  await assert.rejects(relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data: signedExit }, { sender: "a" }), /no open bid/);
});

test("a bid account's timeout exit goes out at most 3 times a day; only calls that went out count", async () => {
  const w = bidWorld();
  w.publicClient.waitForTransactionReceipt = async () => ({ status: "success", gasUsed: 100_000n, effectiveGasPrice: 100_000_000n });
  w.publicClient.getTransaction = async () => ({ nonce: 0 });
  w.publicClient.getTransactionCount = async () => 0;
  // a send that fails never uses up a real bidder's allowance
  let fail = true;
  const send = w.walletClient.sendTransaction;
  w.walletClient.sendTransaction = async (tx) => { if (fail) throw new Error("node down"); return send(tx); };
  const r = relayOf(w, { isCloakSale: w.isCloakSale, hourlySpendWei: parseEther("1000") });
  for (let i = 0; i < 5; i++) await r({ to: ESCROW, data: encodeFunctionData({ abi: parseAbi([`function exitAfterTimeout(${BID} k, address[] tokens)`]), functionName: "exitAfterTimeout", args: [bidKey, [`0x${String(i + 50).padStart(40, "0")}`]] }) }, { sender: "f" + i }).catch(() => {});
  fail = false;
  const out = [];
  // each with a different token list, as a real retry or a loop would be (identical calls are locked a day already)
  const exitWith = (i) => encodeFunctionData({ abi: parseAbi([`function exitAfterTimeout(${BID} k, address[] tokens)`]), functionName: "exitAfterTimeout", args: [bidKey, [`0x${String(i + 1).padStart(40, "0")}`]] });
  for (let i = 0; i < 4; i++) out.push(await r({ to: ESCROW, data: exitWith(i) }, { sender: "s" + i }).then(() => "sent", (e) => (/all the relayed calls it needs today/.test(e.message) ? "limit" : `other: ${e.message}`)));
  assert.deepEqual(out, ["sent", "sent", "sent", "limit"]);
});

test("calls arriving together can't all pass the reserve: sends still going out count against it", async () => {
  // room above the reserve for about one call's cost (100,000 gas × 1.2 × 0.1 gwei = 0.000012 HYPE)
  const c = clients({ balance: parseEther("0.05") + 15_000_000_000_000n, orders: [1n, 0n] });
  let release;
  const gate = new Promise((r) => (release = r));
  c.walletClient.sendTransaction = async () => { await gate; return "0x" + "cd".repeat(32); };
  c.publicClient.waitForTransactionReceipt = async () => ({ status: "success", gasUsed: 100_000n, effectiveGasPrice: 100_000_000n });
  c.publicClient.getTransaction = async () => ({ nonce: 0 });
  c.publicClient.getTransactionCount = async () => 0;
  const r = relayOf(c);
  const calls = [1n, 2n, 3n, 4n, 5n].map((round) => r({ to: ESCROW, data: cancel(round) }, { sender: "p" + round }).then(() => "sent", (e) => (e.status === 503 ? "reserve" : `other: ${e.message}`)));
  await new Promise((res) => setTimeout(res, 200));
  release();
  const out = await Promise.all(calls);
  assert.equal(out.filter((x) => x === "sent").length, 1, out.join(", "));
  assert.equal(out.filter((x) => x === "reserve").length, 4, out.join(", "));
});

// final sweep FS-O-2: memo slots are counted per caller, so a stranger's junk memos can't lock out the payer's own
test("a stranger filling a payment's memo slots doesn't block the payer's memo", async () => {
  const VAULT = "0x0000000000000000000000000000000000000a11";
  const BOARD = "0x0000000000000000000000000000000000000b0a";
  const c = clients();
  const read = c.publicClient.readContract;
  c.publicClient.readContract = async (q) => (q.functionName === "commitmentSeen" ? true : read(q));
  c.publicClient.waitForTransactionReceipt = async () => ({ status: "success", gasUsed: 50_000n, effectiveGasPrice: 100_000_000n });
  c.publicClient.getTransaction = async () => ({ nonce: 0 });
  c.publicClient.getTransactionCount = async () => 0;
  const r = relayOf(c, { vault: VAULT, memoBoard: BOARD, hourlySpendWei: parseEther("100") });
  const commitment = toHex(7n, { size: 32 });
  const memo = (i) => encodeFunctionData({ abi: parseAbi(["function postMemo(bytes32,bytes)"]), functionName: "postMemo", args: [commitment, toHex(`memo ${i}`)] });
  for (let i = 0; i < 8; i++) await r({ to: BOARD, data: memo(`junk ${i}`) }, { sender: "stranger" });
  await assert.rejects(r({ to: BOARD, data: memo("junk 9") }, { sender: "stranger" }), (e) => e.status === 409);
  await r({ to: BOARD, data: memo("the payer's real memo") }, { sender: "payer" });
  assert.equal(c.sent.length, 9);
});

// F-26: calls that carry no proof are relayed only up to 3M gas; the proof-carrying ones have no cap
test("an owner call or exit over 3M gas is refused with 'send it yourself'; a real-sized one goes out", async () => {
  const run = async (gas, data) => {
    const c = clients({ bid: { placed: true }, gov: { amount: 5n }, balance: parseEther("10") });
    c.publicClient.estimateGas = async () => gas;
    c.publicClient.waitForTransactionReceipt = async () => ({ status: "success", gasUsed: gas, effectiveGasPrice: 100_000_000n });
    c.publicClient.getTransaction = async () => ({ nonce: 0 });
    c.publicClient.getTransactionCount = async () => 0;
    await relayOf(c, { hourlySpendWei: parseEther("100") })({ to: ESCROW, data }, { sender: "a" });
    return c.sent.length;
  };
  for (const data of [ownerCall(AUCTION), bidExit, govExit]) {
    await assert.rejects(run(26_000_000n, data), (e) => e.status === 413 && /send it yourself/.test(e.message));
    assert.equal(await run(1_300_000n, data), 1);
  }
});

// audit fix review M-11: the bids contract after the fixes (place with a signed deposit, placeHolder, NFTs out after the
// timeout) and the gate's enterFor are relayed, with the same checks as the calls they sit beside
const placeV2 = encodeFunctionData({ abi: parseAbi([`function place(${SPENDT} s, ${BID} k, uint256 deposit, bytes bidCall, bytes signature)`]), functionName: "place", args: [{ proof: "0x", root: "0x" + "00".repeat(32), nullifier: bidKey.nullifier, asset: "0x0000000000000000000000000000000000000000", amount: 1n }, bidKey, 1n, "0x", "0x"] });
// a well-formed holder bid: the sale's own gate, its gate id, this bid account, the sale's commitHolder, nothing extra
const GATE = "0x000000000000000000000000000000000000ga7e".replace("ga7e", "6a7e");
const ACCOUNT = "0x00000000000000000000000000000000000acc01";
const ENTER = parseAbi(["function enter(uint256 gateId, address vault, address wallet, uint256[2] a, uint256[2][2] b, uint256[2] c, uint256[8] pub)"]);
const gateEnter = (gateId = 7n, wallet = ACCOUNT) => encodeFunctionData({ abi: ENTER, functionName: "enter", args: [gateId, TOKEN, wallet, [0n, 0n], [[0n, 0n], [0n, 0n]], [0n, 0n], [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n]] });
const commitHolder = (sealedBytes = 950) => encodeFunctionData({ abi: parseAbi(["function commitHolder(bytes32 commitment, bytes sealedBid)"]), functionName: "commitHolder", args: ["0x" + "33".repeat(32), "0x" + "44".repeat(sealedBytes)] });
const holderPlace = ({ gate = GATE, gateCall = gateEnter(), bidCall = commitHolder() } = {}) =>
  encodeFunctionData({ abi: parseAbi([`function placeHolder(${SPENDT} s, ${BID} k, uint256 deposit, address gate, bytes gateCall, bytes bidCall, bytes signature)`]), functionName: "placeHolder", args: [{ proof: "0x", root: "0x" + "00".repeat(32), nullifier: bidKey.nullifier, asset: "0x0000000000000000000000000000000000000000", amount: 1n }, bidKey, 1n, gate, gateCall, bidCall, "0x"] });
const placeHolder = holderPlace();
const nftExit = (collection) => encodeFunctionData({ abi: parseAbi([`function exitNftsAfterTimeout(${BID} k, address collection, uint256[] tokenIds)`]), functionName: "exitNftsAfterTimeout", args: [bidKey, collection, [1n]] });

test("the fixed bids contract's place and placeHolder are relayed only when they spend their note in the same call", async () => {
  for (const data of [placeV2, placeHolder]) {
    const w = bidWorld({ spent: true });
    await assert.rejects(relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data }, { sender: "a" }), /spends its note in the same call/);
    const u = bidWorld({ spent: false });
    assert.equal(await relayOf(u, { isCloakSale: u.isCloakSale })({ to: ESCROW, data }, { sender: "a", dryRun: true }), null);
    const x = bidWorld({ spent: false, sale: false });
    await assert.rejects(relayOf(x, { isCloakSale: x.isCloakSale })({ to: ESCROW, data }, { sender: "a" }), /not a sale this relay serves/);
  }
});

test("NFTs out after the timeout: only a placed bid, only to its own sale's collection", async () => {
  const none = bidWorld({ placed: false });
  await assert.rejects(relayOf(none, { isCloakSale: none.isCloakSale })({ to: ESCROW, data: nftExit(AUCTION) }, { sender: "a" }), /no open bid/);
  const w = bidWorld();
  await assert.rejects(relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data: nftExit(TOKEN) }, { sender: "a" }), /only to its own sale/);
  assert.equal(await relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data: nftExit(AUCTION) }, { sender: "a", dryRun: true }), null);
});

test("on the fixed bids contract (finishNonce, no closed) a finished account's calls still go out", async () => {
  const w = bidWorld();
  const base = w.publicClient.readContract;
  w.publicClient.readContract = async (q) => {
    if (q.functionName === "finishNonce") return 1n;
    if (q.functionName === "closed") throw new Error("no such function");
    return base(q);
  };
  assert.equal(await relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data: bidExit }, { sender: "a", dryRun: true }), null);
});

test("the gate's enterFor is relayed", () => {
  const abi = parseAbi(["function enterFor(uint256 gateId, address vault, address wallet, uint256[2] a, uint256[2][2] b, uint256[2] c, uint256[8] pub, bytes walletSig)"]);
  const data = encodeFunctionData({ abi, functionName: "enterFor", args: [0n, TOKEN, ME, [0n, 0n], [[0n, 0n], [0n, 0n]], [0n, 0n], [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n], "0x"] });
  assert.ok(ESCROW_SELECTORS.has(data.slice(0, 10)));
});

// audit round 3 M-02: what the relay pays for is only the sale's own code
test("a holder bid is relayed only in its one real shape: the sale's gate, its own account, the sale's commitHolder", async () => {
  const ok = bidWorld();
  assert.equal(await relayOf(ok, { isCloakSale: ok.isCloakSale })({ to: ESCROW, data: holderPlace() }, { sender: "a", dryRun: true }), null);
  const bad = [
    [holderPlace({ gate: TOKEN }), /its own sale's gate/],
    [holderPlace({ gateCall: gateEnter(8n) }), /its own bid account in its sale's gate/],
    [holderPlace({ gateCall: gateEnter(7n, ME) }), /its own bid account in its sale's gate/],
    [holderPlace({ gateCall: gateEnter() + "00" }), /not a holder bid/],
    [holderPlace({ bidCall: commitHolder() + "ff" }), /not a holder bid/],
    [holderPlace({ bidCall: "0x12345678" }), /not a holder bid/],
    [holderPlace({ bidCall: commitHolder(5000) }), /larger than any real/],
  ];
  for (const [data, why] of bad) {
    const w = bidWorld();
    await assert.rejects(relayOf(w, { isCloakSale: w.isCloakSale })({ to: ESCROW, data }, { sender: "a", dryRun: true }), why);
  }
});

test("finish is relayed only for an open bid on one of Cloak's sales", async () => {
  const finish = encodeFunctionData({ abi: parseAbi([`function finish(${BID} k, (bytes,bytes32,address,uint256)[] notes, bytes signature)`]), functionName: "finish", args: [bidKey, [], "0x"] });
  const fake = bidWorld({ sale: false });
  await assert.rejects(relayOf(fake, { isCloakSale: fake.isCloakSale })({ to: ESCROW, data: finish }, { sender: "a" }), /not a sale this relay serves/);
  const none = bidWorld({ placed: false });
  await assert.rejects(relayOf(none, { isCloakSale: none.isCloakSale })({ to: ESCROW, data: finish }, { sender: "a" }), /no open bid/);
});

test("the gate's plain enter isn't relayed; enterFor only for a plain wallet, a few a day", async () => {
  const plain = encodeFunctionData({ abi: ENTER, functionName: "enter", args: [7n, TOKEN, ME, [0n, 0n], [[0n, 0n], [0n, 0n]], [0n, 0n], [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n]] });
  await assert.rejects(relayOf(clients())({ to: ESCROW, data: plain }, { sender: "a" }), /not a call this relay serves/);
  const enterFor = (wallet) => encodeFunctionData({ abi: parseAbi(["function enterFor(uint256 gateId, address vault, address wallet, uint256[2] a, uint256[2][2] b, uint256[2] c, uint256[8] pub, bytes walletSig)"]), functionName: "enterFor", args: [7n, TOKEN, wallet, [0n, 0n], [[0n, 0n], [0n, 0n]], [0n, 0n], [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n], "0x"] });
  const world = (code) => {
    const c = clients();
    c.publicClient.getCode = async () => code;
    return c;
  };
  await assert.rejects(relayOf(world("0x6080"))({ to: ESCROW, data: enterFor(ME) }, { sender: "a", dryRun: true }), /contract wallet sends its own/);
  assert.equal(await relayOf(world(undefined))({ to: ESCROW, data: enterFor(ME) }, { sender: "a", dryRun: true }), null);
});

// live testnet, Dec 22: a drop's settle and a relayed batch order went out together with the same nonce, and the order
// failed. The relay read its nonce before the wallet's queue reached it
test("a relayed call and one of the keeper's own jobs, started together, never pick the same nonce", async () => {
  const c = clients({ orders: [1n, 0n], balance: parseEther("10") });
  let count = 530;
  const wait = () => new Promise((r) => setTimeout(r, 5));
  const wallet = {
    ...c.walletClient,
    sendTransaction: async (tx) => {
      const nonce = tx.nonce ?? count;
      await wait();
      if (nonce !== count) throw new Error(`Nonce provided for the transaction (${nonce}) is lower than the current nonce of the account.`);
      count++;
      return toHex(nonce, { size: 32 });
    },
  };
  c.publicClient.waitForTransactionReceipt = async () => ({ status: "success", gasUsed: 100_000n, effectiveGasPrice: 100_000_000n });
  c.publicClient.getTransaction = async () => ({ nonce: 0 });
  c.publicClient.getTransactionCount = async () => count;
  const walletClient = inTurn(wallet); // the keeper's one wallet: its jobs and the relay both send from it
  const r = relayOf({ ...c, walletClient });
  const job = async () => { for (let i = 0; i < 12; i++) { await walletClient.sendTransaction({ to: ESCROW }); await new Promise((x) => setTimeout(x, 1)); } };
  const relayed = async () => { for (let i = 0n; i < 6n; i++) await r({ to: ESCROW, data: cancel(i + 1n) }, { sender: "p" + i }); };
  await Promise.all([job(), job(), relayed()]);
  assert.equal(count, 530 + 30);
});

// ── trades of several notes (Dec 23) ──
const ZERO = "0x0000000000000000000000000000000000000000";
const VAULT = "0x0000000000000000000000000000000000000aa1";
const POCKET = "0x0000000000000000000000000000000000000bb2";
const b32 = (n) => toHex(n, { size: 32 });
const CAP = parseEther("12");
/** A chain with one swap router, its vault, what an entry is owed and what a swap's pocket holds. */
function router({ owed = 0n, pocket = 0n, keeper = parseEther("5"), readsFail = false, gas = 1_000_000n } = {}) {
  const c = clients();
  c.publicClient.readContract = async ({ functionName: f }) => {
    if (readsFail) throw new Error("rpc down");
    if (f === "owed") return [ZERO, ME, owed];
    if (f === "depositLimit") return [CAP, CAP * 50n];
    if (f === "escrowFor") return POCKET;
    throw new Error(`unexpected read ${f}`);
  };
  c.publicClient.getBalance = async ({ address }) => (address.toLowerCase() === POCKET ? pocket : keeper);
  c.publicClient.getGasPrice = async () => 500_000_000n;
  c.publicClient.estimateGas = async () => gas;
  c.publicClient.getTransactionCount = async () => 1;
  c.publicClient.getTransaction = async () => ({ nonce: 0 });
  c.publicClient.waitForTransactionReceipt = async () => ({ status: "success", gasUsed: gas, effectiveGasPrice: 500_000_000n });
  return c;
}
const claimMany = (amounts) =>
  encodeFunctionData({
    abi: parseAbi(["function claimMany(bytes32 id, (bytes proof, bytes32 commitment, address asset, uint256 amount)[] ds, bytes signature)"]),
    functionName: "claimMany",
    args: [b32(1n), amounts.map((amount, i) => ({ proof: "0x01", commitment: b32(BigInt(i + 2)), asset: ZERO, amount })), "0x01"],
  });
const swapCall = (n) =>
  encodeFunctionData({
    abi: parseAbi(["function swap((bytes proof, bytes32 root, bytes32 nullifier, address asset, uint256 amount) s, (bytes proof, bytes32 commitment, address asset, uint256 amount) d, bytes route, address ownerKey, uint256 deadline)"]),
    functionName: "swap",
    args: [{ proof: "0x01", root: b32(1n), nullifier: b32(n), asset: ZERO, amount: parseEther("1") }, { proof: "0x01", commitment: b32(9n), asset: TOKEN, amount: 5n }, "0x00", ME, 99n],
  });

test("a refund is relayed in the notes the vault needs, never in crumbs", async () => {
  const dry = (o, amounts) => relayOf(router(o), { vault: VAULT })({ to: ESCROW, data: claimMany(amounts) }, { sender: "a", dryRun: true });
  // what the app sends: caps and a remainder, or one full batch of caps with more to follow
  assert.equal(await dry({ owed: CAP * 2n + 7n }, [CAP, CAP, 7n]), null);
  assert.equal(await dry({ owed: CAP * 6n }, [CAP, CAP, CAP, CAP]), null);
  assert.equal(await dry({ owed: 3n }, [3n]), null);
  // the same money in crumbs
  for (const crumbs of [[1n], [1n, 1n, 1n], [1n, 99n], [CAP, 1n, 99n]]) await assert.rejects(dry({ owed: crumbs.length === 1 ? 100n : crumbs.reduce((a, x) => a + x) }, crumbs), /as few notes/);
  // the node not answering is no reason to refuse someone their money
  assert.equal(await dry({ readsFail: true }, [1n, 1n]), null);
});

test("a swap whose other notes are already out may use what is kept for refunds, one that has sent nothing may not", async () => {
  // each call here costs 0.03 HYPE, and three of them use 90% of the hour's 0.1
  const at90 = async (pocket) => {
    const c = router({ pocket, gas: 60_000_000n, owed: 3n });
    const relay = relayOf(c, { vault: VAULT, hourlySpendWei: parseEther("0.1") });
    for (const who of ["x", "y", "z"]) await relay({ to: ESCROW, data: claimMany([3n]).slice(0, -2) + { x: "01", y: "02", z: "03" }[who] }, { sender: who });
    await new Promise((r) => setTimeout(r, 20));
    return { c, relay };
  };
  const idle = await at90(0n);
  await assert.rejects(idle.relay({ to: ESCROW, data: swapCall(1n) }, { sender: "me" }), (e) => e.status === 429);
  const funded = await at90(parseEther("2"));
  assert.match(await funded.relay({ to: ESCROW, data: swapCall(1n) }, { sender: "me" }), /^0x/);
  // dust sent to the pocket by anyone doesn't count
  const dusty = await at90(5n);
  await assert.rejects(dusty.relay({ to: ESCROW, data: swapCall(1n) }, { sender: "me" }), (e) => e.status === 429);
});

test("the relay says before the first note whether it can carry the whole trade", async () => {
  const room = (o, extra, n = 8) => relayOf(router(o), { vault: VAULT, ...extra }).room(n, "me");
  assert.deepEqual(await room({}, {}), { ok: true });
  assert.match((await room({ keeper: parseEther("0.1") }, {})).error, /low on gas/);
  assert.match((await room({}, { hourlySpendWei: parseEther("0.1") })).error, /this hour/);
  assert.deepEqual(await room({}, { hourlySpendWei: parseEther("0.1") }, 1), { ok: true });
});
