// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakRouterV4} from "./CloakLaunchSwapV4.sol";
import {PoolKey} from "gloam/GloamVaultSwapV4.sol";

/**
 * @title CloakRouterV4Montra
 * @notice CloakRouterV4 that also trades pools behind Montra's launch hook, so a token launched on Montra ($CLOAK)
 *         trades privately in its own Montra pool: one pool, no split liquidity. Everything else is CloakRouterV4: the
 *         same escrows, vaults, fees, refunds and exits.
 *
 *         Montra's hook takes its fee inside the swap. The router's checks don't change: every hop must deliver at
 *         least what was asked (ShortOutput otherwise) and the input can never pass the trader's maxIn, so a hook that
 *         charged more than quoted could only make a swap revert, never cost more than the trader signed for.
 *
 *         Not deployed. Kept on the cloak-token branch until Cloak's contracts are redeployed.
 */
contract CloakRouterV4Montra is CloakRouterV4 {
    /// @notice Montra's launch hook (one for every Montra pool), or address(0) for none.
    address public immutable montraHook;

    constructor(
        address launchVault_,
        address gloamVault_,
        address ecosystemVault_,
        address poolManager_,
        address weth_,
        address allowedHook_,
        address tradeFees_,
        address montraHook_
    ) CloakRouterV4(launchVault_, gloamVault_, ecosystemVault_, poolManager_, weth_, allowedHook_, tradeFees_) {
        if (montraHook_ != address(0) && montraHook_ == allowedHook_) revert ZeroAddress();
        montraHook = montraHook_;
    }

    /// @notice Cloak's own rules, or a sorted pool behind Montra's hook.
    function poolAllowed(PoolKey memory k) public view override returns (bool) {
        if (k.currency0 < k.currency1 && montraHook != address(0) && k.hooks == montraHook) return true;
        return super.poolAllowed(k);
    }
}
