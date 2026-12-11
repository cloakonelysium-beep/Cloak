pragma circom 2.1.6;

/**
 * Cloak's post-quantum holder proof: "I hold at least `threshold` of `asset` in one note".
 *
 * Gloam's proof of funds (circuits/solvency, MIT) for one note, written without component arrays so the hash-based
 * prover's layout groups each Merkle hasher into one template, as it does for Gloam's receipt circuit. That keeps the
 * proof checkable on chain within Elysium's gas limit (Gloam's 4-note circuit is past the post-quantum verifier's 2^14
 * rows; a 2-note one fits but its layout can't be grouped). Each step below is the same as Gloam's for a used slot.
 *
 * Public inputs, in order: [root, asset, threshold, context, nullifier]
 * Private: secret, amount, pathElements[levels], pathIndices[levels]
 *
 * Note scheme is the pool's (transfer.circom):
 *   commitment = Poseidon(secret, amount, asset)
 *   nullifier  = Poseidon(secret, commitment)
 *
 * Verifier-side (NOT in this circuit): pool.spent(nullifier) must be false and `root` a known pool root.
 */

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom"; // IsZero, GreaterEqThan (+ Num2Bits)
include "../common/merkle_poseidon.circom";      // DualMux, HashLeftRight

function MAX_AMOUNT_BITS() { return 128; }

/** The root a leaf hashes up to along a path (Gloam's MerkleRootOf). */
template MerkleRootOf(levels) {
    signal input leaf;
    signal input pathElements[levels];
    signal input pathIndices[levels];
    signal output root;

    component selectors[levels];
    component hashers[levels];
    signal hashes[levels + 1];
    hashes[0] <== leaf;
    for (var i = 0; i < levels; i++) {
        selectors[i] = DualMux(); // also forces pathIndices[i] boolean
        selectors[i].in[0] <== hashes[i];
        selectors[i].in[1] <== pathElements[i];
        selectors[i].s <== pathIndices[i];
        hashers[i] = HashLeftRight();
        hashers[i].left <== selectors[i].out[0];
        hashers[i].right <== selectors[i].out[1];
        hashes[i + 1] <== hashers[i].hash;
    }
    root <== hashes[levels];
}

template Funds(levels) {
    // ── public ──
    signal input root;
    signal input asset;
    signal input threshold;
    signal input context;
    signal input nullifier;

    // ── private ──
    signal input secret;
    signal input amount;
    signal input pathElements[levels];
    signal input pathIndices[levels];

    // 1) Amount in range.
    component amtBits = Num2Bits(MAX_AMOUNT_BITS());
    amtBits.in <== amount;

    // 2) Open the note under the PUBLIC asset.
    component commitH = Poseidon(3);
    commitH.inputs[0] <== secret;
    commitH.inputs[1] <== amount;
    commitH.inputs[2] <== asset;

    // 3) Membership under the public root.
    component tree = MerkleRootOf(levels);
    tree.leaf <== commitH.out;
    for (var j = 0; j < levels; j++) {
        tree.pathElements[j] <== pathElements[j];
        tree.pathIndices[j] <== pathIndices[j];
    }
    tree.root === root;

    // 4) A non-zero secret (a zero secret is a guessable note).
    component secretZero = IsZero();
    secretZero.in <== secret;
    secretZero.out === 0;

    // 5) The note's real spend nullifier, so the verifier can check it's unspent.
    component nullH = Poseidon(2);
    nullH.inputs[0] <== secret;
    nullH.inputs[1] <== commitH.out;
    nullifier === nullH.out;

    // 6) amount >= threshold, both in range.
    component thrBits = Num2Bits(MAX_AMOUNT_BITS());
    thrBits.in <== threshold;
    component enough = GreaterEqThan(MAX_AMOUNT_BITS() + 2);
    enough.in[0] <== amount;
    enough.in[1] <== threshold;
    enough.out === 1;

    // 7) Bind the verifier context (label, expiry, chain, pool) into the proof.
    signal contextSquare;
    contextSquare <== context * context;
}

component main {public [root, asset, threshold, context, nullifier]} = Funds(20);
