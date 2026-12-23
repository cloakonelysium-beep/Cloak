// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakRouterV5Test} from "./CloakRouter.t.sol";
import {CloakRouter} from "../src/CloakRouter.sol";
import {CloakRouterSettings} from "../src/CloakRouterSettings.sol";
import {CloakDelayed} from "../src/CloakDelayed.sol";
import {CloakSwapBase} from "../src/CloakSwapBase.sol";
import {CloakRoutePools} from "../src/CloakRoutePools.sol";
import {CloakTradeFee} from "../src/CloakTradeFee.sol";
import {TestToken} from "../src/TestToken.sol";

interface IRamsesFactoryT {
    function createPool(address a, address b, int24 tickSpacing, uint160 sqrtPriceX96) external returns (address);
    function getPool(address a, address b, int24 tickSpacing) external view returns (address);
}

interface IRamsesNPMT {
    struct MintParams {
        address token0;
        address token1;
        int24 tickSpacing;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function mint(MintParams calldata p) external payable returns (uint256, uint128, uint256, uint256);
}

interface IWHYPET {
    function deposit() external payable;
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
    function withdraw(uint256) external;
}

/**
 * Router V5's CL routes against Ramses' real factory, pools and WHYPE, on a fork of Elysium mainnet. The vaults are this
 * file's own (as in CloakRouterV5Test, which this extends, so every V2 and settings test runs here too), and the router
 * keeps its own WHYPE, as mainnet's does (Cloak's own): Ramses pools pair with Elysium's WHYPE, a different token, so
 * HYPE routes must wrap and unwrap with the one the Ramses factory is approved with.
 */
contract RouterV5RamsesTest is CloakRouterV5Test {
    IRamsesFactoryT constant RF = IRamsesFactoryT(0x29cd8852FF040CfE74fb20277A121eD1293AFb41);
    IRamsesNPMT constant NPM = IRamsesNPMT(0x6F17dB548544a19162E82b20c67aBee99960a89a);
    IWHYPET constant WHYPE = IWHYPET(0xbA876237B0F021A6c6D852d6c26E107997cC5E81);
    int24 constant SPACING = 200;

    address pTwo; // WHYPE / TWO, 1 HYPE = 1000 TWO
    address pEco; // WHYPE / ECO, 1 HYPE = 100 ECO

    function setUp() public override {
        vm.createSelectFork(vm.envOr("MAINNET_RPC", string("https://rpc.elysium.kinetiq.xyz")));
        vm.setEvmVersion("cancun"); // Ramses' contracts use Cancun opcodes (Elysium runs Cancun)
        super.setUp();
        // the same router and settings as the parent's, plus Ramses V3: pools by tick spacing, paired with Elysium's WHYPE
        address[] memory v2f = new address[](1);
        v2f[0] = address(uni);
        uint16[] memory fees = new uint16[](1);
        fees[0] = 30;
        address[] memory cl = new address[](1);
        cl[0] = address(RF);
        uint8[] memory lookups = new uint8[](1);
        lookups[0] = 1;
        address[] memory wrapped = new address[](1);
        wrapped[0] = address(WHYPE);
        st = new CloakRouterSettings(admin, new address[](0), v2f, fees, cl, lookups, wrapped);
        rv = new CloakRouter(
            CloakRouter.Vaults(address(lv), address(lv2), address(0), address(ev2), address(gv)),
            address(0xF00D),
            address(weth),
            address(0),
            address(new CloakTradeFee(admin, buyback, 25)),
            _buyFees(),
            address(st)
        );
        pTwo = _ramsesPool(address(t2), 1_000e18, 1_000_000e18);
        pEco = _ramsesPool(address(eco), 1_000e18, 100_000e18);
    }

    /// A Ramses 2% pool of WHYPE and `token` at `hype` : `tokens`, full range, made here as anyone could.
    function _ramsesPool(address token, uint256 hype, uint256 tokens) internal returns (address pool) {
        bool whypeIs0 = address(WHYPE) < token;
        (address t0, address t1) = whypeIs0 ? (address(WHYPE), token) : (token, address(WHYPE));
        (uint256 a0, uint256 a1) = whypeIs0 ? (hype, tokens) : (tokens, hype);
        pool = RF.createPool(t0, t1, SPACING, _sqrtPrice(a0, a1));
        vm.deal(address(this), address(this).balance + hype);
        WHYPE.deposit{value: hype}();
        TestToken(token).mint(address(this), tokens);
        WHYPE.approve(address(NPM), type(uint256).max);
        TestToken(token).approve(address(NPM), type(uint256).max);
        NPM.mint(IRamsesNPMT.MintParams(t0, t1, SPACING, -887200, 887200, a0, a1, 0, 0, address(this), block.timestamp));
    }

    /// sqrt(amount1 / amount0) × 2^96
    function _sqrtPrice(uint256 a0, uint256 a1) internal pure returns (uint160) {
        return uint160(_sqrt((a1 << 64) / a0) << 64);
    }

    function _sqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        z = x;
        uint256 y = (x >> 1) + 1;
        while (y < z) {
            z = y;
            y = (x / y + y) >> 1;
        }
    }

    function _cl(address[] memory pools) internal pure returns (bytes memory) {
        return bytes.concat(bytes1(uint8(2)), abi.encode(pools));
    }

    function _pools(address a) internal pure returns (address[] memory p) {
        p = new address[](1);
        p[0] = a;
    }

    // ── routes ─────────────────────────────────────────────────────────

    function test_cl_buyWithHype_wrapsWithRamsesWhype() public {
        uint256 g0 = gv.deposited(address(0));
        uint256 l0 = lv2.deposited(address(t2));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 9_000e18, _cl(_pools(pTwo))));
        assertEq(g0 - gv.deposited(address(0)), NOTE, "the HYPE note left Gloam's vault");
        assertEq(lv2.deposited(address(t2)) - l0, 9_000e18, "exactly the tokens asked for, as a note in launch vault 2");
        (address asset,, uint256 amount) = rv.owed(id);
        assertEq(asset, address(0));
        assertEq(amount, left);
        assertGt(left, 0, "a price buffer, owed back");
        assertEq(address(rv).balance, left, "the router holds only what it owes");
        assertEq(WHYPE.balanceOf(address(rv)), 0, "no Ramses WHYPE left in the router");
        assertEq(weth.balanceOf(address(rv)), 0, "nor its own");
        assertEq(buyback.balance, 0, "buys pay no Cloak fee");
    }

    function test_cl_saleForHype_unwrapsRamsesWhypeAndPaysTheFee() public {
        (uint256 fee, address to) = rv.tradeFee(address(t2), address(0), 1e18);
        assertEq(to, buyback);
        uint256 g0 = gv.deposited(address(0));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0x2A)), address(t2), 5_000e18, address(0), 1e18, _cl(_pools(pTwo))));
        assertEq(gv.deposited(address(0)) - g0, 1e18, "the trader's HYPE note is exact");
        assertEq(buyback.balance, fee, "Cloak's fee went to the buyback, in HYPE");
        (address asset,, uint256 amount) = rv.owed(id);
        assertEq(asset, address(t2));
        assertEq(amount, left);
        assertEq(t2.balanceOf(address(rv)), left);
        assertEq(WHYPE.balanceOf(address(rv)), 0);
    }

    function test_cl_twoHopsBetweenCloakVaults() public {
        eco.mint(address(this), 1_000e18);
        eco.approve(address(ev2), type(uint256).max);
        ev2.shieldBound(address(eco), 1_000e18, bytes32(uint256(0xEC)), hex"00");
        address[] memory ps = new address[](2);
        ps[0] = pEco;
        ps[1] = pTwo;
        uint256 l0 = lv2.deposited(address(t2));
        (, uint256 left) = _go(_prep(bytes32(uint256(0xEC)), address(eco), 1_000e18, address(t2), 5_000e18, _cl(ps)));
        assertEq(lv2.deposited(address(t2)) - l0, 5_000e18, "ECO to TWO through Ramses WHYPE, exact");
        assertEq(eco.balanceOf(address(rv)), left);
        assertEq(WHYPE.balanceOf(address(rv)), 0, "nothing stuck in the middle");
        assertEq(buyback.balance, 0, "no Cloak fee between Cloak's vaults");
    }

    function testFuzz_cl_exactOutAndBooksBalance(uint256 out) public {
        out = bound(out, 1e15, 9_000e18);
        uint256 l0 = lv2.deposited(address(t2));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0xE1)), address(0), NOTE, address(t2), out, _cl(_pools(pTwo))));
        assertEq(lv2.deposited(address(t2)) - l0, out);
        (,, uint256 amount) = rv.owed(id);
        assertEq(amount, left);
        assertEq(address(rv).balance, left);
    }

    function test_cl_tooGreedyReverts_andNothingLeavesTheVault() public {
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 50_000e18, _cl(_pools(pTwo)));
        vm.expectRevert();
        _go(c);
        assertFalse(gv.isSpent(c.s.nullifier));
    }

    // ── what the router refuses ────────────────────────────────────────

    function test_cl_aPoolFromAnotherFactoryIsRefused() public {
        // a contract that says it is a Ramses pool, but Ramses' factory doesn't know it
        FakeCLPool fake = new FakeCLPool(address(RF), address(WHYPE), address(t2));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, _cl(_pools(address(fake))));
        vm.expectRevert(abi.encodeWithSelector(CloakRoutePools.PoolNotApproved.selector, address(fake)));
        _go(c);
    }

    function test_cl_removedFactoryStopsAtOnce() public {
        vm.prank(admin);
        st.removeCLFactory(address(RF));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, _cl(_pools(pTwo)));
        vm.expectRevert();
        _go(c);
        assertEq(st.clWrappedNative(address(RF)), address(0));
    }

    function test_cl_aFactoryWithoutWrappedHypeCarriesNoHypeRoutes() public {
        address[] memory cl = new address[](1);
        cl[0] = address(RF);
        uint8[] memory lookups = new uint8[](1);
        lookups[0] = 1;
        st = new CloakRouterSettings(admin, new address[](0), new address[](0), new uint16[](0), cl, lookups, new address[](1));
        rv = new CloakRouter(
            CloakRouter.Vaults(address(lv), address(lv2), address(0), address(ev2), address(gv)),
            address(0xF00D), address(weth), address(0), address(new CloakTradeFee(admin, buyback, 25)), _buyFees(), address(st)
        );
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, _cl(_pools(pTwo)));
        vm.expectRevert(CloakSwapBase.BadRoute.selector);
        _go(c);
    }

    function test_cl_callbackFromAnyoneButTheAwaitedPoolIsRefused() public {
        vm.prank(mallory);
        vm.expectRevert(CloakRoutePools.NotExpectedPool.selector);
        rv.uniswapV3SwapCallback(1e18, -1e18, "");
        vm.prank(pTwo); // even the real pool, outside a swap the router started
        vm.expectRevert(CloakRoutePools.NotExpectedPool.selector);
        rv.uniswapV3SwapCallback(1e18, -1e18, "");
    }

    function test_cl_hypeOnlyFromTheAwaitedUnwrap() public {
        vm.deal(address(this), 1e18);
        (bool ok,) = address(rv).call{value: 1e18}("");
        assertFalse(ok, "no HYPE from just anyone");
        vm.deal(address(WHYPE), address(WHYPE).balance + 1e18);
        vm.prank(address(WHYPE));
        (ok,) = address(rv).call{value: 1e18}("");
        assertFalse(ok, "nor from Ramses' WHYPE outside a route's unwrap");
    }

    function test_cl_addingAFactoryWaitsThreeDays() public {
        address other3 = address(new FakeCLPool(address(0), address(0), address(0))); // any contract stands in
        bytes memory call = abi.encodeCall(CloakRouterSettings.addCLFactory, (other3, uint8(2), address(WHYPE)));
        vm.prank(admin);
        st.queueSetting(call);
        vm.expectRevert(CloakDelayed.SettingNotReady.selector);
        st.applySetting(call);
        vm.warp(block.timestamp + 3 days);
        vm.prank(mallory);
        st.applySetting(call);
        assertEq(st.clLookup(other3), 2);
        assertEq(st.clWrappedNative(other3), address(WHYPE));
        vm.startPrank(admin);
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.addCLFactory, (other3, uint8(3), address(WHYPE))));
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.addCLFactory, (other3, uint8(1), address(0xDEAD))));
        vm.stopPrank();
    }
}

/// Claims Ramses' factory and real tokens; the factory has never heard of it.
contract FakeCLPool {
    address public factory;
    address public token0;
    address public token1;

    constructor(address f, address a, address b) {
        factory = f;
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function tickSpacing() external pure returns (int24) {
        return 200;
    }

    function fee() external pure returns (uint24) {
        return 20_000;
    }
}
