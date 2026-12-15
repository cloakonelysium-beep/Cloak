// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakSpotBookTest} from "./CloakSpotBook.t.sol";

/// Audit sweep (class A, "assumed ownership", as H-07): a winner could name another winner's wallet first and lock it
/// out of its own spot, because setWallets trusts the naming bid. The named wallet can now take itself off.
contract AuditFixSpotBook is CloakSpotBookTest {
    function test_namedWalletCanLeaveAndBeNamedByItsOwner() public {
        _open();
        B[] memory bs = _auction();
        address victim = bs[1].who; // b won 1 spot
        // a names b's wallet as one of its two
        vm.prank(bs[0].who);
        book.setWallets(address(drop), bs[0].id, _two(victim, address(0xA1)));
        vm.prank(bs[1].who);
        vm.expectRevert(bytes("wallet already has a spot"));
        book.setWallets(address(drop), bs[1].id, _one(victim));
        // b takes itself off a's list, then names itself
        vm.prank(victim);
        book.leave(address(drop));
        vm.prank(bs[1].who);
        book.setWallets(address(drop), bs[1].id, _one(victim));
        assertEq(book.spotOf(address(drop), victim), bs[1].id + 1);
        assertEq(book.spotOf(address(drop), address(0xA1)), bs[0].id + 1, "a keeps its other wallet");
    }

    function test_leaveNeedsASpotAndTime() public {
        _open();
        B[] memory bs = _auction();
        vm.prank(address(0xBEEF));
        vm.expectRevert(bytes("no spot"));
        book.leave(address(drop));
        vm.prank(bs[0].who);
        book.setWallets(address(drop), bs[0].id, _two(address(0xA1), address(0xA2)));
        vm.warp(book.sale(address(drop)).deadline);
        vm.prank(address(0xA1));
        vm.expectRevert(bytes("deadline passed"));
        book.leave(address(drop));
    }
}
