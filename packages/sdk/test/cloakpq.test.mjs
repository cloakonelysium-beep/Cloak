// Cloak's post-quantum holder proofs from the files the site serves (hash-checked): a real one-note funds proof and a
// receipt, checked by the wasm verifier; tampered ones refused. Also how a gate threshold is split over notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import * as g from "@gloamtrade/sdk";
import { buildOneNoteFundsWitness, cloakHolderProver, verifyCloakPqProof, gateParts, CLOAK_PQ_FILES } from "../dist/index.js";

const SRC = ["file://" + fileURLToPath(new URL("../../../apps/web/public/circuits/cloak", import.meta.url))];
const ASSET = "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d";
const E = 10n ** 18n;

async function treeWith(amounts) {
  const tree = new g.IncrementalMerkleTreePoseidon();
  await tree.init();
  const notes = [];
  for (const amount of amounts) {
    const secret = await g.randomSecretField();
    const commitment = await g.noteCommitmentPoseidon(secret, amount, ASSET);
    notes.push({ secret, amount, index: await tree.insert(commitment) });
  }
  return { tree, notes };
}

test("gateParts: smallest note first, even shares, never over a note", () => {
  assert.deepEqual(gateParts([10n * E], 10n * E), [10n * E]);
  assert.deepEqual(gateParts([9n * E, 1n * E], 10n * E), [9n * E, 1n * E]);
  assert.deepEqual(gateParts([6n * E, 6n * E], 10n * E), [5n * E, 5n * E]);
  const p = gateParts([4n, 4n, 4n], 10n);
  assert.equal(p.reduce((a, b) => a + b, 0n), 10n);
  assert.throws(() => gateParts([3n, 3n], 10n));
});

test("a real one-note funds proof verifies; a changed input or byte doesn't", async () => {
  const { tree, notes } = await treeWith([1200n * E, 300n * E]);
  const n = notes[0];
  const w = await buildOneNoteFundsWitness({ asset: ASSET, threshold: 1000n * E, context: 4242n, note: { secretHex: g.fieldToHex(n.secret), amount: n.amount, path: await tree.path(n.index) } });
  assert.equal(w.blocker, null);
  const prove = cloakHolderProver("funds", SRC);
  const { proof, publicInputs } = await prove(w.circomInput);
  assert.ok(proof.length > 2 * 140_000, "about 152 KB");
  assert.deepEqual(publicInputs, w.publicInputs);
  assert.equal(await verifyCloakPqProof("funds", proof, publicInputs, SRC), true);
  const more = [...publicInputs];
  more[2] = 1300n * E;
  assert.equal(await verifyCloakPqProof("funds", proof, more, SRC), false, "a higher threshold than proved");
  const flipped = proof.slice(0, 1000) + (proof[1000] === "0" ? "1" : "0") + proof.slice(1001);
  assert.equal(await verifyCloakPqProof("funds", flipped, publicInputs, SRC), false);
  // a note below the threshold can't be proved
  const small = notes[1];
  const w2 = await buildOneNoteFundsWitness({ asset: ASSET, threshold: 1000n * E, context: 4242n, note: { secretHex: g.fieldToHex(small.secret), amount: small.amount, path: await tree.path(small.index) } });
  await assert.rejects(prove(w2.circomInput));
});

test("a real receipt proof verifies", async () => {
  const { tree, notes } = await treeWith([5n * E]);
  const n = notes[0];
  const w = await g.buildReceiptWitness({ secretHex: g.fieldToHex(n.secret), amount: n.amount, asset: ASSET, path: await tree.path(n.index), reveal: false, minAmount: 4n * E, context: 888n });
  const { proof, publicInputs } = await cloakHolderProver("receipt", SRC)(w.circomInput);
  assert.equal(publicInputs.length, 7);
  assert.equal(await verifyCloakPqProof("receipt", proof, publicInputs, SRC), true);
});

test("files that aren't the pinned ones are refused", async () => {
  assert.equal(CLOAK_PQ_FILES.funds.blob.file, "funds.pqc");
  const bad = ["file://" + fileURLToPath(new URL("../../../apps/web/public/circuits/gloam", import.meta.url))];
  await assert.rejects(cloakHolderProver("receipt", bad)({}));
});
