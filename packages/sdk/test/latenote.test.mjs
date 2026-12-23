// A trade of several notes stopped, and one whose send looked failed lands in its pocket while the rest is being taken
// back. The record leads back to that pocket, so it stays until the pocket is empty (Dec 23).
import { test } from "node:test";
import assert from "node:assert/strict";
import { toHex } from "viem";
import { GloamPrivate, launchSwap } from "../dist/index.js";

const Z = "0x0000000000000000000000000000000000000000";
const R = `0x${"12".repeat(20)}`, POCKET = `0x${"33".repeat(20)}`, POOL = `0x${"44".repeat(20)}`;
const h = (n) => toHex(n, { size: 32 });

for (const [name, firstLanded] of [["one note landed before", true], ["nothing landed before", false]]) {
  test(`late note, ${name}`, async () => {
    const key = { nullifier: h(9n), assetIn: Z, amountIn: 10n ** 19n, outCommitment: h(5n), assetOut: R, amountOut: 1n, routeHash: h(6n), ownerKey: R, deadline: 10_000n };
    let recs = [{ kind: "launchSwap", router: R, id: h(1n), key, txHash: "0x", vaultIn: POOL, tried: firstLanded ? [h(1n), h(2n)] : [h(2n)], state: "failed" }];
    let pocket = firstLanded ? 10n ** 19n : 0n, closed = false, owed = [], spent = new Set(firstLanded ? [h(1n)] : []);
    const land = () => { if (!spent.has(h(2n))) { spent.add(h(2n)); pocket += 10n ** 19n; } };
    const sent = [];
    let home = 0n, lastClaim = null;
    const pub = {
      getBlock: async () => ({ timestamp: 100n }),
      getBalance: async () => { const b = pocket; if (!firstLanded) land(); return b; }, // lands right after this read
      readContract: async ({ functionName: f, args }) => {
        if (f === "entries") return args[0] === h(0n) ? 0n : BigInt(owed.length);
        if (f === "closed") return closed;
        if (f === "escrowFor") return POCKET;
        if (f === "owedIdOf") return h(100n + args[1]);
        if (f === "owed") return [Z, R, owed[Number(BigInt(args[0]) - 100n)]];
        if (f === "depositLimit") return [10n ** 20n, 10n ** 24n];
        if (f.endsWith("Digest")) return h(7n);
        if (f === "isSpent") return spent.has(args[0]);
        throw new Error(f);
      },
    };
    const core = {
      config: {
        chainId: firstLanded ? 1 : 2, publicClient: pub, pool: POOL,
        submit: async (c) => {
          sent.push(c.data.slice(0, 10));
          if (pocket > 0n && c.data.slice(0, 10) !== lastClaim) { owed.push(pocket); pocket = 0n; closed = true; lastClaim = null; } // cancel, or rescue once closed
          else { home += owed[owed.length - 1]; owed[owed.length - 1] = 0n; land(); } // the claim: meanwhile note 2's transaction, still pending, lands
          return "0xaa";
        },
      },
      exitKeyFor: () => h(77n),
      depositFor: async (asset, amount) => ({ deposit: { proof: "0x", commitment: h(8n), asset, amount }, note: { commitment: 8n, secret: 1n, amount }, ticket: "" }),
      track() {}, postSafe: async () => null,
      // GloamCore.renewNote: a spent note is null
      renewNote: async (n) => (spent.has(n) ? null : ["0xbb"]),
    };
    const P = Object.create(GloamPrivate.prototype);
    Object.defineProperties(P, { launchCore: { value: core }, cores: { value: [core] }, cfg: { value: { records: { load: () => recs, save: (r) => (recs = r) } } } });
    const res = await P.finishPending();
    assert.deepEqual(res.errors, []);
    assert.ok(pocket === 0n || recs.length === 1, "the record is gone while the note's money sits in the pocket");
    await P.finishPending();
    assert.deepEqual([pocket, recs.length, home], [0n, 0, (firstLanded ? 2n : 1n) * 10n ** 19n], "every note came back");
  });
}

test("a trade of several notes is recorded before its first note goes out, and stops there if it can't be", async () => {
  const sent = [];
  const pub = { readContract: async ({ functionName: f }) => (f === "entries" ? 0n : f === "escrowFor" ? POCKET : h(3n)) };
  const core = {
    config: { chainId: 3, publicClient: pub, pool: POOL, submit: async () => (sent.push("swap"), "0xaa") },
    notesFor: async () => [{ nullifier: 1n, amount: 5n }, { nullifier: 2n, amount: 5n }],
    exitKeyFor: () => h(77n),
    depositFor: async () => ({ deposit: { commitment: h(8n) }, ticket: "" }),
    payEscrow: async () => sent.push("note"),
  };
  const trade = (onRecord) => launchSwap(core, { router: R, route: "0x00", assetIn: Z, amountIn: 10n, assetOut: R, amountOut: 1n, deadline: 9n }, () => {}, onRecord);
  const seen = [];
  await assert.rejects(trade((r, several) => {
    seen.push([r.tried.length, several]);
    throw new Error("not saved");
  }), /not saved/);
  assert.deepEqual([sent, seen[0]], [[], [1, true]]);
});
