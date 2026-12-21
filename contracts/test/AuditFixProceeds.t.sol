// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakDropTest} from "./CloakDrop.t.sol";

/// Audit fix (Phage L-03): a creator whose address can't take HYPE (a contract with no receive) used to have its
/// proceeds stuck for good. The creator can now send them to another address; nobody else can.
contract AuditFixProceeds is CloakDropTest {
    function test_L03_creatorSendsProceedsElsewhere() public {
        _make(10, 0, false, false);
        _toBidding();
        B memory a = _place(_bidder(1), 0.5 ether, 2, false);
        _toReveal();
        _open(a.id, a.who, a.price, a.qty, a.salt);
        _settle();
        drop.claim(a.id);
        uint256 owed = drop.creatorOwed();
        assertGt(owed, 0);
        address safe = makeAddr("safe");
        vm.prank(_bidder(2));
        vm.expectRevert(bytes("creator"));
        drop.withdrawProceedsTo(safe);
        vm.prank(creator);
        vm.expectRevert(bytes("to"));
        drop.withdrawProceedsTo(address(0));
        vm.prank(creator);
        drop.withdrawProceedsTo(safe);
        assertEq(safe.balance, owed);
        assertEq(drop.creatorOwed(), 0);
    }
}
