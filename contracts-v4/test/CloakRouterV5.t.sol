// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm, stdJson} from "forge-std/Test.sol";
import {ShieldPoolPayments} from "gloam/ShieldPoolPayments.sol";
import {PoolKey} from "gloam/GloamVaultSwapV4.sol";
import {CloakLaunchSwapBase} from "cloak-gloam/CloakLaunchSwap.sol";
import {CloakLaunchSwapV4} from "cloak-gloam/CloakLaunchSwapV4.sol";
import {CloakRouterV5} from "cloak-gloam/CloakRouterV5.sol";
import {CloakRouterSettings} from "cloak-gloam/CloakRouterSettings.sol";
import {CloakTradeFee} from "cloak-gloam/CloakTradeFee.sol";
import {CloakQuoterV5} from "cloak-gloam/CloakQuoterV5.sol";
import {CloakLaunchSwapV4Test, ToV, YesV} from "./CloakLaunchSwapV4.t.sol";

/// Router V5's linked CloakRoutePools at the address foundry.toml links it to (forge can't link it from ../contracts-gloam).
function _routePools(Vm vm_) {
    vm_.etch(address(0x00000000000000000000000000000000c1A0B001), vm_.getDeployedCode("CloakRoutePools.sol:CloakRoutePools"));
}

/**
 * CloakRouterV5's v4 kind against the real Uniswap v4 PoolManager and CloakV4Hook: a launch token in Cloak's launch
 * vault, HYPE in Gloam's vault (Gloam's ShieldPoolPayments), hooks approved through CloakRouterSettings.
 */
contract CloakRouterV5V4Test is CloakLaunchSwapV4Test {
    ShieldPoolPayments gv;
    CloakRouterV5 rv;
    CloakRouterSettings st;
    address admin = address(0xAD);
    address buyback = address(0xB0B);

    function _setUpV5(uint16 feeBps) internal {
        _routePools(vm);
        _setUpVault();
        owner = vm.addr(ownerPk);
        gv = new ShieldPoolPayments(_poseidon(), address(new ToV()));
        gv.setShieldVerifier(address(new YesV()));
        gv.setWithdrawFee(50, address(0x6A0A));
        gv.turnOnDepositLimits();
        gv.setDepositLimit(address(0), 1_000 ether, 100_000 ether);
        gv.endSetup();
        st = new CloakRouterSettings(admin, new address[](0), new address[](0), new uint16[](0), new address[](0), new uint8[](0), new address[](0));
        address fees = feeBps == 0 ? address(0) : address(new CloakTradeFee(admin, buyback, feeBps));
        if (feeBps != 0) lv.lowerWithdrawFee(0);
        rv = new CloakRouterV5(
            CloakRouterV5.Vaults(address(lv), address(0), address(0), address(0), address(gv)), address(pm), address(whype), address(hook), fees, address(st)
        );
        for (uint256 i = 0; i < 3; i++) gv.shieldBound{value: 1 ether}(address(0), 1 ether, bytes32(0xA0 + i), hex"00");
    }

    function _v4(PoolKey memory k) internal pure returns (bytes memory) {
        PoolKey[] memory hops = new PoolKey[](1);
        hops[0] = k;
        return bytes.concat(bytes1(uint8(0)), abi.encode(hops));
    }

    function _go(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, bytes memory route)
        internal
        returns (bytes32 id, uint256 left)
    {
        CloakLaunchSwapBase.Spend memory s = CloakLaunchSwapBase.Spend(hex"", address(rv.vaultFor(assetIn)) == address(gv) ? gv.currentRoot() : lv.currentRoot(), n, assetIn, amountIn);
        CloakLaunchSwapBase.Deposit memory d = CloakLaunchSwapBase.Deposit(hex"00", keccak256(abi.encode(n, "out")), assetOut, amountOut);
        uint256 deadline = block.timestamp + 600;
        s.proof = abi.encode(rv.escrowFor(rv.keyOf(s, d, route, owner, deadline)));
        return rv.swap(s, d, route, owner, deadline);
    }

    function goExternal(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, bytes memory route) external {
        _go(n, assetIn, amountIn, assetOut, amountOut, route);
    }

    function test_v5_buyALaunchThroughCloaksHook() public {
        _setUpV5(0);
        uint256 g0 = gv.deposited(address(0));
        uint256 t0 = lv.deposited(address(token));
        (bytes32 id, uint256 left) = _go(bytes32(uint256(0xA0)), address(0), 1 ether, address(token), 300e18, _v4(_key()));
        assertEq(g0 - gv.deposited(address(0)), 1 ether, "the HYPE note left Gloam's vault");
        assertEq(lv.deposited(address(token)) - t0, 300e18, "exactly 300 tokens in the launch vault");
        (address asset,, uint256 amount) = rv.owed(id);
        assertEq(asset, address(0));
        assertEq(amount, left);
        assertEq(address(rv).balance, left);
    }

    function test_v5_saleFromTheLaunchVaultPaysTheBuyback() public {
        _setUpV5(25);
        (uint256 fee, address to) = rv.tradeFee(address(token), address(0), 1 ether);
        assertEq(to, buyback);
        uint256 g0 = gv.deposited(address(0));
        _go(bytes32(uint256(0x70)), address(token), 2_000e18, address(0), 1 ether, _v4(_key()));
        assertEq(gv.deposited(address(0)) - g0, 1 ether, "the trader's HYPE note is exact");
        assertEq(buyback.balance, fee, "0.25% of the sale to the buyback, in HYPE");
    }

    function test_v5_otherHooksWaitForApproval() public {
        _setUpV5(0);
        PoolKey memory k = _key();
        address other = address(whype); // stands in for another launchpad's hook (any contract)
        k.hooks = other;
        assertFalse(rv.poolAllowed(k), "not approved yet");
        vm.expectRevert(abi.encodeWithSelector(CloakLaunchSwapV4.HookNotAllowed.selector, other));
        this.goExternal(bytes32(uint256(0xA0)), address(0), 1 ether, address(token), 300e18, _v4(k));

        bytes memory call = abi.encodeCall(CloakRouterSettings.addHook, (other));
        vm.prank(admin);
        st.queueSetting(call);
        vm.warp(block.timestamp + 3 days);
        st.applySetting(call);
        assertTrue(rv.poolAllowed(k), "approved after 3 days");
        vm.prank(admin);
        st.removeHook(other);
        assertFalse(rv.poolAllowed(k), "removed at once");
    }

    /// The quoter's input is exactly what the router then spends: the trader's buffer is the rest.
    function test_v5_quoterMatchesTheRouter() public {
        _setUpV5(0);
        CloakQuoterV5 q = new CloakQuoterV5(address(pm));
        PoolKey[] memory hops = new PoolKey[](1);
        hops[0] = _key();
        bool[] memory z = new bool[](1);
        z[0] = hops[0].currency0 == address(0); // HYPE in
        uint256 quoted = q.quoteExactOut(hops, z, 300e18);
        (, uint256 left) = _go(bytes32(uint256(0xA0)), address(0), 1 ether, address(token), 300e18, _v4(_key()));
        assertEq(quoted, 0.995 ether - left, "quote == input the swap used (the note arrives less the vault's 0.5%)");
    }

    function test_v5_v4HopLimit() public {
        _setUpV5(0);
        vm.prank(admin);
        st.lowerMaxHops(1);
        PoolKey[] memory hops = new PoolKey[](2);
        hops[0] = _key();
        hops[1] = _key();
        vm.expectRevert(CloakLaunchSwapBase.BadRoute.selector);
        this.goExternal(bytes32(uint256(0xA0)), address(0), 1 ether, address(token), 300e18, bytes.concat(bytes1(uint8(0)), abi.encode(hops)));
    }

    function test_v5_aV4RouteWithoutItsKindByteIsRefused() public {
        _setUpV5(0);
        PoolKey[] memory hops = new PoolKey[](1);
        hops[0] = _key();
        // V4's plain encoding starts with a 0x00 byte too, so it parses as kind V4 with a shifted body and fails to decode
        vm.expectRevert();
        this.goExternal(bytes32(uint256(0xA0)), address(0), 1 ether, address(token), 300e18, abi.encode(hops));
        assertFalse(gv.isSpent(bytes32(uint256(0xA0))));
    }
}

interface IMontraToken5 {
    function hook() external view returns (address);
    function poolId() external view returns (bytes32);
    function balanceOf(address) external view returns (uint256);
}

interface IMontraHook5 {
    function poolKey(bytes32 id) external view returns (PoolKey memory);
}

interface IMontraRouter5 {
    function quoteExactIn(PoolKey calldata key, bool zeroForOne, uint128 amountIn) external returns (uint256);
}

/**
 * CloakRouterV5 on a fork of Elysium mainnet, through Montra's real hook (approved in CloakRouterSettings, no router
 * code for it), Uniswap's real PoolManager and Cloak's real launch vault. Skipped unless MAINNET_RPC is set:
 *   MAINNET_RPC=https://rpc.elysium.kinetiq.xyz forge test --match-contract CloakRouterV5Montra -vv
 */
contract CloakRouterV5MontraTest is Test {
    using stdJson for string;

    address constant PM = 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1;
    address constant MONTRA_ROUTER = 0xc6E9a8E1a99023B67067B8A3605403b8d7B3A157;
    address constant WHYPE = 0x6521f9729d6C65e5e743De144f5546F334eA7d15;
    address constant LAUNCH_VAULT = 0x849097aA6081AA9977ceAf30B6D1Cd8467b01726;
    address constant CLOAK_HOOK = 0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80;
    address constant TOKEN = 0xA84a03e85e5Eb36d08EBF506E8b2024f90608eE2; // a Montra launch from Nov 22
    address constant CLOAK = 0x5Ded55d1B995088658fd9Cd7C4df7d7005a8d877; // $CLOAK, a Montra launch
    address constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;

    ShieldPoolPayments gv;
    CloakRouterV5 rv;
    CloakRouterSettings st;
    PoolKey key;
    address montraHook;
    uint256 ownerPk = 0xA11CE;
    address owner;
    address admin = address(0xAD);
    bool live;

    function setUp() public {
        string memory rpc = vm.envOr("MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        _routePools(vm);
        live = true;
        owner = vm.addr(ownerPk);
        montraHook = IMontraToken5(TOKEN).hook();
        key = IMontraHook5(montraHook).poolKey(IMontraToken5(TOKEN).poolId());

        bytes memory code = vm.readFile("../vendor/gloam/contracts/test/fixtures/Poseidon2.json").readBytes(".bytecode");
        address pos;
        assembly {
            pos := create(0, add(code, 0x20), mload(code))
        }
        gv = new ShieldPoolPayments(pos, address(new ToV()));
        gv.setShieldVerifier(address(new YesV()));
        gv.setWithdrawFee(50, address(0x6A0A));
        gv.turnOnDepositLimits();
        gv.setDepositLimit(address(0), 1_000 ether, 100_000 ether);
        gv.setDepositLimit(TOKEN, type(uint128).max, type(uint128).max);
        gv.setDepositLimit(CLOAK, type(uint128).max, type(uint128).max);
        gv.setDepositLimit(USDC, type(uint128).max, type(uint128).max);
        gv.endSetup();
        address[] memory hooks = new address[](1);
        hooks[0] = montraHook;
        st = new CloakRouterSettings(admin, hooks, new address[](0), new uint16[](0), new address[](0), new uint8[](0), new address[](0));
        rv = new CloakRouterV5(
            CloakRouterV5.Vaults(LAUNCH_VAULT, address(0), address(0), address(0), address(gv)), PM, WHYPE, CLOAK_HOOK, address(0), address(st)
        );
        vm.deal(address(this), 100 ether);
        gv.shieldBound{value: 2 ether}(address(0), 2 ether, bytes32(uint256(0xA1)), hex"00");
    }

    function _route(PoolKey memory k) internal pure returns (bytes memory) {
        PoolKey[] memory hops = new PoolKey[](1);
        hops[0] = k;
        return bytes.concat(bytes1(uint8(0)), abi.encode(hops));
    }

    function _swap(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, bytes memory route)
        internal
        returns (bytes32 id, uint256 left)
    {
        uint256 deadline = block.timestamp + 600;
        CloakLaunchSwapBase.Spend memory s = CloakLaunchSwapBase.Spend(hex"", gv.currentRoot(), n, assetIn, amountIn);
        CloakLaunchSwapBase.Deposit memory d = CloakLaunchSwapBase.Deposit(hex"00", keccak256(abi.encode(n, "out")), assetOut, amountOut);
        s.proof = abi.encode(rv.escrowFor(rv.keyOf(s, d, route, owner, deadline)));
        return rv.swap(s, d, route, owner, deadline);
    }

    function swapExternal(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, bytes memory route) external {
        _swap(n, assetIn, amountIn, assetOut, amountOut, route);
    }

    function test_montra_quoterMatchesTheRouter() public {
        if (!live) return;
        CloakQuoterV5 q = new CloakQuoterV5(PM);
        PoolKey[] memory hops = new PoolKey[](1);
        hops[0] = key;
        bool[] memory z = new bool[](1);
        z[0] = key.currency0 == address(0);
        uint256 want = 1_000_000e18;
        uint256 quoted = q.quoteExactOut(hops, z, want);
        (, uint256 left) = _swap(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, want, _route(key));
        assertEq(quoted, 1.99 ether - left, "Montra's hook and fee included");
    }

    function test_montra_vaults() public view {
        if (!live) return;
        assertEq(address(rv.vaultFor(TOKEN)), address(gv), "a Montra token Gloam lists lives in Gloam's vault");
        assertEq(address(rv.vaultFor(address(0))), address(gv));
    }

    function test_montra_buyAndSellThroughAnApprovedHook() public {
        if (!live) return;
        assertTrue(rv.poolAllowed(key), "Montra's pool, approved as a setting");
        uint256 quote = IMontraRouter5(MONTRA_ROUTER).quoteExactIn(key, true, 1 ether);
        uint256 want = (quote * 80) / 100;
        uint256 t0 = gv.deposited(TOKEN);
        (, uint256 left) = _swap(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, want, _route(key));
        assertEq(gv.deposited(TOKEN) - t0, want, "exactly the asked tokens");
        assertGt(left, 0);
        assertEq(IMontraToken5(TOKEN).balanceOf(address(rv)), 0, "the router keeps no tokens");

        uint256 hypeQuote = IMontraRouter5(MONTRA_ROUTER).quoteExactIn(key, false, uint128(want));
        uint256 wantHype = (hypeQuote * 80) / 100;
        uint256 h0 = gv.deposited(address(0));
        _swap(bytes32(uint256(0xB1)), TOKEN, want, address(0), wantHype, _route(key));
        assertEq(gv.deposited(address(0)) - h0, wantHype, "exactly the asked HYPE");
    }

    function test_montra_cloakItself() public {
        if (!live) return;
        PoolKey memory ck = IMontraHook5(IMontraToken5(CLOAK).hook()).poolKey(IMontraToken5(CLOAK).poolId());
        assertTrue(rv.poolAllowed(ck), "$CLOAK's own Montra pool");
        uint256 quote = IMontraRouter5(MONTRA_ROUTER).quoteExactIn(ck, ck.currency0 == address(0), 1 ether);
        uint256 want = (quote * 80) / 100;
        uint256 t0 = gv.deposited(CLOAK);
        _swap(bytes32(uint256(0xA1)), address(0), 2 ether, CLOAK, want, _route(ck));
        assertEq(gv.deposited(CLOAK) - t0, want, "an exact private $CLOAK note");
    }

    function test_montra_removedHookIsRefusedAtOnce() public {
        if (!live) return;
        vm.prank(admin);
        st.removeHook(montraHook);
        assertFalse(rv.poolAllowed(key));
        vm.expectRevert(abi.encodeWithSelector(CloakLaunchSwapV4.HookNotAllowed.selector, montraHook));
        this.swapExternal(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, 1e18, _route(key));
    }

    function test_montra_askingTooMuchReverts() public {
        if (!live) return;
        uint256 quote = IMontraRouter5(MONTRA_ROUTER).quoteExactIn(key, true, 2 ether);
        vm.expectRevert();
        this.swapExternal(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, quote * 2, _route(key));
    }

    function test_montra_usdcInTwoHops() public {
        if (!live) return;
        deal(USDC, address(this), 1_000e6);
        (bool ok,) = USDC.call(abi.encodeWithSignature("approve(address,uint256)", address(gv), type(uint256).max));
        require(ok, "approve");
        gv.shieldBound(USDC, 200e6, bytes32(uint256(0xC1)), hex"00");
        PoolKey[] memory hops = new PoolKey[](2);
        hops[0] = PoolKey(address(0), USDC, 3000, 60, address(0));
        hops[1] = key;
        uint256 t0 = gv.deposited(TOKEN);
        _swap(bytes32(uint256(0xC1)), USDC, 200e6, TOKEN, 1_000_000e18, bytes.concat(bytes1(uint8(0)), abi.encode(hops)));
        assertEq(gv.deposited(TOKEN) - t0, 1_000_000e18);
    }
}
