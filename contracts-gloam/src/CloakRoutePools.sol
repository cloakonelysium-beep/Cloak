// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IV2PairP {
    function factory() external view returns (address);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

interface IV2FactoryP {
    function getPair(address a, address b) external view returns (address);
}

/// @dev A Uniswap v3-style concentrated-liquidity pool (Ramses's RamsesV3Pool on Elysium, or Uniswap v3's).
interface ICLPoolP {
    function factory() external view returns (address);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
    function tickSpacing() external view returns (int24);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

/// @dev Ramses keys pools by tick spacing (its fees move); Uniswap v3 by fee.
interface ICLFactoryBySpacingP {
    function getPool(address a, address b, int24 tickSpacing) external view returns (address);
}

interface ICLFactoryByFeeP {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IRouterSettingsP {
    function v2FeeBps(address factory) external view returns (uint16);
    function clLookup(address factory) external view returns (uint8);
    function clWrappedNative(address factory) external view returns (address);
}

interface IWETHP {
    function deposit() external payable;
    function withdraw(uint256) external;
}

/**
 * @title CloakRoutePools
 * @notice CloakRouter's V2 and concentrated-liquidity (CL) swaps, exact output, as a linked library: its functions run
 *         in the router's own context (DELEGATECALL), so the router is the one pools see, pay and call back. Split out
 *         to keep the router under the 24 KB contract size limit; nothing in here is reachable except through it.
 *
 * CL routes (Ramses on Elysium, Uniswap v3 on testnet): route data is abi.encode(address[] pools), from the input to
 * the output. Each pool must pass `clPool`: its factory() is an approved CL factory in CloakRouterSettings, and that
 * factory's own lookup for the pool's tokens (by tick spacing for Ramses, by fee for Uniswap v3) returns this exact pool.
 * Fees are never stored: the pool charges what it charges now, and the exact-output amounts come from the pools.
 *
 * Exact output over several pools uses nested callbacks, as Uniswap v3's SwapRouter does: the last pool is swapped
 * first, for exactly the output, to the router; in its callback the router owes its input, so it swaps the pool before
 * for exactly that, delivered straight to the pool waiting to be paid; and so on back to the first pool, which the
 * router pays from what the note brought in, never more than `maxIn`. Every hop must deliver exactly what it was asked.
 *
 * The callback: accepted only from the one pool the router is waiting on, recorded in a storage slot just before it
 * calls that pool's swap and zeroed when the route is done. Anything else calling it (a fake pool, a pool on another
 * route, or anyone outside a swap) is refused, so nothing can make the router pay. The router calls nothing on a pool
 * but swap(), with data it builds itself.
 */
library CloakRoutePools {
    address internal constant NATIVE = address(0);
    uint8 internal constant LOOKUP_BY_SPACING = 1;
    uint8 internal constant LOOKUP_BY_FEE = 2;
    uint160 internal constant MIN_SQRT_PRICE = 4295128739;
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;
    /// @dev the pool whose callback the router is waiting for, and the first pool's payment: the router's storage, set
    ///      during a CL swap and zeroed when it ends (a revert undoes them too). Transient storage would be cheaper, but
    ///      this project builds for Shanghai, as Gloam's vault does.
    bytes32 internal constant EXPECTED_SLOT = keccak256("cloak.routepools.expected");
    uint256 private constant SPENT = 1;
    bytes32 internal constant PAID_SLOT = keccak256("cloak.routepools.paid");
    /// @dev the wrapped HYPE an unwrap at the end of a CL route pays the router from: the router takes HYPE from it then
    ///      only (NATIVE_FROM_SLOT is set just before the unwrap and zeroed after it)
    bytes32 internal constant NATIVE_FROM_SLOT = keccak256("cloak.routepools.nativefrom");

    error BadRoute();
    error OverInput(uint256 need, uint256 have);
    error ShortOutput(uint256 got, uint256 want);
    error PairNotApproved(address pair);
    error PoolNotApproved(address pool);
    error NotExpectedPool();
    error TokenCallFailed();

    /// @dev The router's side of a swap: its settings, its wrapped HYPE and its hop limit.
    struct Ctx {
        address settings;
        address weth;
        uint256 maxHops;
    }

    /// @dev What a CL callback needs: built by the router, carried through the pool unchanged.
    struct CLStep {
        uint256 hop; // index of the pool that is calling back
        uint256 want; // the output that pool was asked for
        uint256 maxIn;
        bool nativeIn;
        address weth;
        address[] pools;
        address[] path; // tokens, pools.length + 1 of them
    }

    // ── V2 ─────────────────────────────────────────────────────────────

    /// @notice A V2 pair a route may use: the pair its approved factory reports for its two tokens. Returns its fee.
    function pairFee(address settings, address pair) public view returns (uint16 feeBps, address token0, address token1) {
        if (pair.code.length == 0) revert PairNotApproved(pair);
        address f = IV2PairP(pair).factory();
        feeBps = IRouterSettingsP(settings).v2FeeBps(f);
        if (feeBps == 0) revert PairNotApproved(pair);
        token0 = IV2PairP(pair).token0();
        token1 = IV2PairP(pair).token1();
        if (IV2FactoryP(f).getPair(token0, token1) != pair) revert PairNotApproved(pair);
    }

    /// @notice Exact output through approved V2 pairs: amounts worked out backwards from the reserves and each factory's
    ///         fee, the pairs paid by transfer, WHYPE standing for HYPE. The output stays in the router.
    function swapV2(Ctx memory c, address assetIn, address assetOut, uint256 amountOut, uint256 maxIn, address[] memory pairs)
        external
        returns (uint256 amountIn)
    {
        uint256 n = pairs.length;
        if (n == 0 || n > c.maxHops) revert BadRoute();
        address weth = c.weth;
        address[] memory path = new address[](n + 1);
        uint16[] memory fees = new uint16[](n);
        path[0] = assetIn == NATIVE ? weth : assetIn;
        for (uint256 i = 0; i < n; i++) {
            (uint16 fee, address t0, address t1) = pairFee(c.settings, pairs[i]);
            fees[i] = fee;
            path[i + 1] = _other(path[i], t0, t1);
        }
        _checkEnds(path, assetOut == NATIVE ? weth : assetOut);

        uint256[] memory amounts = new uint256[](n + 1);
        amounts[n] = amountOut;
        for (uint256 i = n; i > 0; i--) {
            (uint112 r0, uint112 r1,) = IV2PairP(pairs[i - 1]).getReserves();
            (uint256 rIn, uint256 rOut) = IV2PairP(pairs[i - 1]).token0() == path[i - 1] ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
            if (amounts[i] >= rOut) revert ShortOutput(0, amounts[i]);
            amounts[i - 1] = (rIn * amounts[i] * 10_000) / ((rOut - amounts[i]) * (10_000 - fees[i - 1])) + 1;
        }
        amountIn = amounts[0];
        if (amountIn > maxIn) revert OverInput(amountIn, maxIn);

        if (assetIn == NATIVE) IWETHP(weth).deposit{value: amountIn}();
        _transfer(path[0], pairs[0], amountIn);
        for (uint256 i = 0; i < n; i++) {
            address to = i + 1 < n ? pairs[i + 1] : address(this);
            bool zeroIn = IV2PairP(pairs[i]).token0() == path[i];
            IV2PairP(pairs[i]).swap(zeroIn ? 0 : amounts[i + 1], zeroIn ? amounts[i + 1] : 0, to, "");
        }
        if (assetOut == NATIVE) IWETHP(weth).withdraw(amountOut);
    }

    // ── CL ─────────────────────────────────────────────────────────────

    /// @notice A CL pool a route may use: its factory is approved, and the factory's own lookup returns this pool.
    function clPool(address settings, address pool) public view returns (address token0, address token1) {
        if (pool.code.length == 0) revert PoolNotApproved(pool);
        address f = ICLPoolP(pool).factory();
        uint8 lookup = IRouterSettingsP(settings).clLookup(f);
        token0 = ICLPoolP(pool).token0();
        token1 = ICLPoolP(pool).token1();
        address found;
        if (lookup == LOOKUP_BY_SPACING) found = ICLFactoryBySpacingP(f).getPool(token0, token1, ICLPoolP(pool).tickSpacing());
        else if (lookup == LOOKUP_BY_FEE) found = ICLFactoryByFeeP(f).getPool(token0, token1, ICLPoolP(pool).fee());
        if (found != pool || found == address(0)) revert PoolNotApproved(pool);
    }

    /// @notice Exact output through CL pools, nested callbacks from the last pool back. The output stays in the router.
    ///         HYPE in or out is wrapped or unwrapped with the wrapped HYPE the end pool's factory is approved with (its
    ///         pools pair with that one, not necessarily the router's own WHYPE); a factory approved without one carries
    ///         no HYPE routes.
    function swapCL(Ctx memory c, address assetIn, address assetOut, uint256 amountOut, uint256 maxIn, address[] memory pools)
        external
        returns (uint256 amountIn)
    {
        uint256 n = pools.length;
        if (n == 0 || n > c.maxHops || amountOut == 0 || amountOut > uint256(type(int256).max)) revert BadRoute();
        if (_sget(EXPECTED_SLOT) != 0) revert BadRoute(); // never inside another CL swap
        address wIn = assetIn == NATIVE ? _wrappedOf(c.settings, pools[0]) : address(0);
        address wOut = assetOut == NATIVE ? _wrappedOf(c.settings, pools[n - 1]) : address(0);
        address[] memory path = new address[](n + 1);
        path[0] = assetIn == NATIVE ? wIn : assetIn;
        for (uint256 i = 0; i < n; i++) {
            (address t0, address t1) = clPool(c.settings, pools[i]);
            path[i + 1] = _other(path[i], t0, t1);
        }
        _checkEnds(path, assetOut == NATIVE ? wOut : assetOut);

        _hop(CLStep(n - 1, amountOut, maxIn, assetIn == NATIVE, wIn, pools, path), address(this));
        amountIn = _sget(PAID_SLOT);
        _sset(EXPECTED_SLOT, 0);
        _sset(PAID_SLOT, 0);
        if (amountIn == 0 || amountIn > maxIn) revert OverInput(amountIn, maxIn);
        if (assetOut == NATIVE) {
            _sset(NATIVE_FROM_SLOT, uint256(uint160(wOut)));
            IWETHP(wOut).withdraw(amountOut);
            _sset(NATIVE_FROM_SLOT, 0);
        }
    }

    /// @dev The wrapped HYPE `pool`'s factory is approved with; a route through a factory without one can't carry HYPE.
    function _wrappedOf(address settings, address pool) private view returns (address w) {
        if (pool.code.length == 0) revert PoolNotApproved(pool);
        w = IRouterSettingsP(settings).clWrappedNative(ICLPoolP(pool).factory());
        if (w == address(0)) revert BadRoute();
    }

    /// @notice The CL pool's callback, forwarded by the router: pay what the pool is owed, by swapping the pool before
    ///         it in the route, or from the router's input at the first pool.
    function clCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        if (uint256(keccak256(abi.encode(msg.sender, data))) != _sget(EXPECTED_SLOT)) revert NotExpectedPool();
        _sset(EXPECTED_SLOT, SPENT); // once per swap, and only with the route the router itself built
        CLStep memory s = abi.decode(data, (CLStep));
        if (s.pools[s.hop] != msg.sender) revert NotExpectedPool();
        // the pool sent its output first: exactly what it was asked for, and it is owed a positive input
        (uint256 owe, uint256 sent) = amount0Delta > 0 ? (uint256(amount0Delta), uint256(-amount1Delta)) : (uint256(amount1Delta), uint256(-amount0Delta));
        if (amount0Delta > 0 == amount1Delta > 0 || owe == 0) revert BadRoute();
        if (sent != s.want) revert ShortOutput(sent, s.want);
        if (s.hop == 0) {
            if (owe > s.maxIn) revert OverInput(owe, s.maxIn);
            _sset(PAID_SLOT, owe);
            if (s.nativeIn) IWETHP(s.weth).deposit{value: owe}();
            _transfer(s.path[0], msg.sender, owe);
        } else {
            address waiting = msg.sender;
            s.hop -= 1;
            s.want = owe;
            _hop(s, waiting);
        }
    }

    /// @dev Swap pool s.hop for exactly s.want of its output token, sent to `to`.
    function _hop(CLStep memory s, address to) private {
        address pool = s.pools[s.hop];
        bool zeroForOne = s.path[s.hop] < s.path[s.hop + 1];
        bytes memory data = abi.encode(s);
        _sset(EXPECTED_SLOT, uint256(keccak256(abi.encode(pool, data))));
        (int256 a0, int256 a1) =
            ICLPoolP(pool).swap(to, zeroForOne, -int256(s.want), zeroForOne ? MIN_SQRT_PRICE + 1 : MAX_SQRT_PRICE - 1, data);
        // the pool reports the same: exactly s.want out (a price limit or thin liquidity would deliver less)
        uint256 out = uint256(-(zeroForOne ? a1 : a0));
        if (out != s.want) revert ShortOutput(out, s.want);
    }

    // ── shared ─────────────────────────────────────────────────────────

    function _other(address tokenIn, address t0, address t1) private pure returns (address) {
        if (tokenIn == t0) return t1;
        if (tokenIn == t1) return t0;
        revert BadRoute();
    }

    /// @dev The route ends at the asked-for token and never visits a token twice.
    function _checkEnds(address[] memory path, address last) private pure {
        if (path[path.length - 1] != last) revert BadRoute();
        for (uint256 i = 0; i < path.length; i++) {
            for (uint256 j = i + 1; j < path.length; j++) {
                if (path[i] == path[j]) revert BadRoute();
            }
        }
    }

    function _transfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TokenCallFailed();
    }

    function _sset(bytes32 slot, uint256 v) private {
        assembly {
            sstore(slot, v)
        }
    }

    function _sget(bytes32 slot) private view returns (uint256 v) {
        assembly {
            v := sload(slot)
        }
    }
}
