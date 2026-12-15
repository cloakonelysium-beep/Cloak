// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakOtcTest, Tok} from "./CloakOtc.t.sol";
import {CloakDrop} from "../src/CloakDrop.sol";
import {CloakOtcTokenSale, IERC20Otc} from "../src/CloakOtcTokenSale.sol";
import {CloakWantedPost} from "../src/CloakWantedPost.sol";

/// Audit fixes (Phage H-02, H-03, H-08, M-06, M-09): the PoCs that used to pass now show each attack failing.
/// All are class B, "terms not bound at execution": the action ran on whatever state stood when it executed, not on
/// what the other side agreed to.
contract AuditFixOtc is CloakOtcTest {
    // H-02, flipped: a winner can't send its lots to the sale (or the token) and get its deposit back
    function test_H02_claimToSelfRefused() public {
        _make(100);
        B memory alice = _bid(makeAddr("alice"), 1.2 ether, 60, false);
        B memory mal = _bid(makeAddr("mal"), 1.2 ether, 40, false);
        vm.warp(sale.params().commitEnd);
        _open(alice);
        _open(mal);
        _settle();
        vm.prank(mal.who);
        vm.expectRevert(bytes("to"));
        sale.claimTo(mal.id, address(sale));
        vm.prank(mal.who);
        vm.expectRevert(bytes("to"));
        sale.claimTo(mal.id, address(tok));
        // the winner's lots are still its to take, and it pays for them
        vm.prank(mal.who);
        sale.claim(mal.id);
        assertGt(tok.balanceOf(mal.who), 0);
        assertEq(sale.undeliveredLots(), 0);
    }

    // H-08, flipped: a sale can't be made with a reveal window past MAX_REVEAL_WINDOW
    function test_H08_unboundedRevealEndRefused() public {
        CloakDrop.Params memory p = _params(100);
        p.revealEnd = type(uint64).max;
        vm.prank(seller);
        vm.expectRevert();
        factory.createSale(p, IERC20Otc(address(tok)), LOT, "X", "X", "{}");
        p.revealEnd = p.commitEnd + 7 days; // at the cap: fine
        vm.prank(seller);
        factory.createSale(p, IERC20Otc(address(tok)), LOT, "X", "X", "{}");
    }

    // M-06, flipped: lowering the fee drops a raise that was queued, so nobody can apply it later
    function test_M06_lowerFeeClearsTheQueuedRaise() public {
        vm.prank(owner);
        factory.queueFee(300);
        vm.prank(owner);
        factory.lowerFee(0);
        vm.warp(block.timestamp + 3 days);
        vm.expectRevert();
        factory.applyFee();
        assertEq(factory.feeBps(), 0);
    }

    function _wanted() internal returns (CloakWantedPost wanted, address buyer, uint256 id) {
        wanted = new CloakWantedPost(list, owner, treasury, 50);
        buyer = makeAddr("buyer");
        vm.deal(buyer, 100 ether);
        vm.prank(buyer);
        id = wanted.post{value: 100 ether}(address(tok), 100_000e18, uint64(block.timestamp + 1 days), keccak256("k"));
    }

    // H-03, flipped: a 1-second window is refused, the buyer can't re-accept under a seller with time left, and a fill
    // only goes through on the terms the seller names
    function test_H03_baitAndSwitchFails() public {
        (CloakWantedPost wanted, address buyer, uint256 id) = _wanted();
        vm.prank(buyer);
        vm.expectRevert(bytes("fill window"));
        wanted.accept(id, seller, 100_000e18, 100 ether, uint64(block.timestamp + 1));
        vm.prank(buyer);
        wanted.accept(id, seller, 100_000e18, 100 ether, uint64(block.timestamp + 10 minutes));
        vm.prank(seller);
        tok.approve(address(wanted), 100_000e18);
        // the buyer sees the Approval and tries to re-accept at 1 wei: the seller's window is still open
        vm.prank(buyer);
        vm.expectRevert(bytes("not open"));
        wanted.accept(id, seller, 100_000e18, 1, uint64(block.timestamp + 1 hours));
        // and a fill on terms the seller didn't agree to reverts
        vm.prank(seller);
        vm.expectRevert(bytes("terms changed"));
        wanted.fill(id, 100_000e18, 1);
        uint256 sellerHype = seller.balance;
        vm.prank(seller);
        wanted.fill(id, 100_000e18, 100 ether);
        assertEq(seller.balance - sellerHype, 100 ether - 0.5 ether, "paid the agreed price less the 0.5% fee");
    }

    // H-03: if the buyer re-accepts after the window lapses, the seller's stale fill reverts instead of paying 1 wei
    function test_H03_staleFillRevertsAfterReaccept() public {
        (CloakWantedPost wanted, address buyer, uint256 id) = _wanted();
        vm.prank(buyer);
        wanted.accept(id, seller, 100_000e18, 100 ether, uint64(block.timestamp + 10 minutes));
        vm.prank(seller);
        tok.approve(address(wanted), 100_000e18);
        vm.warp(block.timestamp + 10 minutes);
        vm.prank(buyer);
        wanted.accept(id, seller, 100_000e18, 1, uint64(block.timestamp + 1 hours));
        uint256 buyerTok = tok.balanceOf(buyer);
        vm.prank(seller);
        vm.expectRevert(bytes("terms changed"));
        wanted.fill(id, 100_000e18, 100 ether); // what the seller's client saw
        assertEq(tok.balanceOf(buyer), buyerTok, "no tokens moved");
    }

    // M-09, flipped: a fill window can't run past expiry, so nobody can close a post under an accepted seller
    function test_M09_noCloseMidFill() public {
        (CloakWantedPost wanted, address buyer, uint256 id) = _wanted();
        vm.warp(block.timestamp + 1 days - 10 minutes);
        vm.prank(buyer);
        vm.expectRevert(bytes("past expiry"));
        wanted.accept(id, seller, 100_000e18, 90 ether, uint64(block.timestamp + 1 hours));
        vm.prank(buyer);
        wanted.accept(id, seller, 100_000e18, 90 ether, uint64(block.timestamp + 10 minutes));
        vm.warp(block.timestamp + 5 minutes);
        vm.expectRevert(bytes("not yet"));
        wanted.close(id); // a stranger
        vm.prank(buyer);
        vm.expectRevert(bytes("not yet"));
        wanted.close(id); // the buyer too
        vm.prank(seller);
        tok.approve(address(wanted), 100_000e18);
        vm.prank(seller);
        wanted.fill(id, 100_000e18, 90 ether);
        assertEq(tok.balanceOf(buyer), 100_000e18);
    }
}
