// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CloakFundsGate} from "../src/CloakFundsGate.sol";
import {CloakReceiptCheck} from "../src/CloakReceiptCheck.sol";

contract MockVault {
    mapping(bytes32 => bool) public isKnownRoot;
    mapping(bytes32 => bool) public isSpent;
    mapping(bytes32 => bool) public commitmentSeen;

    function root(bytes32 r) external {
        isKnownRoot[r] = true;
    }

    function spend(bytes32 n) external {
        isSpent[n] = true;
    }

    function see(bytes32 c) external {
        commitmentSeen[c] = true;
    }
}

contract MockFundsVerifier {
    bool public answer = true;

    function set(bool a) external {
        answer = a;
    }

    function verify(bytes calldata, uint256[] calldata pub) external view returns (bool) {
        return answer && pub.length == 5;
    }
}

contract MockReceiptVerifier {
    bool public answer = true;

    function set(bool a) external {
        answer = a;
    }

    function verify(bytes calldata, uint256[] calldata pub) external view returns (bool) {
        return answer && pub.length == 7;
    }
}

contract CloakFundsGateTest is Test {
    CloakFundsGate gate;
    MockVault gv;
    MockVault lv;
    MockFundsVerifier fv;
    address constant HYPE = address(0);
    address w1 = address(0xA1);
    address w2 = address(0xA2);
    uint256 constant PK1 = 0xB0B1;
    uint256 constant PK2 = 0xB0B2;
    address k1;
    address k2;
    uint256 id;
    uint64 closes;
    bytes32 constant ROOT = bytes32(uint256(0x1234));

    bytes proof = hex"c0ffee";

    function setUp() public {
        vm.warp(1_900_000_000);
        gv = new MockVault();
        lv = new MockVault();
        fv = new MockFundsVerifier();
        gate = new CloakFundsGate(address(fv), address(gv), address(lv));
        closes = uint64(block.timestamp + 1 days);
        id = gate.createGate(HYPE, 10e18, closes);
        gv.root(ROOT);
        lv.root(ROOT);
        k1 = vm.addr(PK1);
        k2 = vm.addr(PK2);
    }

    /// a proof that note `n` holds at least `part`, made for (vault, wallet, key)
    function _pub(address vault, address wallet, address key, uint256 n, uint256 part) internal view returns (uint256[5] memory p) {
        p[0] = uint256(ROOT);
        p[1] = uint256(uint160(HYPE));
        p[2] = part;
        p[3] = gate.contextFor(id, vault, wallet, key);
        p[4] = n;
    }

    function _sig(uint256 pk, uint256 gateId, address vault, address wallet, uint256 n) internal view returns (bytes memory) {
        bytes32 d = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", gate.noteDigest(gateId, vault, wallet, bytes32(n))));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, d);
        return abi.encodePacked(r, s, v);
    }

    /// one note of `part` from w1's key k1 in Gloam's vault
    function _add(address wallet, uint256 n, uint256 part) internal {
        gate.enter(id, address(gv), wallet, k1, proof, _pub(address(gv), wallet, k1, n, part), _sig(PK1, id, address(gv), wallet, n));
    }

    function test_verifierString() public view {
        string memory s = gate.verifierString(id, address(0xABCD00000000000000000000000000000000eF12), address(0x00000000000000000000000000000000000000B0));
        assertEq(
            s,
            string.concat(
                "cloak.gate:", vm.toLowercase(vm.toString(address(gate))), ":0:0xabcd00000000000000000000000000000000ef12:0x00000000000000000000000000000000000000b0"
            )
        );
    }

    function test_enterAndConfirm() public {
        _add(w1, 11, 10e18);
        assertTrue(gate.isEligible(id, w1));
        assertFalse(gate.isEligible(id, w2));
        vm.expectRevert(CloakFundsGate.NotClosed.selector);
        gate.confirm(id, w1);
        vm.warp(closes + 1);
        gate.confirm(id, w1);
        assertTrue(gate.isConfirmed(id, w1));
        // once confirmed, spending is free
        gv.spend(bytes32(uint256(11)));
        assertTrue(gate.isEligible(id, w1));
        (,,,, uint32 entered, uint32 confirmed) = gate.gates(id);
        assertEq(entered, 1);
        assertEq(confirmed, 1);
        address[] memory ws = gate.wallets(id, 0, 10);
        assertEq(ws.length, 1);
        assertEq(ws[0], w1);
    }

    function test_severalNotesAddUp() public {
        _add(w1, 11, 4e18);
        assertFalse(gate.isEligible(id, w1));
        assertEq(gate.wallets(id, 0, 10).length, 0);
        _add(w1, 12, 3e18);
        _add(w1, 13, 2e18);
        assertFalse(gate.isEligible(id, w1));
        _add(w1, 14, 1e18);
        assertTrue(gate.isEligible(id, w1));
        (address vault, address key, bool complete,, uint256 proven, bytes32[] memory ns) = gate.entryOf(id, w1);
        assertEq(vault, address(gv));
        assertEq(key, k1);
        assertTrue(complete);
        assertEq(proven, 10e18);
        assertEq(ns.length, 4);
        assertEq(ns[3], bytes32(uint256(14)));
        // spending any one of them drops the wallet out
        gv.spend(bytes32(uint256(13)));
        assertFalse(gate.isEligible(id, w1));
        vm.warp(closes + 1);
        vm.expectRevert(CloakFundsGate.NotesSpent.selector);
        gate.confirm(id, w1);
    }

    function test_atMostFourNotes() public {
        _add(w1, 11, 1e18);
        _add(w1, 12, 1e18);
        _add(w1, 13, 1e18);
        _add(w1, 14, 1e18);
        uint256[5] memory p = _pub(address(gv), w1, k1, 15, 6e18);
        bytes memory sg = _sig(PK1, id, address(gv), w1, 15);
        vm.expectRevert(CloakFundsGate.TooManyNotes.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        // an unfinished entry never counts, even after the close
        vm.warp(closes + 1);
        assertFalse(gate.isEligible(id, w1));
        vm.expectRevert(CloakFundsGate.NotIn.selector);
        gate.confirm(id, w1);
    }

    function test_nobodyElseCanAddToAnEntry() public {
        _add(w1, 11, 5e18);
        // a stranger with their own key: the entry's key is k1
        uint256[5] memory p = _pub(address(gv), w1, k2, 21, 5e18);
        bytes memory sg = _sig(PK2, id, address(gv), w1, 21);
        vm.expectRevert(CloakFundsGate.WrongKey.selector);
        gate.enter(id, address(gv), w1, k2, proof, p, sg);
        // a stranger naming k1 without k1's signature
        p = _pub(address(gv), w1, k1, 21, 5e18);
        vm.expectRevert(CloakFundsGate.BadSignature.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        // a signature for another note, gate or vault doesn't carry over
        bytes memory other = _sig(PK1, id, address(gv), w1, 22);
        vm.expectRevert(CloakFundsGate.BadSignature.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, other);
        other = _sig(PK1, id + 1, address(gv), w1, 21);
        vm.expectRevert(CloakFundsGate.BadSignature.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, other);
        // the entry's notes all come from one vault
        uint256[5] memory q = _pub(address(lv), w1, k1, 21, 5e18);
        bytes memory sl = _sig(PK1, id, address(lv), w1, 21);
        vm.expectRevert(CloakFundsGate.WrongKey.selector);
        gate.enter(id, address(lv), w1, k1, proof, q, sl);
        // a bad signature shape
        vm.expectRevert(CloakFundsGate.BadSignature.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, hex"00");
    }

    function test_highSRefused() public {
        uint256[5] memory p = _pub(address(gv), w1, k1, 11, 10e18);
        bytes memory sg = _sig(PK1, id, address(gv), w1, 11);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sg, 32))
            s := mload(add(sg, 64))
            v := byte(0, mload(add(sg, 96)))
        }
        uint256 n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;
        bytes memory flipped = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.expectRevert(CloakFundsGate.BadSignature.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, flipped);
    }

    function test_launchVaultProofsCount() public {
        gate.enter(id, address(lv), w1, k1, proof, _pub(address(lv), w1, k1, 11, 10e18), _sig(PK1, id, address(lv), w1, 11));
        assertTrue(gate.isEligible(id, w1));
    }

    function test_sameNotesCantQualifyTwoWallets() public {
        _add(w1, 11, 10e18);
        uint256[5] memory q1 = _pub(address(gv), w2, k1, 11, 10e18);
        bytes memory sg = _sig(PK1, id, address(gv), w2, 11);
        vm.expectRevert(CloakFundsGate.NotesUsed.selector);
        gate.enter(id, address(gv), w2, k1, proof, q1, sg);
        // nor count twice in one entry
        _add(w2, 21, 5e18);
        q1 = _pub(address(gv), w2, k1, 21, 5e18);
        sg = _sig(PK1, id, address(gv), w2, 21);
        vm.expectRevert(CloakFundsGate.NotesUsed.selector);
        gate.enter(id, address(gv), w2, k1, proof, q1, sg);
    }

    function test_movingTheNotesDropsTheWallet() public {
        _add(w1, 11, 10e18);
        gv.spend(bytes32(uint256(12))); // another note of theirs: nothing changes
        assertTrue(gate.isEligible(id, w1));
        gv.spend(bytes32(uint256(11)));
        assertFalse(gate.isEligible(id, w1));
        vm.warp(closes + 1);
        vm.expectRevert(CloakFundsGate.NotesSpent.selector);
        gate.confirm(id, w1);
    }

    function test_proofForAnotherWalletOrKeyFails() public {
        uint256[5] memory q = _pub(address(gv), w1, k1, 11, 10e18);
        bytes memory sg = _sig(PK1, id, address(gv), w2, 11);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w2, k1, proof, q, sg);
        // made for k1, sent as k2's entry with k2's signature
        sg = _sig(PK2, id, address(gv), w1, 11);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, k2, proof, q, sg);
    }

    function test_proofForAnotherVaultFails() public {
        uint256[5] memory q3 = _pub(address(gv), w1, k1, 11, 10e18);
        bytes memory sg = _sig(PK1, id, address(lv), w1, 11);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(lv), w1, k1, proof, q3, sg);
        uint256[5] memory q4 = _pub(address(0xBAD), w1, k1, 11, 10e18);
        vm.expectRevert(CloakFundsGate.BadVault.selector);
        gate.enter(id, address(0xBAD), w1, k1, proof, q4, sg);
    }

    function test_proofForAnotherGateFails() public {
        uint256 id2 = gate.createGate(HYPE, 10e18, closes);
        uint256[5] memory p = _pub(address(gv), w1, k1, 11, 10e18);
        bytes memory sg = _sig(PK1, id2, address(gv), w1, 11);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id2, address(gv), w1, k1, proof, p, sg);
    }

    function test_checks() public {
        bytes memory sg = _sig(PK1, id, address(gv), w1, 11);
        uint256[5] memory p = _pub(address(gv), w1, k1, 11, 0);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        p = _pub(address(gv), w1, k1, 11, 10e18);
        p[1] = 1;
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        p = _pub(address(gv), w1, k1, 11, 10e18);
        p[0] = 0xdead;
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        p = _pub(address(gv), w1, k1, 11, 10e18);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), address(0), k1, proof, p, sg);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, address(0), proof, p, sg);
        gv.spend(bytes32(uint256(11)));
        vm.expectRevert(CloakFundsGate.NotesSpent.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        fv.set(false);
        uint256[5] memory q6 = _pub(address(gv), w1, k1, 13, 10e18);
        bytes memory s13 = _sig(PK1, id, address(gv), w1, 13);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, k1, proof, q6, s13);
        // a failed proof leaves its note unused and the entry empty, so another key could still start it
        fv.set(true);
        (address v0, address key0,,,,) = gate.entryOf(id, w1);
        assertEq(v0, address(0));
        assertEq(key0, address(0));
        _add(w1, 13, 10e18);
        uint256[5] memory q7 = _pub(address(gv), w1, k1, 14, 1e18);
        bytes memory s14 = _sig(PK1, id, address(gv), w1, 14);
        vm.expectRevert(CloakFundsGate.AlreadyIn.selector);
        gate.enter(id, address(gv), w1, k1, proof, q7, s14);
    }

    function test_closedGate() public {
        vm.warp(closes + 1);
        uint256[5] memory p = _pub(address(gv), w1, k1, 11, 10e18);
        bytes memory sg = _sig(PK1, id, address(gv), w1, 11);
        vm.expectRevert(CloakFundsGate.Closed.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
        vm.expectRevert(CloakFundsGate.NotIn.selector);
        gate.confirm(id, w1);
    }

    function test_zeroNullifierRefused() public {
        uint256[5] memory p = _pub(address(gv), w1, k1, 0, 10e18);
        bytes memory sg = _sig(PK1, id, address(gv), w1, 0);
        vm.expectRevert(CloakFundsGate.BadProof.selector);
        gate.enter(id, address(gv), w1, k1, proof, p, sg);
    }

    function test_badGates() public {
        vm.expectRevert(CloakFundsGate.BadGate.selector);
        gate.createGate(HYPE, 0, closes);
        vm.expectRevert(CloakFundsGate.BadGate.selector);
        gate.createGate(HYPE, 1, uint64(block.timestamp));
        uint256[5] memory p;
        vm.expectRevert(CloakFundsGate.BadGate.selector);
        gate.enter(9, address(gv), w1, k1, proof, p, "");
    }
}

contract CloakReceiptCheckTest is Test {
    CloakReceiptCheck rc;
    MockVault gv;
    MockVault lv;
    MockReceiptVerifier rv;
    address constant ASSET = address(0xA55E7);
    bytes32 constant ROOT = bytes32(uint256(0x1234));
    bytes32 constant NOTE = bytes32(uint256(0xC0));
    uint64 exp;
    bytes proof = hex"c0ffee";

    function setUp() public {
        vm.warp(1_900_000_000);
        gv = new MockVault();
        lv = new MockVault();
        rv = new MockReceiptVerifier();
        rc = new CloakReceiptCheck(address(rv), address(gv), address(lv));
        exp = uint64(block.timestamp + 1 days);
        gv.root(ROOT);
        gv.see(NOTE);
    }

    function _pub(bool reveal, uint256 amount, uint256 minAmount) internal view returns (uint256[7] memory p) {
        p[0] = uint256(ROOT);
        p[1] = uint256(NOTE);
        p[2] = uint256(uint160(ASSET));
        p[3] = minAmount;
        p[4] = reveal ? 1 : 0;
        p[5] = reveal ? amount : 0;
        p[6] = rc.contextFor(address(gv), exp, "shop #1");
    }

    function test_hiddenAmount() public view {
        (bool ok, uint256 amount, bytes32 commitment) = rc.check(address(gv), proof, _pub(false, 0, 50), ASSET, 50, exp, "shop #1");
        assertTrue(ok);
        assertEq(amount, 0);
        assertEq(commitment, NOTE);
        (ok,,) = rc.check(address(gv), proof, _pub(false, 0, 50), ASSET, 51, exp, "shop #1");
        assertFalse(ok);
    }

    function test_shownAmount() public view {
        (bool ok, uint256 amount,) = rc.check(address(gv), proof, _pub(true, 75, 75), ASSET, 60, exp, "shop #1");
        assertTrue(ok);
        assertEq(amount, 75);
    }

    function test_refusals() public {
        uint256[7] memory p = _pub(false, 0, 50);
        (bool ok,,) = rc.check(address(gv), proof, p, ASSET, 50, exp, "shop #2");
        assertFalse(ok, "another reader");
        (ok,,) = rc.check(address(lv), proof, p, ASSET, 50, exp, "shop #1");
        assertFalse(ok, "another vault");
        (ok,,) = rc.check(address(0xBAD), proof, p, ASSET, 50, exp, "shop #1");
        assertFalse(ok, "not a vault");
        (ok,,) = rc.check(address(gv), proof, p, address(0x1), 50, exp, "shop #1");
        assertFalse(ok, "another asset");
        p[1] = 0xC1;
        (ok,,) = rc.check(address(gv), proof, p, ASSET, 50, exp, "shop #1");
        assertFalse(ok, "a note the vault never had");
        p = _pub(false, 0, 50);
        rv.set(false);
        (ok,,) = rc.check(address(gv), proof, p, ASSET, 50, exp, "shop #1");
        assertFalse(ok, "a bad proof");
        rv.set(true);
        vm.warp(exp + 1);
        (ok,,) = rc.check(address(gv), proof, p, ASSET, 50, exp, "shop #1");
        assertFalse(ok, "expired");
    }
}
