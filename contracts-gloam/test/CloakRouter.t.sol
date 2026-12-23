// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, stdJson} from "forge-std/Test.sol";
import {ShieldPoolCore} from "gloam/ShieldPoolCore.sol";
import {ShieldPoolPayments} from "gloam/ShieldPoolPayments.sol";
import {ChangeTimelock} from "gloam/lib/ChangeTimelock.sol";
import {CloakLaunchVault} from "../src/CloakLaunchVault.sol";
import {CloakEcosystemVault} from "../src/CloakEcosystemVault.sol";
import {CloakRouter} from "../src/CloakRouter.sol";
import {CloakRouterSettings} from "../src/CloakRouterSettings.sol";
import {CloakDelayed} from "../src/CloakDelayed.sol";
import {CloakSwapBase} from "../src/CloakSwapBase.sol";
import {CloakTradeFee} from "../src/CloakTradeFee.sol";
import {TestToken} from "../src/TestToken.sol";
import {YesVerifier, ToVerifier, FakeAuction, FakeFactory} from "./helpers/Mocks.sol";
import {WETH9} from "./helpers/Mocks.sol";

/// Uniswap V2's pair cut to the swap, with its factory and a fee in bps (30 is Uniswap's 0.3%).
contract V2PairF {
    address public immutable factory;
    address public token0;
    address public token1;
    uint16 public immutable feeBps;
    uint112 r0;
    uint112 r1;

    constructor(address a, address b, uint16 fee) {
        factory = msg.sender;
        feeBps = fee;
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (r0, r1, 0);
    }

    function sync() public {
        r0 = uint112(TestToken(token0).balanceOf(address(this)));
        r1 = uint112(TestToken(token1).balanceOf(address(this)));
    }

    function swap(uint256 out0, uint256 out1, address to, bytes calldata) external {
        require(out0 < r0 && out1 < r1, "liquidity");
        if (out0 > 0) TestToken(token0).transfer(to, out0);
        if (out1 > 0) TestToken(token1).transfer(to, out1);
        uint256 b0 = TestToken(token0).balanceOf(address(this));
        uint256 b1 = TestToken(token1).balanceOf(address(this));
        uint256 in0 = b0 > r0 - out0 ? b0 - (r0 - out0) : 0;
        uint256 in1 = b1 > r1 - out1 ? b1 - (r1 - out1) : 0;
        require(in0 > 0 || in1 > 0, "input");
        require((b0 * 10_000 - in0 * feeBps) * (b1 * 10_000 - in1 * feeBps) >= uint256(r0) * r1 * 1e8, "K");
        sync();
    }
}

contract V2FactoryF {
    mapping(address => mapping(address => address)) public getPair;
    uint16 public immutable feeBps;

    constructor(uint16 fee) {
        feeBps = fee;
    }

    function create(address a, address b) external returns (V2PairF p) {
        p = new V2PairF(a, b, feeBps);
        getPair[a][b] = address(p);
        getPair[b][a] = address(p);
    }
}

/// A pair that claims an approved factory but isn't the one that factory reports.
contract LyingPair {
    address public factory;
    address public token0;
    address public token1;

    constructor(address f, address a, address b) {
        factory = f;
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function getReserves() external pure returns (uint112, uint112, uint32) {
        return (1e30, 1e30, 0);
    }

    function swap(uint256, uint256, address, bytes calldata) external {}
}

contract Token6 is TestToken {
    constructor() TestToken("Six", "SIX", 6) {}
}

contract Token4 is TestToken {
    constructor() TestToken("Four", "FOUR", 4) {}
}

contract CloakRouterV5Test is Test {
    using stdJson for string;

    ShieldPoolPayments gv; // Gloam's vault
    CloakLaunchVault lv; // a second launch vault (the router's first slot), listing f1
    CloakLaunchVault lv2;
    CloakEcosystemVault ev2;
    CloakRouter rv;
    CloakRouterSettings st;
    WETH9 weth;
    V2FactoryF uni; // 0.3%
    V2FactoryF other; // 0.25%, not approved at first
    FakeFactory f1; // CloakFactory
    FakeFactory f2; // CloakPremiumFactory
    TestToken t1; // a launch in the first vault
    TestToken t2; // a premium launch in launch vault 2
    TestToken eco; // an ecosystem token (vault 2)
    TestToken usdc; // listed in Gloam's vault
    address admin = address(0xAD);
    address pauser = address(0x9A);
    address buyback = address(0xB0B);
    address mallory = address(0xBAD);
    uint256 ownerPk = 0x0A11CE;
    address ownerKey;
    uint256 constant NOTE = 10e18;

    function setUp() public virtual {
        vm.warp(1_900_000_000);
        ownerKey = vm.addr(ownerPk);
        address pos = _poseidon();
        weth = new WETH9();
        t1 = new TestToken("One", "ONE", 18);
        t2 = new TestToken("Two", "TWO", 18);
        eco = new TestToken("Eco", "ECO", 18);
        usdc = new Token6();

        gv = new ShieldPoolPayments(pos, address(new ToVerifier()));
        gv.setShieldVerifier(address(new YesVerifier()));
        gv.setWithdrawFee(50, address(0x6A0A));
        gv.turnOnDepositLimits();
        gv.setDepositLimit(address(0), 1_000e18, 100_000e18);
        gv.setDepositLimit(address(usdc), 1_000e6, 100_000e6);
        gv.endSetup();

        f1 = new FakeFactory();
        FakeAuction a1 = new FakeAuction();
        f1.add(address(a1), address(t1));
        a1.settle();
        address[] memory f1s = new address[](1);
        f1s[0] = address(f1);
        lv = new CloakLaunchVault(pos, address(new ToVerifier()), admin, pauser, f1s, 1_000_000e18, 50_000_000e18, 5_000_000e18, 500_000_000e18);
        _wire(lv);
        lv.admitLaunch(address(f1), 0);

        f2 = new FakeFactory();
        FakeAuction a2 = new FakeAuction();
        f2.add(address(a2), address(t2));
        a2.settle();
        address[] memory fs = new address[](2);
        fs[0] = address(f1);
        fs[1] = address(f2);
        lv2 = new CloakLaunchVault(pos, address(new ToVerifier()), admin, pauser, fs, 1_000_000e18, 50_000_000e18, 5_000_000e18, 500_000_000e18);
        _wire(lv2);
        lv2.admitLaunch(address(f2), 0);

        ev2 = new CloakEcosystemVault(pos, address(new ToVerifier()), address(lv), address(lv2), address(0), address(gv), pauser);
        _wire(ev2);
        eco.mint(address(0xE5), 1_000_000e18);
        _listEco(address(eco), 100_000e18, 1_000_000e18);

        uni = new V2FactoryF(30);
        other = new V2FactoryF(25);
        address[] memory hooks = new address[](0);
        address[] memory v2f = new address[](1);
        v2f[0] = address(uni);
        uint16[] memory fees = new uint16[](1);
        fees[0] = 30;
        st = new CloakRouterSettings(admin, hooks, v2f, fees, new address[](0), new uint8[](0), new address[](0));
        CloakTradeFee tf = new CloakTradeFee(admin, buyback, 25);
        rv = new CloakRouter(
            CloakRouter.Vaults(address(lv), address(lv2), address(0), address(ev2), address(gv)),
            address(0xF00D), // no v4 here: contracts-v4 tests the v4 kind against the real PoolManager
            address(weth),
            address(0),
            address(tf),
            _buyFees(),
            address(st)
        );

        _seed(uni, address(weth), address(t2), 100e18, 100_000e18); // 1 HYPE = 1000 TWO
        _seed(uni, address(weth), address(eco), 100e18, 10_000e18); // 1 HYPE = 100 ECO
        _seed(other, address(weth), address(t1), 100e18, 100_000e18);

        vm.deal(address(this), 1_000e18);
        for (uint256 i = 0; i < 4; i++) gv.shieldBound{value: NOTE}(address(0), NOTE, bytes32(0xE0 + i), hex"00");
        t2.mint(address(this), 10_000e18);
        t2.approve(address(lv2), type(uint256).max);
        lv2.shieldBound(address(t2), 5_000e18, bytes32(uint256(0x2A)), hex"00");
    }

    /// The fee on swaps out of Gloam's vault: none here, CloakRouterBuyFee.t.sol runs these tests again with one.
    function _buyFees() internal virtual returns (address) {
        return address(0);
    }

    function _poseidon() internal returns (address addr) {
        bytes memory code = vm.readFile("../vendor/gloam/contracts/test/fixtures/Poseidon2.json").readBytes(".bytecode");
        assembly {
            addr := create(0, add(code, 0x20), mload(code))
        }
        require(addr != address(0), "poseidon");
    }

    function _wire(ShieldPoolCore v) internal {
        v.setShieldVerifier(address(new YesVerifier()));
        v.setWithdrawFee(50, address(0x6A0B));
        v.turnOnDepositLimits();
        v.endSetup();
    }

    function _listEco(address token, uint128 per, uint128 total) internal {
        bytes memory call = abi.encodeCall(ShieldPoolCore.setDepositLimit, (token, per, total));
        ev2.queueChange(call);
        vm.warp(block.timestamp + 3 days);
        ev2.executeChange(call);
    }

    function _seed(V2FactoryF f, address a, address b, uint256 amtA, uint256 amtB) internal returns (V2PairF p) {
        p = f.create(a, b);
        if (a == address(weth)) {
            vm.deal(address(this), amtA);
            weth.deposit{value: amtA}();
            weth.transfer(address(p), amtA);
        } else {
            TestToken(a).mint(address(p), amtA);
        }
        TestToken(b).mint(address(p), amtB);
        p.sync();
    }

    function _v2(address[] memory pairs) internal pure returns (bytes memory) {
        return bytes.concat(bytes1(uint8(1)), abi.encode(pairs));
    }

    function _one(address pair) internal pure returns (address[] memory p) {
        p = new address[](1);
        p[0] = pair;
    }

    struct Call {
        CloakSwapBase.Spend s;
        CloakSwapBase.Deposit d;
        bytes route;
        uint256 deadline;
    }

    function _prep(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, bytes memory route)
        internal
        view
        returns (Call memory c)
    {
        c.route = route;
        c.deadline = block.timestamp + 600;
        ShieldPoolCore vin = ShieldPoolCore(payable(address(rv.vaultFor(assetIn))));
        c.s = CloakSwapBase.Spend(hex"", vin.currentRoot(), n, assetIn, amountIn);
        c.d = CloakSwapBase.Deposit(hex"00", keccak256(abi.encode(n, "out")), assetOut, amountOut);
        c.s.proof = abi.encode(rv.escrowFor(rv.keyOf(c.s, c.d, c.route, ownerKey, c.deadline)));
    }

    function _go(Call memory c) internal returns (bytes32 id, uint256 left) {
        return rv.swap(c.s, c.d, c.route, ownerKey, c.deadline);
    }

    function _pair(V2FactoryF f, address a, address b) internal view returns (address) {
        return f.getPair(a, b);
    }

    // ── which vault ────────────────────────────────────────────────────

    function test_eachAssetHasItsVault() public view {
        assertEq(address(rv.vaultFor(address(0))), address(gv), "HYPE: Gloam's vault");
        assertEq(address(rv.vaultFor(address(t1))), address(lv), "a launch: the first launch vault");
        assertEq(address(rv.vaultFor(address(t2))), address(lv2), "a premium launch: launch vault 2");
        assertEq(address(rv.vaultFor(address(eco))), address(ev2), "an ecosystem token: its vault");
        assertEq(address(rv.vaultFor(address(usdc))), address(gv), "listed by Gloam: Gloam's vault");
    }

    function test_unlistedAssetIsRefusedUpFront() public {
        address junk = address(new TestToken("Junk", "J", 18));
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.NotListed.selector, junk));
        rv.vaultFor(junk);
    }

    // ── V2 routes ──────────────────────────────────────────────────────

    function test_v2_buyPremiumLaunchWithHype() public {
        address pair = _pair(uni, address(weth), address(t2));
        uint256 g0 = gv.deposited(address(0));
        uint256 l0 = lv2.deposited(address(t2));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 9_000e18, _v2(_one(pair))));
        assertEq(g0 - gv.deposited(address(0)), NOTE, "the HYPE note left Gloam's vault");
        assertEq(lv2.deposited(address(t2)) - l0, 9_000e18, "exactly the tokens asked for, as a note in launch vault 2");
        (address asset, address key, uint256 amount) = rv.owed(id);
        assertEq(asset, address(0));
        assertEq(key, ownerKey);
        assertEq(amount, left);
        assertEq(address(rv).balance, left, "the router holds only what it owes");
        assertEq(buyback.balance, 0, "buys pay no Cloak fee");
    }

    function test_v2_saleIntoGloamPaysTheFeeToTheBuyback() public {
        address pair = _pair(uni, address(weth), address(t2));
        (uint256 fee, address to) = rv.tradeFee(address(t2), address(0), 1e18);
        assertEq(to, buyback);
        assertGt(fee, 0);
        uint256 g0 = gv.deposited(address(0));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0x2A)), address(t2), 5_000e18, address(0), 1e18, _v2(_one(pair))));
        assertEq(gv.deposited(address(0)) - g0, 1e18, "the trader's note is exact");
        assertEq(buyback.balance, fee, "Cloak's fee went to the buyback, in HYPE");
        (address asset,, uint256 amount) = rv.owed(id);
        assertEq(asset, address(t2));
        assertEq(amount, left);
        assertEq(t2.balanceOf(address(rv)), left);
    }

    function test_v2_twoHopsBetweenCloakVaults() public {
        // ECO (ecosystem vault 2) to TWO (launch vault 2) through WHYPE: no Cloak fee between Cloak's vaults
        eco.mint(address(this), 1_000e18);
        eco.approve(address(ev2), type(uint256).max);
        ev2.shieldBound(address(eco), 1_000e18, bytes32(uint256(0xEC)), hex"00");
        address[] memory ps = new address[](2);
        ps[0] = _pair(uni, address(eco), address(weth));
        ps[1] = _pair(uni, address(weth), address(t2));
        uint256 l0 = lv2.deposited(address(t2));
        (, uint256 left) = _go(_prep(bytes32(uint256(0xEC)), address(eco), 1_000e18, address(t2), 5_000e18, _v2(ps)));
        assertEq(lv2.deposited(address(t2)) - l0, 5_000e18);
        assertEq(eco.balanceOf(address(rv)), left);
        assertEq(buyback.balance, 0);
    }

    function test_v2_unapprovedFactoryIsRefused() public {
        address pair = _pair(other, address(weth), address(t1));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t1), 1_000e18, _v2(_one(pair)));
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.PairNotApproved.selector, pair));
        _go(c);
        assertFalse(gv.isSpent(c.s.nullifier), "nothing left the vault");
    }

    function test_v2_pairThatLiesAboutItsFactoryIsRefused() public {
        LyingPair lp = new LyingPair(address(uni), address(weth), address(t2));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, _v2(_one(address(lp))));
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.PairNotApproved.selector, address(lp)));
        _go(c);
    }

    function test_v2_wrongEndsAndUnknownKindsAreRefused() public {
        address pair = _pair(uni, address(weth), address(eco));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, _v2(_one(pair)));
        vm.expectRevert(CloakSwapBase.BadRoute.selector);
        _go(c);
        c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, bytes.concat(bytes1(uint8(7)), abi.encode(_one(pair))));
        vm.expectRevert(CloakSwapBase.BadRoute.selector);
        _go(c);
        c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 1_000e18, hex"");
        vm.expectRevert(CloakSwapBase.BadRoute.selector);
        _go(c);
    }

    function test_v2_tooGreedyReverts() public {
        address pair = _pair(uni, address(weth), address(t2));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 9_500e18, _v2(_one(pair)));
        vm.expectRevert();
        _go(c);
        assertFalse(gv.isSpent(c.s.nullifier));
    }

    function test_v2_copierCantChangeTheSwap() public {
        address pair = _pair(uni, address(weth), address(t2));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 9_000e18, _v2(_one(pair)));
        vm.prank(mallory);
        vm.expectRevert(ShieldPoolCore.InvalidProof.selector);
        rv.swap(c.s, c.d, c.route, mallory, c.deadline);
    }

    function test_v2_exitCantGoToAnyVault() public {
        address pair = _pair(uni, address(weth), address(t2));
        (bytes32 id,) = _go(_prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 9_000e18, _v2(_one(pair))));
        address[4] memory vs = [address(gv), address(lv), address(lv2), address(ev2)];
        for (uint256 i = 0; i < 4; i++) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, rv.exitDigest(id, vs[i]));
            vm.expectRevert(CloakSwapBase.BadExit.selector);
            rv.exit(id, vs[i], abi.encodePacked(r, s, v));
        }
    }

    function testFuzz_v2_exactOutAndBooksBalance(uint256 out) public {
        out = bound(out, 1e15, 9_000e18);
        address pair = _pair(uni, address(weth), address(t2));
        uint256 l0 = lv2.deposited(address(t2));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0xE1)), address(0), NOTE, address(t2), out, _v2(_one(pair))));
        assertEq(lv2.deposited(address(t2)) - l0, out, "exact output");
        (,, uint256 owed) = rv.owed(id);
        assertEq(owed, left);
        assertEq(address(rv).balance, left, "router holds exactly what it owes");
        assertEq(t2.balanceOf(address(rv)), 0, "and none of the output");
    }

    // ── settings ───────────────────────────────────────────────────────

    function test_settings_addFactoryWaitsThreeDaysThenAnyoneApplies() public {
        bytes memory call = abi.encodeCall(CloakRouterSettings.addV2Factory, (address(other), 25));
        vm.prank(mallory);
        vm.expectRevert(CloakDelayed.NotAdmin.selector);
        st.queueSetting(call);
        vm.prank(admin);
        st.queueSetting(call);
        vm.expectRevert(CloakDelayed.SettingNotReady.selector);
        st.applySetting(call);
        vm.warp(block.timestamp + 3 days);
        vm.prank(mallory); // anyone
        st.applySetting(call);
        assertEq(st.v2FeeBps(address(other)), 25);

        // and the router trades through it now
        address pair = _pair(other, address(weth), address(t1));
        uint256 l0 = lv.deposited(address(t1));
        _go(_prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t1), 9_000e18, _v2(_one(pair))));
        assertEq(lv.deposited(address(t1)) - l0, 9_000e18, "a launch in the first vault, bought through the new factory");
    }

    function test_settings_directCallsAndOutOfBoundsAreRefused() public {
        vm.expectRevert(CloakDelayed.UnknownSetting.selector);
        st.addV2Factory(address(other), 25);
        vm.startPrank(admin);
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.addV2Factory, (address(other), 0)));
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.addV2Factory, (address(other), 101)));
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.addV2Factory, (address(0xDEAD), 30)));
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.setMaxHops, (4)));
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.setMaxHops, (0)));
        vm.expectRevert(CloakRouterSettings.BadSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.addHook, (address(0xDEAD))));
        vm.expectRevert(CloakDelayed.UnknownSetting.selector);
        st.queueSetting(abi.encodeCall(CloakRouterSettings.removeHook, (address(0xDEAD))));
        vm.expectRevert(CloakDelayed.BadSettingLength.selector);
        st.queueSetting(bytes.concat(abi.encodeCall(CloakRouterSettings.setMaxHops, (2)), hex"00"));
        vm.stopPrank();
    }

    function test_settings_removalIsInstantAndStopsTheRoute() public {
        address pair = _pair(uni, address(weth), address(t2));
        vm.prank(mallory);
        vm.expectRevert(CloakDelayed.NotAdmin.selector);
        st.removeV2Factory(address(uni));
        vm.prank(admin);
        st.removeV2Factory(address(uni));
        Call memory c = _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), 9_000e18, _v2(_one(pair)));
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.PairNotApproved.selector, pair));
        _go(c);
    }

    function test_settings_hopLimit() public {
        vm.prank(admin);
        st.lowerMaxHops(1);
        address[] memory ps = new address[](2);
        ps[0] = _pair(uni, address(eco), address(weth));
        ps[1] = _pair(uni, address(weth), address(t2));
        eco.mint(address(this), 1_000e18);
        eco.approve(address(ev2), type(uint256).max);
        ev2.shieldBound(address(eco), 1_000e18, bytes32(uint256(0xEC)), hex"00");
        Call memory c = _prep(bytes32(uint256(0xEC)), address(eco), 1_000e18, address(t2), 5_000e18, _v2(ps));
        vm.expectRevert(CloakSwapBase.BadRoute.selector);
        _go(c);
        // raising waits 3 days
        bytes memory call = abi.encodeCall(CloakRouterSettings.setMaxHops, (2));
        vm.prank(admin);
        st.queueSetting(call);
        vm.warp(block.timestamp + 3 days);
        st.applySetting(call);
        c = _prep(bytes32(uint256(0xEC)), address(eco), 1_000e18, address(t2), 5_000e18, _v2(ps));
        _go(c);
    }

    function test_settings_expireAfterGraceAndRunOnce() public {
        bytes memory call = abi.encodeCall(CloakRouterSettings.setMaxHops, (2));
        vm.prank(admin);
        st.queueSetting(call);
        vm.warp(block.timestamp + 3 days + 14 days + 1);
        vm.expectRevert(CloakDelayed.SettingExpired.selector);
        st.applySetting(call);
        vm.prank(admin);
        st.queueSetting(call); // an expired one can be queued again
        vm.warp(block.timestamp + 3 days);
        st.applySetting(call);
        vm.expectRevert(CloakDelayed.SettingNotQueued.selector);
        st.applySetting(call);
    }

    function test_settings_adminMovesInTwoSteps() public {
        vm.prank(admin);
        st.transferAdmin(address(0x5AFE));
        assertEq(st.admin(), admin);
        vm.prank(mallory);
        vm.expectRevert(CloakDelayed.NotAdmin.selector);
        st.acceptAdmin();
        vm.prank(address(0x5AFE));
        st.acceptAdmin();
        assertEq(st.admin(), address(0x5AFE));
    }

    function testFuzz_settings_neverBeforeTheDelay(uint256 wait) public {
        wait = bound(wait, 0, 3 days - 1);
        bytes memory call = abi.encodeCall(CloakRouterSettings.addV2Factory, (address(other), 25));
        vm.prank(admin);
        st.queueSetting(call);
        vm.warp(block.timestamp + wait);
        vm.expectRevert(CloakDelayed.SettingNotReady.selector);
        st.applySetting(call);
    }

    // ── launch vault 2 ─────────────────────────────────────────────────

    function test_lv2_admitsFromEachListedFactoryOnce() public {
        assertTrue(lv2.isLaunchToken(address(t2)));
        assertEq(lv2.factoryOf(address(t2)), address(f2));
        (uint128 p, uint128 t) = lv2.depositLimit(address(t2));
        assertEq(p, 1_000_000e18);
        assertEq(t, 50_000_000e18);
        // a second call does nothing, even after the owner lowered the caps
        lv2.lowerDepositLimit(address(t2), 0, 0);
        lv2.admitLaunch(address(f2), 0);
        (p, t) = lv2.depositLimit(address(t2));
        assertEq(p, 0);
    }

    function test_lv2_unlistedFactoryAndUnsettledLaunch() public {
        FakeFactory f3 = new FakeFactory();
        FakeAuction a3 = new FakeAuction();
        f3.add(address(a3), address(new TestToken("Three", "THR", 18)));
        vm.expectRevert(CloakLaunchVault.NotFactory.selector);
        lv2.admitLaunch(address(f3), 0);
        FakeAuction a4 = new FakeAuction();
        f2.add(address(a4), address(new TestToken("Four", "FR", 18)));
        vm.expectRevert(CloakLaunchVault.NotSettled.selector);
        lv2.admitLaunch(address(f2), 1);
    }

    function test_lv2_addingAFactoryWaitsAndRemovingIsInstant() public {
        FakeFactory f3 = new FakeFactory();
        FakeAuction a3 = new FakeAuction();
        TestToken t3 = new TestToken("Three", "THR", 18);
        f3.add(address(a3), address(t3));
        a3.settle();
        bytes memory call = abi.encodeCall(CloakLaunchVault.addFactory, (address(f3)));
        vm.prank(admin);
        lv2.queueSetting(call);
        vm.expectRevert(CloakDelayed.SettingNotReady.selector);
        lv2.applySetting(call);
        vm.warp(block.timestamp + 3 days);
        lv2.applySetting(call);
        lv2.admitLaunch(address(f3), 0);
        assertTrue(lv2.isLaunchToken(address(t3)));
        assertEq(address(rv.vaultFor(address(t3))), address(lv2), "the router finds it at once");

        vm.prank(pauser);
        lv2.removeFactory(address(f2));
        FakeAuction a5 = new FakeAuction();
        f2.add(address(a5), address(new TestToken("Five", "FV", 18)));
        a5.settle();
        vm.expectRevert(CloakLaunchVault.NotFactory.selector);
        lv2.admitLaunch(address(f2), 1);
        assertTrue(lv2.isLaunchToken(address(t2)), "tokens already in stay");
    }

    function test_lv2_capsAreSettingsWithinHardBounds() public {
        vm.startPrank(admin);
        vm.expectRevert(CloakLaunchVault.BadLaunchCaps.selector);
        lv2.queueSetting(abi.encodeCall(CloakLaunchVault.setLaunchCaps, (6_000_000e18, 60_000_000e18)));
        vm.expectRevert(CloakLaunchVault.BadLaunchCaps.selector);
        lv2.queueSetting(abi.encodeCall(CloakLaunchVault.setLaunchCaps, (1e18, 600_000_000e18)));
        bytes memory call = abi.encodeCall(CloakLaunchVault.setLaunchCaps, (2_000_000e18, 100_000_000e18));
        lv2.queueSetting(call);
        lv2.lowerLaunchCaps(500_000e18, 10_000_000e18); // lowering is instant
        vm.expectRevert(CloakLaunchVault.BadLaunchCaps.selector);
        lv2.lowerLaunchCaps(600_000e18, 10_000_000e18);
        vm.stopPrank();
        assertEq(lv2.launchPerDeposit(), 500_000e18);
        vm.warp(block.timestamp + 3 days);
        // the instant lowering dropped the raise queued before it (final sweep FS-C-2): it has to be queued again
        vm.expectRevert(CloakDelayed.SettingNotQueued.selector);
        lv2.applySetting(call);
        vm.prank(admin);
        lv2.queueSetting(call);
        vm.warp(block.timestamp + 3 days);
        lv2.applySetting(call);
        assertEq(lv2.launchPerDeposit(), 2_000_000e18);
        assertEq(lv2.launchTotal(), 100_000_000e18);
    }

    function test_lv2_pauserStopsAdmissions() public {
        FakeAuction a5 = new FakeAuction();
        TestToken t5 = new TestToken("Five", "FV", 18);
        f2.add(address(a5), address(t5));
        a5.settle();
        vm.prank(mallory);
        vm.expectRevert(CloakLaunchVault.NotPauser.selector);
        lv2.pauseAdmissions(true);
        vm.prank(pauser);
        lv2.blockLaunch(address(t5), true);
        vm.expectRevert(CloakLaunchVault.AdmissionStopped.selector);
        lv2.admitLaunch(address(f2), 1);
        vm.prank(pauser);
        lv2.blockLaunch(address(t5), false);
        vm.prank(pauser);
        lv2.pauseAdmissions(true);
        vm.expectRevert(CloakLaunchVault.AdmissionStopped.selector);
        lv2.admitLaunch(address(f2), 1);
    }

    function test_lv2_vaultOwnerTimelockIsSeparate() public {
        // the vault's own (Gloam) timelock can't queue the admin's settings, and the admin can't touch the vault's
        vm.expectRevert(ChangeTimelock.UnknownChange.selector);
        lv2.queueChange(abi.encodeCall(CloakLaunchVault.addFactory, (address(f1))));
        vm.prank(admin);
        vm.expectRevert(CloakDelayed.UnknownSetting.selector);
        lv2.queueSetting(abi.encodeCall(ShieldPoolCore.setDepositLimit, (address(t2), 1, 1)));
        vm.prank(admin);
        vm.expectRevert(ShieldPoolCore.NotOwner.selector);
        lv2.lowerDepositLimit(address(t2), 0, 0);
    }

    // ── ecosystem vault 2 ──────────────────────────────────────────────

    function test_ev2_listingWaitsThreeDaysLikeGloams() public {
        TestToken k = new TestToken("Kay", "K", 18);
        k.mint(address(1), 1_000e18);
        bytes memory call = abi.encodeCall(ShieldPoolCore.setDepositLimit, (address(k), 10e18, 100e18));
        ev2.queueChange(call);
        vm.expectRevert(ChangeTimelock.ChangeNotReady.selector);
        ev2.executeChange(call);
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.NotListed.selector, address(k)));
        rv.vaultFor(address(k));
        vm.warp(block.timestamp + 3 days);
        ev2.executeChange(call);
        assertTrue(ev2.isEcosystemToken(address(k)));
        assertEq(ev2.ecosystemTokensCount(), 2);
        assertEq(address(rv.vaultFor(address(k))), address(ev2));
    }

    function test_ev2_oneHomePerToken() public {
        t1.mint(address(1), 1e18);
        usdc.mint(address(1), 1e6);
        vm.expectRevert(CloakEcosystemVault.HomeElsewhere.selector);
        ev2.checkListable(address(t1));
        vm.expectRevert(CloakEcosystemVault.HomeElsewhere.selector);
        ev2.checkListable(address(t2));
        vm.expectRevert(CloakEcosystemVault.HomeElsewhere.selector);
        ev2.checkListable(address(usdc));
        // and executing such a listing fails, leaving it queued for cancelling
        bytes memory call = abi.encodeCall(ShieldPoolCore.setDepositLimit, (address(usdc), 1e6, 10e6));
        ev2.queueChange(call);
        vm.warp(block.timestamp + 3 days);
        vm.expectRevert(CloakEcosystemVault.HomeElsewhere.selector);
        ev2.executeChange(call);
        assertFalse(ev2.isEcosystemToken(address(usdc)));
        ev2.cancelChange(call);
    }

    function test_ev2_badTokensAndPause() public {
        Token4 four = new Token4();
        four.mint(address(1), 1e4);
        TestToken empty = new TestToken("Empty", "E", 18);
        vm.expectRevert(CloakEcosystemVault.BadToken.selector);
        ev2.checkListable(address(four)); // 4 decimals
        vm.expectRevert(CloakEcosystemVault.BadToken.selector);
        ev2.checkListable(address(0xC0DE)); // no code
        vm.expectRevert(CloakEcosystemVault.BadToken.selector);
        ev2.checkListable(address(empty)); // no supply
        TestToken k = new TestToken("Kay", "K", 18);
        k.mint(address(1), 1);
        ev2.checkListable(address(k));
        vm.prank(mallory);
        vm.expectRevert(CloakEcosystemVault.NotPauser.selector);
        ev2.pauseListings(true);
        vm.prank(pauser);
        ev2.pauseListings(true);
        vm.expectRevert(CloakEcosystemVault.ListingsStopped.selector);
        ev2.checkListable(address(k));
    }

    function test_ev2_raisingWaitsLoweringIsInstantNeverUnlisted() public {
        ev2.lowerDepositLimit(address(eco), 0, 0);
        assertTrue(ev2.isEcosystemToken(address(eco)), "capped to zero, still its home");
        assertEq(address(rv.vaultFor(address(eco))), address(ev2));
        vm.prank(pauser);
        ev2.pauseListings(true); // a pause stops new listings, not raising a listed token's caps
        bytes memory call = abi.encodeCall(ShieldPoolCore.setDepositLimit, (address(eco), 200_000e18, 2_000_000e18));
        ev2.queueChange(call);
        vm.warp(block.timestamp + 3 days);
        ev2.executeChange(call);
        (uint128 p,) = ev2.depositLimit(address(eco));
        assertEq(p, 200_000e18);
    }

    // ── the escrow every swap goes through (CloakSwapBase): leftovers, claims, exits, rescues ──
    // (moved here from the retired V2 launch swap's tests: the same base, through the router's V2 kind)

    uint256 constant ARRIVES = 9.95e18; // a HYPE note less Gloam's vault's 0.5%

    function _buyT2(uint256 n, uint256 out) internal view returns (Call memory) {
        return _prep(bytes32(n), address(0), NOTE, address(t2), out, _v2(_one(_pair(uni, address(weth), address(t2)))));
    }

    function _relayed(Call memory c) internal returns (bytes32 id, uint256 left) {
        vm.prank(mallory); // anyone may send it: the proof names the escrow, and the escrow names everything else
        return _go(c);
    }

    function _signed(bytes32 digest) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_escrow_swapOwesTheLeftoverToTheTrader() public {
        Call memory c = _buyT2(0xE0, 9_000e18);
        (bytes32 id, uint256 left) = _relayed(c);
        assertTrue(lv2.commitmentSeen(c.d.commitment));
        assertGt(left, 0);
        assertLt(left, ARRIVES, "input used plus leftover is what arrived");
        (address asset, address key, uint256 amount) = rv.owed(id);
        assertEq(asset, address(0));
        assertEq(key, ownerKey);
        assertEq(amount, left);
        assertEq(address(rv).balance, left);
    }

    function test_escrow_claimLeftoverAsANote() public {
        (bytes32 id, uint256 left) = _relayed(_buyT2(0xE0, 9_000e18));
        bytes32 commitment = bytes32(uint256(0x1E57));
        bytes memory sig = _signed(rv.claimDigest(id, commitment));
        uint256 before = gv.deposited(address(0));
        vm.expectRevert(abi.encodeWithSelector(CloakSwapBase.WrongAmount.selector, left));
        rv.claim(id, CloakSwapBase.Deposit(hex"00", commitment, address(0), left - 1), sig);
        vm.expectRevert(CloakSwapBase.BadSignature.selector);
        rv.claim(id, CloakSwapBase.Deposit(hex"00", bytes32(uint256(0xBAD)), address(0), left), sig);
        rv.claim(id, CloakSwapBase.Deposit(hex"00", commitment, address(0), left), sig);
        assertEq(gv.deposited(address(0)), before + left, "the leftover HYPE is a note in Gloam's vault");
        assertEq(address(rv).balance, 0);
        vm.expectRevert(CloakSwapBase.NothingOwed.selector);
        rv.claim(id, CloakSwapBase.Deposit(hex"00", commitment, address(0), left), sig);
    }

    function test_escrow_exitLeftoverInTheClear() public {
        (bytes32 id, uint256 left) = _relayed(_buyT2(0xE0, 9_000e18));
        address to = address(0x7070);
        bytes memory sig = _signed(rv.exitDigest(id, to));
        vm.expectRevert(CloakSwapBase.BadSignature.selector);
        rv.exit(id, mallory, sig);
        vm.expectRevert(CloakSwapBase.BadExit.selector);
        rv.exit(id, address(gv), sig);
        rv.exit(id, to, sig);
        assertEq(to.balance, left);
    }

    function test_escrow_tooGreedyRevertsAndSpendsNothing() public {
        Call memory c = _buyT2(0xE0, 9_960e18); // needs more than the 9.95 HYPE that arrives
        vm.expectRevert();
        _relayed(c);
        assertFalse(gv.isSpent(c.s.nullifier));
    }

    function test_escrow_deadline() public {
        Call memory c = _buyT2(0xE0, 9_000e18);
        vm.warp(c.deadline + 1);
        vm.expectRevert(CloakSwapBase.Expired.selector);
        _relayed(c);
    }

    function test_escrow_spendSentAloneThenSwapped() public {
        Call memory c = _buyT2(0xE0, 9_000e18);
        CloakSwapBase.SwapKey memory k = rv.keyOf(c.s, c.d, c.route, ownerKey, c.deadline);
        gv.unshield(c.s.proof, c.s.root, c.s.nullifier, address(0), rv.escrowFor(k), NOTE);
        (, uint256 left) = _relayed(c);
        assertTrue(lv2.commitmentSeen(c.d.commitment));
        assertGt(left, 0);
        vm.expectRevert(CloakSwapBase.Used.selector);
        _relayed(c);
    }

    function test_escrow_spendSentAloneThenRescued() public {
        Call memory c = _buyT2(0xE0, 9_000e18);
        CloakSwapBase.SwapKey memory k = rv.keyOf(c.s, c.d, c.route, ownerKey, c.deadline);
        gv.unshield(c.s.proof, c.s.root, c.s.nullifier, address(0), rv.escrowFor(k), NOTE);
        vm.expectRevert(CloakSwapBase.NotYet.selector);
        rv.rescue(k);
        vm.warp(c.deadline + 1);
        vm.prank(mallory);
        assertEq(rv.rescue(k), ARRIVES);
        bytes32 id = rv.idOf(k);
        (address asset, address key, uint256 amount) = rv.owed(id);
        assertEq(asset, address(0));
        assertEq(key, ownerKey);
        assertEq(amount, ARRIVES);
        vm.expectRevert(CloakSwapBase.Used.selector);
        rv.rescue(k);
        bytes32 commitment = bytes32(uint256(0xBAC));
        rv.claim(id, CloakSwapBase.Deposit(hex"00", commitment, address(0), ARRIVES), _signed(rv.claimDigest(id, commitment)));
        assertTrue(gv.commitmentSeen(commitment));
    }

    function test_escrow_rescueNeedsTheSpend() public {
        Call memory c = _buyT2(0xE0, 9_000e18);
        CloakSwapBase.SwapKey memory k = rv.keyOf(c.s, c.d, c.route, ownerKey, c.deadline);
        vm.warp(c.deadline + 1);
        vm.expectRevert(CloakSwapBase.Used.selector);
        rv.rescue(k);
    }

    function test_escrow_strayHypeRefused() public {
        vm.deal(mallory, 1e18);
        vm.prank(mallory);
        (bool ok,) = address(rv).call{value: 1e18}("");
        assertFalse(ok);
    }

    function test_escrow_basicChecks() public {
        Call memory c = _buyT2(0xE0, 9_000e18);
        vm.expectRevert(CloakSwapBase.BadKey.selector);
        rv.swap(c.s, c.d, c.route, address(0), c.deadline);
        c.d.asset = address(0);
        vm.expectRevert(CloakSwapBase.SameAsset.selector);
        rv.swap(c.s, c.d, c.route, ownerKey, c.deadline);
    }
}
