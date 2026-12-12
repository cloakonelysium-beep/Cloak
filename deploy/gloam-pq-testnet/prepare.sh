#!/usr/bin/env bash
# Builds the working copy that Cloak's copy of Gloam's post-quantum stack is deployed from (POSTQUANTUM-MIGRATION.md
# 12c). vendor/gloam is never edited: its contracts/ folder is copied whole to .pq-build/contracts (gitignored), so
# every source keeps the path it has in Gloam's repo and the compiled code is Gloam's byte for byte (the compiler's
# metadata hashes the source paths). The only additions to the copy: the elysium-testnet entry in
# deployments/pq-plan.json (plan-elysium-testnet.json here), the circuit check's output, and a run contract for the
# vault deploy naming that entry.
#   deploy/gloam-pq-testnet/prepare.sh <path to check-circuits output that ends ALL OK>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SRC="$ROOT/vendor/gloam/contracts"
OUT="$ROOT/.pq-build/contracts"
CHECK="${1:?the check-circuits.sh --recompile output}"
grep -q "^ALL OK" "$CHECK" || { echo "the circuit check didn't end ALL OK"; exit 1; }
mkdir -p "$OUT"
rm -rf "$OUT" && mkdir -p "$OUT"
(cd "$SRC" && tar --exclude=./out --exclude=./cache --exclude=./broadcast --exclude=./node_modules -cf - .) | (cd "$OUT" && tar -xf -)
cp "$CHECK" "$OUT/pq-circuits-check.txt"
node -e '
const fs = require("fs");
const [plan, entry] = process.argv.slice(1);
const p = JSON.parse(fs.readFileSync(plan, "utf8"));
const e = JSON.parse(fs.readFileSync(entry, "utf8"));
p.treasury = e.treasury;
p.networks["elysium-testnet"] = e.network;
fs.writeFileSync(plan, JSON.stringify(p, null, 1));
' "$OUT/deployments/pq-plan.json" "$HERE/plan-elysium-testnet.json"
cat > "$OUT/script/DeployPQVaultElysiumTestnet.s.sol" <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PQVaultDeploy} from "./PQVaultDeploy.sol";

/// Cloak's copy on Elysium testnet: Gloam's PQVaultDeploy run unchanged with the elysium-testnet plan entry.
contract DeployPQVaultElysiumTestnet is PQVaultDeploy {
    function run() external {
        _run("elysium-testnet");
    }
}
SOL
# Gloam's DeployPQVerifiers accepts only the chains of its own networks (a fixed list of plan keys), so this run
# contract does the same steps for the elysium-testnet key: the same PQDataStore, data contracts and verifiers from
# the same circuit data, the same gate on pq-core's proofs and the same circuit check. Only the chain check differs.
cat > "$OUT/script/DeployPQVerifiersElysiumTestnet.s.sol" <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Script.sol";
import {PQVaultDeploy} from "./PQVaultDeploy.sol";
import {PQDataStore} from "../src/verifiers/pq/PQDataStore.sol";
import {PQShieldVerifier} from "../src/verifiers/pq/PQShieldVerifier.sol";
import {PQTransferVerifier} from "../src/verifiers/pq/PQTransferVerifier.sol";
import {PQUnshieldVerifier} from "../src/verifiers/pq/PQUnshieldVerifier.sol";

/// Gloam's DeployPQVerifiers.run, step for step, for the elysium-testnet plan entry (Cloak's copy).
contract DeployPQVerifiersElysiumTestnet is PQVaultDeploy {
    uint256 internal constant CHUNK = 24_544;

    function run() external {
        require(_plan("elysium-testnet").chainId == block.chainid, "not Elysium testnet");
        require(vm.exists(_circuitCheckPath()), "no circuit check: run check-circuits.sh --recompile first");

        _startDeployerBroadcast();
        PQDataStore store = new PQDataStore();
        Verifiers memory v;
        v.shield = address(new PQShieldVerifier(_write(store, "shield")));
        v.unshield = address(new PQUnshieldVerifier(_write(store, "unshield")));
        v.transfer = address(new PQTransferVerifier(_write(store, "transfer")));
        vm.stopBroadcast();

        v.maxProofBytes = 2 * _largestGateProof();
        _gate(v);
        _requireCircuitCheck(v);

        console2.log("chainId", block.chainid);
        console2.log("PQDataStore", address(store));
        console2.log(string.concat("export PQ_SHIELD_VERIFIER=", vm.toString(v.shield)));
        console2.log(string.concat("export PQ_UNSHIELD_VERIFIER=", vm.toString(v.unshield)));
        console2.log(string.concat("export PQ_TRANSFER_VERIFIER=", vm.toString(v.transfer)));
    }

    function _write(PQDataStore store, string memory circuit) internal returns (address[] memory chunks) {
        bytes memory blob = vm.readFileBinary(string.concat("test/fixtures/pq/", circuit, ".pqc"));
        chunks = new address[]((blob.length + CHUNK - 1) / CHUNK);
        for (uint256 i = 0; i < chunks.length; i++) {
            uint256 start = i * CHUNK;
            uint256 len = blob.length - start;
            if (len > CHUNK) len = CHUNK;
            bytes memory part = new bytes(len);
            for (uint256 j = 0; j < len; j++) {
                part[j] = blob[start + j];
            }
            chunks[i] = store.write(part);
        }
    }
}
SOL
echo "ready: $OUT"
