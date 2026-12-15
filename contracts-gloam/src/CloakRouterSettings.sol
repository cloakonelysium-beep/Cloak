// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakDelayed} from "./CloakDelayed.sol";

/**
 * @title CloakRouterSettings
 * @notice What CloakRouter may trade through, as settings rather than code (D-16): the hooks a Uniswap v4 pool may
 *         have besides none and Cloak's launch hook, the Uniswap V2-style factories whose pairs may be used (with each
 *         one's swap fee), the concentrated-liquidity (CL) factories whose pools may be used (Ramses on Elysium, with
 *         how each one looks a pool up), and the most hops a route may take.
 *
 *         Loosening waits 3 days in public, then anyone applies it (CloakDelayed): adding a hook or a factory, changing a
 *         factory's fee, raising the hop limit. Each hook or factory is fork-tested against its real pools before it is
 *         queued. Tightening is instant, by the admin: removing a hook or a factory, lowering the hop limit. Hard bounds
 *         in code: a V2 fee of 0.01% to 1%, and 1 to 3 hops (the router also caps at 3, whatever this says).
 *
 *         Nothing here can move funds or reach a vault. The worst a bad setting can do is let a route use a pool that
 *         then reverts or keeps the price buffer its trader allowed.
 */
contract CloakRouterSettings is CloakDelayed {
    /// @notice The highest swap fee a V2 factory may be recorded with (1%).
    uint16 public constant MAX_V2_FEE_BPS = 100;
    /// @notice The router's own hop limit.
    uint8 public constant MAX_HOPS = 3;

    /// @notice Hooks a V4 pool may have besides none and Cloak's launch hook.
    mapping(address => bool) public hookApproved;
    address[] public hooksAdded;
    /// @notice An approved V2 factory's swap fee in bps (0: not approved).
    mapping(address => uint16) public v2FeeBps;
    address[] public v2FactoriesAdded;
    /// @notice How an approved CL factory looks a pool up: 1 by tick spacing (Ramses), 2 by fee (Uniswap v3); 0 not
    ///         approved. A CL pool's fee is never stored here: Ramses changes fees per pool, so the pool's own is used.
    mapping(address => uint8) public clLookup;
    /// @notice The wrapped HYPE an approved CL factory's pools pair with (Ramses: Elysium's WHYPE, not Cloak's). Routes
    ///         that start or end in HYPE through that factory wrap and unwrap with it. 0: no HYPE routes through it.
    mapping(address => address) public clWrappedNative;
    address[] public clFactoriesAdded;
    /// @notice The most hops a route may take.
    uint8 public maxHops;
    uint8 public constant CL_BY_SPACING = 1;
    uint8 public constant CL_BY_FEE = 2;

    mapping(address => bool) private _seenHook;
    mapping(address => bool) private _seenFactory;
    mapping(address => bool) private _seenCL;

    event HookApproved(address indexed hook);
    event HookRemoved(address indexed hook);
    event V2FactoryApproved(address indexed factory, uint16 feeBps);
    event V2FactoryRemoved(address indexed factory);
    event MaxHopsSet(uint8 maxHops);
    event CLFactoryApproved(address indexed factory, uint8 lookup, address wrappedNative);
    event CLFactoryRemoved(address indexed factory);

    error BadSetting();

    /// @param hooks_ hooks approved from the start (fork-tested before deploy); more wait 3 days
    /// @param v2Factories_ V2 factories approved from the start, with their fees in v2Fees_
    /// @param clFactories_ CL factories approved from the start (fork-tested before deploy), with their lookups in clLookups_
    ///        and the wrapped HYPE their pools use in clWrapped_ (0: no HYPE routes)
    constructor(
        address admin_,
        address[] memory hooks_,
        address[] memory v2Factories_,
        uint16[] memory v2Fees_,
        address[] memory clFactories_,
        uint8[] memory clLookups_,
        address[] memory clWrapped_
    ) CloakDelayed(admin_) {
        if (v2Factories_.length != v2Fees_.length || clFactories_.length != clLookups_.length || clFactories_.length != clWrapped_.length) {
            revert BadSetting();
        }
        maxHops = MAX_HOPS;
        emit MaxHopsSet(MAX_HOPS);
        for (uint256 i = 0; i < hooks_.length; i++) {
            _checkHook(hooks_[i]);
            _addHook(hooks_[i]);
        }
        for (uint256 i = 0; i < v2Factories_.length; i++) {
            _checkFactory(v2Factories_[i], v2Fees_[i]);
            _addFactory(v2Factories_[i], v2Fees_[i]);
        }
        for (uint256 i = 0; i < clFactories_.length; i++) {
            _checkCL(clFactories_[i], clLookups_[i], clWrapped_[i]);
            _addCL(clFactories_[i], clLookups_[i], clWrapped_[i]);
        }
    }

    // ── settings (D-16) ────────────────────────────────────────────────

    /// @notice Queued through queueSetting (3 days). Calling it directly reverts.
    function addHook(address) external pure {
        revert UnknownSetting();
    }

    /// @notice Queued through queueSetting (3 days). Also how an approved factory's fee is changed.
    function addV2Factory(address, uint16) external pure {
        revert UnknownSetting();
    }

    /// @notice Queued through queueSetting (3 days): approve a CL factory with its lookup (1 by tick spacing, 2 by fee)
    ///         and the wrapped HYPE its pools use (0: no HYPE routes through it).
    function addCLFactory(address, uint8, address) external pure {
        revert UnknownSetting();
    }

    /// @notice Queued through queueSetting (3 days) to raise; lowerMaxHops lowers at once.
    function setMaxHops(uint8) external pure {
        revert UnknownSetting();
    }

    function removeHook(address hook) external onlyAdmin {
        if (!hookApproved[hook]) revert BadSetting();
        hookApproved[hook] = false;
        _clearQueuedSettings();
        emit HookRemoved(hook);
    }

    function removeV2Factory(address factory) external onlyAdmin {
        if (v2FeeBps[factory] == 0) revert BadSetting();
        v2FeeBps[factory] = 0;
        _clearQueuedSettings();
        emit V2FactoryRemoved(factory);
    }

    function removeCLFactory(address factory) external onlyAdmin {
        if (clLookup[factory] == 0) revert BadSetting();
        clLookup[factory] = 0;
        clWrappedNative[factory] = address(0);
        _clearQueuedSettings();
        emit CLFactoryRemoved(factory);
    }

    function clFactoriesCount() external view returns (uint256) {
        return clFactoriesAdded.length;
    }

    function lowerMaxHops(uint8 hops) external onlyAdmin {
        if (hops == 0 || hops >= maxHops) revert BadSetting();
        maxHops = hops;
        _clearQueuedSettings();
        emit MaxHopsSet(hops);
    }

    function hooksCount() external view returns (uint256) {
        return hooksAdded.length;
    }

    function v2FactoriesCount() external view returns (uint256) {
        return v2FactoriesAdded.length;
    }

    function _settingArgWords(bytes4 s) internal pure override returns (uint256) {
        if (s == this.addHook.selector) return 1;
        if (s == this.addV2Factory.selector) return 2;
        if (s == this.addCLFactory.selector) return 3;
        if (s == this.setMaxHops.selector) return 1;
        return 0;
    }

    function _checkSetting(bytes4 s, bytes calldata args) internal view override {
        if (s == this.addHook.selector) {
            _checkHook(abi.decode(args, (address)));
        } else if (s == this.addV2Factory.selector) {
            (address f, uint16 fee) = abi.decode(args, (address, uint16));
            _checkFactory(f, fee);
        } else if (s == this.addCLFactory.selector) {
            (address f, uint8 lookup, address w) = abi.decode(args, (address, uint8, address));
            _checkCL(f, lookup, w);
        } else {
            uint8 h = abi.decode(args, (uint8));
            if (h == 0 || h > MAX_HOPS) revert BadSetting();
        }
    }

    function _applySetting(bytes4 s, bytes calldata args) internal override {
        _checkSetting(s, args);
        if (s == this.addHook.selector) {
            _addHook(abi.decode(args, (address)));
        } else if (s == this.addV2Factory.selector) {
            (address f, uint16 fee) = abi.decode(args, (address, uint16));
            _addFactory(f, fee);
        } else if (s == this.addCLFactory.selector) {
            (address f, uint8 lookup, address w) = abi.decode(args, (address, uint8, address));
            _addCL(f, lookup, w);
        } else {
            uint8 h = abi.decode(args, (uint8));
            maxHops = h;
            emit MaxHopsSet(h);
        }
    }

    function _checkHook(address h) private view {
        if (h.code.length == 0) revert BadSetting();
    }

    function _checkFactory(address f, uint16 fee) private view {
        if (f.code.length == 0 || fee == 0 || fee > MAX_V2_FEE_BPS) revert BadSetting();
    }

    function _checkCL(address f, uint8 lookup, address w) private view {
        if (f.code.length == 0 || (lookup != CL_BY_SPACING && lookup != CL_BY_FEE)) revert BadSetting();
        if (w != address(0) && w.code.length == 0) revert BadSetting();
    }

    function _addCL(address f, uint8 lookup, address w) private {
        if (!_seenCL[f]) {
            _seenCL[f] = true;
            clFactoriesAdded.push(f);
        }
        clLookup[f] = lookup;
        clWrappedNative[f] = w;
        emit CLFactoryApproved(f, lookup, w);
    }

    function _addHook(address h) private {
        if (!_seenHook[h]) {
            _seenHook[h] = true;
            hooksAdded.push(h);
        }
        hookApproved[h] = true;
        emit HookApproved(h);
    }

    function _addFactory(address f, uint16 fee) private {
        if (!_seenFactory[f]) {
            _seenFactory[f] = true;
            v2FactoriesAdded.push(f);
        }
        v2FeeBps[f] = fee;
        emit V2FactoryApproved(f, fee);
    }
}
