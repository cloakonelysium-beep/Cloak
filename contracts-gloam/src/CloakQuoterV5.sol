// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolKey, SwapParams, IPoolManagerSwap} from "gloam/GloamVaultSwapV4.sol";

/**
 * @title CloakQuoterV5
 * @notice Quotes CloakRouterV5's v4 routes the way the router runs them: exact output, from the last pool back, each
 *         pool's hook and fee included. It runs the swaps inside the PoolManager and then reverts with the input they
 *         need, so nothing is ever kept or settled. Read it with eth_call (deployed, or as code in a state override).
 *
 * @dev The same walk as CloakLaunchSwapV4.unlockCallback, without the paying. Holds nothing and has no owner.
 */
contract CloakQuoterV5 {
    IPoolManagerSwap public immutable poolManager;

    uint160 internal constant MIN_SQRT_PRICE = 4295128739;
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;

    error Quote(uint256 amountIn);
    error NotPoolManager();
    error ShortOutput();
    error BadLength();

    constructor(address poolManager_) {
        poolManager = IPoolManagerSwap(poolManager_);
    }

    /// @notice The input `hops` need for exactly `amountOut` at the end, each hop in the direction given.
    function quoteExactOut(PoolKey[] calldata hops, bool[] calldata zeroForOne, uint256 amountOut) external returns (uint256 amountIn) {
        if (hops.length == 0 || hops.length != zeroForOne.length) revert BadLength();
        try poolManager.unlock(abi.encode(hops, zeroForOne, amountOut)) {
            revert BadLength(); // unreachable: the callback always reverts
        } catch (bytes memory r) {
            if (r.length != 36 || bytes4(r) != Quote.selector) {
                assembly {
                    revert(add(r, 32), mload(r))
                }
            }
            assembly {
                amountIn := mload(add(r, 36))
            }
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (PoolKey[] memory hops, bool[] memory z, uint256 want) = abi.decode(data, (PoolKey[], bool[], uint256));
        for (uint256 i = hops.length; i > 0; i--) {
            bool zf = z[i - 1];
            int256 delta = poolManager.swap(
                hops[i - 1], SwapParams({zeroForOne: zf, amountSpecified: int256(want), sqrtPriceLimitX96: zf ? MIN_SQRT_PRICE + 1 : MAX_SQRT_PRICE - 1}), ""
            );
            int128 outD = zf ? int128(delta) : int128(delta >> 128);
            int128 inD = zf ? int128(delta >> 128) : int128(delta);
            if (outD < 0 || uint256(uint128(outD)) < want || inD >= 0) revert ShortOutput();
            want = uint256(uint128(-inD));
        }
        revert Quote(want);
    }
}
