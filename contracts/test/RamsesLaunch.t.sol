// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IFeeLocker, CloakAuction, IMarketSeeder} from "../src/CloakAuction.sol";
import {CloakPremiumFactory} from "../src/CloakPremiumFactory.sol";
import {CloakAuctionPremium} from "../src/CloakAuctionPremium.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakVestingDeployer} from "../src/CloakVesting.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {
    CloakRamsesSeeder,
    IRamsesV3Factory,
    IRamsesPositionManager,
    IWHYPE,
    ICloakLaunchFactoryR
} from "../src/CloakRamsesSeeder.sol";
import {MockGate} from "./CloakDropPremium.t.sol";

interface IERC20L {
    function balanceOf(address) external view returns (uint256);
}

/// A whole premium launch into Ramses on a fork of Elysium mainnet: the real CloakPremiumFactory built with
/// CloakRamsesSeeder, bids, settlement, the market on Ramses, claims, fees. setUp switches the fork's EVM to Cancun
/// (Ramses' contracts use Cancun opcodes; Elysium runs Cancun).
contract RamsesLaunchTest is Test {
    IRamsesV3Factory constant RF = IRamsesV3Factory(0x29cd8852FF040CfE74fb20277A121eD1293AFb41);
    IRamsesPositionManager constant NPM = IRamsesPositionManager(0x6F17dB548544a19162E82b20c67aBee99960a89a);
    IWHYPE constant WHYPE = IWHYPE(0xbA876237B0F021A6c6D852d6c26E107997cC5E81);

    CloakConfig config;
    CloakPremiumFactory factory;
    CloakRamsesSeeder seeder;
    address creator = makeAddr("creator");
    address treasury = makeAddr("treasury");
    address owner = makeAddr("owner");

    uint256 constant SUPPLY = 1_000_000e18;
    uint256 constant LP_RESERVE = 1_000_000e18;
    uint256 constant MIN_PRICE = 0.0001 ether;
    uint256 constant TICK = 0.0001 ether;

    function setUp() public {
        vm.createSelectFork(vm.envOr("MAINNET_RPC", string("https://rpc.elysium.kinetiq.xyz")));
        vm.setEvmVersion("cancun"); // Ramses' contracts use Cancun opcodes (Elysium runs Cancun)
        config = new CloakConfig(address(1), treasury);
        seeder = new CloakRamsesSeeder(RF, NPM, WHYPE, address(this));
        CloakPremiumConfig premium = new CloakPremiumConfig(makeAddr("cloak"), address(new MockGate()), owner, 1_500, 1_000_000e18);
        CloakVestingDeployer vd_factory = new CloakVestingDeployer(address(0));
        factory = new CloakPremiumFactory(config, vd_factory, seeder, IFeeLocker(address(0)), premium, IMarketSeeder(address(0)));
        vd_factory.setFactory(address(factory));
        seeder.setFactory(ICloakLaunchFactoryR(address(factory)));
    }

    function _launch(uint64 lock) internal returns (CloakAuctionPremium a) {
        CloakAuctionPremium.Params memory p = CloakAuctionPremium.Params({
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
            lpLockUntil: lock,
            tlockRound: 0,
            minRaise: 0
        });
        (address x,) = factory.createLaunch("Ramses Launch", "RAML", 0, 0, p, "");
        a = CloakAuctionPremium(payable(x));
    }

    struct B {
        address who;
        uint16 tick;
        uint128 qty;
        uint256 id;
    }

    function _bids(CloakAuctionPremium a) internal returns (B[] memory bs) {
        bs = new B[](4);
        for (uint256 i; i < 4; i++) {
            bs[i] = B(address(uint160(0x7000 + i)), uint16(10 + i * 5), uint128(300_000e18), 0);
            vm.deal(bs[i].who, 1_000 ether);
            bytes32 h = a.commitmentOf(bs[i].who, bs[i].tick, bs[i].qty, bytes32(i));
            uint256 dep = a.costOf(bs[i].tick, bs[i].qty);
            vm.prank(bs[i].who);
            bs[i].id = a.commit{value: dep}(h, hex"");
        }
        (,,,,,, uint64 commitEnd, uint64 revealEnd,,,,,) = a.params();
        vm.warp(uint256(commitEnd) + 1);
        for (uint256 i; i < 4; i++) a.reveal(bs[i].id, bs[i].tick, bs[i].qty, bytes32(i));
        vm.warp(uint256(revealEnd) + 1);
    }

    function _sqrtPrice(address pool) internal view returns (uint160 p) {
        (, bytes memory r) = pool.staticcall(abi.encodeWithSignature("slot0()"));
        p = uint160(uint256(bytes32(r)));
    }

    function test_launchSettlesIntoRamses_lockedForeverCreatorEarns() public {
        CloakAuctionPremium a = _launch(type(uint64).max);
        address token = address(a.token());
        B[] memory bs = _bids(a);
        uint256 g = gasleft();
        a.settle();
        emit log_named_uint("settle gas", g - gasleft());

        address pool = RF.getPool(token, address(WHYPE), 200);
        assertTrue(pool != address(0), "a Ramses pool");
        assertEq(a.uniPair(), pool, "the auction's market is the Ramses pool");
        assertEq(address(a.pair()), pool);
        assertGt(a.lpShares(), 0);
        CloakRamsesSeeder.Launch memory l = seeder.launchOf(token);
        assertEq(l.pool, pool);
        assertEq(l.feeTo, creator, "the creator earns the fees");
        assertEq(_sqrtPrice(pool), seeder.sqrtPriceFor(a.clearingPrice(), token < address(WHYPE)), "at the clearing price");
        // the seeder keeps nothing loose
        assertEq(IERC20L(token).balanceOf(address(seeder)), 0);
        assertEq(WHYPE.balanceOf(address(seeder)), 0);
        assertEq(address(seeder).balance, 0);
        // every bidder claims, and the auction's books close
        for (uint256 i; i < bs.length; i++) a.claim(bs[i].id);
        uint256 got;
        for (uint256 i; i < bs.length; i++) got += IERC20L(token).balanceOf(bs[i].who);
        assertEq(got, a.sold(), "bidders got what was sold");
    }

    function test_burnedLaunch_feesToDead() public {
        CloakAuctionPremium a = _launch(0);
        _bids(a);
        a.settle();
        assertEq(seeder.launchOf(address(a.token())).feeTo, seeder.DEAD());
    }

    /// Someone creates the launch's pool early at a silly price: settlement still opens it at the clearing price.
    function test_poolMadeEarly_settlesAtTheClearingPrice() public {
        CloakAuctionPremium a = _launch(type(uint64).max);
        address token = address(a.token());
        bool tokenIs0 = token < address(WHYPE);
        address pool = RF.createPool(token, address(WHYPE), 200, seeder.sqrtPriceFor(MIN_PRICE * 1_000, tokenIs0));
        _bids(a);
        a.settle();
        assertEq(a.uniPair(), pool);
        uint160 target = seeder.sqrtPriceFor(a.clearingPrice(), tokenIs0);
        uint160 got = _sqrtPrice(pool);
        assertLe(got > target ? got - target : target - got, uint256(target) / 10_000);
    }

    /// The factory only makes launches that keep the liquidity for good or burn it: Ramses positions stay with the
    /// seeder, so a timed lock (handing liquidity back on a date) is refused at creation.
    function test_timedLocksRefused() public {
        assertFalse(factory.timedLocks());
        CloakAuctionPremium.Params memory p;
        p.creator = creator;
        p.saleSupply = SUPPLY;
        p.lpReserve = LP_RESERVE;
        p.minPrice = MIN_PRICE;
        p.tickSize = TICK;
        p.numTicks = 100;
        p.commitEnd = uint64(block.timestamp + 1 hours);
        p.revealEnd = uint64(block.timestamp + 2 hours);
        p.lpBps = 5_000;
        p.lpLockUntil = uint64(block.timestamp + 30 days);
        vm.expectRevert(bytes("lock"));
        factory.createLaunch("X", "X", 0, 0, p, "");
    }
}
