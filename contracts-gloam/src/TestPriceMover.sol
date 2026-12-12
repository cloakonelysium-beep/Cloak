// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolKey, SwapParams, IPoolManagerSwap} from "gloam/GloamVaultSwapV4.sol";

interface IERC20Mover {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/**
 * @title TestPriceMover
 * @notice Testnet only: a plain public swap on a Uniswap v4 pool, up to a price limit. The battle tests use it to push
 *         a pool's price on purpose (CloakBuyback must refuse to buy at a pushed price) and to bring it back. Holds
 *         nothing between calls: unused HYPE and everything bought go back to the caller in the same transaction.
 */
contract TestPriceMover {
    IPoolManagerSwap public immutable poolManager;
    address private _caller;

    constructor(address pm) {
        poolManager = IPoolManagerSwap(pm);
    }

    /// @param amountIn the most to pay (HYPE as msg.value when currency0 is native and zeroForOne)
    /// @param limit the price the swap stops at
    function move(PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint160 limit) external payable returns (uint256 paid, uint256 got) {
        _caller = msg.sender;
        (paid, got) = abi.decode(poolManager.unlock(abi.encode(key, zeroForOne, amountIn, limit)), (uint256, uint256));
        _caller = address(0);
        if (address(this).balance > 0) {
            (bool ok,) = msg.sender.call{value: address(this).balance}("");
            require(ok, "refund");
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(poolManager) && _caller != address(0), "pm");
        (PoolKey memory key, bool zeroForOne, uint256 amountIn, uint160 limit) = abi.decode(data, (PoolKey, bool, uint256, uint160));
        int256 delta = poolManager.swap(key, SwapParams({zeroForOne: zeroForOne, amountSpecified: -int256(amountIn), sqrtPriceLimitX96: limit}), "");
        int128 a0 = int128(delta >> 128);
        int128 a1 = int128(delta);
        int128 inD = zeroForOne ? a0 : a1;
        int128 outD = zeroForOne ? a1 : a0;
        uint256 paid = uint256(uint128(-inD));
        uint256 got = uint256(uint128(outD));
        address payIn = zeroForOne ? key.currency0 : key.currency1;
        address takeOut = zeroForOne ? key.currency1 : key.currency0;
        poolManager.sync(payIn);
        if (payIn == address(0)) {
            poolManager.settle{value: paid}();
        } else {
            require(IERC20Mover(payIn).transferFrom(_caller, address(poolManager), paid), "pay");
            poolManager.settle();
        }
        if (got > 0) poolManager.take(takeOut, _caller, got);
        return abi.encode(paid, got);
    }

    receive() external payable {}
}
