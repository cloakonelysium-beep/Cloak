// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakPremiumConfig, IHolderGate} from "../src/CloakPremiumConfig.sol";
import {CloakDropPremium, CloakPremiumDropFactory} from "../src/CloakDropPremium.sol";

/// CloakFundsGate's rules without the proof (the proof itself is Gloam's circuit, tested in contracts-gloam): a wallet
/// enters before the close, drops out if its notes are spent, and is confirmed for good only after the close.
contract MockGate is IHolderGate {
    struct G {
        address creator;
        address asset;
        uint128 threshold;
        uint64 closesAt;
    }

    G[] public gates;
    mapping(uint256 => mapping(address => bool)) public entered;
    mapping(uint256 => mapping(address => bool)) public spent;
    mapping(uint256 => mapping(address => bool)) public confirmed;

    function createGate(address asset, uint128 threshold, uint64 closesAt) external returns (uint256 id) {
        require(threshold > 0 && closesAt > block.timestamp, "gate");
        id = gates.length;
        gates.push(G(msg.sender, asset, threshold, closesAt));
    }

    function enter(uint256 id, address wallet) external {
        require(block.timestamp <= gates[id].closesAt, "closed");
        entered[id][wallet] = true;
    }

    function spend(uint256 id, address wallet) external {
        spent[id][wallet] = true;
    }

    function isEligible(uint256 id, address wallet) public view returns (bool) {
        return confirmed[id][wallet] || (entered[id][wallet] && !spent[id][wallet]);
    }

    function confirm(uint256 id, address wallet) external {
        require(block.timestamp > gates[id].closesAt, "not closed");
        require(isEligible(id, wallet), "spent");
        confirmed[id][wallet] = true;
    }

    function isConfirmed(uint256 id, address wallet) external view returns (bool) {
        return confirmed[id][wallet];
    }

    function gateOf(uint256 id) external view returns (G memory) {
        return gates[id];
    }
}

contract CloakDropPremiumTest is Test {
    CloakConfig config;
    CloakPremiumConfig premium;
    CloakPremiumDropFactory factory;
    CloakDropPremium drop;
    MockGate gate;

    address owner = makeAddr("owner");
    address creator = makeAddr("creator");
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
        factory = new CloakPremiumDropFactory(config, premium, "https://cloak.example/api/nft/");
    }

    function _make(uint32 supply, bool withWl) internal {
        CloakDropPremium.Params memory p;
        p.supply = supply;
        p.maxPerBid = 2;
        p.numTicks = 20;
        p.wlBoostBps = withWl ? 1_000 : 0;
        p.gtdEnd = uint64(block.timestamp);
        p.commitEnd = uint64(block.timestamp + 1 days);
        p.revealEnd = uint64(p.commitEnd + 1 hours);
        p.floor = FLOOR;
        p.tickSize = TICK;
        if (withWl) p.wlRoot = keccak256(bytes.concat(keccak256(abi.encode(wl1))));
        vm.prank(creator);
        drop = factory.createDrop(p, "Moonfoxes", "MOON", "ipfs://moon/", "{}");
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

    // ── the gate ───────────────────────────────────────────────────────

    function test_drop_opens_its_own_holder_gate() public {
        _make(10, false);
        assertEq(drop.holderBoostBps(), 1_500);
        assertEq(drop.holderThreshold(), THRESHOLD);
        MockGate.G memory g = gate.gateOf(drop.holderGateId());
        assertEq(g.creator, address(drop));
        assertEq(g.asset, cloak);
        assertEq(g.threshold, THRESHOLD);
        assertEq(g.closesAt, drop.params().commitEnd - 1);
    }

    function test_only_holders_bid_as_holders() public {
        _make(10, false);
        address a = _who(1);
        uint256 cost = drop.costOf(0, 1);
        vm.prank(a);
        vm.expectRevert(bytes("not a holder"));
        drop.commitHolder{value: cost}(bytes32(uint256(1)), hex"");
        gate.enter(drop.holderGateId(), a);
        _bid(a, FLOOR, 1, 2);
        // spent notes: no longer a holder
        address b = _who(2);
        gate.enter(drop.holderGateId(), b);
        gate.spend(drop.holderGateId(), b);
        vm.prank(b);
        vm.expectRevert(bytes("not a holder"));
        drop.commitHolder{value: cost}(bytes32(uint256(1)), hex"");
    }

    // ── ranking and paying ─────────────────────────────────────────────

    /// 2 NFTs. A public bid at 1.0, a holder bid at 0.9 (scores 0.9 × 1.15 = 1.035), another public bid at 1.0: the holder
    /// outranks both publics' 1.0 and one public wins at the clearing score 1.0. The holder pays 1.0 ÷ 1.15.
    function test_holder_bid_ranks_higher_and_pays_less() public {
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
        vm.warp(drop.params().revealEnd);
        drop.settle();
        assertEq(drop.clearingScore(), 1.0 ether * 10_000);
        (uint32 nh, uint256 paidH,,) = drop.allocationOf(bh.id);
        (uint32 n1, uint256 paid1,,) = drop.allocationOf(p1.id);
        (uint32 n2,,,) = drop.allocationOf(p2.id);
        assertEq(nh, 1);
        assertEq(n1, 1);
        assertEq(n2, 0);
        assertEq(paid1, 1.0 ether);
        assertEq(paidH, (uint256(1.0 ether) * 10_000 - 1) / 11_500 + 1); // 0.8696 HYPE
        assertGe(paidH, FLOOR);
    }

    /// Never under the floor: everyone fills at the floor, and a holder pays the floor too.
    function test_holder_never_pays_under_the_floor() public {
        _make(5, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, FLOOR, 1, 2);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        vm.warp(drop.params().revealEnd);
        drop.settle();
        (, uint256 paid,,) = drop.allocationOf(bh.id);
        assertEq(paid, FLOOR);
    }

    /// A holder whose notes are spent before the bid is opened bids as the public: no boost, nothing lost.
    function test_spent_holder_counts_as_public() public {
        _make(1, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, 0.9 ether, 1, 2);
        B memory p1 = _bid(_who(2), 1.0 ether, 1, 0);
        gate.spend(drop.holderGateId(), h);
        vm.warp(drop.params().commitEnd);
        vm.expectEmit(true, false, false, true, address(drop));
        emit CloakDropPremium.HolderBid(bh.id, false);
        _open(bh);
        _open(p1);
        assertEq(drop.demandHolder(bh.tick), 0);
        assertEq(drop.demandPublic(bh.tick), 1);
        vm.warp(drop.params().revealEnd);
        drop.settle();
        (uint32 nh,, uint256 refund,) = drop.allocationOf(bh.id);
        assertEq(nh, 0);
        assertEq(refund, drop.costOf(bh.tick, 1));
    }

    /// The first second of reveals confirms a holder (the gate closed a second before bidding did).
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

    /// Three kinds of bid in one walk: public 1.0 (score 1.0), WL 0.9 (+10% = 0.99), holder 0.9 (+15% = 1.035), 2 NFTs:
    /// the holder and the public win, the WL bid doesn't. Clearing score 1.0.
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
        vm.warp(drop.params().revealEnd);
        drop.settle();
        assertEq(drop.clearingScore(), 1.0 ether * 10_000);
        (uint32 nh,,,) = drop.allocationOf(bh.id);
        (uint32 nw,,,) = drop.allocationOf(bw.id);
        (uint32 np,,,) = drop.allocationOf(bp.id);
        assertEq(nh + nw + np, 2);
        assertEq(nh, 1);
        assertEq(np, 1);
        assertEq(nw, 0);
    }

    /// Claims pay out: the holder gets its NFT and the right refund; the drop's books balance.
    function test_holder_claims_and_books_balance() public {
        _make(2, false);
        address h = _who(1);
        gate.enter(drop.holderGateId(), h);
        B memory bh = _bid(h, 1.0 ether, 2, 2);
        B memory bp = _bid(_who(2), 1.2 ether, 1, 0);
        vm.warp(drop.params().commitEnd);
        _open(bh);
        _open(bp);
        vm.warp(drop.params().revealEnd);
        drop.settle();
        if (drop.tieSupply() != 0) {
            vm.roll(block.number + 2);
            drop.numberTies(100);
        }
        uint256 before = h.balance;
        drop.claim(bh.id);
        drop.claim(bp.id);
        (uint32 nh, uint256 paidH, uint256 refundH,) = drop.allocationOf(bh.id);
        assertEq(drop.balanceOf(h), nh);
        assertEq(h.balance - before, refundH);
        assertEq(address(drop).balance, drop.creatorOwed() + drop.feesOwed());
        assertGt(paidH, 0);
    }

    // ── premium off, and settings copied at birth ─────────────────────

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

    function test_later_changes_dont_touch_a_live_drop() public {
        _make(5, false);
        vm.prank(owner);
        premium.tighten(500, THRESHOLD * 2);
        assertEq(drop.holderBoostBps(), 1_500);
        assertEq(drop.holderThreshold(), THRESHOLD);
    }

    /// The real networks' 24,576-byte code limit (EIP-170), which Foundry's tests don't enforce.
    function test_everything_fits_the_code_size_limit() public {
        _make(5, false);
        assertLt(address(factory).code.length, 24_576, "premium drop factory");
        assertLt(address(drop).code.length, 24_576, "premium drop");
        address[] memory chunks = factory.codeChunks();
        for (uint256 i = 0; i < chunks.length; i++) assertLt(chunks[i].code.length, 24_576, "code chunk");
    }

    function test_existing_commit_still_works() public {
        _make(5, true);
        B memory bp = _bid(_who(1), FLOOR, 1, 0);
        B memory bw = _bid(wl1, FLOOR, 1, 1);
        vm.warp(drop.params().commitEnd);
        _open(bp);
        _open(bw);
        assertEq(drop.demandPublic(0), 1);
        assertEq(drop.demandWl(0), 1);
    }
}

contract CloakPremiumConfigTest is Test {
    CloakPremiumConfig c;
    address owner = makeAddr("owner");
    address mallory = makeAddr("mallory");

    function setUp() public {
        vm.warp(1_900_000_000);
        c = new CloakPremiumConfig(makeAddr("cloak"), makeAddr("gate"), owner, 1_500, 1_000_000e18);
    }

    function test_giving_less_is_at_once() public {
        vm.prank(owner);
        c.tighten(1_000, 2_000_000e18);
        (uint16 b, uint128 t) = c.current();
        assertEq(b, 1_000);
        assertEq(t, 2_000_000e18);
    }

    function test_giving_more_waits_3_days() public {
        vm.startPrank(owner);
        vm.expectRevert(CloakPremiumConfig.BadValue.selector);
        c.tighten(2_000, 1_000_000e18); // a higher boost isn't "less"
        vm.expectRevert(CloakPremiumConfig.BadValue.selector);
        c.tighten(1_500, 500_000e18); // a lower threshold isn't either
        c.queue(2_000, 500_000e18);
        vm.stopPrank();
        vm.expectRevert(CloakPremiumConfig.TooEarly.selector);
        c.applyQueued();
        skip(3 days);
        vm.prank(mallory); // anyone applies it once it's due
        c.applyQueued();
        (uint16 b, uint128 t) = c.current();
        assertEq(b, 2_000);
        assertEq(t, 500_000e18);
    }

    function test_queued_numbers_lapse_after_14_days() public {
        uint256 t0 = vm.getBlockTimestamp();
        vm.prank(owner);
        c.queue(2_000, 500_000e18);
        vm.warp(t0 + 17 days + 1);
        vm.expectRevert(CloakPremiumConfig.Expired.selector);
        c.applyQueued();
        vm.warp(t0 + 17 days); // the last second they can run
        c.applyQueued();
        (uint16 b,) = c.current();
        assertEq(b, 2_000);
    }

    function test_limits() public {
        vm.startPrank(owner);
        vm.expectRevert(CloakPremiumConfig.BadValue.selector);
        c.queue(3_001, 1);
        vm.expectRevert(CloakPremiumConfig.BadValue.selector);
        c.queue(1_000, 0);
        vm.stopPrank();
    }

    function test_tightening_drops_a_queued_change() public {
        vm.startPrank(owner);
        c.queue(2_000, 1_000_000e18);
        c.tighten(1_000, 1_000_000e18);
        vm.stopPrank();
        skip(3 days);
        vm.expectRevert(CloakPremiumConfig.NothingQueued.selector);
        c.applyQueued();
    }

    function test_only_the_owner_changes_anything() public {
        vm.startPrank(mallory);
        vm.expectRevert(CloakPremiumConfig.NotOwner.selector);
        c.tighten(0, 1_000_000e18);
        vm.expectRevert(CloakPremiumConfig.NotOwner.selector);
        c.queue(2_000, 1);
        vm.expectRevert(CloakPremiumConfig.NotOwner.selector);
        c.cancelQueued();
        vm.expectRevert(CloakPremiumConfig.NotOwner.selector);
        c.offerOwner(mallory);
        vm.stopPrank();
    }

    function test_owner_handover_is_two_step() public {
        address next = makeAddr("next");
        vm.prank(owner);
        c.offerOwner(next);
        assertEq(c.owner(), owner);
        vm.prank(mallory);
        vm.expectRevert(CloakPremiumConfig.NotOwner.selector);
        c.acceptOwner();
        vm.prank(next);
        c.acceptOwner();
        assertEq(c.owner(), next);
    }
}
