// Real circuit inputs for Cloak's two circuits (funds: one note, circuits/funds; receipt), built with Gloam's own
// witness builders over a Poseidon tree with a few notes in it, then their witnesses with circom's generator.
//   cd e2e-gloam && node ../pq-prover-cloak/scripts/make-inputs.mjs <circom output dir> <out dir>
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as g from "@gloamtrade/sdk";
import * as snarkjs from "snarkjs";

const [build, out] = process.argv.slice(2);
const ASSET = "0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d";
const tree = new g.IncrementalMerkleTreePoseidon();
await tree.init();
const notes = [];
for (const amount of [1200n * 10n ** 18n, 300n * 10n ** 18n, 5n * 10n ** 18n]) {
  const secret = await g.randomSecretField();
  const commitment = await g.noteCommitmentPoseidon(secret, amount, ASSET);
  notes.push({ secret, amount, index: await tree.insert(commitment), commitment });
}
await tree.insert(12345n); // someone else's note
const funds = await g.buildFundsWitness({
  asset: ASSET,
  threshold: 1000n * 10n ** 18n,
  context: 777n,
  notes: await Promise.all(notes.slice(0, 1).map(async (n) => ({ secretHex: g.fieldToHex(n.secret), amount: n.amount, path: await tree.path(n.index) }))),
});
const receipt = await g.buildReceiptWitness({ secretHex: g.fieldToHex(notes[2].secret), amount: notes[2].amount, asset: ASSET, path: await tree.path(notes[2].index), reveal: false, minAmount: 4n * 10n ** 18n, context: 888n });
// Gloam's builder fills 4 note slots; Cloak's funds circuit takes one note (circuits/funds): slot 0, unwrapped
const ci = funds.circomInput;
funds.circomInput = { root: ci.root, asset: ci.asset, threshold: ci.threshold, context: ci.context, nullifier: ci.nullifier[0], secret: ci.secret[0], amount: ci.amount[0], pathElements: ci.pathElements[0], pathIndices: ci.pathIndices[0] };
funds.publicSignals = funds.publicSignals.slice(0, 5);
for (const [c, w, src] of [["funds", funds, "funds"], ["receipt", receipt, "receipt"]]) {
  writeFileSync(join(out, `${c}-input.json`), JSON.stringify(w.circomInput, null, 1));
  await snarkjs.wtns.calculate(w.circomInput, join(build, `${src}_js/${src}.wasm`), join(out, `${c}.wtns`));
  writeFileSync(join(out, `${c}-public.json`), JSON.stringify(w.publicSignals));
  console.log(c, "witness written, public", w.publicSignals.length);
}
process.exit(0);
