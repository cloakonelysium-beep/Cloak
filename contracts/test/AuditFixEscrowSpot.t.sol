// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakEscrowDropTest} from "./CloakEscrowDrop.t.sol";

/// Audit fixes on escrow drops (Phage M-01 and the H-02 sweep, class B): the creator can't take NFTs before the tie
/// draw fixes which are unsold, and a winner can't route its NFTs to the drop or the collection for a refund.
contract AuditFixEscrow is CloakEscrowDropTest {
    function test_M01_noUnsoldBeforeTiesAreNumbered() public {
        _make(5);
        (uint256 a, bytes32 sa) = _bid(_bidder(1), 0.7 ether, 2, false);
        vm.warp(t0 + 1 days);
        _open(a, 0.7 ether, 2, sa);
        drop.settle();
        vm.prank(owner);
        vm.expectRevert(bytes("ties not numbered"));
        drop.mintUnsold(owner, 3);
        vm.roll(block.number + 2);
        drop.numberTies(1000);
        vm.prank(owner);
        drop.mintUnsold(owner, 3);
    }

    function test_H02sweep_claimToTheDropOrCollectionRefused() public {
        _make(5);
        (uint256 a, bytes32 sa) = _bid(_bidder(1), 0.7 ether, 2, false);
        vm.warp(t0 + 1 days);
        _open(a, 0.7 ether, 2, sa);
        _settleAndNumber();
        vm.prank(_bidder(1));
        vm.expectRevert(bytes("to"));
        drop.claimTo(a, address(drop));
        vm.prank(_bidder(1));
        vm.expectRevert(bytes("to"));
        drop.claimTo(a, address(nft));
    }
}
