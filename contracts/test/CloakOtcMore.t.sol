// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakDrop} from "../src/CloakDrop.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {CloakOtcTokenList} from "../src/CloakOtcTokenList.sol";
import {CloakOtcTokenSale, CloakOtcTokenSaleFactory, IERC20Otc} from "../src/CloakOtcTokenSale.sol";
import {CloakWantedPost} from "../src/CloakWantedPost.sol";
import {MockGate} from "./CloakDropPremium.t.sol";
import {Tok} from "./CloakOtc.t.sol";

/// Gasless token sales (the relay sends what the seller signed) and wanted posts (the buyer asks first).
contract CloakOtcMoreTest is Test {
    CloakConfig config;
    CloakPremiumConfig premium;
    MockGate gate;
    CloakOtcTokenList list;
    CloakOtcTokenSaleFactory factory;
    CloakWantedPost wanted;
    Tok tok;

    address owner = makeAddr("owner");
    address treasury = makeAddr("treasury");
    address relay = makeAddr("relay");
    address seller;
    uint256 sellerKey;

    uint128 constant FLOOR = 0.5 ether;
    uint256 constant LOT = 1_000e18;

    function setUp() public {
        vm.warp(1_900_000_000);
        (seller, sellerKey) = makeAddrAndKey("seller");
        config = new CloakConfig(address(1), treasury);
        gate = new MockGate();
        premium = new CloakPremiumConfig(makeAddr("cloak"), address(gate), owner, 1_500, 1_000_000e18);
        tok = new Tok();
        address[] memory initial = new address[](1);
        initial[0] = address(tok);
        list = new CloakOtcTokenList(owner, initial);
        factory = new CloakOtcTokenSaleFactory(config, premium, list, owner, treasury, 100);
        wanted = new CloakWantedPost(list, owner, treasury, 50);
        tok.mint(seller, 1_000_000e18);
        // a seller with no gas approves once (or signs a permit, for tokens that have one)
        vm.prank(seller);
        tok.approve(address(factory), type(uint256).max);
    }

    function _params() internal view returns (CloakDrop.Params memory p) {
        p.supply = 5;
        p.maxPerBid = 5;
        p.numTicks = 10;
        p.gtdEnd = uint64(block.timestamp);
        p.commitEnd = uint64(block.timestamp + 1 days);
        p.revealEnd = uint64(block.timestamp + 1 days + 1 hours);
        p.floor = FLOOR;
        p.tickSize = 0.1 ether;
    }

    function _gasless(uint256 gasOwed, uint256 key) internal view returns (CloakOtcTokenSaleFactory.Gasless memory g) {
        g.seller = seller;
        g.gasOwed = gasOwed;
        g.deadline = block.timestamp + 1 hours;
        bytes32 d = factory.saleDigest(_params(), address(tok), LOT, "Block", "TOK", "{}", seller, gasOwed, factory.nonces(seller), g.deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d);
        g.sig = abi.encodePacked(r, s, v);
    }

    // ── gasless sales ─────────────────────────────────────────────────

    function test_gasless_sale_is_sent_by_the_relay_and_the_seller_owns_it() public {
        CloakOtcTokenSaleFactory.Gasless memory g = _gasless(0.002 ether, sellerKey);
        vm.prank(relay);
        CloakOtcTokenSale s = factory.createSaleFor(_params(), IERC20Otc(address(tok)), LOT, "Block", "TOK", "{}", g);
        assertEq(s.params().creator, seller);
        assertEq(s.gasPayee(), relay);
        assertEq(s.gasOwed(), 0.002 ether);
        assertEq(s.held(), 5 * LOT);
        assertEq(factory.nonces(seller), 1);
        // the same signature can't make a second sale
        vm.prank(relay);
        vm.expectRevert(bytes("signature"));
        factory.createSaleFor(_params(), IERC20Otc(address(tok)), LOT, "Block", "TOK", "{}", g);
    }

    function test_gasless_refuses_a_wrong_signer_or_changed_terms_or_too_much_gas() public {
        (, uint256 otherKey) = makeAddrAndKey("other");
        CloakOtcTokenSaleFactory.Gasless memory g = _gasless(0.002 ether, otherKey);
        vm.expectRevert(bytes("signature"));
        factory.createSaleFor(_params(), IERC20Otc(address(tok)), LOT, "Block", "TOK", "{}", g);
        g = _gasless(0.002 ether, sellerKey);
        CloakDrop.Params memory p = _params();
        p.floor = 0.01 ether; // the relay tries a lower floor than the seller signed
        vm.expectRevert(bytes("signature"));
        factory.createSaleFor(p, IERC20Otc(address(tok)), LOT, "Block", "TOK", "{}", g);
        g = _gasless(0.02 ether, sellerKey);
        vm.expectRevert(bytes("gas"));
        factory.createSaleFor(_params(), IERC20Otc(address(tok)), LOT, "Block", "TOK", "{}", g);
    }

    function test_gas_is_repaid_to_the_relay_from_proceeds() public {
        CloakOtcTokenSaleFactory.Gasless memory g = _gasless(0.002 ether, sellerKey);
        vm.prank(relay);
        CloakOtcTokenSale s = factory.createSaleFor(_params(), IERC20Otc(address(tok)), LOT, "Block", "TOK", "{}", g);
        address a = makeAddr("a");
        vm.deal(a, 10 ether);
        bytes32 salt = keccak256("x");
        bytes32 h = s.commitmentOf(a, 0, 5, salt);
        uint256 cost = s.costOf(0, 5);
        vm.prank(a);
        uint256 id = s.commit{value: cost}(h, hex"01", false, new bytes32[](0));
        vm.warp(s.params().commitEnd);
        s.reveal(id, 0, 5, salt);
        vm.warp(s.params().revealEnd);
        s.settle();
        s.numberTies(10);
        s.claim(id);
        uint256 gross = 5 * FLOOR;
        uint256 net = gross - gross / 100;
        s.withdrawProceeds();
        assertEq(relay.balance, 0.002 ether);
        assertEq(seller.balance, net - 0.002 ether);
    }

    // ── wanted posts ──────────────────────────────────────────────────

    function _post(address buyer) internal returns (uint256 id) {
        vm.deal(buyer, 20 ether);
        vm.prank(buyer);
        id = wanted.post{value: 10 ether}(address(tok), 500_000e18, uint64(block.timestamp + 1 days), keccak256("buyer key"));
    }

    function test_wanted_post_accept_and_fill_in_one_go() public {
        address buyer = makeAddr("buyer");
        uint256 id = _post(buyer);
        wanted.offer(id, hex"0badc0de"); // sealed; the contract never reads it
        vm.prank(buyer);
        wanted.accept(id, seller, 480_000e18, 9 ether, uint64(block.timestamp + 1 hours));
        vm.startPrank(seller);
        tok.approve(address(wanted), type(uint256).max);
        wanted.fill(id, 480_000e18, 9 ether);
        vm.stopPrank();
        assertEq(tok.balanceOf(buyer), 480_000e18);
        assertEq(seller.balance, 9 ether - 0.045 ether);
        assertEq(buyer.balance, 20 ether - 10 ether + 1 ether, "the unused 1 HYPE comes back");
        assertEq(wanted.feesOwed(), 0.045 ether);
    }

    function test_only_the_accepted_seller_fills_and_only_in_time() public {
        address buyer = makeAddr("buyer");
        uint256 id = _post(buyer);
        vm.prank(seller);
        vm.expectRevert(bytes("not accepted"));
        wanted.fill(id, 1e18, 1 ether);
        vm.prank(buyer);
        wanted.accept(id, seller, 1e18, 1 ether, uint64(block.timestamp + 1 hours));
        vm.prank(makeAddr("intruder"));
        vm.expectRevert(bytes("seller"));
        wanted.fill(id, 1e18, 1 ether);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(seller);
        vm.expectRevert(bytes("not accepted"));
        wanted.fill(id, 1e18, 1 ether);
        // the window passed: the buyer can accept someone else
        vm.prank(buyer);
        wanted.accept(id, makeAddr("other seller"), 1e18, 1 ether, uint64(block.timestamp + 1 hours));
    }

    function test_buyer_closes_any_time_but_not_mid_fill_and_anyone_after_expiry() public {
        address buyer = makeAddr("buyer");
        uint256 id = _post(buyer);
        vm.prank(buyer);
        wanted.accept(id, seller, 1e18, 1 ether, uint64(block.timestamp + 1 hours));
        vm.prank(buyer);
        vm.expectRevert(bytes("not yet"));
        wanted.close(id); // a seller may be filling
        vm.warp(block.timestamp + 1 hours);
        vm.prank(buyer);
        wanted.close(id);
        assertEq(buyer.balance, 20 ether);

        uint256 id2 = _post(buyer);
        vm.prank(makeAddr("anyone"));
        vm.expectRevert(bytes("not yet"));
        wanted.close(id2);
        vm.warp(block.timestamp + 1 days);
        vm.prank(makeAddr("anyone"));
        wanted.close(id2);
        assertEq(buyer.balance, 20 ether);
    }

    function test_wanted_refuses_unlisted_tokens_and_prices_above_what_is_locked() public {
        Tok other = new Tok();
        vm.deal(address(this), 1 ether);
        vm.expectRevert(bytes("token not listed"));
        wanted.post{value: 1 ether}(address(other), 1, uint64(block.timestamp + 1 days), keccak256("k"));
        address buyer = makeAddr("buyer");
        uint256 id = _post(buyer);
        vm.prank(buyer);
        vm.expectRevert(bytes("terms"));
        wanted.accept(id, seller, 1e18, 11 ether, uint64(block.timestamp + 1 hours));
    }
}
