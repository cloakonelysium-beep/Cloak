// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakSwapV4, ITradeFee} from "./CloakSwapV4.sol";
import {PoolKey} from "gloam/GloamVaultSwapV4.sol";
import {IGloamVault} from "gloam/GloamVaultSwap.sol";
import {CloakRoutePools} from "./CloakRoutePools.sol";

interface ILaunchTokens5 {
    function isLaunchToken(address token) external view returns (bool);
}

interface IEcosystemTokens5 {
    function isEcosystemToken(address token) external view returns (bool);
}

interface IDepositLimits5 {
    function depositLimit(address asset) external view returns (uint128 perDeposit, uint128 total);
    function deposited(address asset) external view returns (uint256);
}

interface IRouterSettings5 {
    function hookApproved(address hook) external view returns (bool);
    function v2FeeBps(address factory) external view returns (uint16);
    function maxHops() external view returns (uint8);
}

/**
 * @title CloakRouter
 * @notice One router for every pool and all of Cloak's vaults (docs/specs/VAULTS-AND-ROUTER.md section 3). The escrows,
 *         notes, refunds, exits and the trade fee are CloakRouterV4's, unchanged. Two things are new.
 *
 * Which vault an asset lives in, read from the vaults, in this order (native HYPE is always Gloam's):
 *  1. Cloak's launch vaults (the first one, then CloakLaunchVault, which admits premium launches too);
 *  2. Cloak's ecosystem vaults (the first one, then CloakEcosystemVault);
 *  3. Gloam's vault, if it lists the asset (a deposit limit above zero);
 *  4. otherwise the swap is refused up front (NotListed).
 * Every vault is fixed at deploy, and none of them ever unlists a token, so nobody can point a swap at another vault.
 *
 * Kinds of pool. route = one byte for the kind, then its data:
 *  - V4 (0): abi.encode(PoolKey[]). A pool's hook is none, Cloak's launch hook, or on the approved hooks list.
 *  - V2 (1): abi.encode(address[] pairs). Each pair must be the one an approved V2 factory reports for its tokens.
 *  - CL (2): abi.encode(address[] pools), Uniswap v3-style concentrated liquidity (Ramses on Elysium). Each pool must be
 *    the one an approved CL factory's own lookup returns for its tokens; fees are read from the pool, never stored.
 * One route uses one kind. A trade between tokens on different kinds goes through HYPE as two swaps (the app does it).
 * The V2 and CL swaps live in CloakRoutePools, a linked library that runs in this contract's context (size limit).
 *
 * Settings (D-16) live in CloakRouterSettings: adding a hook or a V2 factory, or raising the hop limit, waits 3 days in
 * public and is fork-tested against the real pools before it is queued; removing one or lowering the limit is
 * instant. Whatever the pool, a trader is protected as in V4: the new note is exactly what was signed for, the input
 * never passes what the note brought in, the router sends no calldata it is handed, so a bad pool or hook can at most
 * make a swap revert or keep the small price buffer the trader allowed.
 */
contract CloakRouter is CloakSwapV4 {
    uint8 public constant KIND_V4 = 0;
    uint8 public constant KIND_V2 = 1;
    uint8 public constant KIND_CL = 2;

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
    /// @notice The same kind of settings for swaps out of Gloam's vault (a second CloakTradeFee), or address(0) for none.
    ITradeFee public immutable buyFees;

    /// @notice The approved hooks, V2 factories and hop limit (CloakRouterSettings, timelocked).
    IRouterSettings5 public immutable settings;

    /// @notice Tokens recorded for good as living in Gloam's vault (syncGloamToken).
    mapping(address => bool) public isGloamToken;

    event GloamTokenRecorded(address indexed asset);

    error NotListed(address asset);
    error PairNotApproved(address pair);

    constructor(Vaults memory v, address poolManager_, address weth_, address cloakHook_, address tradeFees_, address buyFees_, address settings_)
        CloakSwapV4(v.launchVault, poolManager_, weth_, cloakHook_)
    {
        if (v.gloamVault == address(0) || v.gloamVault == v.launchVault || settings_ == address(0)) revert ZeroAddress();
        gloamVault = IGloamVault(v.gloamVault);
        launchVault2 = v.launchVault2;
        ecosystemVault = v.ecosystemVault;
        ecosystemVault2 = v.ecosystemVault2;
        tradeFees = ITradeFee(tradeFees_);
        buyFees = ITradeFee(buyFees_);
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
        if (isGloamToken[asset] || _inGloam(asset)) return gloamVault;
        revert NotListed(asset);
    }

    /// @dev Audit fix review M-07: someone who has a pending swap's proof can send its spend to the escrow first. If that
    ///      note was Gloam's last of a token whose limit Gloam has zeroed, the asset lookup no longer finds Gloam's vault
    ///      and the swap could only wait for its deadline. A note already spent in Gloam's vault came from there, so it
    ///      is resolved by its nullifier when the lookup fails. Every other case is the plain lookup, unchanged.
    function _vaultOfSpend(Spend calldata s) internal view override returns (IGloamVault) {
        try this.vaultFor(s.asset) returns (IGloamVault v) {
            return v;
        } catch {
            if (s.asset != NATIVE && gloamVault.isSpent(s.nullifier)) return gloamVault;
            revert NotListed(s.asset);
        }
    }

    /// @dev Gloam lists `asset` now (a limit above zero) or still holds notes of it (audit M-07: Gloam can zero a
    ///      limit while notes remain, and those notes must still find their vault).
    function _inGloam(address asset) private view returns (bool) {
        (, uint128 total) = IDepositLimits5(address(gloamVault)).depositLimit(asset);
        return total != 0 || IDepositLimits5(address(gloamVault)).deposited(asset) != 0;
    }

    /// @notice Record for good that `asset` lives in Gloam's vault, so it keeps finding its home even after Gloam zeroes
    ///         its limit and its last note leaves (audit M-07). Anyone may call it while Gloam lists or holds it.
    function syncGloamToken(address asset) external {
        if (asset == NATIVE || !_inGloam(asset)) revert NotListed(asset);
        if (!isGloamToken[asset]) {
            isGloamToken[asset] = true;
            emit GloamTokenRecorded(asset);
        }
    }

    /// @dev The fee on the output, with the input's vault as resolved when its note was spent, so a last note that
    ///      empties Gloam's balance of the token can't make the lookup fail mid-swap (audit M-07).
    ///      - out of Cloak's vaults into Gloam's: `tradeFees`;
    ///      - a token out of Gloam's vault into HYPE: `buyFees`.
    function _tradeFeeFrom(IGloamVault vIn, address, address assetOut, uint256 amountOut)
        internal
        view
        override
        returns (uint256, address)
    {
        bool fromGloam = vIn == gloamVault;
        ITradeFee f = fromGloam ? buyFees : tradeFees;
        if (address(f) == address(0)) return (0, address(0));
        if (fromGloam ? assetOut != NATIVE : vaultFor(assetOut) != gloamVault) return (0, address(0));
        (uint16 bps, address treasury) = f.current();
        if (bps == 0) return (0, address(0));
        return (f.feeOn(amountOut), treasury);
    }

    /// @dev The fee on the input: anything out of Gloam's vault that doesn't become HYPE (that one pays from the HYPE it
    ///      brings, above), at `buyFees`' rate of all that came in.
    function _inputFeeFrom(IGloamVault vIn, address, address assetOut, uint256 available)
        internal
        view
        override
        returns (uint256, address)
    {
        if (vIn != gloamVault || assetOut == NATIVE || address(buyFees) == address(0)) return (0, address(0));
        (uint16 bps, address treasury) = buyFees.current();
        return (available * bps / 10_000, treasury);
    }

    /// @notice Cloak's fee on top of a swap's exact output, and where it goes: on a sale from Cloak's vaults into Gloam's
    ///         (`tradeFees`), and on a token of Gloam's vault swapped into HYPE (`buyFees`); nothing otherwise.
    function tradeFee(address assetIn, address assetOut, uint256 amountOut) public view override returns (uint256 fee, address to) {
        return _tradeFeeFrom(vaultFor(assetIn), assetIn, assetOut, amountOut);
    }

    /// @notice Cloak's fee out of the `available` input of a swap from Gloam's vault, taken before it runs, and where it
    ///         goes; nothing otherwise. A swap pays this one or `tradeFee`, never both.
    function inputFee(address assetIn, address assetOut, uint256 available) external view returns (uint256 fee, address to) {
        return _inputFeeFrom(vaultFor(assetIn), assetIn, assetOut, available);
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
    function pairFee(address pair) external view returns (uint16 feeBps, address token0, address token1) {
        return CloakRoutePools.pairFee(address(settings), pair);
    }

    /// @notice A CL pool a route may use: an approved CL factory's own lookup returns it. Returns its tokens.
    function clPool(address pool) external view returns (address token0, address token1) {
        return CloakRoutePools.clPool(address(settings), pool);
    }

    /// @notice HYPE comes in as CloakSwapV4 takes it, and also, during a CL route's final unwrap only, from the
    ///         wrapped HYPE that route's pools use (Ramses pairs with Elysium's WHYPE, not the router's own).
    receive() external payable override {
        if (_opening()) return;
        if (!_inSwap()) revert NativeRefused();
        if (msg.sender == weth || msg.sender == address(poolManager)) return;
        // read inline, not through the library: WHYPE may pay with a 2,300-gas stipend (the slot is warm by then)
        bytes32 slot = NATIVE_FROM_SLOT;
        address from;
        assembly {
            from := sload(slot)
        }
        if (msg.sender != from) revert NativeRefused();
    }

    /// @dev CloakRoutePools.NATIVE_FROM_SLOT: the wrapped HYPE a CL route's final unwrap pays the router from
    bytes32 private constant NATIVE_FROM_SLOT = keccak256("cloak.routepools.nativefrom");

    /// @notice A CL pool's swap callback. Only the one pool this router is waiting on, during its own swap, gets paid
    ///         (CloakRoutePools.clCallback); any other caller is refused.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        CloakRoutePools.clCallback(amount0Delta, amount1Delta, data);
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
        if (kind == KIND_V2) {
            return CloakRoutePools.swapV2(CloakRoutePools.Ctx(address(settings), weth, _maxHops()), assetIn, assetOut, amountOut, maxIn, abi.decode(data, (address[])));
        }
        if (kind == KIND_CL) {
            return CloakRoutePools.swapCL(CloakRoutePools.Ctx(address(settings), weth, _maxHops()), assetIn, assetOut, amountOut, maxIn, abi.decode(data, (address[])));
        }
        revert BadRoute();
    }

    /// @dev The settings' hop limit, never above MAX_HOPS whatever the settings say.
    function _maxHops() private view returns (uint256 h) {
        h = settings.maxHops();
        if (h > MAX_HOPS) h = MAX_HOPS;
    }
}
