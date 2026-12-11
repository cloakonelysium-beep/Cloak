// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IVerifier} from "gloam/interfaces/IVerifier.sol";
import {PQDataStore} from "gloam/verifiers/pq/PQDataStore.sol";
import {PQInputCheck} from "gloam/pq/PQInputCheck.sol";
import {PQFundsVerifier} from "../src/pq/PQFundsVerifier.sol";
import {PQReceiptVerifier} from "../src/pq/PQReceiptVerifier.sol";

/// Cloak's two post-quantum verifiers (holder funds and receipts) on Gloam's unchanged PQVerifier: each takes a real
/// proof from pq-prover-cloak, and refuses it with a byte flipped, an input changed, or a stand-in; the gate Gloam's
/// own deploy runs on its verifiers. Gas measured through Gloam's PQInputCheck, as the funds gate will call it.
contract PQCloakVerifiersTest is Test {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 constant CHUNK = 24_544;
    PQDataStore store;

    function setUp() public {
        store = new PQDataStore();
    }

    function _chunks(string memory c) internal returns (address[] memory out) {
        bytes memory blob = vm.readFileBinary(string.concat("test/fixtures/pq/", c, ".pqc"));
        out = new address[]((blob.length + CHUNK - 1) / CHUNK);
        for (uint256 i = 0; i < out.length; i++) {
            uint256 start = i * CHUNK;
            uint256 len = blob.length - start > CHUNK ? CHUNK : blob.length - start;
            bytes memory part = new bytes(len);
            for (uint256 j = 0; j < len; j++) part[j] = blob[start + j];
            out[i] = store.write(part);
        }
    }

    function _pub(string memory c) internal view returns (uint256[] memory xs) {
        bytes memory p = vm.readFileBinary(string.concat("test/fixtures/pq/", c, ".pub"));
        xs = new uint256[](p.length / 32);
        for (uint256 i = 0; i < xs.length; i++) {
            uint256 w;
            assembly {
                w := mload(add(add(p, 32), shl(5, i)))
            }
            xs[i] = w;
        }
    }

    function _answers(IVerifier v, bytes memory proof, uint256[] memory xs) internal view returns (bool) {
        (bool ok, bytes memory ret) = address(v).staticcall(abi.encodeCall(IVerifier.verify, (proof, xs)));
        return ok && ret.length >= 32 && abi.decode(ret, (bool));
    }

    function _gate(IVerifier v, string memory c, uint256 nPub) internal {
        bytes memory proof = vm.readFileBinary(string.concat("test/fixtures/pq/", c, ".proof"));
        bytes memory proof2 = vm.readFileBinary(string.concat("test/fixtures/pq/", c, ".proof2"));
        uint256[] memory xs = _pub(c);
        assertEq(xs.length, nPub, "input count");
        uint256 g = gasleft();
        (, bytes memory why) = address(v).staticcall(abi.encodeCall(IVerifier.verify, (proof, xs)));
        if (why.length >= 64) {
            (bool okv, uint256 code) = abi.decode(why, (bool, uint256));
            if (!okv) console2.log("refused, reason code", code);
        }
        assertTrue(v.verify(proof, xs), "takes the real proof");
        console2.log(string.concat(c, " verify gas, proof bytes"), g - gasleft(), proof.length);
        assertTrue(v.verify(proof2, xs), "takes a second proof of the same statement");

        bytes memory flipped = bytes.concat(proof);
        flipped[flipped.length / 2] = bytes1(uint8(flipped[flipped.length / 2]) ^ 0x01);
        assertFalse(_answers(v, flipped, xs), "refuses a byte flipped");
        for (uint256 i = 0; i < xs.length; i++) {
            uint256[] memory moved = new uint256[](xs.length);
            for (uint256 k = 0; k < xs.length; k++) moved[k] = xs[k];
            moved[i] = (moved[i] + 1) % R;
            assertFalse(_answers(v, proof, moved), "refuses another input");
        }
        bytes memory standIn = new bytes(proof.length);
        bytes32 head = keccak256(abi.encode(keccak256("gloam.pq.standin.v1"), bytes32(bytes(c)), xs));
        for (uint256 i = 0; i < 32; i++) standIn[i] = head[i];
        assertFalse(_answers(v, standIn, xs), "refuses a stand-in");
    }

    function test_funds_verifier() public {
        PQFundsVerifier v = new PQFundsVerifier(_chunks("funds"));
        _gate(IVerifier(address(v)), "funds", 5);
        // the input check Gloam puts in front of its verifiers: 5 inputs, each below r, a proof size cap
        PQInputCheck c = new PQInputCheck(IVerifier(address(v)), 5, 2 * 160_000, "funds");
        uint256 g = gasleft();
        assertTrue(c.verify(vm.readFileBinary("test/fixtures/pq/funds.proof"), _pub("funds")));
        console2.log("funds through PQInputCheck, gas", g - gasleft());
    }

    function test_receipt_verifier() public {
        PQReceiptVerifier v = new PQReceiptVerifier(_chunks("receipt"));
        _gate(IVerifier(address(v)), "receipt", 7);
    }

    function test_refuses_another_blob() public {
        address[] memory wrong = _chunks("receipt");
        vm.expectRevert();
        new PQFundsVerifier(wrong);
    }
}
