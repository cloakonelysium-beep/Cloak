// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakOtcTest, Tok} from "./CloakOtc.t.sol";

/// Team review FS-C-4 (class A, "balance as truth"): OTC checked only that its own balance fell by the amount, and
/// assumed the buyer got it all. A token that switches on a fee on transfer after it was escrowed would short-change the
/// buyer, who still paid full price. Now a buyer delivery checks the buyer's balance too.
contract AuditFixFeeToken is CloakOtcTest {
    address buyer = makeAddr("buyer");

    // deal link: the buyer pays only if the whole block arrives
    function test_FSC4_dealLinkRefusesAShortDelivery() public {
        vm.prank(seller);
        uint256 id = deals.create(address(tok), 1_000e18, 1 ether, buyer, address(0), uint64(block.timestamp + 1 days));
        tok.setFee(100); // the token starts taking 1% after the deal was made
        vm.deal(buyer, 1 ether);
        vm.prank(buyer);
        vm.expectRevert(bytes("token refused"));
        deals.take{value: 1 ether}(id, "");
        assertEq(buyer.balance, 1 ether); // nothing paid
        // the seller can still take the block back, cut and all: it's their token
        vm.prank(seller);
        deals.giveBack(id);
        assertEq(tok.balanceOf(address(deals)), 0);
    }

    // OTC sale: a winner who'd be short-changed gets refunded and the seller takes the lots back
    function test_FSC4_saleRefundsAShortDelivery() public {
        _make(50);
        B memory a = _bid(makeAddr("alice"), 1.2 ether, 50, false);
        vm.warp(sale.params().commitEnd);
        _open(a);
        _settle();
        tok.setFee(100);
        uint256 before = a.who.balance;
        vm.prank(a.who);
        sale.claim(a.id);
        assertEq(tok.balanceOf(a.who), 0);
        assertEq(sale.undeliveredLots(), 50);
        assertGt(a.who.balance, before); // paid back what it paid for the lots
        assertEq(tok.balanceOf(address(sale)), 50 * LOT); // the lots never left, so the seller can take them back
        tok.setFee(0);
        vm.prank(seller);
        sale.recoverUndelivered(seller);
        assertEq(tok.balanceOf(address(sale)), 0);
    }

    // control: with no fee the delivery is exact and goes through
    function test_FSC4_exactDeliveryStillWorks() public {
        vm.prank(seller);
        uint256 id = deals.create(address(tok), 1_000e18, 1 ether, buyer, address(0), uint64(block.timestamp + 1 days));
        vm.deal(buyer, 1 ether);
        vm.prank(buyer);
        deals.take{value: 1 ether}(id, "");
        assertEq(tok.balanceOf(buyer), 1_000e18);
    }
}
