# Cloak's copy of Gloam's post-quantum prover

`vendor/gloam/packages/pq-prover` at Gloam 5e82e3c (MIT), copied whole, with two circuit kinds added for Cloak's own
proofs (docs/POSTQUANTUM-MIGRATION.md section 4, Bob Dec 11: Cloak extends the prover). Gloam's three circuits are
untouched: their blobs rebuild byte for byte here.

| Kind | Id | Circuit | Public inputs | Parameters | Security |
|---|---|---|---|---|---|
| funds | 4 | `circuits/funds/funds.circom`: "I hold at least `threshold` of `asset` in one note" (Gloam's proof of funds for one note) | root, asset, threshold, context, nullifier | the unshield's | 100.62 bits |
| receipt | 5 | `circuits/receipt/receipt.circom` (Gloam's receipt, unchanged) | root, commitment, asset, minAmount, reveal, shownAmount, context | the unshield's | 100.62 bits |

Why one note for the holder proof: Gloam's on-chain verifier (`PQVerifier`, used unchanged) takes at most 2^14 rows,
and its layout only groups Merkle hashers that aren't inside a component array. Gloam's 4-note proof of funds has 22,244
constraints; a 2-note one fits the rows, but its hashers sit in an array, so it costs 33.6M gas, over Elysium's 32M.
The one-note circuit is laid out like Gloam's unshield (one 238-row template, 21 times) and verifies in about 10M gas.
A holder whose $CLOAK is spread over several notes proves with the largest one (a deposit holds up to 10M $CLOAK).

Checks, before any deploy:

```bash
CIRCOMLIB_DIR=<folder holding circomlib 2.0.5> pq-prover-cloak/scripts/check-cloak-circuits.sh --recompile
```
```bash
cargo run --release --bin pq-security
```

The on-chain verifiers are `contracts-gloam/src/pq/PQFundsVerifier.sol` and `PQReceiptVerifier.sol`, tested with real
proofs in `contracts-gloam/test/PQCloakVerifiers.t.sol`. Fixtures: `scripts/make-inputs.mjs`, then `pq-cli fixtures`.
