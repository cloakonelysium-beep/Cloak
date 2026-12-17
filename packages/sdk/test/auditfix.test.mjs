// Audit fix review, SDK side, offline: H-03 (a wanted-post fill always carries the terms the seller agreed to) and
// M-05 (a private bid signs the deposit it was priced with, not what the note delivers at the live fee).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CloakOtc, gloamBid } from "../dist/index.js";

const ME = "0x3333333333333333333333333333333333333333";
const TOKEN = "0x4444444444444444444444444444444444444444";
const WANTED = "0x5555555555555555555555555555555555555555";

function otcWith(post) {
  const writes = [];
  const pub = {
    readContract: async ({ functionName }) => {
      if (functionName === "getPost") return post;
      if (functionName === "allowance") return 10n ** 30n;
      throw new Error(`unexpected read ${functionName}`);
    },
    getBlock: async () => ({ timestamp: 1_000n }),
    waitForTransactionReceipt: async () => ({ status: "success" }),
  };
  const wallet = { account: { address: ME }, chain: { id: 99901 }, writeContract: async (x) => (writes.push(x), "0x" + "ab".repeat(32)) };
  return { otc: new CloakOtc(pub, wallet, { wantedPost: WANTED }), writes };
}
// the tuple getPost returns: buyer, token, wantAmount, locked, feeBps, expiry, offerKey, state (2 = accepted), seller, amount, price, fillBy
const accepted = (amount, price) => ({ buyer: ME, token: TOKEN, wantAmount: amount, locked: price, feeBps: 50, expiry: 9_999n, offerKey: "0x" + "00".repeat(32), state: 2, seller: ME, amount, price, fillBy: 5_000n });

test("H-03: fill refuses without the agreed terms, and refuses when the buyer changed them", async () => {
  const { otc, writes } = otcWith(accepted(1n, 10n ** 18n));
  await assert.rejects(otc.fill(1n), /agreed to/);
  await assert.rejects(otc.fill(1n, { amount: 100n, price: 10n ** 18n }), /changed the terms/);
  assert.equal(writes.length, 0);
});

test("H-03: fill sends the agreed terms to the contract", async () => {
  const { otc, writes } = otcWith(accepted(100n, 10n ** 18n));
  await otc.fill(1n, { amount: 100n, price: 10n ** 18n });
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].args, [1n, 100n, 10n ** 18n]);
});

test("M-05: a bid whose deposit is more than its note pays is refused before anything is sent", async () => {
  const core = {
    config: { publicClient: { readContract: async () => ME }, submit: async () => assert.fail("nothing may be sent") },
    exactNote: async () => ({ nullifier: 1n }),
    exitKeyFor: () => "0x" + "11".repeat(32),
    spendProof: async () => ({}),
  };
  const p = { bids: ME, auction: ME, tick: 1, quantity: 1n, tlockRound: 0, amount: 100n, deposit: 101n, fallbackTo: ME, exitAfter: 0n };
  await assert.rejects(gloamBid(core, p), /more than the note pays/);
});
