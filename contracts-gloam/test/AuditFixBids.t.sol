// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakGloamBidsTest, MockAuction} from "./CloakBids.t.sol";
import {CloakBids} from "../src/CloakBids.sol";
import {TestToken} from "../src/TestToken.sol";

contract Nft {
    mapping(uint256 => address) public ownerOf;
    function mint(address to, uint256 id) external { ownerOf[id] = to; }
    function transferFrom(address from, address to, uint256 id) external {
        require(ownerOf[id] == from && msg.sender == from, "nft");
        ownerOf[id] = to;
    }
}

/// Records who entered it: stands in for CloakFundsGate, whose own tests cover the proof.
contract GateSpy {
    address public entered;
    function enter() external { entered = msg.sender; }
}

/// Audit fixes in CloakBids: M-05 (bid the signed deposit), M-10 (finish nonce), L-01 (NFT timeout exit), H-07's
/// holder route (the bid account enters the gate itself) and the team's FS-C-5 (no instant timeout).
contract AuditFixBids is CloakGloamBidsTest {
    /// M-05: the owner signs the deposit; a different arrival can't make a smaller bid than the one signed.
    function test_M05_bidsExactlyTheSignedDeposit() public {
        bytes memory sealedBid = "sealed";
        CloakBids.BidKey memory k = _key(0xAA, sealedBid);
        CloakBids.Spend memory s = _spend(k);
        bytes memory call = _bidCall(COMMITMENT, sealedBid);
        address account = bids.accountFor(k);
        // signed for the whole note, but only ARRIVES arrives (the vault's fee): refused, nothing moves
        bytes memory sig = _sign(bids.placeDigest(account, NOTE, call));
        vm.expectRevert(abi.encodeWithSelector(CloakBids.ShortFunds.selector, ARRIVES, NOTE));
        bids.place(s, k, NOTE, call, sig);
        // a relayer can't change the signed amount either
        sig = _sign(bids.placeDigest(account, ARRIVES, call));
        vm.expectRevert(CloakBids.BadSignature.selector);
        bids.place(s, k, ARRIVES - 1, call, sig);
        bids.place(s, k, ARRIVES, call, sig);
        (, uint256 deposit,,) = auction.bids(0);
        assertEq(deposit, ARRIVES);
    }

    /// M-10: an account that finished stays usable. Money that arrives later (a late claim) leaves with a new finish.
    function test_M10_lateArrivalLeavesWithASecondFinish() public {
        (CloakBids.BidKey memory k, address account) = _place(0xAA);
        // the owner finishes early with what's there (nothing claimed yet): the old code closed the account for good
        vm.deal(account, 0.1e18);
        CloakBids.Deposit[] memory ds = _deps(0, 0.1e18, 0x100);
        bids.finish(k, ds, _sign(bids.finishDigest(account, ds)));
        assertEq(bids.finishNonce(account), 1);
        // the auction settles later; the next finish claims and brings it back
        auction.settle(0, 500e18, 0.3e18);
        ds = _deps(500e18, 0.3e18, 0x200);
        bids.finish(k, ds, _sign(bids.finishDigest(account, ds)));
        assertEq(account.balance + launch.balanceOf(account), 0);
        // an empty finish is refused, and a finished account can't bid
        CloakBids.Deposit[] memory none = new CloakBids.Deposit[](0);
        bytes memory sigNone = _sign(bids.finishDigest(account, none));
        vm.expectRevert(CloakBids.NothingHere.selector);
        bids.finish(k, none, sigNone);
    }

    function test_M10_spentAloneThenFinishedCantBid() public {
        bytes memory sealedBid = "sealed";
        CloakBids.BidKey memory k = _key(0xAA, sealedBid);
        CloakBids.Spend memory s = _spend(k);
        address account = bids.accountFor(k);
        pool.unshield(s.proof, s.root, s.nullifier, address(0), account, NOTE);
        CloakBids.Deposit[] memory ds = _deps(0, ARRIVES, 0x300);
        bids.finish(k, ds, _sign(bids.finishDigest(account, ds)));
        bytes memory call = _bidCall(COMMITMENT, sealedBid);
        bytes memory sig = _sign(bids.placeDigest(account, ARRIVES, call));
        vm.expectRevert(CloakBids.Closed.selector);
        bids.place(s, k, ARRIVES, call, sig);
    }

    /// L-01: after the timeout, won NFTs reach the fallback without the owner key.
    function test_L01_nftsLeaveAfterTheTimeout() public {
        (CloakBids.BidKey memory k, address account) = _place(0xAA);
        Nft nft = new Nft();
        nft.mint(account, 7);
        nft.mint(address(0xD00D), 8); // not the account's: skipped
        uint256[] memory ids = new uint256[](2);
        ids[0] = 7;
        ids[1] = 8;
        vm.expectRevert(CloakBids.TooEarly.selector);
        bids.exitNftsAfterTimeout(k, address(nft), ids);
        vm.warp(k.exitAfter);
        bids.exitNftsAfterTimeout(k, address(nft), ids);
        assertEq(nft.ownerOf(7), fallbackTo);
        assertEq(nft.ownerOf(8), address(0xD00D));
        vm.expectRevert(CloakBids.BadKey.selector);
        bids.exitNftsAfterTimeout(k, address(pool), ids);
    }

    /// H-07's holder route: the bid account itself sends the gate entry, as the owner key signed, then bids.
    function test_H07_holderBidEntersTheGateFromTheAccount() public {
        bytes memory sealedBid = "sealed";
        CloakBids.BidKey memory k = _key(0xAA, sealedBid);
        CloakBids.Spend memory s = _spend(k);
        address account = bids.accountFor(k);
        GateSpy gate = new GateSpy();
        bytes memory gateCall = abi.encodeCall(GateSpy.enter, ());
        bytes memory call = _bidCall(COMMITMENT, sealedBid);
        bytes memory sig = _sign(bids.holderDigest(account, ARRIVES, address(gate), gateCall, call));
        // a copier can't point the gate call elsewhere
        GateSpy other = new GateSpy();
        vm.expectRevert(CloakBids.BadSignature.selector);
        bids.placeHolder(s, k, ARRIVES, address(other), gateCall, call, sig);
        vm.prank(relayer);
        bids.placeHolder(s, k, ARRIVES, address(gate), gateCall, call, sig);
        assertEq(gate.entered(), account, "the gate saw the bid account itself");
        assertEq(bids.bidIdPlus1(account), 1);
    }

    /// The team's FS-C-5: a key with no real timeout can't bid, so nobody can push a live bid out at once.
    function test_FSC5_keyNeedsARealTimeout() public {
        bytes memory sealedBid = "sealed";
        CloakBids.BidKey memory k = _key(0xAA, sealedBid);
        k.exitAfter = 0;
        CloakBids.Spend memory s = _spend(k);
        bytes memory call = _bidCall(COMMITMENT, sealedBid);
        bytes memory sig = _sign(bids.placeDigest(bids.accountFor(k), ARRIVES, call));
        vm.expectRevert(CloakBids.TooEarly.selector);
        bids.place(s, k, ARRIVES, call, sig);
    }
}
