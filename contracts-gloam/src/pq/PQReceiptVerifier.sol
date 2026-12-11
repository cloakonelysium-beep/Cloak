// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PQVerifier} from "gloam/verifiers/pq/PQVerifier.sol";

/**
 * @title PQReceiptVerifier
 * @notice Post-quantum verifier for Cloak's payment receipt: Gloam's receipt circuit (a tree of 20), proved with Cloak's
 *         copy of Gloam's hash-based prover (pq-prover-cloak). Public inputs, in order:
 *         [root, commitment, asset, minAmount, reveal, shownAmount, context].
 * @dev Gloam's PQVerifier, unchanged, with the unshield circuit's parameters (the same size class). `chunks` hold
 *      test/fixtures/pq/receipt.pqc in 24,544-byte pieces. 100.62 bits (pq-security), as Gloam's unshield.
 */
contract PQReceiptVerifier is PQVerifier {
    bytes32 public constant CIRCUIT_DIGEST = 0xe892247b9993497b040c73b4a526bdb9fbf8994e1dc7ce1f059b8687b5714376;
    /// Keccak of circom's .r1cs file for this circuit (blob header word 16)
    bytes32 public constant R1CS_DIGEST = 0x5a11dce8ed0f0009a68c006ad81a365f7ccc242816c1690ed6ddc800821e7556;
    /// generator of the order-2^14 subgroup of the BN254 scalar field
    uint256 public constant OMEGA = 0x2d965651cdd9e4811f4e51b80ddca8a8b4a93ee17420aae6adaa01c2617c6e85;

    constructor(address[] memory chunks)
        PQVerifier(
            CircuitParams({
                id: 5,
                mu: 13,
                nu: 13,
                logM: 5,
                logK: 8,
                t: 85,
                logN: 14,
                grind: 20,
                nPub: 7,
                nWires: 5533,
                nValues: 1483,
                l: 8,
                nResCols: 378,
                nTemplates: 2,
                nSlots: 23,
                nResRows: 351,
                nTemplateRows: 368,
                r1csDigest: R1CS_DIGEST
            }),
            CIRCUIT_DIGEST,
            OMEGA,
            chunks
        )
    {}
}
