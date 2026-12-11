#!/usr/bin/env bash
# Pre-deploy check for Cloak's two post-quantum circuits (holder funds, receipt), as Gloam's check-circuits.sh is for
# its three. Exits non-zero unless, for funds and receipt:
#   1. (with --recompile) circom 2.1.9 with circomlib 2.0.5 rebuilds circuits/<c>/<c>.circom to the same .r1cs bytes
#      as circuits/<c>.r1cs
#   2. `pq-cli check` finds artifacts/<c>.pqc encodes that .r1cs entry for entry
#   3. contracts-gloam/src/pq/PQ<C>Verifier.sol pins the blob's Keccak (CIRCUIT_DIGEST) and the .r1cs Keccak (R1CS_DIGEST)
# usage: pq-prover-cloak/scripts/check-cloak-circuits.sh [--recompile]   (CIRCOMLIB_DIR=<dir holding circomlib>)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PKG="$(cd "$HERE/.." && pwd)"
SOL="$PKG/../contracts-gloam/src/pq"
RECOMPILE=0
[ "${1:-}" = "--recompile" ] && RECOMPILE=1
(cd "$PKG" && cargo build --release --bin pq-cli >/dev/null 2>&1) || { echo "pq-cli build failed"; exit 1; }
CLI="$PKG/target/release/pq-cli"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
if [ "$RECOMPILE" = 1 ]; then
  command -v circom >/dev/null || { echo "circom not on PATH"; exit 1; }
  circom --version | grep -q "2.1.9" || { echo "need circom 2.1.9, have: $(circom --version)"; exit 1; }
  LIB="${CIRCOMLIB_DIR:?set CIRCOMLIB_DIR to the folder holding circomlib 2.0.5}"
  grep -q '"version": "2.0.5"' "$LIB/circomlib/package.json" || { echo "need circomlib 2.0.5 in $LIB"; exit 1; }
fi
fail=0
for c in funds receipt; do
  case $c in funds) sol="$SOL/PQFundsVerifier.sol" ;; receipt) sol="$SOL/PQReceiptVerifier.sol" ;; esac
  if [ "$RECOMPILE" = 1 ]; then
    (cd "$PKG/circuits" && circom "$c/$c.circom" --r1cs -o "$TMP" -l "$LIB" >/dev/null)
    if cmp -s "$TMP/$c.r1cs" "$PKG/circuits/$c.r1cs"; then echo "$c: circom rebuild matches circuits/$c.r1cs"; else echo "$c: MISMATCH, circom rebuild differs"; fail=1; fi
  fi
  out="$("$CLI" check "$c" "$PKG/artifacts/$c.pqc" "$PKG/circuits/$c.r1cs")" || { echo "$out"; fail=1; continue; }
  echo "$out"
  blob="$(echo "$out" | sed -n 's/.*blob \(0x[0-9a-f]*\) encodes.*/\1/p')"
  r1cs="$(echo "$out" | sed -n 's/.*the \.r1cs \(0x[0-9a-f]*\) exactly.*/\1/p')"
  grep -qi "CIRCUIT_DIGEST = $blob;" "$sol" || { echo "$c: $sol does not pin CIRCUIT_DIGEST $blob"; fail=1; }
  grep -qi "R1CS_DIGEST = $r1cs;" "$sol" || { echo "$c: $sol does not pin R1CS_DIGEST $r1cs"; fail=1; }
done
[ "$fail" = 0 ] && echo "ALL OK: Cloak's circuit data equals circom's R1CS and the verifiers pin it" || exit 1
