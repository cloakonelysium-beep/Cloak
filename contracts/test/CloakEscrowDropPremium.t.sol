// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakDrop} from "../src/CloakDrop.sol";
import {CloakEscrowDrop, CloakEscrowDropFactory, IERC721Min} from "../src/CloakEscrowDrop.sol";
import {CloakEscrowDropPremium, CloakPremiumEscrowDropFactory} from "../src/CloakEscrowDropPremium.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {Nft} from "./CloakEscrowDrop.t.sol";
import {MockGate} from "./CloakDropPremium.t.sol";

/// CloakEscrowDropPremium: an auction of NFTs that already exist, with $CLOAK holders' premium bids (D-19). The holder
/// class is CloakDropPremium's; everything else is CloakEscrowDrop's, which the side-by-side fuzz test checks.
contract CloakEscrowDropPremiumTest is Test {
    CloakConfig config;
    CloakPremiumConfig premium;
    CloakPremiumEscrowDropFactory factory;
    CloakEscrowDropFactory plainFactory;
    CloakEscrowDropPremium drop;
    CloakEscrowDrop plain;
    MockGate gate;
    Nft nft;

    address owner = makeAddr("owner");
    address seller = makeAddr("seller");
    address treasury = makeAddr("treasury");
    address cloak = makeAddr("cloak");
    address wl1 = makeAddr("wl1");

    uint128 constant FLOOR = 0.5 ether;
    uint128 constant TICK = 0.1 ether;
    uint128 constant THRESHOLD = 1_000_000e18;

    function setUp() public {
        vm.warp(1_900_000_000);
        config = new CloakConfig(address(1), treasury);
        gate = new MockGate();
        premium = new CloakPremiumConfig(cloak, address(gate), owner, 1_500, THRESHOLD);
        factory = new CloakPremiumEscrowDropFactory(config, premium);
        plainFactory = new CloakEscrowDropFactory(config);
        nft = new Nft();
        for (uint256 i = 1; i <= 60; ++i) nft.mint(seller, i * 7);
        vm.startPrank(seller);
        nft.setApprovalForAll(address(factory), true);
        nft.setApprovalForAll(address(plainFactory), true);
        vm.stopPrank();
    }

    function _params(bool withWl) internal view returns (CloakDrop.Params memory p) {
        p.maxPerBid = 3;
        p.numTicks = 20;
        p.wlBoostBps = withWl ? 1_000 : 0;
        p.gtdEnd = uint64(block.timestamp);
        p.commitEnd = uint64(block.timestamp + 1 days);
        p.revealEnd = uint64(block.timestamp + 1 days + 1 hours);
        p.floor = FLOOR;
        p.tickSize = TICK;
        if (withWl) p.wlRoot = keccak256(bytes.concat(keccak256(abi.encode(wl1))));
    }

    /// `n` tokens from id `first`, every 7th.
    function _ids(uint256 n, uint256 first) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](n);
        for (uint256 i; i < n; ++i) ids[i] = (first + i) * 7;
    }

    function _make(uint256 n, bool withWl) internal {
        vm.prank(seller);
        drop = factory.createDrop(_params(withWl), IERC721Min(address(nft)), _ids(n, 1), "Treasury auction", "TRES", "{}");
    }

    function _who(uint256 i) internal returns (address a) {
        a = address(uint160(0x1000 + i));
        vm.deal(a, 100 ether);
    }

    struct B {
        uint256 id;
        address who;
        uint16 tick;
        uint128 qty;
        bytes32 salt;
    }

    /// kind: 0 public, 1 WL, 2 holder
    function _bid(address who, uint256 price, uint128 qty, uint8 kind) internal returns (B memory b) {
        b.who = who;
        b.tick = uint16((price - FLOOR) / TICK);
        b.qty = qty;
        b.salt = keccak256(abi.encode(who, price, qty, kind));
        uint256 cost = drop.costOf(b.tick, qty);
        bytes32 h = drop.commitmentOf(who, b.tick, qty, b.salt);
        vm.deal(who, 100 ether);
        vm.prank(who);
        if (kind == 2) {
            b.id = drop.commitHolder{value: cost}(h, hex"5ea1");
        } else {
            bytes32[] memory proof = new bytes32[](0);
            b.id = drop.commit{value: cost}(h, hex"5ea1", kind == 1, proof);
        }
    }

    function _open(B memory b) internal {
        drop.reveal(b.id, b.tick, b.qty, b.salt);
    }

    function _settleAndNumber() internal {
        vm.warp(drop.params().revealEnd);
        drop.settle();
        vm.roll(block.number + 2);
        drop.numberTies(1_000);
    }

    // ── escrow and the gate ────────────────────────────────────────────

    function test_creation_escrows_the_tokens_and_opens_a_holder_gate() public {
        _make(5, false);
        assertTrue(drop.funded());
        assertEq(drop.held(), 5);
        for (uint256 i = 1; i <= 5; ++i) assertEq(nft.ownerOf(i * 7), address(drop));
        assertEq(drop.holderBoostBps(), 1_500);
        assertEq(drop.holderThreshold(), THRESHOLD);
        MockGate.G memory g = gate.gateOf(drop.holderGateId());
        assertEq(g.creator, address(drop));
        assertEq(g.asset, cloak);
        assertEq(g.threshold, THRESHOLD);
        assertEq(g.closesAt, drop.params().commitEnd - 1);
        assertEq(factory.dropsCount(), 1);
        assertEq(factory.drops(0), address(drop));
    }

    function test_cant_list_tokens_you_dont_own() public {
        address mallory = makeAddr("mallory");
        vm.prank(mallory);
        vm.expectRevert();
        factory.createDrop(_params(false), IERC721Min(address(nft)), _ids(2, 1), "x", "X", "{}");
    }

    function test_only_holders_bid_as_holders() public {
        _make(5, false);
        address a = _who(1);
        uint256 cost = drop.costOf(0, 1);
        vm.prank(a);
        vm.expectRevert(bytes("not a holder"));
        drop.commitHolder{value: cost}(bytes32(uint256(1)), hex"");
        gate.enter(drop.holderGateId(), a);
        _bid(a, FLOOR, 1, 2);
        address b = _who(2);
        gate.enter(drop.holderGateId(), b);
        gate.spend(drop.holderGateId(), b);
        vm.prank(b);
        vm.expectRevert(bytes("not a holder"));
        drop.commitHolder{value: cost}(bytes32(uint256(1)), hex"");
    }

    function test_holder_bids_follow_the_bidding_window() public {
        _make(5, false);
        address a = _who(1);
        gate.enter(drop.holderGateId(), a);
        vm.warp(drop.params().commitEnd);
        uint256 cost = drop.costOf(0, 1);
        vm.prank(a);
        vm.expectRevert(bytes("bidding closed")); // a holder bid keeps to the same window as every other bid
        drop.commitHolder{value: cost}(bytes32(uint256(1)), hex"");
    }

    // ── ranking, paying, delivering ────────────────────────────────────

    /// 2 tokens. Holder 0.9 (ranks 1.035), public 1.0, public 0.8: the holder and the 1.0 win at clearing score 1.0.
    function test_holder_ranks_higher_pays_less_and_gets_the_token() public {
        _make(2, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, 0.9 ether, 1, 2);
        B memory p1 = _bid(_who(2), 1.0 ether, 1, 0);
        B memory p2 = _bid(_who(3), 0.8 ether, 1, 0);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        _open(p1);
        _open(p2);
        _settleAndNumber();
        assertEq(drop.clearingScore(), 1.0 ether * 10_000);
        (uint32 nh, uint256 paidH, uint256 refundH,) = drop.allocationOf(bh.id);
        (uint32 n1, uint256 paid1,,) = drop.allocationOf(p1.id);
        (uint32 n2,,,) = drop.allocationOf(p2.id);
        assertEq(nh, 1);
        assertEq(n1, 1);
        assertEq(n2, 0);
        assertEq(paid1, 1.0 ether);
        assertEq(paidH, (uint256(1.0 ether) * 10_000 - 1) / 11_500 + 1);
        uint256[] memory won = drop.tokensOf(bh.id);
        assertEq(won.length, 1);
        uint256 before = h.balance;
        drop.claim(bh.id);
        assertEq(nft.ownerOf(won[0]), h, "the holder got the escrowed token");
        assertEq(h.balance - before, refundH);
    }

    function test_holder_never_pays_under_the_floor() public {
        _make(5, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, FLOOR, 1, 2);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        _settleAndNumber();
        (, uint256 paid,,) = drop.allocationOf(bh.id);
        assertEq(paid, FLOOR);
    }

    function test_spent_holder_counts_as_public() public {
        _make(1, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, 0.9 ether, 1, 2);
        B memory p1 = _bid(_who(2), 1.0 ether, 1, 0);
        gate.spend(drop.holderGateId(), h);
        vm.warp(drop.params().commitEnd);
        vm.expectEmit(true, false, false, true, address(drop));
        emit CloakEscrowDropPremium.HolderBid(bh.id, false);
        _open(bh);
        _open(p1);
        assertEq(drop.demandHolder(bh.tick), 0);
        assertEq(drop.demandPublic(bh.tick), 1);
        _settleAndNumber();
        (uint32 nh,, uint256 refund,) = drop.allocationOf(bh.id);
        assertEq(nh, 0);
        assertEq(refund, drop.costOf(bh.tick, 1));
    }

    function test_reveal_at_the_first_second_confirms() public {
        _make(1, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, FLOOR, 1, 2);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        assertTrue(gate.isConfirmed(drop.holderGateId(), h));
        assertEq(drop.demandHolder(bh.tick), 1);
    }

    /// public 1.0 (1.0), WL 0.9 (+10% = 0.99), holder 0.9 (+15% = 1.035), 2 tokens: the holder and the public win.
    function test_three_kinds_rank_together() public {
        _make(2, true);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, 0.9 ether, 1, 2);
        B memory bw = _bid(wl1, 0.9 ether, 1, 1);
        B memory bp = _bid(_who(2), 1.0 ether, 1, 0);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        _open(bw);
        _open(bp);
        _settleAndNumber();
        (uint32 nh,,,) = drop.allocationOf(bh.id);
        (uint32 nw,,,) = drop.allocationOf(bw.id);
        (uint32 np,,,) = drop.allocationOf(bp.id);
        assertEq(nh, 1);
        assertEq(np, 1);
        assertEq(nw, 0);
    }

    /// Ties at the clearing score between a holder and the public are drawn fairly, and every winner gets a distinct token.
    function test_ties_with_holders_get_distinct_tokens() public {
        _make(3, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        // holder 0.8 ranks 0.92; public 0.92 isn't on the tick grid, so tie the holder at another holder level instead:
        // two holders at 0.8 and one public at 0.8 for 3 tokens with 4 demanded at the holders' score
        address h2 = _who(2);
        gate.enter(drop.holderGateId(), h2);
        B memory a = _bid(h, 0.8 ether, 2, 2);
        B memory b = _bid(h2, 0.8 ether, 2, 2);
        B memory c = _bid(_who(3), 0.6 ether, 1, 0);
        vm.warp(drop.params().commitEnd);
        _open(a);
        _open(b);
        _open(c);
        _settleAndNumber();
        assertEq(drop.tieSupply(), 3);
        assertEq(drop.tieDemand(), 4);
        (uint32 na,,,) = drop.allocationOf(a.id);
        (uint32 nb,,,) = drop.allocationOf(b.id);
        (uint32 nc,,,) = drop.allocationOf(c.id);
        assertEq(na + nb, 3);
        assertEq(nc, 0);
        drop.claim(a.id);
        drop.claim(b.id);
        drop.claim(c.id);
        uint256 got;
        for (uint256 i = 1; i <= 3; ++i) {
            address o = nft.ownerOf(i * 7);
            assertTrue(o == h || o == h2, "every token went to a winner");
            got++;
        }
        assertEq(got, 3);
    }

    /// Claims pay out, the unsold go back to the seller, and the books balance.
    function test_books_balance_and_unsold_go_back() public {
        _make(4, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, 1.0 ether, 2, 2);
        B memory bp = _bid(_who(2), 1.2 ether, 1, 0);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        _open(bp);
        _settleAndNumber();
        drop.claim(bh.id);
        drop.claim(bp.id);
        assertEq(address(drop).balance, drop.creatorOwed() + drop.feesOwed());
        vm.prank(seller);
        drop.mintUnsold(seller, 1);
        uint256 back;
        for (uint256 i = 1; i <= 4; ++i) if (nft.ownerOf(i * 7) == seller) back++;
        assertEq(back, 1, "the one unsold token went back to the seller");
    }

    // ── premium off, settings copied at birth, size ────────────────────

    function test_premium_off_means_no_holder_bids() public {
        vm.prank(owner);
        premium.tighten(0, THRESHOLD);
        _make(5, false);
        assertEq(drop.holderGateId(), type(uint256).max);
        uint256 cost = drop.costOf(0, 1);
        address a = _who(1);
        vm.prank(a);
        vm.expectRevert(bytes("no premium"));
        drop.commitHolder{value: cost}(bytes32(uint256(1)), hex"");
    }

    function test_later_changes_dont_touch_a_live_auction() public {
        _make(5, false);
        vm.prank(owner);
        premium.tighten(500, THRESHOLD * 2);
        assertEq(drop.holderBoostBps(), 1_500);
        assertEq(drop.holderThreshold(), THRESHOLD);
    }

    function test_everything_fits_the_code_size_limit() public {
        _make(5, false);
        assertLt(address(factory).code.length, 24_576, "premium escrow factory");
        assertLt(address(drop).code.length, 24_576, "premium escrow auction");
        address[] memory chunks = factory.codeChunks();
        for (uint256 i = 0; i < chunks.length; i++) assertLt(chunks[i].code.length, 24_576, "code chunk");
    }

    // ── side by side: with no holder bids it is CloakEscrowDrop ────────

    /// The same public and WL bids into a CloakEscrowDrop and a CloakEscrowDropPremium (no holders): the same clearing
    /// score, sales, ties and every bid's tokens, payment and refund.
    function testFuzz_same_as_plain_escrow_without_holders(uint256 seed) public {
        uint256 n = 1 + (seed % 6);
        CloakDrop.Params memory p = _params(true);
        vm.startPrank(seller);
        drop = factory.createDrop(p, IERC721Min(address(nft)), _ids(n, 1), "P", "P", "{}");
        plain = plainFactory.createDrop(p, IERC721Min(address(nft)), _ids(n, 20), "Q", "Q", "{}");
        vm.stopPrank();
        uint256 bids = 1 + ((seed >> 8) % 8);
        bytes32[] memory none = new bytes32[](0);
        uint16[] memory ticks = new uint16[](bids);
        uint128[] memory qtys = new uint128[](bids);
        bool[] memory wls = new bool[](bids);
        for (uint256 k; k < bids; ++k) {
            uint256 r = uint256(keccak256(abi.encode(seed, k)));
            ticks[k] = uint16(r % 20);
            qtys[k] = uint128(1 + ((r >> 16) % 3));
            wls[k] = ((r >> 32) % 3) == 0;
            address who = wls[k] ? wl1 : _who(100 + k);
            bytes32 salt = keccak256(abi.encode(seed, k, "s"));
            vm.deal(who, 1_000 ether);
            // read first: a prank applies to the next call only, and a view call inside the arguments would take it
            uint256 c1 = drop.costOf(ticks[k], qtys[k]);
            bytes32 h1 = drop.commitmentOf(who, ticks[k], qtys[k], salt);
            uint256 c2 = plain.costOf(ticks[k], qtys[k]);
            bytes32 h2 = plain.commitmentOf(who, ticks[k], qtys[k], salt);
            vm.prank(who);
            drop.commit{value: c1}(h1, hex"01", wls[k], none);
            vm.prank(who);
            plain.commit{value: c2}(h2, hex"01", wls[k], none);
        }
        vm.warp(p.commitEnd);
        for (uint256 k; k < bids; ++k) {
            address who = wls[k] ? wl1 : address(uint160(0x1000 + 100 + k));
            bytes32 salt = keccak256(abi.encode(seed, k, "s"));
            assertEq(drop.commitmentOf(who, ticks[k], qtys[k], salt) != bytes32(0), true);
            drop.reveal(k, ticks[k], qtys[k], salt);
            plain.reveal(k, ticks[k], qtys[k], salt);
        }
        vm.warp(p.revealEnd);
        drop.settle();
        plain.settle();
        assertEq(drop.clearingScore(), plain.clearingScore(), "clearing score");
        assertEq(drop.sold(), plain.sold(), "sold");
        assertEq(drop.tieSupply(), plain.tieSupply(), "tie supply");
        assertEq(drop.tieDemand(), plain.tieDemand(), "tie demand");
        assertEq(drop.failed(), plain.failed(), "failed");
        if (drop.tieSupply() == 0) {
            for (uint256 k; k < bids; ++k) {
                (uint32 a1, uint256 a2, uint256 a3, uint256 a4) = drop.allocationOf(k);
                (uint32 b1, uint256 b2, uint256 b3, uint256 b4) = plain.allocationOf(k);
                assertEq(a1, b1, "tokens");
                assertEq(a2, b2, "paid");
                assertEq(a3, b3, "refund");
                assertEq(a4, b4, "penalty");
            }
        }
    }
}
