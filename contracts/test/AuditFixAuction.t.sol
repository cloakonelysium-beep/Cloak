// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IFeeLocker, IMarketSeeder, CloakAuction} from "../src/CloakAuction.sol";
import {CloakFactory} from "../src/CloakFactory.sol";
import {CloakToken} from "../src/CloakToken.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakVestingDeployer} from "../src/CloakVesting.sol";
import {CloakSeeder} from "../src/CloakSeeder.sol";
import {IUniswapV2Factory, IWETH} from "../src/uniswap/IUniswapV2.sol";

interface IERC20T {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// Seeds a "market" that uses only part of the HYPE it is given (or none at all) and sends the rest back.
contract PartialSeeder is IMarketSeeder {
    uint256 public usedBps = 10_000;
    bool public noMarket;
    bool public reverts;
    /// like Ramses and the v4 hook: no LP token to lock
    bool public constant timedLocks = false;

    function setReverts(bool r) external {
        reverts = r;
    }

    function set(uint256 bps, bool none) external {
        usedBps = bps;
        noMarket = none;
    }

    function seed(address token, uint256 tokenAmount, uint256, address)
        external
        payable
        returns (address market, address uniPair, uint256 shares, uint256 hypeUsed, uint256 tokensUsed)
    {
        require(!reverts, "broken");
        require(IERC20T(token).transferFrom(msg.sender, address(this), tokenAmount), "tf");
        hypeUsed = noMarket ? 0 : (msg.value * usedBps) / 10_000;
        if (msg.value > hypeUsed) {
            (bool ok,) = msg.sender.call{value: msg.value - hypeUsed}("");
            require(ok, "back");
        }
        if (noMarket) {
            // like the real seeders: nothing opened, so the tokens go back too
            require(IERC20T(token).transfer(msg.sender, tokenAmount), "t back");
            return (address(0), address(0), 0, 0, 0);
        }
        return (address(this), address(0), 1, hypeUsed, tokenAmount);
    }
}

contract AuditFixAuctionTest is Test {
    CloakConfig config;
    CloakFactory factory;
    PartialSeeder seeder;
    CloakAuction auction;
    CloakToken token;
    CloakVestingDeployer vd;

    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address mallory = makeAddr("mallory");

    function setUp() public {
        config = new CloakConfig(address(1), address(0));
        vd = new CloakVestingDeployer(address(0));
        seeder = new PartialSeeder();
        factory = new CloakFactory(config, vd, IMarketSeeder(address(seeder)), IFeeLocker(address(0)), IMarketSeeder(address(0)));
        vd.setFactory(address(factory));
        vm.deal(alice, 10_000 ether);
        vm.deal(bob, 10_000 ether);
        _launchWith(_params(1_000_000e18, 1_000_000e18, 5_000, 0));
    }

    function _params(uint256 sale, uint256 reserve, uint16 lpBps, uint256 minRaise) internal view returns (CloakAuction.Params memory) {
        return CloakAuction.Params({
            creator: creator,
            saleSupply: sale,
            lpReserve: reserve,
            minPrice: 0.0001 ether,
            tickSize: 0.0001 ether,
            numTicks: 100,
            commitEnd: uint64(block.timestamp + 1 hours),
            revealEnd: uint64(block.timestamp + 2 hours),
            lpBps: lpBps,
            noRevealPenaltyBps: 2_000,
            lpLockUntil: 0,
            tlockRound: 0,
            minRaise: uint128(minRaise)
        });
    }

    function _launchWith(CloakAuction.Params memory p) internal {
        (address a, address t) = factory.createLaunch("Cloak Test", "CLK", 100_000e18, 30 days, p, "ipfs://meta");
        auction = CloakAuction(payable(a));
        token = CloakToken(t);
    }

    function _bidAndSettle() internal returns (uint256 a, uint256 b) {
        (a, b) = _bid();
        auction.settle();
    }

    /// @dev Two revealed bids that fill the sale, with the reveal window over.
    function _bid() internal returns (uint256 a, uint256 b) {
        (,,,,,, uint64 commitEnd, uint64 revealEnd,,,,,) = auction.params();
        bytes32 sa = keccak256("a");
        bytes32 sb = keccak256("b");
        bytes32 ha = auction.commitmentOf(alice, 9, 600_000e18, sa);
        bytes32 hb = auction.commitmentOf(bob, 9, 400_000e18, sb);
        vm.prank(alice);
        a = auction.commit{value: 1_000 ether}(ha, hex"");
        vm.prank(bob);
        b = auction.commit{value: 1_000 ether}(hb, hex"");
        vm.warp(commitEnd);
        auction.reveal(a, 9, 600_000e18, sa);
        auction.reveal(b, 9, 400_000e18, sb);
        vm.warp(revealEnd);
    }

    /// H-05: before the fix, HYPE the pool didn't use went to the creator's proceeds. Now it goes back to the winners.
    function test_H05_unusedPoolHypeGoesToBidders() public {
        seeder.set(4_000, false); // the pool takes only 40% of its budget
        (uint256 a, uint256 b) = _bidAndSettle();
        assertFalse(auction.failed());
        uint256 leftover = auction.lpLeftover();
        assertGt(leftover, 0);

        uint256 raised = auction.raised();
        uint256 fee = auction.feesOwed();
        uint256 net = raised - fee;
        uint256 budget = (net * 5_000) / 10_000;
        // creator gets the net minus the whole pool budget, used or not
        assertEq(auction.creatorOwed(), net - budget);
        assertEq(leftover, budget - (budget * 4_000) / 10_000);

        (uint256 ta, uint256 ra,) = auction.allocationOf(a);
        (uint256 tb, uint256 rb,) = auction.allocationOf(b);
        uint256 price = auction.clearingPrice();
        // each winner's refund includes their share of the leftover, by tokens won
        assertApproxEqAbs(ra, 1_000 ether - (ta * price) / 1e18 + (leftover * ta) / auction.sold(), 1);
        assertApproxEqAbs(rb, 1_000 ether - (tb * price) / 1e18 + (leftover * tb) / auction.sold(), 1);

        // everyone can be paid in full, then the dust sweep still works
        uint256 aBefore = alice.balance;
        uint256 bBefore = bob.balance;
        auction.claim(a);
        auction.claim(b);
        assertEq(alice.balance - aBefore, ra);
        assertEq(bob.balance - bBefore, rb);
        vm.prank(creator);
        auction.withdrawProceeds();
        auction.sweepDust();
        assertLe(address(auction).balance, auction.feesOwed() + 1);
    }

    /// H-05 control: a pool that uses its whole budget leaves nothing over and the creator's share is unchanged.
    function test_H05_fullPoolLeavesNoLeftover() public {
        _bidAndSettle();
        assertEq(auction.lpLeftover(), 0);
        uint256 net = auction.raised() - auction.feesOwed();
        assertEq(auction.creatorOwed(), net - (net * 5_000) / 10_000);
    }

    /// H-04: no market means the launch fails, every deposit comes back in full and no fee is kept.
    function test_H04_noMarketFailsAndRefundsEverything() public {
        seeder.set(0, true);
        (uint256 a, uint256 b) = _bidAndSettle();
        assertTrue(auction.failed());
        assertEq(auction.feesOwed(), 0);
        assertEq(auction.creatorOwed(), 0);
        (, uint256 ra,) = auction.allocationOf(a);
        (, uint256 rb,) = auction.allocationOf(b);
        assertEq(ra, 1_000 ether);
        assertEq(rb, 1_000 ether);
        auction.claim(a);
        auction.claim(b);
        assertEq(address(auction).balance, 0);
    }

    /// H-04: only the factory may use the token deployer, so nobody can deploy a launch's token (and set up its pool)
    /// ahead of the real launch.
    function test_H04_strangerCantUseTheDeployer() public {
        vm.startPrank(mallory);
        vm.expectRevert(bytes("factory"));
        vd.deployToken("Fake", "FK", new address[](0), new uint256[](0));
        vm.expectRevert(bytes("binder"));
        vd.setFactory(mallory);
        vm.stopPrank();
        vm.expectRevert(bytes("factory set"));
        vd.setFactory(mallory);
    }

    /// L-04: a launch that promises a pool must keep a real token reserve for it.
    function test_L04_dustPoolReserveRefused() public {
        vm.expectRevert(bytes("pool reserve"));
        factory.createLaunch("Cloak Test", "CLK", 0, 30 days, _params(1e6, 1e6, 5_000, 0), "ipfs://meta");
    }

    /// L-02: before, every revealed bid added to the rounding buffer, so dust bids below the clearing price pushed a
    /// launch that exactly met its minimum raise under it and failed it. Now only pro-rata bids at the clearing price
    /// count, and the minimum is checked against what bidders actually pay.
    function test_L02_dustBidsCantFailALaunchAtItsMinimum() public {
        // clearing at tick 9 (0.001 HYPE) for the whole 1M supply is exactly 1,000 HYPE
        _launchWith(_params(1_000_000e18, 1_000_000e18, 5_000, 1_000 ether));
        bytes32 sa = keccak256("a");
        bytes32 ha = auction.commitmentOf(alice, 9, 1_000_000e18, sa);
        vm.prank(alice);
        uint256 a = auction.commit{value: 1_000 ether}(ha, hex"");
        uint256[] memory dust = new uint256[](20);
        for (uint256 i; i < 20; ++i) {
            bytes32 hd = auction.commitmentOf(mallory, 0, 1e18, bytes32(i));
            vm.deal(mallory, 1 ether);
            vm.prank(mallory);
            dust[i] = auction.commit{value: 0.001 ether}(hd, hex"");
        }
        vm.warp(block.timestamp + 1 hours);
        auction.reveal(a, 9, 1_000_000e18, sa);
        for (uint256 i; i < 20; ++i) auction.reveal(dust[i], 0, 1e18, bytes32(i));
        vm.warp(block.timestamp + 1 hours);
        auction.settle();
        assertFalse(auction.failed());
        assertEq(auction.raised(), 1_000 ether);
    }

    // ── audit H-04: the Uniswap v4 backup ─────────────────────────────

    PartialSeeder backup;

    /// A factory whose main seeder (standing in for Ramses) can't open the market, with `backup` behind it.
    function _withBackup() internal {
        backup = new PartialSeeder();
        CloakVestingDeployer vd2 = new CloakVestingDeployer(address(0));
        factory = new CloakFactory(config, vd2, IMarketSeeder(address(seeder)), IFeeLocker(address(0)), IMarketSeeder(address(backup)));
        vd2.setFactory(address(factory));
        seeder.set(10_000, true); // someone set up the main seeder's pool in advance: it opens nothing
        _launchWith(_params(1_000_000e18, 1_000_000e18, 5_000, 0));
    }

    /// H-04: before, a pool set up in advance made the launch fail. Now the backup opens the market and the launch goes on.
    function test_H04_backupOpensTheMarket() public {
        _withBackup();
        backup.set(6_000, false); // its pool uses 60% of the budget and sends the rest back
        (uint256 a,) = _bidAndSettle();
        assertFalse(auction.failed(), "the launch goes on");
        assertEq(address(auction.pair()), address(backup), "on the backup's market");
        assertGt(address(backup).balance, 0, "the pool got its HYPE");
        assertEq(address(seeder).balance, 0, "the main seeder kept nothing");
        assertGt(auction.lpLeftover(), 0, "what the backup sent back goes to the winners");
        (uint256 tokens,,) = auction.allocationOf(a);
        assertEq(tokens, 600_000e18);
    }

    /// H-04: a backup that refuses leaves the launch open to settle again. If it still refuses 3 days after the reveals,
    /// the launch fails and every bidder gets their deposit back.
    function test_H04_brokenBackupStillRefundsEveryone() public {
        _withBackup();
        (uint256 a, uint256 b) = _bid();
        backup.setReverts(true);
        vm.expectRevert(bytes("backup"));
        auction.settle();
        assertFalse(auction.settled(), "can be settled again");
        (,,,,,,, uint64 revealEnd,,,,,) = auction.params();
        vm.warp(uint256(revealEnd) + 3 days - 1);
        vm.expectRevert(bytes("backup"));
        auction.settle();
        vm.warp(uint256(revealEnd) + 3 days);
        auction.settle();
        assertTrue(auction.failed());
        (, uint256 ra,) = auction.allocationOf(a);
        (, uint256 rb,) = auction.allocationOf(b);
        assertEq(ra, 1_000 ether);
        assertEq(rb, 1_000 ether);
    }

    /// H-04: whoever settles can't starve the backup of gas to make the launch fail on purpose.
    function test_H04_settlerCantStarveTheBackup() public {
        uint256 t0 = block.timestamp;
        _withBackup();
        bytes32 sa = keccak256("a");
        bytes32 ha = auction.commitmentOf(alice, 9, 1_000_000e18, sa);
        vm.prank(alice);
        uint256 a = auction.commit{value: 1_000 ether}(ha, hex"");
        vm.warp(t0 + 1 hours);
        auction.reveal(a, 9, 1_000_000e18, sa);
        vm.warp(t0 + 2 hours);
        vm.prank(mallory);
        (bool ok,) = address(auction).call{gas: 2_000_000}(abi.encodeCall(CloakAuction.settle, ()));
        assertFalse(ok, "too little gas reverts the settle instead of failing the launch");
        assertFalse(auction.settled());
        auction.settle();
        assertFalse(auction.failed());
        assertEq(address(auction.pair()), address(backup));
    }

    /// H-04: the backup must be another seeder that keeps no LP token, behind a main seeder that keeps none either.
    function test_H04_factoryChecksTheBackup() public {
        backup = new PartialSeeder();
        vm.expectRevert(bytes("backup"));
        new CloakFactory(config, vd, IMarketSeeder(address(seeder)), IFeeLocker(address(0)), IMarketSeeder(address(seeder)));
        CloakSeeder v2 = new CloakSeeder(IUniswapV2Factory(address(0)), IWETH(address(0)), 997);
        vm.expectRevert(bytes("backup"));
        new CloakFactory(config, vd, IMarketSeeder(address(v2)), IFeeLocker(address(0)), IMarketSeeder(address(backup)));
    }
}
