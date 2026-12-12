// node --test services/keeper/relay-guard.test.mjs
// What the relay refuses before it pays for anything (review S-1): calls that cost nothing to make up (GloamProofStage
// writes, a round's settle, gate creation, unknown functions), a cancel of a round with no orders, and any send while
// the wallet is under the reserve kept for the keeper's own reveals and settles.
import assert from "node:assert/strict";
import test from "node:test";
import { encodeFunctionData, parseAbi, parseEther, toHex } from "viem";
import { createGloamRelay, ESCROW_SELECTORS } from "./gloam.mjs";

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

test("every allowed escrow function is one the relay can tell apart (no duplicates, 27 in all)", () => {
  assert.equal(ESCROW_SELECTORS.size, 27);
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
