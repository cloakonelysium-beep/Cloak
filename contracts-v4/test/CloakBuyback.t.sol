// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey as V4Key} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams as V4Swap} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "gloam/GloamVaultSwapV4.sol";
import {CloakBuyback} from "cloak-gloam/CloakBuyback.sol";
import {CloakBurner} from "cloak-gloam/CloakBurner.sol";
import {CloakWHYPE} from "cloak-gloam/CloakWHYPE.sol";
import {TestToken, TestBurnable} from "cloak-gloam/TestToken.sol";

/// Opens HYPE / token pools, adds full-range liquidity, and swaps in either direction (anyone moving the price).
contract Desk is IUnlockCallback {
    IPoolManager immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function open(V4Key memory key, uint160 sqrtPriceX96, int256 liq) external payable {
        pm.initialize(key, sqrtPriceX96);
        pm.unlock(abi.encode(uint8(0), key, liq, false));
    }

    /// Exact-in swap: HYPE for the token (zeroForOne) or back.
    function swap(V4Key memory key, uint256 amountIn, bool zeroForOne) external payable {
        pm.unlock(abi.encode(uint8(1), key, int256(amountIn), zeroForOne));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (uint8 op, V4Key memory key, int256 x, bool z) = abi.decode(data, (uint8, V4Key, int256, bool));
        BalanceDelta d;
        if (op == 0) {
            (d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(-887220, 887220, x, 0), "");
        } else {
            d = pm.swap(key, V4Swap(z, -x, z ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1), "");
        }
        _settle(key, d.amount0(), d.amount1());
        return "";
    }

    function _settle(V4Key memory key, int128 a0, int128 a1) internal {
        if (a0 < 0) {
            pm.settle{value: uint256(uint128(-a0))}();
        } else if (a0 > 0) {
            pm.take(key.currency0, address(this), uint256(uint128(a0)));
        }
        if (a1 < 0) {
            pm.sync(key.currency1);
            TestToken(Currency.unwrap(key.currency1)).transfer(address(pm), uint256(uint128(-a1)));
            pm.settle();
        } else if (a1 > 0) {
            pm.take(key.currency1, address(this), uint256(uint128(a1)));
        }
    }

    receive() external payable {}
}

/// CloakRamsesSeeder's record, as the buyback reads it.
contract FakeSeeder {
    struct Launch {
        address pool;
        uint256 tokenId;
        address feeTo;
        uint64 listedAt;
    }

    mapping(address => Launch) internal _l;

    function list(address token) external {
        _l[token] = Launch(address(0xBEEF), 1, address(0xFEE), uint64(block.timestamp));
    }

    function launchOf(address token) external view returns (Launch memory) {
        return _l[token];
    }
}

/// A treasury that's a contract (a Safe in production): takes HYPE and can name the keeper.
contract Treasury {
    function setKeeper(CloakBuyback b, address k) external {
        b.setKeeper(k);
    }

    receive() external payable {}
}

/**
 * CloakBuyback on the real v4 PoolManager: revenue splits 40 / 60, the 60% buys $CLOAK in a plain HYPE / $CLOAK pool
 * (testnet's setup; on mainnet the same code points at Montra's pool), 75% of each buy is burned and 25% goes to the
 * treasury, and every limit and price check holds.
 */
contract CloakBuybackTest is Test {
    PoolManager pm;
    TestBurnable cloak;
    TestToken usdc;
    CloakWHYPE whype;
    CloakBurner burner;
    CloakBuyback bb;
    Desk desk;
    Treasury treasury;
    address keeper = address(0xCEE9);
    address anyone = address(0xA11CE);

    // 1 HYPE = 1,000,000 $CLOAK: sqrt = 1000
    uint160 constant SQRT_1M = uint160(1000 << 96);
    // 1 HYPE = 40 USDC (6 decimals vs 18): price 40e6 / 1e18 = 4e-11, sqrt ~ 6.3246e-6
    uint160 constant SQRT_USDC = 501082896750095862372827; // sqrt(4e-11) * 2^96
    uint256 constant CLOAK_SUPPLY = 1_000_000_000e18;
    int256 constant LIQ = 900_000e18;

    function setUp() public {
        vm.warp(1_900_000_000);
        pm = new PoolManager(address(this));
        cloak = new TestBurnable();
        usdc = new TestToken("USD Coin", "USDC", 6);
        whype = new CloakWHYPE();
        burner = new CloakBurner(address(cloak));
        treasury = new Treasury();
        desk = new Desk(pm);

        cloak.mint(address(desk), CLOAK_SUPPLY);
        usdc.mint(address(desk), 10_000_000e6);
        vm.deal(address(desk), 10_000 ether);
        // 900 HYPE and 900M $CLOAK in range; 5,000 HYPE and 200,000 USDC
        desk.open(_cloakKey(), SQRT_1M, LIQ);
        desk.open(_usdcKey(), SQRT_USDC, 31622776601683793);

        bb = new CloakBuyback(_config());
    }

    function _config() internal view returns (CloakBuyback.Config memory c) {
        c.cloak = address(cloak);
        c.treasury = address(treasury);
        c.burner = address(burner);
        c.poolManager = address(pm);
        c.whype = address(whype);
        c.keeper = keeper;
        c.poolFee = 3000;
        c.poolTickSpacing = 60;
        c.poolHooks = address(0);
        c.maxPerBuy = 1 ether;
        c.maxPerDay = 3 ether;
        c.minGap = 1 hours;
        c.maxImpactBps = 50; // 0.5% of in-range HYPE
        c.maxDeviationBps = 100; // 1%
        c.maxSlippageBps = 150; // 0.3% fee + impact
        c.obsGap = 5 minutes;
        c.window = 30 minutes;
        c.minObs = 4;
    }

    function _cloakKey() internal view returns (V4Key memory) {
        return V4Key(Currency.wrap(address(0)), Currency.wrap(address(cloak)), 3000, 60, IHooks(address(0)));
    }

    function _usdcKey() internal view returns (V4Key memory) {
        return V4Key(Currency.wrap(address(0)), Currency.wrap(address(usdc)), 3000, 60, IHooks(address(0)));
    }

    function _usdcPool() internal view returns (PoolKey memory) {
        return PoolKey(address(0), address(usdc), 3000, 60, address(0));
    }

    /// Four samples over 15 minutes, as the keeper would take them.
    function _samples() internal {
        for (uint256 i = 0; i < 4; i++) {
            bb.observe();
            skip(5 minutes);
        }
    }

    function _buy() internal returns (uint256, uint256) {
        vm.prank(keeper);
        return bb.buy();
    }

    function _fund(uint256 hype) internal {
        vm.deal(address(this), hype);
        (bool ok,) = address(bb).call{value: hype}("");
        assertTrue(ok);
        bb.split();
    }

    // ── revenue in ─────────────────────────────────────────────────────

    function test_split_hype_40_60() public {
        _fund(10 ether);
        assertEq(address(treasury).balance, 4 ether);
        assertEq(bb.budget(), 6 ether);
        assertEq(address(bb).balance, 6 ether);
        assertEq(bb.hypeIn(), 10 ether);
        assertEq(bb.hypeToTreasury(), 4 ether);
        // nothing new: nothing to split
        vm.expectRevert(CloakBuyback.Nothing.selector);
        bb.split();
        // more arrives: only the new part splits
        _fund(5 ether);
        assertEq(address(treasury).balance, 6 ether);
        assertEq(bb.budget(), 9 ether);
    }

    function test_cloak_revenue_is_all_burned() public {
        vm.prank(address(desk));
        cloak.transfer(address(bb), 5_000e18);
        bb.split();
        assertEq(cloak.totalSupply(), CLOAK_SUPPLY - 5_000e18);
        assertEq(burner.burnedFromSupply(), 5_000e18);
        assertEq(bb.cloakToBurner(), 5_000e18);
        assertEq(cloak.balanceOf(address(treasury)), 0);
    }

    function test_sweep_token_40_60_and_keeper_sells_for_hype() public {
        vm.prank(address(desk));
        usdc.transfer(address(bb), 1_000e6);
        vm.prank(anyone);
        bb.sweep(address(usdc));
        assertEq(usdc.balanceOf(address(treasury)), 400e6);
        assertEq(bb.toSell(address(usdc)), 600e6);

        // only the keeper sells
        vm.prank(anyone);
        vm.expectRevert(CloakBuyback.NotKeeper.selector);
        bb.sellToken(_usdcPool(), 600e6, 1);

        // 600 USDC at 40 USDC a HYPE is ~15 HYPE less the fee
        vm.prank(keeper);
        uint256 out = bb.sellToken(_usdcPool(), 600e6, 14.8 ether);
        assertGt(out, 14.8 ether);
        assertEq(bb.toSell(address(usdc)), 0);
        assertEq(bb.budget(), out);
        assertEq(address(bb).balance, out);
        // the HYPE from a sale is budget, not new revenue: split finds nothing
        vm.expectRevert(CloakBuyback.Nothing.selector);
        bb.split();
    }

    function test_sell_floor_is_enforced() public {
        vm.prank(address(desk));
        usdc.transfer(address(bb), 1_000e6);
        bb.sweep(address(usdc));
        vm.prank(keeper);
        vm.expectRevert(); // ShortOutput
        bb.sellToken(_usdcPool(), 600e6, 16 ether);
        vm.prank(keeper);
        vm.expectRevert(CloakBuyback.Nothing.selector);
        bb.sellToken(_usdcPool(), 600e6, 0);
        vm.prank(keeper);
        vm.expectRevert(CloakBuyback.Nothing.selector);
        bb.sellToken(_usdcPool(), 601e6, 1);
    }

    function test_sell_refuses_other_pools() public {
        vm.prank(address(desk));
        usdc.transfer(address(bb), 1_000e6);
        bb.sweep(address(usdc));
        PoolKey memory k = _usdcPool();
        k.hooks = address(0xBAD);
        vm.prank(keeper);
        vm.expectRevert(CloakBuyback.BadPool.selector);
        bb.sellToken(k, 100e6, 1);
        // never sells $CLOAK
        PoolKey memory c = PoolKey(address(0), address(cloak), 3000, 60, address(0));
        vm.prank(keeper);
        vm.expectRevert(CloakBuyback.BadPool.selector);
        bb.sellToken(c, 1, 1);
        // the pool must be against native HYPE
        PoolKey memory w = PoolKey(address(whype), address(usdc), 3000, 60, address(0));
        vm.prank(keeper);
        vm.expectRevert(CloakBuyback.BadPool.selector);
        bb.sellToken(w, 1, 1);
    }

    // Mainnet deploy review: a third allowed hook (the Ramses backup pools), and Ramses launches go to the treasury whole
    function test_each_allowed_hook_passes_the_pool_check_and_no_other() public {
        CloakBuyback.Config memory c = _config();
        (c.sellHookA, c.sellHookB, c.sellHookC) = (address(0xA), address(0xB), address(0xC));
        CloakBuyback b = new CloakBuyback(c);
        PoolKey memory k = _usdcPool();
        address[4] memory ok = [address(0), address(0xA), address(0xB), address(0xC)];
        vm.startPrank(keeper);
        for (uint256 i = 0; i < 4; i++) {
            k.hooks = ok[i];
            vm.expectRevert(CloakBuyback.Nothing.selector); // past the pool check: nothing swept yet
            b.sellToken(k, 1, 1);
        }
        k.hooks = address(0xD);
        vm.expectRevert(CloakBuyback.BadPool.selector);
        b.sellToken(k, 1, 1);
        vm.stopPrank();
    }

    function test_a_ramses_launch_goes_to_the_treasury_whole() public {
        FakeSeeder seeder = new FakeSeeder();
        CloakBuyback.Config memory c = _config();
        c.ramsesSeeder = address(seeder);
        CloakBuyback b = new CloakBuyback(c);
        TestToken dog = new TestToken("Dog", "DOG", 18);
        dog.mint(address(b), 1_000e18);
        seeder.list(address(dog));
        vm.prank(address(desk));
        usdc.transfer(address(b), 1_000e6);

        assertTrue(b.onRamses(address(dog)));
        assertFalse(b.onRamses(address(usdc)));
        vm.startPrank(anyone);
        b.sweep(address(dog));
        b.sweep(address(usdc));
        vm.stopPrank();
        assertEq(dog.balanceOf(address(treasury)), 1_000e18);
        assertEq(b.toSell(address(dog)), 0);
        assertEq(dog.balanceOf(address(b)), 0);
        // anything else still splits 40 / 60
        assertEq(usdc.balanceOf(address(treasury)), 400e6);
        assertEq(b.toSell(address(usdc)), 600e6);
        vm.expectRevert(CloakBuyback.Nothing.selector);
        b.sweep(address(dog));
    }

    /// A share kept before the launch was known stays accounted for, whatever arrives after.
    function testFuzz_sweep_books_match_with_ramses(uint96 a, uint96 b2) public {
        FakeSeeder seeder = new FakeSeeder();
        CloakBuyback.Config memory c = _config();
        c.ramsesSeeder = address(seeder);
        CloakBuyback b = new CloakBuyback(c);
        TestToken dog = new TestToken("Dog", "DOG", 18);
        (uint256 x, uint256 y) = (bound(a, 1, 1e26), bound(b2, 1, 1e26));
        dog.mint(address(b), x);
        b.sweep(address(dog));
        uint256 kept = b.toSell(address(dog));
        assertEq(kept, x - (x * 4000) / 10_000);
        seeder.list(address(dog));
        dog.mint(address(b), y);
        assertEq(b.sweep(address(dog)), y);
        assertEq(b.toSell(address(dog)), kept);
        assertEq(dog.balanceOf(address(b)), kept);
        assertEq(dog.balanceOf(address(treasury)), x + y - kept);
    }

    function test_the_seeder_must_be_a_contract() public {
        CloakBuyback.Config memory c = _config();
        c.ramsesSeeder = address(0x1234);
        vm.expectRevert(CloakBuyback.BadConfig.selector);
        new CloakBuyback(c);
    }

    function test_sweep_refuses_cloak_and_native() public {
        vm.expectRevert(CloakBuyback.BadPool.selector);
        bb.sweep(address(cloak));
        vm.expectRevert(CloakBuyback.BadPool.selector);
        bb.sweep(address(0));
        vm.expectRevert(CloakBuyback.Nothing.selector);
        bb.sweep(address(usdc));
    }

    function test_wrapped_hype_is_unwrapped_then_split() public {
        vm.deal(address(this), 10 ether);
        whype.deposit{value: 10 ether}();
        whype.transfer(address(bb), 10 ether);
        bb.sweep(address(whype));
        assertEq(address(bb).balance, 10 ether);
        bb.split();
        assertEq(address(treasury).balance, 4 ether);
        assertEq(bb.budget(), 6 ether);
    }

    function test_only_the_treasury_names_the_keeper() public {
        vm.prank(keeper);
        vm.expectRevert(CloakBuyback.NotTreasury.selector);
        bb.setKeeper(anyone);
        treasury.setKeeper(bb, anyone);
        assertEq(bb.keeper(), anyone);
        treasury.setKeeper(bb, address(0));
        assertEq(bb.keeper(), address(0));
    }

    // ── buying ─────────────────────────────────────────────────────────

    function test_buy_75_burned_25_treasury() public {
        _fund(10 ether);
        _samples();
        (uint256 amount, uint256 minOut) = bb.nextBuy();
        assertEq(amount, 1 ether); // maxPerBuy
        assertApproxEqRel(minOut, 985_000e18, 0.001e18); // 1M a HYPE, less 1.5%

        (uint256 spent, uint256 out) = _buy();
        assertEq(spent, 1 ether);
        assertGe(out, minOut);
        assertGt(out, 990_000e18); // 0.3% fee plus a little impact

        uint256 burned = (out * 7500) / 10_000;
        assertEq(cloak.totalSupply(), CLOAK_SUPPLY - burned);
        assertEq(burner.burnedFromSupply(), burned);
        assertEq(cloak.balanceOf(address(treasury)), out - burned);
        assertEq(cloak.balanceOf(address(bb)), 0);
        assertEq(bb.budget(), 5 ether);
        assertEq(address(bb).balance, 5 ether);
        assertEq(bb.hypeSpent(), 1 ether);
        assertEq(bb.cloakBought(), out);
    }

    /// Buys are the keeper's, so nobody picks the moment to trade around one; if the keeper stops for 2 days, anyone
    /// may buy, so the engine never stops.
    function test_only_the_keeper_buys_until_it_stops() public {
        _fund(10 ether);
        _samples();
        vm.prank(anyone);
        vm.expectRevert(CloakBuyback.NotKeeper.selector);
        bb.buy();
        _buy();
        skip(2 days - 21 minutes);
        _samples(); // 20 minutes
        vm.prank(anyone);
        vm.expectRevert(CloakBuyback.NotKeeper.selector);
        bb.buy();
        skip(1 minutes);
        vm.prank(anyone);
        bb.buy();
        assertEq(bb.hypeSpent(), 2 ether);
    }

    function test_buy_needs_samples() public {
        _fund(10 ether);
        bb.observe();
        vm.expectRevert(abi.encodeWithSelector(CloakBuyback.FewSamples.selector, 1, 4));
        _buy();
        // samples older than the window don't count
        _samples();
        skip(31 minutes);
        vm.expectRevert(abi.encodeWithSelector(CloakBuyback.FewSamples.selector, 0, 4));
        _buy();
    }

    function test_observe_at_most_once_per_gap() public {
        assertTrue(bb.observe());
        assertFalse(bb.observe());
        skip(4 minutes);
        assertFalse(bb.observe());
        skip(1 minutes);
        assertTrue(bb.observe());
        assertEq(bb.obsCount(), 2);
    }

    function test_gap_and_daily_limit() public {
        _fund(20 ether);
        _samples();
        _buy();
        vm.expectRevert(CloakBuyback.TooSoon.selector);
        _buy();
        // two more fit today (3 HYPE a day)
        for (uint256 i = 0; i < 2; i++) {
            skip(1 hours);
            _samples();
            _buy();
        }
        uint256 day = block.timestamp / 1 days;
        assertEq(bb.spentOn(day), 3 ether);
        skip(1 hours);
        _samples();
        if (block.timestamp / 1 days == day) {
            (uint256 a,) = bb.nextBuy();
            assertEq(a, 0);
            vm.expectRevert(CloakBuyback.Nothing.selector);
            _buy();
        }
        // next day: buys again
        vm.warp((day + 1) * 1 days + 1);
        _samples();
        _buy();
        assertEq(bb.spentOn(day + 1), 1 ether);
    }

    function test_buy_limited_by_pool_depth() public {
        // a thin pool: ~10 HYPE in range, 0.5% is 0.05 HYPE
        CloakBuyback.Config memory c = _config();
        TestBurnable thin = new TestBurnable();
        thin.mint(address(desk), 100_000_000e18);
        c.cloak = address(thin);
        c.burner = address(new CloakBurner(address(thin)));
        desk.open(
            V4Key(Currency.wrap(address(0)), Currency.wrap(address(thin)), 3000, 60, IHooks(address(0))), SQRT_1M, 10_000e18
        );
        bb = new CloakBuyback(c);
        _fund(10 ether);
        _samples();
        (uint256 a,) = bb.nextBuy();
        assertApproxEqRel(a, 0.05 ether, 0.01e18);
        (uint256 spent,) = _buy();
        assertEq(spent, a);
    }

    function test_refuses_a_moved_price() public {
        _fund(10 ether);
        _samples();
        // someone pushes $CLOAK up 2% just before the buy (HYPE -> $CLOAK lowers $CLOAK per HYPE)
        uint256 c0 = cloak.balanceOf(address(desk));
        desk.swap(_cloakKey(), 10 ether, true);
        uint256 got = cloak.balanceOf(address(desk)) - c0;
        (uint160 sp,) = bb.poolState();
        (uint160 med,) = bb.median();
        vm.expectRevert(abi.encodeWithSelector(CloakBuyback.PriceOff.selector, sp, med));
        _buy();
        (uint256 a,) = bb.nextBuy();
        assertEq(a, 0);
        // the price comes back: the buy goes through
        desk.swap(_cloakKey(), got, false);
        _buy();
    }

    /// One poisoned sample can't move the median.
    function test_one_bad_sample_does_not_move_the_median() public {
        _fund(10 ether);
        bb.observe();
        skip(5 minutes);
        bb.observe();
        skip(5 minutes);
        // a flash push, a sample, and back, in one go
        uint256 c0 = cloak.balanceOf(address(desk));
        desk.swap(_cloakKey(), 50 ether, true);
        assertTrue(bb.observe());
        desk.swap(_cloakKey(), cloak.balanceOf(address(desk)) - c0, false);
        skip(5 minutes);
        bb.observe();
        skip(5 minutes);
        bb.observe();
        (uint160 med, uint256 n) = bb.median();
        assertEq(n, 5);
        uint256 off = med > SQRT_1M ? med - SQRT_1M : SQRT_1M - med;
        assertLt(off * 10_000 / SQRT_1M, 10); // within 0.1%
    }

    function test_nothing_to_buy_with() public {
        _samples();
        vm.expectRevert(CloakBuyback.Nothing.selector);
        _buy();
    }

    function test_callback_only_from_a_swap() public {
        vm.expectRevert(CloakBuyback.NotPoolManager.selector);
        bb.unlockCallback("");
        // the PoolManager itself, outside a swap the buyback started
        bytes memory data = abi.encode(bb.poolKey(), true, uint256(1));
        vm.prank(address(pm));
        vm.expectRevert(CloakBuyback.NotPoolManager.selector);
        bb.unlockCallback(data);
    }

    function test_bad_config() public {
        CloakBuyback.Config memory c = _config();
        c.maxPerDay = 0.5 ether; // under maxPerBuy
        vm.expectRevert(CloakBuyback.BadConfig.selector);
        new CloakBuyback(c);
        c = _config();
        c.window = 10 minutes; // 4 samples 5 minutes apart don't fit
        vm.expectRevert(CloakBuyback.BadConfig.selector);
        new CloakBuyback(c);
        c = _config();
        c.window = 2 hours; // more than 16 samples
        vm.expectRevert(CloakBuyback.BadConfig.selector);
        new CloakBuyback(c);
        c = _config();
        c.treasury = address(0);
        vm.expectRevert(CloakBuyback.BadConfig.selector);
        new CloakBuyback(c);
    }

    /// Revenue in random amounts and buys at random times: the books always match what the contract holds, the
    /// treasury got exactly 40% of HYPE revenue, and 75% of every $CLOAK bought was burned.
    function testFuzz_books_match(uint64[6] memory revenue, uint8[6] memory waits) public {
        for (uint256 i = 0; i < 6; i++) {
            uint256 r = uint256(revenue[i]) % 5 ether;
            if (r > 0) _fund(r);
            skip(uint256(waits[i]) * 1 minutes);
            bb.observe();
            (uint256 a,) = bb.nextBuy();
            if (a > 0) _buy();
        }
        assertEq(address(bb).balance, bb.budget());
        assertEq(bb.hypeToTreasury(), address(treasury).balance);
        assertLe(bb.hypeIn() * 4000 / 10_000 - bb.hypeToTreasury(), 6); // rounding, one wei per split
        assertEq(bb.cloakToBurner() + bb.cloakToTreasury(), bb.cloakBought());
        assertEq(cloak.totalSupply() + bb.cloakToBurner(), CLOAK_SUPPLY);
        assertEq(cloak.balanceOf(address(treasury)), bb.cloakToTreasury());
        assertEq(bb.hypeIn(), bb.hypeToTreasury() + bb.budget() + bb.hypeSpent());
    }

    receive() external payable {}
}
