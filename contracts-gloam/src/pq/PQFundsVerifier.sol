// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PQVerifier} from "gloam/verifiers/pq/PQVerifier.sol";

/**
 * @title PQFundsVerifier
 * @notice Post-quantum verifier for Cloak's holder proof, "I hold at least `threshold` of `asset` in one note":
 *         pq-prover-cloak/circuits/funds (Gloam's proof of funds for one note), proved with Cloak's copy of Gloam's
 *         hash-based prover. Public inputs, in order: [root, asset, threshold, context, nullifier].
 * @dev Gloam's PQVerifier, unchanged, with the unshield circuit's parameters (the same size class and layout).
 *      `chunks` hold test/fixtures/pq/funds.pqc in 24,544-byte pieces; the constructor refuses any blob whose Keccak is
 *      not CIRCUIT_DIGEST or whose header doesn't name R1CS_DIGEST. 100.62 bits (pq-security), as Gloam's unshield.
 */
contract PQFundsVerifier is PQVerifier {
    bytes32 public constant CIRCUIT_DIGEST = 0xa590533d8f575128437c0889615dba76b2e64702c9b9b82a09daabba16175107;
    /// Keccak of circom's .r1cs file for this circuit (blob header word 16)
    bytes32 public constant R1CS_DIGEST = 0xc5cd995517b66b02ced193040dcfd13be7b7c6782531a41a9d3eb03588abce54;
    /// generator of the order-2^14 subgroup of the BN254 scalar field
    uint256 public constant OMEGA = 0x2d965651cdd9e4811f4e51b80ddca8a8b4a93ee17420aae6adaa01c2617c6e85;

    constructor(address[] memory chunks)
        PQVerifier(
            CircuitParams({
                id: 4,
                mu: 13,
                nu: 13,
                logM: 5,
                logK: 8,
                t: 85,
                logN: 14,
                grind: 20,
                nPub: 5,
                nWires: 5772,
                nValues: 1485,
                l: 8,
                nResCols: 460,
                nTemplates: 2,
                nSlots: 24,
                nResRows: 455,
                nTemplateRows: 366,
                r1csDigest: R1CS_DIGEST
            }),
            CIRCUIT_DIGEST,
            OMEGA,
            chunks
        )
    {}
}
