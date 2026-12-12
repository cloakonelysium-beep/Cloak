// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey as V4Key} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "v4-core/types/PoolOperation.sol";
import {TestToken} from "cloak-gloam/TestToken.sol";

contract PlainLp is IUnlockCallback {
    IPoolManager immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function open(V4Key memory key, uint160 sqrtPriceX96) external {
        pm.initialize(key, sqrtPriceX96);
    }

    function liquidity(V4Key memory key, int256 delta) external payable {
        pm.unlock(abi.encode(key, delta));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (V4Key memory key, int256 delta) = abi.decode(data, (V4Key, int256));
        (BalanceDelta d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(-887220, 887220, delta, 0), "");
        int128 a0 = d.amount0();
        int128 a1 = d.amount1();
        if (a0 < 0) pm.settle{value: uint256(uint128(-a0))}();
        else if (a0 > 0) pm.take(key.currency0, address(this), uint256(uint128(a0)));
        if (a1 < 0) {
            pm.sync(key.currency1);
            TestToken(Currency.unwrap(key.currency1)).transfer(address(pm), uint256(uint128(-a1)));
            pm.settle();
        } else if (a1 > 0) {
            pm.take(key.currency1, address(this), uint256(uint128(a1)));
        }
        return "";
    }

    receive() external payable {}
}
