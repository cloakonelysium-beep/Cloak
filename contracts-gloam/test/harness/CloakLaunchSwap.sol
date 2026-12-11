// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// The retired V2 launch venue (CloakLaunchSwap), kept as a test harness for CloakSwapBase: never deployed.
import {CloakSwapBase, IV2FactoryL, IV2PairL, IWETHL, IERC20L} from "../../src/CloakSwapBase.sol";
import {IGloamVault} from "gloam/GloamVaultSwap.sol";

/**
 * @title CloakLaunchSwap
 * @notice The Uniswap V2 venue for CloakSwapBase: routes through the pairs the immutable V2 factory reports.
 *         route = abi.encode(address[] path), WHYPE standing for HYPE, at most 3 hops.
 */
contract CloakLaunchSwap is CloakSwapBase {
    IV2FactoryL public immutable factory;
    IWETHL public immutable weth;

    constructor(address vault_, address factory_, address weth_) CloakSwapBase(vault_) {
        if (factory_ == address(0) || weth_ == address(0)) revert ZeroAddress();
        factory = IV2FactoryL(factory_);
        weth = IWETHL(weth_);
    }

    /// @notice HYPE comes in from an escrow as it opens, or from WHYPE during a swap (an unwrap).
    receive() external payable override {
        if (_opening()) return;
        if (!_inSwap() || msg.sender != address(weth)) revert NativeRefused();
    }

    function _stopsHere(address to) internal view override returns (bool) {
        return to == address(weth) || to == address(factory);
    }

    function _swapExactOut(address assetIn, address assetOut, uint256 amountOut, uint256 maxIn, bytes calldata route)
        internal
        override
        returns (uint256 amountIn)
    {
        address[] memory path = abi.decode(route, (address[]));
        if (path.length < 2 || path.length - 1 > MAX_HOPS) revert BadRoute();
        uint256 hops = path.length - 1;
        if (path[0] != (assetIn == NATIVE ? address(weth) : assetIn)) revert BadRoute();
        if (path[hops] != (assetOut == NATIVE ? address(weth) : assetOut)) revert BadRoute();

        // amounts backwards from the exact output (Uniswap V2's getAmountIn, 0.3% fee)
        address[] memory pairs = new address[](hops);
        uint256[] memory amounts = new uint256[](path.length);
        amounts[hops] = amountOut;
        for (uint256 i = hops; i > 0; i--) {
            address pair = factory.getPair(path[i - 1], path[i]);
            if (pair == address(0)) revert NoPair(path[i - 1], path[i]);
            pairs[i - 1] = pair;
            (uint256 rIn, uint256 rOut) = _reserves(pair, path[i - 1]);
            if (amounts[i] >= rOut) revert ShortOutput(0, amounts[i]);
            amounts[i - 1] = (rIn * amounts[i] * 1000) / ((rOut - amounts[i]) * 997) + 1;
        }
        amountIn = amounts[0];
        if (amountIn > maxIn) revert OverInput(amountIn, maxIn);

        if (assetIn == NATIVE) weth.deposit{value: amountIn}();
        _call(path[0], abi.encodeWithSelector(0xa9059cbb, pairs[0], amountIn));
        for (uint256 i = 0; i < hops; i++) {
            address to = i + 1 < hops ? pairs[i + 1] : address(this);
            bool zeroIn = IV2PairL(pairs[i]).token0() == path[i];
            IV2PairL(pairs[i]).swap(zeroIn ? 0 : amounts[i + 1], zeroIn ? amounts[i + 1] : 0, to, "");
        }
        if (assetOut == NATIVE) weth.withdraw(amountOut);
    }

    function _reserves(address pair, address tokenIn) private view returns (uint256 rIn, uint256 rOut) {
        (uint112 r0, uint112 r1,) = IV2PairL(pair).getReserves();
        (rIn, rOut) = IV2PairL(pair).token0() == tokenIn ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
    }
}
