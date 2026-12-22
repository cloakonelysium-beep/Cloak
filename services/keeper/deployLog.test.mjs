import { test } from "node:test";
import assert from "node:assert/strict";
import { NETS, changesSince, contractsOf, page, readLog, readPage, readRecord } from "../../scripts/deploy-log.mjs";

test("every contract in the deploy records is in the logbook", () => {
  for (const net of NETS) {
    const { contracts, gone } = changesSince(readLog(), net, contractsOf(readRecord(net)));
    assert.deepEqual({ contracts, gone }, { contracts: {}, gone: [] }, `${net}: a deploy isn't logged. Run node scripts/deploy-log.mjs --add ${net} "what" "why"`);
  }
});

test("the logbook page is the one its entries make", () => assert.equal(readPage(), page(readLog()), "run node scripts/deploy-log.mjs"));

test("a new deploy shows up as a change", () => {
  const now = contractsOf(readRecord("testnet"));
  const { contracts } = changesSince(readLog(), "testnet", { ...now, CloakRouter: `0x${"11".repeat(20)}` });
  assert.deepEqual(Object.keys(contracts), ["CloakRouter"]);
});
