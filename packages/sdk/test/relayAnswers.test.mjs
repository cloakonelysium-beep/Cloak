// Which answers of the relay mean a private call never went out (Dec 23). A note whose send may still land keeps its
// trade's record, the only way back to the money.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { GloamPrivate, PROOF_STAGE_NOT_READY_MESSAGE, gloamRelaySubmitter, launchSwap } from "../dist/index.js";

const withRelay = async (answer, go) => {
  const s = createServer((q, r) => { const [code, body] = answer(q); r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(body)); });
  await new Promise((ok) => s.listen(0, ok));
  try { return await go(`http://127.0.0.1:${s.address().port}`); } finally { s.closeAllConnections(); s.close(); }
};
const call = { kind: "unshield", to: `0x${"11".repeat(20)}`, data: "0x" };

test("only a refusal made before anything went out counts as never sent", async () => {
  const cases = [
    [503, "Gloam's relay didn't answer, try again in a minute", false],
    [503, "Gloam's relay gave no transaction, try again in a minute", false],
    [503, "the relay hit a problem sending this; check your balance before trying again", false],
    [503, "some answer this version doesn't know", false],
    [502, "bad gateway", false],
    [400, "reverted on chain (0xab)", false],
    [409, "this call would fail now: x", false],
    [503, "the relay is low on gas right now, try again later or send it yourself", true],
    [503, "Gloam relay is off on this keeper", true],
    [503, PROOF_STAGE_NOT_READY_MESSAGE, true],
    [400, "this call would fail: x", true],
    [429, "you've used your share of the relay's gas this hour, try again later or send it yourself", true],
    [409, "this call would fail now (a price may have moved while it waited)", true],
  ];
  for (const [status, error, never] of cases)
    await withRelay(() => [status, { error }], (url) => assert.rejects(gloamRelaySubmitter(url)(call), (e) => (assert.equal(!!e.neverSent, never, error), e.message === error)));
});

test("room: a full relay says so, an older or silent one stops nobody", async () => {
  const seen = [];
  assert.match(await withRelay((q) => (seen.push(q.url), [200, { ok: false, error: "the relay is busy" }]), (u) => gloamRelaySubmitter(u).room(3)), /busy/);
  assert.deepEqual(seen, ["/gloam/relay/room?notes=3"]);
  assert.equal(await withRelay(() => [200, { ok: true }], (u) => gloamRelaySubmitter(u).room(3)), null);
  assert.equal(await withRelay(() => [404, { error: "not found" }], (u) => gloamRelaySubmitter(u).room(3)), null);
  assert.equal(await gloamRelaySubmitter("http://127.0.0.1:9").room(3), null);
});

const Z = `0x${"00".repeat(20)}`, R = `0x${"12".repeat(20)}`, h = (n) => `0x${n.toString(16).padStart(64, "0")}`;
test("a trade the relay has no room for stops before its first note", async () => {
  const sent = [];
  const core = {
    config: { chainId: 5, pool: R, publicClient: { readContract: async ({ functionName: f }) => (f === "entries" ? 0n : f === "escrowFor" ? R : h(3)) }, submit: Object.assign(async () => (sent.push("swap"), "0xaa"), { room: async (n) => `no room for ${n}` }) },
    notesFor: async () => [{ nullifier: 1n, amount: 5n }, { nullifier: 2n, amount: 5n }],
    exitKeyFor: () => h(77),
    depositFor: async () => ({ deposit: { commitment: h(8) }, ticket: "" }),
    payEscrow: async () => sent.push("note"),
  };
  const recs = [];
  await assert.rejects(launchSwap(core, { router: R, route: "0x00", assetIn: Z, amountIn: 10n, assetOut: R, amountOut: 1n, deadline: 9n }, () => {}, (r) => recs.push(r)), /no room for 2/);
  assert.deepEqual([sent, recs], [[], []]);
});

const account = (recs, core) => {
  const store = { recs };
  const P = Object.create(GloamPrivate.prototype);
  Object.defineProperties(P, { launchCore: { value: core }, cores: { value: [core] }, cfg: { value: { records: { load: () => store.recs, save: (r) => (store.recs = r) } } } });
  return { P, store };
};
const swapRec = (n, o = {}) => ({ kind: "launchSwap", router: R, id: h(n), txHash: "0x", tried: [h(n + 50)], key: { nullifier: h(n), assetIn: Z, amountIn: 10n, outCommitment: h(5), assetOut: R, amountOut: 1n, routeHash: h(6), ownerKey: R, deadline: 1000n }, ...o });

test("finishing a sale's private bids keeps a trade that was recorded meanwhile", async () => {
  const A = `0x${"aa".repeat(20)}`;
  const store = { recs: [{ kind: "bid", key: { auction: A, nullifier: h(1) } }] };
  // the trade is saved while the bids are being looked at
  const core = { config: { publicClient: { getBlock: async () => ((store.recs = [...store.recs, swapRec(2)]), { timestamp: 1n }), readContract: async () => { throw new Error("rpc down"); } } } };
  const P = Object.create(GloamPrivate.prototype);
  Object.defineProperties(P, { launchCore: { value: core }, cores: { value: [core] }, cfg: { value: { records: { load: () => store.recs, save: (r) => (store.recs = r) } } } });
  await P.finishPrivateBids(A);
  assert.deepEqual(store.recs.map((r) => r.kind), ["bid", "launchSwap"]);
});

test("stopped trades: which are on their way back, and which wait for their deadline", () => {
  const { P } = account([swapRec(1), swapRec(2, { state: "failed" }), swapRec(3, { txHash: "0xabc" }), swapRec(4, { tried: [] })], null);
  assert.deepEqual(P.stoppedTrades(500).map((t) => [t.id, t.back]), [[h(1), false], [h(2), true]]);
  assert.deepEqual(P.stoppedTrades(1001).map((t) => t.back), [true, true]);
});
