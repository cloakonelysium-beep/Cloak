// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolKey} from "gloam/GloamVaultSwapV4.sol";

interface IPoolManagerSeed {
    struct ModifyLiquidityParams {
        int24 tickLower;
        int24 tickUpper;
        int256 liquidityDelta;
        bytes32 salt;
    }

    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function unlock(bytes calldata data) external returns (bytes memory);
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes calldata hookData)
        external
        returns (int256 callerDelta, int256 feesAccrued);
    function sync(address currency) external;
    function settle() external payable returns (uint256);
}

interface IERC20Seed {
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/**
 * @title TestPoolSeeder
 * @notice Testnet only: opens a plain native HYPE / token Uniswap v4 pool (no hook) and adds full-range liquidity that
 *         stays in the pool for good (the position belongs to this contract, which has no way to remove it). Used for
 *         the HYPE / test $CLOAK pool `CloakBuyback` buys in on testnet. Never deployed on mainnet: there, $CLOAK's pool
 *         is Montra's.
 */
contract TestPoolSeeder {
    IPoolManagerSeed public immutable pm;
    int24 internal constant MIN_TICK = -887200; // full range for tick spacing 200 (and 60, 10, 1)
    int24 internal constant MAX_TICK = 887200;

    error NotPoolManager();
    error Refund();

    constructor(address pm_) {
        pm = IPoolManagerSeed(pm_);
    }

    /// @notice Open the pool at `sqrtPriceX96` (if it isn't open) and add `liquidity`, paying the HYPE sent and pulling
    ///         the token from the caller (approve this contract first). Unused HYPE comes back.
    function seed(PoolKey calldata key, uint160 sqrtPriceX96, int256 liquidity, bool open) external payable {
        if (open) pm.initialize(key, sqrtPriceX96);
        pm.unlock(abi.encode(key, liquidity, msg.sender));
        if (address(this).balance > 0) {
            (bool ok,) = msg.sender.call{value: address(this).balance}("");
            if (!ok) revert Refund();
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(pm)) revert NotPoolManager();
        (PoolKey memory key, int256 liquidity, address payer) = abi.decode(data, (PoolKey, int256, address));
        int24 spacing = key.tickSpacing;
        (int256 delta,) = pm.modifyLiquidity(
            key, IPoolManagerSeed.ModifyLiquidityParams((MIN_TICK / spacing) * spacing, (MAX_TICK / spacing) * spacing, liquidity, 0), ""
        );
        int128 a0 = int128(delta >> 128);
        int128 a1 = int128(delta);
        if (a0 < 0) {
            pm.sync(address(0));
            pm.settle{value: uint256(uint128(-a0))}();
        }
        if (a1 < 0) {
            pm.sync(key.currency1);
            require(IERC20Seed(key.currency1).transferFrom(payer, address(pm), uint256(uint128(-a1))), "pay");
            pm.settle();
        }
        return "";
    }

    receive() external payable {}
}
