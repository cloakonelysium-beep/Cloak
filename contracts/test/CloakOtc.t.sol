// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakDrop} from "../src/CloakDrop.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {CloakOtcTokenList} from "../src/CloakOtcTokenList.sol";
import {CloakOtcTokenSale, CloakOtcTokenSaleFactory, IERC20Otc} from "../src/CloakOtcTokenSale.sol";
import {CloakDealLink} from "../src/CloakDealLink.sol";
import {MockGate} from "./CloakDropPremium.t.sol";

/// A plain ERC-20, with switches for the tokens OTC must cope with: a fee on transfer, and a pause.
contract Tok {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public feeBps;
    bool public paused;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function setFee(uint256 bps) external {
        feeBps = bps;
    }

    function setPaused(bool p) external {
        paused = p;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        _move(msg.sender, to, a);
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a;
        _move(f, to, a);
        return true;
    }

    function _move(address f, address to, uint256 a) internal {
        require(!paused, "paused");
        balanceOf[f] -= a;
        uint256 fee = (a * feeBps) / 10_000;
        balanceOf[to] += a - fee;
    }
}

contract CloakOtcTest is Test {
    CloakConfig config;
    CloakPremiumConfig premium;
    MockGate gate;
    CloakOtcTokenList list;
    CloakOtcTokenSaleFactory factory;
    CloakDealLink deals;
    CloakOtcTokenSale sale;
    Tok tok;

    address owner = makeAddr("owner");
    address seller = makeAddr("seller");
    address treasury = makeAddr("treasury");
    address cloak = makeAddr("cloak");

    uint128 constant FLOOR = 0.5 ether; // per lot
    uint128 constant TICK = 0.1 ether;
    uint256 constant LOT = 20_000e18;

    function setUp() public {
        vm.warp(1_900_000_000);
        config = new CloakConfig(address(1), treasury);
        gate = new MockGate();
        premium = new CloakPremiumConfig(cloak, address(gate), owner, 1_500, 1_000_000e18);
        tok = new Tok();
        address[] memory initial = new address[](1);
        initial[0] = address(tok);
        list = new CloakOtcTokenList(owner, initial);
        factory = new CloakOtcTokenSaleFactory(config, premium, list, owner, treasury, 100); // 1%
        deals = new CloakDealLink(list, owner, treasury, 50); // 0.5%
        tok.mint(seller, 10_000_000e18);
        vm.startPrank(seller);
        tok.approve(address(factory), type(uint256).max);
        tok.approve(address(deals), type(uint256).max);
        vm.stopPrank();
    }

    function _params(uint32 lots) internal view returns (CloakDrop.Params memory p) {
        p.supply = lots;
        p.maxPerBid = lots;
        p.numTicks = 20;
        p.gtdEnd = uint64(block.timestamp);
        p.commitEnd = uint64(block.timestamp + 1 days);
        p.revealEnd = uint64(block.timestamp + 1 days + 1 hours);
        p.floor = FLOOR;
        p.tickSize = TICK;
    }

    function _make(uint32 lots) internal {
        vm.prank(seller);
        sale = factory.createSale(_params(lots), IERC20Otc(address(tok)), LOT, "Block of TOK", "TOK", "{}");
    }

    struct B {
        uint256 id;
        address who;
        uint16 tick;
        uint128 qty;
        bytes32 salt;
    }

    function _bid(address who, uint256 price, uint128 qty, bool holder) internal returns (B memory b) {
        b.who = who;
        b.tick = uint16((price - FLOOR) / TICK);
        b.qty = qty;
        b.salt = keccak256(abi.encode(who, price, qty, holder));
        uint256 cost = sale.costOf(b.tick, qty);
        bytes32 h = sale.commitmentOf(who, b.tick, qty, b.salt);
        vm.deal(who, 100 ether);
        vm.prank(who);
        if (holder) b.id = sale.commitHolder{value: cost}(h, hex"5ea1");
        else b.id = sale.commit{value: cost}(h, hex"5ea1", false, new bytes32[](0));
    }

    function _open(B memory b) internal {
        sale.reveal(b.id, b.tick, b.qty, b.salt);
    }

    function _settle() internal {
        vm.warp(sale.params().revealEnd);
        sale.settle();
        vm.roll(block.number + 2);
        sale.numberTies(1_000);
    }

    // ── the token list ─────────────────────────────────────────────────

    function test_list_adding_waits_three_days_removing_is_instant() public {
        Tok other = new Tok();
        vm.prank(owner);
        list.queueAdd(address(other));
        vm.expectRevert(bytes("too early"));
        list.applyAdd(address(other));
        vm.warp(block.timestamp + 3 days);
        list.applyAdd(address(other));
        assertTrue(list.allowed(address(other)));
        vm.prank(owner);
        list.remove(address(other));
        assertFalse(list.allowed(address(other)));
        vm.expectRevert(bytes("owner"));
        list.queueAdd(address(other));
    }

    function test_queued_token_and_fee_lapse_after_14_days() public {
        uint256 t0 = vm.getBlockTimestamp();
        Tok other = new Tok();
        vm.startPrank(owner);
        list.queueAdd(address(other));
        factory.queueFee(200);
        vm.stopPrank();
        uint16 before = factory.feeBps();
        vm.warp(t0 + 17 days + 1);
        vm.expectRevert(bytes("lapsed"));
        list.applyAdd(address(other));
        vm.expectRevert(bytes("lapsed"));
        factory.applyFee();
        assertFalse(list.allowed(address(other)));
        assertEq(factory.feeBps(), before);
        vm.warp(t0 + 17 days); // the last second they can run
        list.applyAdd(address(other));
        factory.applyFee();
        assertTrue(list.allowed(address(other)));
        assertEq(factory.feeBps(), 200);
    }

    function test_fee_raise_waits_lower_is_instant() public {
        vm.prank(owner);
        factory.queueFee(200);
        vm.expectRevert(bytes("too early"));
        factory.applyFee();
        vm.warp(block.timestamp + 3 days);
        factory.applyFee();
        assertEq(factory.feeBps(), 200);
        vm.prank(owner);
        factory.lowerFee(50);
        assertEq(factory.feeBps(), 50);
        vm.prank(owner);
        vm.expectRevert(bytes("bps"));
        factory.queueFee(301);
    }

    // ── a sale ─────────────────────────────────────────────────────────

    function test_creation_escrows_the_block() public {
        _make(10);
        assertTrue(sale.funded());
        assertEq(sale.held(), 10 * LOT);
        assertEq(sale.lotSize(), LOT);
        assertEq(sale.feeBps(), 100);
        assertEq(factory.dropsCount(), 1);
    }

    function test_unlisted_and_fee_on_transfer_tokens_are_refused() public {
        Tok other = new Tok();
        other.mint(seller, 1e30);
        vm.startPrank(seller);
        other.approve(address(factory), type(uint256).max);
        vm.expectRevert(bytes("token not listed"));
        factory.createSale(_params(5), IERC20Otc(address(other)), LOT, "X", "X", "{}");
        vm.stopPrank();
        tok.setFee(100);
        vm.prank(seller);
        vm.expectRevert(bytes("short transfer"));
        factory.createSale(_params(5), IERC20Otc(address(tok)), LOT, "X", "X", "{}");
    }

    function test_winners_get_lots_at_one_price_seller_gets_proceeds_less_one_percent() public {
        _make(10);
        address a = makeAddr("a");
        address b = makeAddr("b");
        address c = makeAddr("c");
        B memory x = _bid(a, 1.0 ether, 6, false);
        B memory y = _bid(b, 0.8 ether, 4, false);
        B memory z = _bid(c, 0.6 ether, 5, false); // below the clearing price: loses
        vm.warp(sale.params().commitEnd);
        _open(x);
        _open(y);
        _open(z);
        _settle();
        assertEq(sale.unitPrice(false), 0.8 ether); // the price that fills the block
        sale.claim(x.id);
        sale.claim(y.id);
        sale.claim(z.id);
        assertEq(tok.balanceOf(a), 6 * LOT);
        assertEq(tok.balanceOf(b), 4 * LOT);
        assertEq(tok.balanceOf(c), 0);
        assertEq(a.balance, 100 ether - 6 * 0.8 ether, "a pays 6 x 0.8 and gets the rest back");
        uint256 gross = 10 * 0.8 ether;
        assertEq(sale.feesOwed(), gross / 100);
        assertEq(sale.creatorOwed(), gross - gross / 100);
        sale.withdrawProceeds();
        sale.collectFees();
        assertEq(seller.balance, gross - gross / 100);
        assertEq(treasury.balance, gross / 100);
    }

    function test_a_holder_bid_ranks_fifteen_percent_higher_and_pays_less() public {
        _make(4);
        address h = makeAddr("holder");
        address p = makeAddr("public");
        gate.enter(sale.holderGateId(), h);
        B memory hb = _bid(h, 1.0 ether, 4, true); // ranks as 1.15
        B memory pb = _bid(p, 1.1 ether, 4, false);
        vm.warp(sale.params().commitEnd);
        _open(hb);
        _open(pb);
        _settle();
        sale.claim(hb.id);
        sale.claim(pb.id);
        assertEq(tok.balanceOf(h), 4 * LOT);
        assertEq(tok.balanceOf(p), 0);
        // pays clearing / 1.15, never under the floor
        assertLe(sale.holderUnitPrice(), 1.0 ether);
        assertGe(sale.holderUnitPrice(), FLOOR);
    }

    function test_cancel_only_before_the_first_bid() public {
        _make(5);
        vm.prank(seller);
        sale.cancel();
        assertTrue(sale.cancelled());
        assertEq(tok.balanceOf(seller), 10_000_000e18);

        _make(5);
        _bid(makeAddr("a"), 1 ether, 1, false);
        vm.prank(seller);
        vm.expectRevert(bytes("has bids"));
        sale.cancel();
    }

    function test_unsold_lots_go_back_to_the_seller() public {
        _make(10);
        address a = makeAddr("a");
        B memory x = _bid(a, 1 ether, 3, false);
        vm.warp(sale.params().commitEnd);
        _open(x);
        _settle();
        sale.claim(x.id);
        assertEq(sale.unitPrice(false), FLOOR); // undersubscribed: everyone pays the floor
        uint256 before = tok.balanceOf(seller);
        vm.prank(seller);
        sale.mintUnsold(seller, 7);
        assertEq(tok.balanceOf(seller) - before, 7 * LOT);
        vm.prank(seller);
        vm.expectRevert(bytes("none left"));
        sale.mintUnsold(seller, 1);
    }

    function test_a_paused_token_refunds_the_winner_and_returns_the_lots() public {
        _make(5);
        address a = makeAddr("a");
        B memory x = _bid(a, 1 ether, 5, false);
        vm.warp(sale.params().commitEnd);
        _open(x);
        _settle();
        tok.setPaused(true);
        sale.claim(x.id);
        assertEq(a.balance, 100 ether, "paid back in full");
        assertEq(sale.undeliveredLots(), 5);
        assertEq(sale.creatorOwed(), 0);
        tok.setPaused(false);
        vm.prank(seller);
        sale.recoverUndelivered(seller);
        assertEq(tok.balanceOf(seller), 10_000_000e18);
    }

    function test_a_bid_never_opened_loses_its_penalty_and_anyone_can_settle() public {
        _make(5);
        address a = makeAddr("a");
        address b = makeAddr("b");
        B memory x = _bid(a, 1 ether, 5, false);
        _bid(b, 1 ether, 2, false); // never opened
        vm.warp(sale.params().commitEnd);
        _open(x);
        vm.warp(sale.params().revealEnd);
        vm.prank(makeAddr("anyone"));
        sale.settle();
        vm.roll(block.number + 2);
        sale.numberTies(10);
        sale.claim(1);
        uint256 dep = sale.costOf(5, 2);
        assertEq(b.balance, 100 ether - dep + dep - (dep * 2_500) / 10_000);
    }

    // ── deal links ─────────────────────────────────────────────────────

    function test_named_buyer_takes_the_deal() public {
        address buyer = makeAddr("buyer");
        vm.prank(seller);
        uint256 id = deals.create(address(tok), 100_000e18, 10 ether, buyer, address(0), uint64(block.timestamp + 1 days));
        vm.deal(makeAddr("other"), 20 ether);
        vm.prank(makeAddr("other"));
        vm.expectRevert(bytes("not the buyer"));
        deals.take{value: 10 ether}(id, "");
        vm.deal(buyer, 20 ether);
        vm.prank(buyer);
        deals.take{value: 10 ether}(id, "");
        assertEq(tok.balanceOf(buyer), 100_000e18);
        assertEq(seller.balance, 10 ether - 0.05 ether);
        assertEq(deals.feesOwed(), 0.05 ether);
    }

    function test_code_link_needs_the_code_and_cant_be_copied_from_the_mempool() public {
        (address code, uint256 codeKey) = makeAddrAndKey("link code");
        vm.prank(seller);
        uint256 id = deals.create(address(tok), 50_000e18, 2 ether, address(0), code, uint64(block.timestamp + 1 days));
        address buyer = makeAddr("buyer");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(codeKey, deals.takeDigest(id, buyer));
        bytes memory sig = abi.encodePacked(r, s, v);
        // a copier sends the same signature from their own address: refused
        address copier = makeAddr("copier");
        vm.deal(copier, 5 ether);
        vm.prank(copier);
        vm.expectRevert(bytes("code"));
        deals.take{value: 2 ether}(id, sig);
        vm.deal(buyer, 5 ether);
        vm.prank(buyer);
        deals.take{value: 2 ether}(id, sig);
        assertEq(tok.balanceOf(buyer), 50_000e18);
    }

    function test_deal_goes_back_to_the_seller_cancel_or_after_expiry() public {
        address buyer = makeAddr("buyer");
        vm.startPrank(seller);
        uint256 a = deals.create(address(tok), 1e18, 1 ether, buyer, address(0), uint64(block.timestamp + 1 days));
        uint256 b = deals.create(address(tok), 1e18, 1 ether, buyer, address(0), uint64(block.timestamp + 1 days));
        deals.giveBack(a);
        vm.stopPrank();
        vm.prank(makeAddr("anyone"));
        vm.expectRevert(bytes("not yet"));
        deals.giveBack(b);
        vm.warp(block.timestamp + 1 days);
        vm.prank(makeAddr("anyone"));
        deals.giveBack(b);
        assertEq(tok.balanceOf(seller), 10_000_000e18);
        vm.deal(buyer, 5 ether);
        vm.prank(buyer);
        vm.expectRevert(bytes("not open"));
        deals.take{value: 1 ether}(b, "");
    }

    function test_deal_wrong_price_or_expired_is_refused() public {
        address buyer = makeAddr("buyer");
        vm.prank(seller);
        uint256 id = deals.create(address(tok), 1e18, 1 ether, buyer, address(0), uint64(block.timestamp + 1 days));
        vm.deal(buyer, 5 ether);
        vm.prank(buyer);
        vm.expectRevert(bytes("price"));
        deals.take{value: 0.9 ether}(id, "");
        vm.warp(block.timestamp + 1 days);
        vm.prank(buyer);
        vm.expectRevert(bytes("expired"));
        deals.take{value: 1 ether}(id, "");
    }
}
