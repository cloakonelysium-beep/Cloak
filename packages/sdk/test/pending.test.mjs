// Finishing saved records: only what finished comes off, and a record saved meanwhile stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GloamPrivate } from "../dist/index.js";

const Z = "0x0000000000000000000000000000000000000000";
const swap = (id) => ({ kind: "launchSwap", router: `0x${"11".repeat(20)}`, id, key: { nullifier: `0x${"22".repeat(32)}`, deadline: 5n, assetIn: Z }, txHash: "0x" });
const bid = (n) => ({ kind: "later", key: { amount: n } }); // a record without an id, of a kind this version doesn't know

test("a record saved while others are being finished is kept", async () => {
  let recs = [swap("0xAA"), bid(1n)];
  const publicClient = {
    getBlock: async () => ({ timestamp: 10n }),
    readContract: async ({ functionName }) => {
      if (functionName === "owed") return [Z, Z, 0n];
      if (functionName === "escrowFor") return `0x${"33".repeat(20)}`;
      // a function this router doesn't have: a revert, as viem reports it
      const e = Object.assign(new Error(`no ${functionName}`), { name: "ContractFunctionRevertedError" });
      throw Object.assign(e, { walk: (f) => (f(e) ? e : null) });
    },
    getCode: async () => {
      recs = [...recs, swap("0xbb")]; // another trade starts now
      return "0xfe";
    },
  };
  const P = Object.create(GloamPrivate.prototype);
  const core = { config: { publicClient, pool: Z } };
  Object.defineProperties(P, { launchCore: { value: core }, cores: { value: [core] }, cfg: { value: { records: { load: () => recs, save: (r) => (recs = r) } } } });
  const res = await P.finishPending();
  assert.equal(res.done.length, 1);
  assert.deepEqual(recs, [bid(1n), swap("0xbb")]);
});
