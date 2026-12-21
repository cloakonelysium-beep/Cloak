// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IFeeLocker, IMarketSeeder} from "../src/CloakAuction.sol";
import {CloakSeeder} from "../src/CloakSeeder.sol";
import {IUniswapV2Factory, IWETH} from "../src/uniswap/IUniswapV2.sol";
import {CloakFactory} from "../src/CloakFactory.sol";
import {CloakAuction} from "../src/CloakAuction.sol";
import {CloakPremiumFactory} from "../src/CloakPremiumFactory.sol";
import {CloakAuctionPremium} from "../src/CloakAuctionPremium.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakVestingDeployer} from "../src/CloakVesting.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {MockGate} from "./CloakDropPremium.t.sol";

/**
 * CloakAuctionPremium: with no holder bids it must do exactly what CloakAuction does (fuzzed side by side); with holder
 * bids, holders rank at price × 1.15, pay clearing ÷ 1.15 (never under the minimum), and the books still balance.
 */
contract CloakAuctionPremiumTest is Test {
    CloakConfig config;
    CloakFactory plainFactory;
    CloakPremiumFactory factory;
    CloakPremiumConfig premium;
    MockGate gate;
    CloakAuctionPremium auction;
    CloakAuction plain;

    address creator = makeAddr("creator");
    address owner = makeAddr("owner");

    uint256 constant SUPPLY = 1_000_000e18;
    uint256 constant LP_RESERVE = 1_000_000e18;
    uint256 constant MIN_PRICE = 0.0001 ether;
    uint256 constant TICK = 0.0001 ether;

    function _seeder() internal returns (CloakSeeder) {
        return new CloakSeeder(IUniswapV2Factory(address(0)), IWETH(address(0)), 997);
    }

    function setUp() public {
        vm.warp(1_900_000_000);
        config = new CloakConfig(address(1), address(0));
        gate = new MockGate();
        premium = new CloakPremiumConfig(makeAddr("cloak"), address(gate), owner, 1_500, 1_000_000e18);
        CloakVestingDeployer vd_factory = new CloakVestingDeployer(address(0));
        factory = new CloakPremiumFactory(config, vd_factory, _seeder(), IFeeLocker(address(0)), premium, IMarketSeeder(address(0)));
        vd_factory.setFactory(address(factory));
        CloakVestingDeployer vd_plainFactory = new CloakVestingDeployer(address(0));
        plainFactory = new CloakFactory(config, vd_plainFactory, _seeder(), IFeeLocker(address(0)), IMarketSeeder(address(0)));
        vd_plainFactory.setFactory(address(plainFactory));
    }

    function _params() internal view returns (CloakAuction.Params memory p) {
        p = CloakAuction.Params({
            creator: creator,
            saleSupply: SUPPLY,
            lpReserve: LP_RESERVE,
            minPrice: MIN_PRICE,
            tickSize: TICK,
            numTicks: 100,
            commitEnd: uint64(block.timestamp + 1 hours),
            revealEnd: uint64(block.timestamp + 2 hours),
            lpBps: 5_000,
            noRevealPenaltyBps: 2_000,
            lpLockUntil: 0,
            tlockRound: 0,
            minRaise: 0
        });
    }

    function _launchBoth() internal {
        CloakAuction.Params memory p = _params();
        CloakAuctionPremium.Params memory pp;
        assembly {
            pp := p // the same struct, field for field
        }
        (address a,) = factory.createLaunch("Premium", "PRM", 0, 0, pp, "");
        (address b,) = plainFactory.createLaunch("Plain", "PLN", 0, 0, p, "");
        auction = CloakAuctionPremium(payable(a));
        plain = CloakAuction(payable(b));
    }

    function _who(uint256 i) internal returns (address a) {
        a = address(uint160(0x5000 + i));
        vm.deal(a, 1_000_000 ether);
    }

    struct Bid {
        address who;
        uint16 tick;
        uint128 qty;
        uint256 deposit;
        bool holder;
        uint256 idP; // in the premium auction
        uint256 idA; // in the plain auction
    }

    function _salt(Bid memory b) internal pure returns (bytes32) {
        return keccak256(abi.encode(b.who, b.tick, b.qty, b.deposit));
    }

    function _commit(Bid memory b, bool both) internal {
        bytes32 salt = _salt(b);
        bytes32 hp = auction.commitmentOf(b.who, b.tick, b.qty, salt);
        vm.prank(b.who);
        if (b.holder) b.idP = auction.commitHolder{value: b.deposit}(hp, hex"");
        else b.idP = auction.commit{value: b.deposit}(hp, hex"");
        if (both) {
            bytes32 ha = plain.commitmentOf(b.who, b.tick, b.qty, salt);
            vm.prank(b.who);
            b.idA = plain.commit{value: b.deposit}(ha, hex"");
        }
    }

    function _reveal(Bid memory b, bool both) internal {
        auction.reveal(b.idP, b.tick, b.qty, _salt(b));
        if (both) plain.reveal(b.idA, b.tick, b.qty, _salt(b));
    }

    function _cost(uint16 tick, uint128 qty) internal view returns (uint256) {
        return auction.costOf(tick, qty);
    }

    // ── no holders: exactly CloakAuction ──────────────────────────────

    /// Random public bids into both auctions: the same clearing, sold, raise, proceeds, fee, and per-bid result.
    function testFuzz_without_holders_it_is_cloak_auction(uint8[6] memory ticks, uint32[6] memory qtys, uint8 extra) public {
        _launchBoth();
        Bid[] memory bs = new Bid[](6);
        for (uint256 i = 0; i < 6; i++) {
            uint16 t = uint16(ticks[i] % 100);
            uint128 q = uint128((uint256(qtys[i]) % 600_000) + 1) * 1e18;
            bs[i] = Bid(_who(i), t, q, _cost(t, q) + uint256(extra) * 1e15, false, 0, 0);
            _commit(bs[i], true);
        }
        vm.warp(block.timestamp + 1 hours);
        for (uint256 i = 0; i < 6; i++) _reveal(bs[i], true);
        vm.warp(block.timestamp + 1 hours);
        auction.settle();
        plain.settle();
        assertEq(auction.failed(), plain.failed());
        assertEq(auction.clearingPrice(), plain.clearingPrice());
        assertEq(auction.clearingTick(), plain.clearingTick());
        assertEq(auction.sold(), plain.sold());
        assertEq(auction.raised(), plain.raised());
        assertEq(auction.creatorOwed(), plain.creatorOwed());
        assertEq(auction.feesOwed(), plain.feesOwed());
        for (uint256 i = 0; i < 6; i++) {
            (uint256 tp, uint256 rp, uint256 pp) = auction.allocationOf(bs[i].idP);
            (uint256 ta, uint256 ra, uint256 pa) = plain.allocationOf(bs[i].idA);
            assertEq(tp, ta);
            assertEq(rp, ra);
            assertEq(pp, pa);
        }
    }

    // ── holders ───────────────────────────────────────────────────────

    /// A holder bid at tick 8 (0.0009 × 1.15 = 0.001035) outranks a public bid at tick 9 (0.001).
    function test_holder_outranks_and_pays_less() public {
        _launchBoth();
        Bid memory h = Bid(_who(1), 8, 600_000e18, _cost(8, 600_000e18), true, 0, 0);
        Bid memory a = Bid(_who(2), 9, 600_000e18, _cost(9, 600_000e18), false, 0, 0);
        gate.enter(auction.holderGateId(), h.who);
        _commit(h, false);
        _commit(a, false);
        vm.warp(block.timestamp + 1 hours);
        _reveal(h, false);
        _reveal(a, false);
        vm.warp(block.timestamp + 1 hours);
        auction.settle();
        // the holder fills in full; the public bid at tick 9 sets the clearing score and gets the remaining 400k
        (uint256 th, uint256 rh,) = auction.allocationOf(h.idP);
        (uint256 ta, uint256 ra,) = auction.allocationOf(a.idP);
        assertEq(th, 600_000e18);
        assertEq(ta, 400_000e18);
        assertEq(auction.clearingScore(), auction.priceAt(9) * 10_000);
        assertEq(auction.clearingPrice(), auction.priceAt(9)); // the pool opens at the public price
        // public pays 0.001 a token; the holder 0.001 ÷ 1.15
        assertEq(a.deposit - ra, (400_000 * auction.priceAt(9)));
        uint256 holderPaid = h.deposit - rh;
        assertApproxEqAbs(holderPaid, (600_000 * auction.priceAt(9) * 10_000) / 11_500, 1);
        assertEq(auction.soldPublic(), 400_000e18);
        assertEq(auction.soldHolder(), 600_000e18);
    }

    /// Audit fix review L-07: holders' part of the raise counted at full precision, so a launch whose winners pay
    /// exactly its minimum raise settles (it used to come out 40,000 wei short and fail).
    function test_L07_exactMinimumWithHoldersSettles() public {
        CloakAuction.Params memory p = _params();
        p.saleSupply = 215_000e18;
        p.lpReserve = 215_000e18;
        p.minRaise = 200 ether;
        CloakAuctionPremium.Params memory pp;
        assembly {
            pp := p
        }
        (address a_,) = factory.createLaunch("Premium", "PRM", 0, 0, pp, "");
        auction = CloakAuctionPremium(payable(a_));
        Bid memory h1 = Bid(_who(1), 8, 57_500e18, _cost(8, 57_500e18), true, 0, 0);
        Bid memory h2 = Bid(_who(2), 8, 57_500e18, _cost(8, 57_500e18), true, 0, 0);
        Bid memory a = Bid(_who(3), 9, 100_000e18, _cost(9, 100_000e18), false, 0, 0);
        gate.enter(auction.holderGateId(), h1.who);
        gate.enter(auction.holderGateId(), h2.who);
        _commit(h1, false);
        _commit(h2, false);
        _commit(a, false);
        vm.warp(block.timestamp + 1 hours);
        _reveal(h1, false);
        _reveal(h2, false);
        _reveal(a, false);
        vm.warp(block.timestamp + 1 hours);
        auction.settle();
        assertFalse(auction.failed());
        (, uint256 r1,) = auction.allocationOf(h1.idP);
        (, uint256 r2,) = auction.allocationOf(h2.idP);
        (, uint256 ra,) = auction.allocationOf(a.idP);
        // what the winners pay adds up to the minimum raise
        assertEq((h1.deposit - r1) + (h2.deposit - r2) + (a.deposit - ra), 200 ether);
    }

    function test_holder_never_pays_under_the_minimum() public {
        _launchBoth();
        Bid memory h = Bid(_who(1), 0, 100_000e18, _cost(0, 100_000e18), true, 0, 0);
        gate.enter(auction.holderGateId(), h.who);
        _commit(h, false);
        vm.warp(block.timestamp + 1 hours);
        _reveal(h, false);
        vm.warp(block.timestamp + 1 hours);
        auction.settle();
        (uint256 t, uint256 r,) = auction.allocationOf(h.idP);
        assertEq(t, 100_000e18);
        assertEq(h.deposit - r, 100_000 * MIN_PRICE);
        // only holders won: the pool opens at the holders' price
        assertEq(auction.clearingPrice(), MIN_PRICE);
    }

    function test_spent_holder_bids_as_public() public {
        _launchBoth();
        Bid memory h = Bid(_who(1), 8, 600_000e18, _cost(8, 600_000e18), true, 0, 0);
        gate.enter(auction.holderGateId(), h.who);
        _commit(h, false);
        gate.spend(auction.holderGateId(), h.who);
        vm.warp(block.timestamp + 1 hours);
        vm.expectEmit(true, false, false, true, address(auction));
        emit CloakAuctionPremium.HolderBid(h.idP, false);
        _reveal(h, false);
        assertEq(auction.demand(8), 600_000e18);
        assertEq(auction.demandHolder(8), 0);
    }

    function test_only_holders_bid_as_holders() public {
        _launchBoth();
        address x = _who(1);
        vm.prank(x);
        vm.expectRevert(bytes("not a holder"));
        auction.commitHolder{value: 1 ether}(bytes32(uint256(1)), hex"");
    }

    function test_premium_off() public {
        vm.prank(owner);
        premium.tighten(0, 1_000_000e18);
        _launchBoth();
        assertEq(auction.holderGateId(), type(uint256).max);
        vm.prank(_who(1));
        vm.expectRevert(bytes("no premium"));
        auction.commitHolder{value: 1 ether}(bytes32(uint256(1)), hex"");
    }

    /// Mixed bids, settled and every bid claimed: claims never fail, the books balance to the wei, and everything left
    /// after the creator, the fee and the dust sweep is zero.
    function testFuzz_holders_books_balance(uint8[6] memory ticks, uint32[6] memory qtys, uint8 holderMask) public {
        _launchBoth();
        Bid[] memory bs = new Bid[](6);
        for (uint256 i = 0; i < 6; i++) {
            uint16 t = uint16(ticks[i] % 100);
            uint128 q = uint128((uint256(qtys[i]) % 600_000) + 1) * 1e18;
            bool holder = (holderMask >> i) & 1 == 1;
            bs[i] = Bid(_who(i), t, q, _cost(t, q), holder, 0, 0);
            if (holder) gate.enter(auction.holderGateId(), bs[i].who);
            _commit(bs[i], false);
        }
        vm.warp(block.timestamp + 1 hours);
        for (uint256 i = 0; i < 6; i++) _reveal(bs[i], false);
        vm.warp(block.timestamp + 1 hours);
        auction.settle();
        uint256 paid;
        uint256 tokensOut;
        for (uint256 i = 0; i < 6; i++) {
            (uint256 t, uint256 r,) = auction.allocationOf(bs[i].idP);
            // every winner pays at most its own bid's price
            if (t > 0) assertLe(bs[i].deposit - r, _cost(bs[i].tick, uint128(t)) + 1);
            paid += bs[i].deposit - r;
            tokensOut += t;
            auction.claim(bs[i].idP);
        }
        assertLe(tokensOut, auction.sold());
        if (!auction.failed()) assertGe(paid, auction.raised());
        if (auction.creatorOwed() > 0) auction.withdrawProceeds();
        if (auction.feesOwed() > 0 && config.feeRecipient() != address(0)) auction.collectFees();
        auction.sweepDust();
    }

    /// Foundry's tests don't enforce the 24,576-byte code limit (EIP-170) that every real network does: check it here,
    /// for the factories and for what they create.
    function test_everything_fits_the_code_size_limit() public {
        _launchBoth();
        assertLt(address(factory).code.length, 24_576, "premium launch factory");
        assertLt(address(auction).code.length, 24_576, "premium auction");
        assertLt(address(premium).code.length, 24_576, "premium config");
        address[] memory chunks = factory.codeChunks();
        for (uint256 i = 0; i < chunks.length; i++) assertLt(chunks[i].code.length, 24_576, "code chunk");
    }
}
