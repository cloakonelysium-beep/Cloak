// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakLaunchSwapV4, ITradeFee} from "./CloakLaunchSwapV4.sol";
import {PoolKey} from "gloam/GloamVaultSwapV4.sol";
import {IGloamVault} from "gloam/GloamVaultSwap.sol";

interface ILaunchTokens5 {
    function isLaunchToken(address token) external view returns (bool);
}

interface IEcosystemTokens5 {
    function isEcosystemToken(address token) external view returns (bool);
}

interface IDepositLimits5 {
    function depositLimit(address asset) external view returns (uint128 perDeposit, uint128 total);
}

interface IV2Pair5 {
    function factory() external view returns (address);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

interface IV2Factory5 {
    function getPair(address a, address b) external view returns (address);
}

interface IRouterSettings5 {
    function hookApproved(address hook) external view returns (bool);
    function v2FeeBps(address factory) external view returns (uint16);
    function maxHops() external view returns (uint8);
}

interface IWETH5 {
    function deposit() external payable;
    function withdraw(uint256) external;
}

/**
 * @title CloakRouterV5
 * @notice One router for every pool and all of Cloak's vaults (docs/specs/VAULTS-AND-ROUTER.md section 3). The escrows,
 *         notes, refunds, exits and the trade fee are CloakRouterV4's, unchanged. Two things are new.
 *
 * Which vault an asset lives in, read from the vaults, in this order (native HYPE is always Gloam's):
 *  1. Cloak's launch vaults (the first one, then CloakLaunchVault2, which admits premium launches too);
 *  2. Cloak's ecosystem vaults (the first one, then CloakEcosystemVault2);
 *  3. Gloam's vault, if it lists the asset (a deposit limit above zero);
 *  4. otherwise the swap is refused up front (NotListed).
 * Every vault is fixed at deploy, and none of them ever unlists a token, so nobody can point a swap at another vault.
 *
 * Kinds of pool. route = one byte for the kind, then its data:
 *  - V4 (0): abi.encode(PoolKey[]). A pool's hook is none, Cloak's launch hook, or on the approved hooks list.
 *  - V2 (1): abi.encode(address[] pairs). Each pair must be the one an approved V2 factory reports for its tokens.
 * One route uses one kind. A trade between a V2 token and a V4 token goes through HYPE as two swaps (the app does it).
 *
 * Settings (D-16) live in CloakRouterSettings: adding a hook or a V2 factory, or raising the hop limit, waits 3 days in
 * public and is fork-tested against the real pools before it is queued; removing one or lowering the limit is
 * instant. Whatever the pool, a trader is protected as in V4: the new note is exactly what was signed for, the input
 * never passes what the note brought in, the router sends no calldata it is handed, so a bad pool or hook can at most
 * make a swap revert or keep the small price buffer the trader allowed.
 */
contract CloakRouterV5 is CloakLaunchSwapV4 {
    uint8 public constant KIND_V4 = 0;
    uint8 public constant KIND_V2 = 1;

    struct Vaults {
        address launchVault;
        address launchVault2;
        address ecosystemVault;
        address ecosystemVault2;
        address gloamVault;
    }

    IGloamVault public immutable gloamVault;
    address public immutable launchVault2;
    address public immutable ecosystemVault;
    address public immutable ecosystemVault2;
    /// @notice Cloak's fee settings (CloakTradeFee, paying CloakBuyback), or address(0) for no fee.
    ITradeFee public immutable tradeFees;

    /// @notice The approved hooks, V2 factories and hop limit (CloakRouterSettings, timelocked).
    IRouterSettings5 public immutable settings;

    error NotListed(address asset);
    error PairNotApproved(address pair);

    constructor(Vaults memory v, address poolManager_, address weth_, address cloakHook_, address tradeFees_, address settings_)
        CloakLaunchSwapV4(v.launchVault, poolManager_, weth_, cloakHook_)
    {
        if (v.gloamVault == address(0) || v.gloamVault == v.launchVault || settings_ == address(0)) revert ZeroAddress();
        gloamVault = IGloamVault(v.gloamVault);
        launchVault2 = v.launchVault2;
        ecosystemVault = v.ecosystemVault;
        ecosystemVault2 = v.ecosystemVault2;
        tradeFees = ITradeFee(tradeFees_);
        settings = IRouterSettings5(settings_);
    }

    // ── vaults and fee ─────────────────────────────────────────────────

    function vaultFor(address asset) public view override returns (IGloamVault) {
        if (asset == NATIVE) return gloamVault;
        if (ILaunchTokens5(address(vault)).isLaunchToken(asset)) return vault;
        if (launchVault2 != address(0) && ILaunchTokens5(launchVault2).isLaunchToken(asset)) return IGloamVault(launchVault2);
        if (ecosystemVault != address(0) && IEcosystemTokens5(ecosystemVault).isEcosystemToken(asset)) return IGloamVault(ecosystemVault);
        if (ecosystemVault2 != address(0) && IEcosystemTokens5(ecosystemVault2).isEcosystemToken(asset)) {
            return IGloamVault(ecosystemVault2);
        }
        (, uint128 total) = IDepositLimits5(address(gloamVault)).depositLimit(asset);
        if (total != 0) return gloamVault;
        revert NotListed(asset);
    }

    /// @notice On a sale from any of Cloak's vaults into Gloam's, the fee rate of the whole output on top of the
    ///         note's exact amount, to CloakTradeFee's treasury (CloakBuyback); nothing otherwise.
    function tradeFee(address assetIn, address assetOut, uint256 amountOut) public view override returns (uint256 fee, address to) {
        if (address(tradeFees) == address(0)) return (0, address(0));
        if (vaultFor(assetIn) == gloamVault || vaultFor(assetOut) != gloamVault) return (0, address(0));
        (uint16 bps, address treasury) = tradeFees.current();
        if (bps == 0) return (0, address(0));
        return (tradeFees.feeOn(amountOut), treasury);
    }

    function _stopsHere(address to) internal view override returns (bool) {
        return super._stopsHere(to) || to == address(gloamVault) || (launchVault2 != address(0) && to == launchVault2)
            || (ecosystemVault != address(0) && to == ecosystemVault) || (ecosystemVault2 != address(0) && to == ecosystemVault2);
    }

    // ── pools ──────────────────────────────────────────────────────────

    /// @notice Cloak's own rules (no hook, or Cloak's launch hook), or a sorted pool behind an approved hook.
    function poolAllowed(PoolKey memory k) public view override returns (bool) {
        if (k.currency0 < k.currency1 && k.hooks != address(0) && settings.hookApproved(k.hooks)) {
            address d = privateOnlyToken();
            return d == address(0) || (k.currency0 != d && k.currency1 != d);
        }
        return super.poolAllowed(k);
    }

    /// @notice A V2 pair a route may use: the pair its approved factory reports for its two tokens. Returns its fee.
    function pairFee(address pair) public view returns (uint16 feeBps, address token0, address token1) {
        if (pair.code.length == 0) revert PairNotApproved(pair);
        address f = IV2Pair5(pair).factory();
        feeBps = settings.v2FeeBps(f);
        if (feeBps == 0) revert PairNotApproved(pair);
        token0 = IV2Pair5(pair).token0();
        token1 = IV2Pair5(pair).token1();
        if (IV2Factory5(f).getPair(token0, token1) != pair) revert PairNotApproved(pair);
    }

    function _swapExactOut(address assetIn, address assetOut, uint256 amountOut, uint256 maxIn, bytes calldata route)
        internal
        override
        returns (uint256 amountIn)
    {
        if (route.length < 1) revert BadRoute();
        uint8 kind = uint8(route[0]);
        bytes calldata data = route[1:];
        if (kind == KIND_V4) {
            if (abi.decode(data, (PoolKey[])).length > _maxHops()) revert BadRoute();
            return super._swapExactOut(assetIn, assetOut, amountOut, maxIn, data);
        }
        if (kind == KIND_V2) return _swapV2(assetIn, assetOut, amountOut, maxIn, abi.decode(data, (address[])));
        revert BadRoute();
    }

    /// @dev Exact output through approved V2 pairs, as CloakLaunchSwap does through one factory: amounts worked out
    ///      backwards from the reserves and each factory's fee, the pairs paid by transfer, WHYPE standing for HYPE.
    function _swapV2(address assetIn, address assetOut, uint256 amountOut, uint256 maxIn, address[] memory pairs)
        private
        returns (uint256 amountIn)
    {
        uint256 n = pairs.length;
        if (n == 0 || n > _maxHops()) revert BadRoute();
        address[] memory path = new address[](n + 1);
        uint16[] memory fees = new uint16[](n);
        path[0] = assetIn == NATIVE ? weth : assetIn;
        for (uint256 i = 0; i < n; i++) {
            (uint16 fee, address t0, address t1) = pairFee(pairs[i]);
            fees[i] = fee;
            if (path[i] == t0) path[i + 1] = t1;
            else if (path[i] == t1) path[i + 1] = t0;
            else revert BadRoute();
        }
        if (path[n] != (assetOut == NATIVE ? weth : assetOut)) revert BadRoute();
        for (uint256 i = 0; i <= n; i++) {
            for (uint256 j = i + 1; j <= n; j++) {
                if (path[i] == path[j]) revert BadRoute();
            }
        }

        uint256[] memory amounts = new uint256[](n + 1);
        amounts[n] = amountOut;
        for (uint256 i = n; i > 0; i--) {
            (uint256 rIn, uint256 rOut) = _reserves(pairs[i - 1], path[i - 1]);
            if (amounts[i] >= rOut) revert ShortOutput(0, amounts[i]);
            amounts[i - 1] = (rIn * amounts[i] * 10_000) / ((rOut - amounts[i]) * (10_000 - fees[i - 1])) + 1;
        }
        amountIn = amounts[0];
        if (amountIn > maxIn) revert OverInput(amountIn, maxIn);

        if (assetIn == NATIVE) IWETH5(weth).deposit{value: amountIn}();
        _call(path[0], abi.encodeWithSelector(0xa9059cbb, pairs[0], amountIn));
        for (uint256 i = 0; i < n; i++) {
            address to = i + 1 < n ? pairs[i + 1] : address(this);
            bool zeroIn = IV2Pair5(pairs[i]).token0() == path[i];
            IV2Pair5(pairs[i]).swap(zeroIn ? 0 : amounts[i + 1], zeroIn ? amounts[i + 1] : 0, to, "");
        }
        if (assetOut == NATIVE) IWETH5(weth).withdraw(amountOut);
    }

    /// @dev The settings' hop limit, never above MAX_HOPS whatever the settings say.
    function _maxHops() private view returns (uint256 h) {
        h = settings.maxHops();
        if (h > MAX_HOPS) h = MAX_HOPS;
    }

    function _reserves(address pair, address tokenIn) private view returns (uint256 rIn, uint256 rOut) {
        (uint112 r0, uint112 r1,) = IV2Pair5(pair).getReserves();
        (rIn, rOut) = IV2Pair5(pair).token0() == tokenIn ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
    }

}
