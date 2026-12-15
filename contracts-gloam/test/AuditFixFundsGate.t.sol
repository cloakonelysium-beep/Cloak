// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakFundsGateTest} from "./CloakFundsGate.t.sol";
import {CloakFundsGate} from "../src/CloakFundsGate.sol";

contract Wallet1271 {
    bytes32 public ok;
    function allow(bytes32 d) external { ok = d; }
    function isValidSignature(bytes32 d, bytes calldata) external view returns (bytes4) {
        return d == ok ? bytes4(0x1626ba7e) : bytes4(0);
    }
}

/// Audit fix (Phage H-07, class A "assumed ownership"): only the wallet itself (or its signature) can enter it, so a
/// stranger can no longer enter a victim with their own notes and then spend them to lock the victim out.
contract AuditFixFundsGate is CloakFundsGateTest {
    uint256 constant PK1 = 0xB0B;

    function _signEnter(uint256 pk, address vault, address wallet, uint256[8] memory p) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, gate.enterDigest(id, vault, wallet, p));
        return abi.encodePacked(r, s, v);
    }

    /// The attack from the report, flipped: the squatter's enter now reverts, the victim enters normally.
    function test_H07_strangerCantEnterAVictim() public {
        address victim = vm.addr(PK1);
        uint256[8] memory p = _pub(address(gv), victim, 91, 0);
        vm.expectRevert(CloakFundsGate.NotWallet.selector);
        gate.enter(id, address(gv), victim, a, b, c, p); // sent by this test contract, not the victim
        p = _pub(address(gv), victim, 11, 12);
        vm.prank(victim);
        gate.enter(id, address(gv), victim, a, b, c, p);
        assertTrue(gate.isEligible(id, victim));
    }

    function test_H07_relayerWithTheWalletsSignature() public {
        address victim = vm.addr(PK1);
        uint256[8] memory p = _pub(address(gv), victim, 11, 0);
        bytes memory sig = _signEnter(PK1, address(gv), victim, p);
        gate.enterFor(id, address(gv), victim, a, b, c, p, sig);
        assertTrue(gate.isEligible(id, victim));
    }

    function test_H07_enterForRefusesWrongOrReusedSignature() public {
        address victim = vm.addr(PK1);
        uint256[8] memory p = _pub(address(gv), victim, 11, 0);
        bytes memory wrong = _signEnter(0xBAD, address(gv), victim, p);
        vm.expectRevert(CloakFundsGate.NotWallet.selector);
        gate.enterFor(id, address(gv), victim, a, b, c, p, wrong);
        vm.expectRevert(CloakFundsGate.NotWallet.selector);
        gate.enterFor(id, address(gv), victim, a, b, c, p, hex"00");
        // a signature binds the notes: it can't be replayed with the squatter's notes
        bytes memory sig = _signEnter(PK1, address(gv), victim, p);
        uint256[8] memory other = _pub(address(gv), victim, 91, 0);
        vm.expectRevert(CloakFundsGate.NotWallet.selector);
        gate.enterFor(id, address(gv), victim, a, b, c, other, sig);
    }

    function test_H07_contractWalletSignsWith1271() public {
        Wallet1271 w = new Wallet1271();
        uint256[8] memory p = _pub(address(gv), address(w), 11, 0);
        vm.expectRevert(CloakFundsGate.NotWallet.selector);
        gate.enterFor(id, address(gv), address(w), a, b, c, p, "");
        w.allow(gate.enterDigest(id, address(gv), address(w), p));
        gate.enterFor(id, address(gv), address(w), a, b, c, p, "");
        assertTrue(gate.isEligible(id, address(w)));
    }
}
