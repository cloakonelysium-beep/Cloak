// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, stdJson} from "forge-std/Test.sol";
import {ShieldPoolPayments} from "gloam/ShieldPoolPayments.sol";
import {PoolKey} from "gloam/GloamVaultSwapV4.sol";
import {CloakLaunchSwapBase} from "cloak-gloam/CloakLaunchSwap.sol";
import {CloakRouterV4Montra} from "cloak-gloam/CloakRouterV4Montra.sol";
import {ToV, YesV} from "./CloakLaunchSwapV4.t.sol";

interface IMontraToken {
    function hook() external view returns (address);
    function poolId() external view returns (bytes32);
    function balanceOf(address) external view returns (uint256);
}

interface IMontraHook {
    function poolKey(bytes32 id) external view returns (PoolKey memory);
}

interface IMontraRouter {
    function quoteExactIn(PoolKey calldata key, bool zeroForOne, uint128 amountIn) external returns (uint256);
}

/**
 * CloakRouterV4Montra on a fork of Elysium mainnet: Uniswap's real PoolManager, Montra's real hook, router and a live
 * Montra token's pool (native HYPE / token, dynamic fee). Gloam's vault is Gloam's code deployed on the fork. Skipped
 * unless MAINNET_RPC is set:
 *   MAINNET_RPC=https://rpc.elysium.kinetiq.xyz forge test --match-contract CloakRouterV4Montra -vv
 */
contract CloakRouterV4MontraTest is Test {
    using stdJson for string;

    address constant PM = 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1;
    address constant MONTRA_ROUTER = 0xc6E9a8E1a99023B67067B8A3605403b8d7B3A157;
    address constant WHYPE = 0x6521f9729d6C65e5e743De144f5546F334eA7d15; // Cloak's own fixed WHYPE on mainnet
    address constant LAUNCH_VAULT = 0x849097aA6081AA9977ceAf30B6D1Cd8467b01726;
    address constant CLOAK_HOOK = 0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80;
    address constant TOKEN = 0xA84a03e85e5Eb36d08EBF506E8b2024f90608eE2; // a Montra launch from Nov 22, 12 HYPE first buy

    address constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;

    ShieldPoolPayments gv;
    CloakRouterV4Montra rv;
    PoolKey key;
    address montraHook;
    uint256 ownerPk = 0xA11CE;
    address owner;
    bool live;

    function setUp() public {
        string memory rpc = vm.envOr("MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        live = true;
        owner = vm.addr(ownerPk);
        montraHook = IMontraToken(TOKEN).hook();
        key = IMontraHook(montraHook).poolKey(IMontraToken(TOKEN).poolId());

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
        gv.setDepositLimit(USDC, type(uint128).max, type(uint128).max);
        gv.endSetup();
        rv = new CloakRouterV4Montra(LAUNCH_VAULT, address(gv), address(0), PM, WHYPE, CLOAK_HOOK, address(0), montraHook);
        vm.deal(address(this), 100 ether);
        gv.shieldBound{value: 2 ether}(address(0), 2 ether, bytes32(uint256(0xA1)), hex"00");
    }

    function _route() internal view returns (bytes memory) {
        PoolKey[] memory hops = new PoolKey[](1);
        hops[0] = key;
        return abi.encode(hops);
    }

    function _swap(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut)
        internal
        returns (bytes32 id, uint256 left)
    {
        bytes memory route = _route();
        uint256 deadline = block.timestamp + 600;
        CloakLaunchSwapBase.Spend memory s = CloakLaunchSwapBase.Spend(hex"", gv.currentRoot(), n, assetIn, amountIn);
        CloakLaunchSwapBase.Deposit memory d = CloakLaunchSwapBase.Deposit(hex"00", keccak256(abi.encode(n, "out")), assetOut, amountOut);
        s.proof = abi.encode(rv.escrowFor(rv.keyOf(s, d, route, owner, deadline)));
        return rv.swap(s, d, route, owner, deadline);
    }

    function test_montra_pool_is_allowed_and_others_are_not() public view {
        if (!live) return;
        assertTrue(rv.poolAllowed(key), "Montra's pool");
        PoolKey memory other = key;
        other.hooks = address(0xBEEF);
        assertFalse(rv.poolAllowed(other), "an unknown hook");
        other.hooks = address(0);
        other.currency1 = address(0);
        assertFalse(rv.poolAllowed(other), "unsorted");
    }

    /// A private buy of a Montra token: a HYPE note in Gloam's vault becomes an exact token note there.
    function test_private_buy_through_montras_hook() public {
        if (!live) return;
        uint256 quote = IMontraRouter(MONTRA_ROUTER).quoteExactIn(key, true, 1 ether);
        emit log_named_uint("Montra quotes for 1 HYPE", quote);
        uint256 want = (quote * 80) / 100; // leave room for the 0.5% vault fee and slippage
        uint256 t0 = gv.deposited(TOKEN);
        (, uint256 left) = _swap(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, want);
        assertEq(gv.deposited(TOKEN) - t0, want, "exactly the asked tokens landed as a note");
        assertGt(left, 0, "a HYPE buffer is owed back");
        assertEq(IMontraToken(TOKEN).balanceOf(address(rv)), 0, "the router keeps no tokens");
    }

    /// And back: the token note sells for an exact HYPE note.
    function test_private_sell_through_montras_hook() public {
        if (!live) return;
        uint256 quote = IMontraRouter(MONTRA_ROUTER).quoteExactIn(key, true, 1 ether);
        uint256 tokens = (quote * 80) / 100;
        _swap(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, tokens);
        // the bought note is now spendable from Gloam's vault
        uint256 hypeQuote = IMontraRouter(MONTRA_ROUTER).quoteExactIn(key, false, uint128(tokens));
        emit log_named_uint("Montra quotes HYPE for those tokens", hypeQuote);
        uint256 wantHype = (hypeQuote * 80) / 100;
        uint256 h0 = gv.deposited(address(0));
        _swap(bytes32(uint256(0xB1)), TOKEN, tokens, address(0), wantHype);
        assertEq(gv.deposited(address(0)) - h0, wantHype, "exactly the asked HYPE landed as a note");
    }

    /// Asking for more than the pool can give for the note reverts: the trader never pays more than signed for.
    function test_asking_too_much_reverts() public {
        if (!live) return;
        uint256 quote = IMontraRouter(MONTRA_ROUTER).quoteExactIn(key, true, 2 ether);
        vm.expectRevert();
        this.swapExternal(bytes32(uint256(0xA1)), address(0), 2 ether, TOKEN, quote * 2);
    }

    /// Two hops: a USDC note through the plain USDC/HYPE pool (no hook) and then Montra's pool, in one private swap.
    function test_usdc_to_a_montra_token_in_two_hops() public {
        if (!live) return;
        address usdc = USDC;
        deal(usdc, address(this), 1_000e6);
        (bool ok,) = usdc.call(abi.encodeWithSignature("approve(address,uint256)", address(gv), type(uint256).max));
        require(ok, "approve");
        gv.shieldBound(usdc, 200e6, bytes32(uint256(0xC1)), hex"00");
        PoolKey[] memory hops = new PoolKey[](2);
        hops[0] = PoolKey(address(0), usdc, 3000, 60, address(0)); // the plain HYPE/USDC pool in Cloak's mainnet config
        hops[1] = key;
        bytes memory route = abi.encode(hops);
        uint256 want = 1_000_000e18; // a small amount of the token for ~100 USDC
        uint256 deadline = block.timestamp + 600;
        CloakLaunchSwapBase.Spend memory s = CloakLaunchSwapBase.Spend(hex"", gv.currentRoot(), bytes32(uint256(0xC1)), usdc, 200e6);
        CloakLaunchSwapBase.Deposit memory d = CloakLaunchSwapBase.Deposit(hex"00", keccak256("two-hop"), TOKEN, want);
        s.proof = abi.encode(rv.escrowFor(rv.keyOf(s, d, route, owner, deadline)));
        uint256 t0 = gv.deposited(TOKEN);
        rv.swap(s, d, route, owner, deadline);
        assertEq(gv.deposited(TOKEN) - t0, want, "exact token note from a USDC note, through two pools");
    }

    function swapExternal(bytes32 n, address assetIn, uint256 amountIn, address assetOut, uint256 amountOut) external {
        _swap(n, assetIn, amountIn, assetOut, amountOut);
    }
}
