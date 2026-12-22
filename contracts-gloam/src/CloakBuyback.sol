// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolKey, SwapParams, IPoolManagerSwap} from "gloam/GloamVaultSwapV4.sol";

interface IERC20Buyback {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

interface IPoolManagerRead {
    function extsload(bytes32 slot) external view returns (bytes32);
}

interface IWHYPEBuyback {
    function withdraw(uint256) external;
}

/// @notice CloakRamsesSeeder's record of the launches it opened on Ramses (a zero pool: not one of them).
interface IRamsesLaunches {
    struct Launch {
        address pool;
        uint256 tokenId;
        address feeTo;
        uint64 listedAt;
    }

    function launchOf(address token) external view returns (Launch memory);
}

interface ICloakBurner {
    function burn() external returns (uint256, uint256);
}

/**
 * @title CloakBuyback
 * @notice Where all of Cloak's revenue goes first. No owner, and the splits are fixed in the code:
 *
 *            all revenue (HYPE, other tokens, $CLOAK)
 *                          │
 *                    CloakBuyback
 *            ┌─────────────┴─────────────┐
 *          40%                          60%
 *        treasury                 buys $CLOAK in its pool
 *                          ┌─────────────┴─────────────┐
 *                        75%                          25%
 *                    CloakBurner                    treasury
 *
 *  - HYPE: `split()` sends 40% of what arrived to the treasury and keeps 60% as the buy budget.
 *  - Other tokens (USDC, launch tokens' fee share): `sweep(token)` sends 40% to the treasury and keeps 60% to sell.
 *    The keeper sells it for HYPE in a HYPE / token pool (`sellToken`), and the HYPE joins the buy budget. The keeper
 *    can pick the pool and the price floor, but the HYPE can only come back here.
 *  - A token whose launch opened on Ramses (`ramsesSeeder` says so) goes to the treasury whole: this contract sells in
 *    Uniswap v4 pools only, so a kept 60% would have nowhere to go.
 *  - $CLOAK that arrives as revenue (the $CLOAK side of its own pool's fees) all goes to the burner (`split()`).
 *  - `buy()`: the keeper calls it (anyone may, once no buy has happened for 2 days). It spends part of the budget on $CLOAK in $CLOAK's pool, then sends 75% of what it
 *    bought to the burner (and burns it there) and 25% to the treasury.
 *
 * Buys are small and checked:
 *  - each is at most `maxPerBuy`, at most `maxImpactBps` of the HYPE in the pool's current range, and together at
 *    most `maxPerDay` per UTC day, with at least `minGap` between two buys;
 *  - the pool's price must be within `maxDeviationBps` of its recent median (samples anyone records with
 *    `observe()`, at most one per `obsGap`, of which at least `minObs` in the last `window`);
 *  - the buy must get at least the median's price less `maxSlippageBps` (the pool's fee and the buy's own impact).
 * The keeper buys at a random time each day, so nobody can trade ahead of a schedule, or pick the moment to trade
 * around a buy they trigger themselves.
 *
 * What nobody can do, the treasury and the keeper included: take the budget, the tokens waiting to be sold, or the
 * $CLOAK it buys anywhere but the splits above, or change the splits or the limits. Changing any of that means
 * deploying a new CloakBuyback and pointing Cloak's fee recipients at it, which goes through Cloak's 3-day timelock.
 * The treasury can name the keeper (or none).
 */
contract CloakBuyback {
    // ───────────────────────────── config ─────────────────────────────

    struct Config {
        address cloak; // the token bought
        address treasury; // Cloak's treasury (also the ecosystem reserve)
        address burner; // CloakBurner
        address poolManager; // Uniswap v4
        address whype; // wrapped HYPE (unwrapped on arrival), or zero
        address keeper; // first keeper, or zero
        uint24 poolFee; // $CLOAK's pool: native HYPE / $CLOAK
        int24 poolTickSpacing;
        address poolHooks;
        address sellHookA; // hooks allowed on pools the keeper sells other tokens through (no hook is always allowed)
        address sellHookB;
        address sellHookC; // the Ramses factory's backup hook, or zero
        address ramsesSeeder; // CloakRamsesSeeder, or zero where there are no Ramses launches
        uint256 maxPerBuy; // HYPE
        uint256 maxPerDay; // HYPE
        uint32 minGap; // seconds between buys
        uint16 maxImpactBps; // of the pool's in-range HYPE, per buy
        uint16 maxDeviationBps; // spot vs median
        uint16 maxSlippageBps; // fill vs median
        uint32 obsGap; // seconds between samples
        uint32 window; // seconds the median looks back
        uint8 minObs; // samples needed in the window
    }

    uint256 public constant TREASURY_BPS = 4000; // of revenue
    uint256 public constant BURN_BPS = 7500; // of what's bought
    uint256 public constant OBS_SLOTS = 16;
    /// @notice Buys are the keeper's (at its random time). If none has happened for this long, anyone may buy, so
    ///         the engine never stops because the keeper did.
    uint256 public constant OPEN_AFTER = 2 days;
    uint256 internal constant POOLS_SLOT = 6;
    uint256 internal constant LIQUIDITY_OFFSET = 3;
    uint160 internal constant MIN_SQRT_PRICE = 4295128739;
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;

    address public immutable cloak;
    address public immutable treasury;
    address public immutable burner;
    IPoolManagerSwap public immutable poolManager;
    address public immutable whype;
    uint24 public immutable poolFee;
    int24 public immutable poolTickSpacing;
    address public immutable poolHooks;
    address public immutable sellHookA;
    address public immutable sellHookB;
    address public immutable sellHookC;
    address public immutable ramsesSeeder;
    uint256 public immutable maxPerBuy;
    uint256 public immutable maxPerDay;
    uint32 public immutable minGap;
    uint16 public immutable maxImpactBps;
    uint16 public immutable maxDeviationBps;
    uint16 public immutable maxSlippageBps;
    uint32 public immutable obsGap;
    uint32 public immutable window;
    uint8 public immutable minObs;

    // ───────────────────────────── state ─────────────────────────────

    struct Obs {
        uint64 at;
        uint160 sqrtPriceX96;
    }

    address public keeper;
    /// @notice HYPE kept to buy $CLOAK with.
    uint256 public budget;
    /// @notice Per token: the 60% waiting to be sold for HYPE.
    mapping(address => uint256) public toSell;
    /// @notice HYPE spent on buys per UTC day (block.timestamp / 1 days).
    mapping(uint256 => uint256) public spentOn;
    uint256 public lastBuyAt;
    /// @notice The last buy, or the deploy: anyone may buy once this is `OPEN_AFTER` old.
    uint256 public keeperClockAt;

    Obs[16] internal _obs;
    uint256 public obsCount; // samples ever recorded; the newest is _obs[(obsCount - 1) % 16]

    // running totals, for the token page
    uint256 public hypeIn; // HYPE revenue split (including what token sales brought back: not counted twice)
    uint256 public hypeToTreasury;
    uint256 public hypeSpent;
    uint256 public cloakBought;
    uint256 public cloakToBurner; // bought and burned, plus $CLOAK revenue
    uint256 public cloakToTreasury;

    uint256 private _entered;
    uint256 private _inSwap; // 1: a buy, 2: a sale

    // ───────────────────────────── events ─────────────────────────────

    event Split(uint256 hype, uint256 toTreasury, uint256 toBudget);
    event Swept(address indexed token, uint256 amount, uint256 toTreasury, uint256 toSell);
    event Sold(address indexed token, uint256 amountIn, uint256 hypeOut);
    event Bought(address indexed caller, uint256 hypeIn, uint256 cloakOut, uint256 toBurner, uint256 toTreasury);
    event CloakRevenueBurned(uint256 amount);
    event Observed(uint256 at, uint160 sqrtPriceX96);
    event KeeperSet(address keeper);

    error Reentrancy();
    error BadConfig();
    error NotKeeper();
    error NotTreasury();
    error NotPoolManager();
    error Nothing();
    error TooSoon();
    error FewSamples(uint256 have, uint256 want);
    error PriceOff(uint160 spot, uint160 median);
    error ShortOutput(uint256 got, uint256 want);
    error BadPool();
    error SendFailed();

    modifier nonReentrant() {
        if (_entered == 1) revert Reentrancy();
        _entered = 1;
        _;
        _entered = 0;
    }

    constructor(Config memory c) {
        if (
            c.cloak == address(0) || c.treasury == address(0) || c.burner == address(0) || c.poolManager == address(0)
                || c.maxPerBuy == 0 || c.maxPerDay < c.maxPerBuy || c.maxImpactBps == 0 || c.maxImpactBps > 10_000
                || c.maxDeviationBps == 0 || c.maxDeviationBps > 2_000 || c.maxSlippageBps == 0
                || c.maxSlippageBps > 5_000 || c.obsGap == 0 || c.minObs == 0 || c.minObs > OBS_SLOTS
                || uint256(c.obsGap) * c.minObs > c.window || c.window > uint256(c.obsGap) * OBS_SLOTS
                || (c.ramsesSeeder != address(0) && c.ramsesSeeder.code.length == 0)
        ) revert BadConfig();
        cloak = c.cloak;
        treasury = c.treasury;
        burner = c.burner;
        poolManager = IPoolManagerSwap(c.poolManager);
        whype = c.whype;
        keeper = c.keeper;
        poolFee = c.poolFee;
        poolTickSpacing = c.poolTickSpacing;
        poolHooks = c.poolHooks;
        sellHookA = c.sellHookA;
        sellHookB = c.sellHookB;
        sellHookC = c.sellHookC;
        ramsesSeeder = c.ramsesSeeder;
        maxPerBuy = c.maxPerBuy;
        maxPerDay = c.maxPerDay;
        minGap = c.minGap;
        maxImpactBps = c.maxImpactBps;
        maxDeviationBps = c.maxDeviationBps;
        maxSlippageBps = c.maxSlippageBps;
        obsGap = c.obsGap;
        window = c.window;
        minObs = c.minObs;
        keeperClockAt = block.timestamp;
        emit KeeperSet(c.keeper);
    }

    receive() external payable {}

    // ───────────────────────────── revenue in ─────────────────────────────

    /// @notice Split the HYPE that has arrived (40% to the treasury, 60% to the budget), and send any $CLOAK that
    ///         arrived as revenue to the burner. Anyone may call it.
    function split() external nonReentrant returns (uint256 fresh) {
        fresh = address(this).balance - budget;
        if (fresh > 0) {
            uint256 t = (fresh * TREASURY_BPS) / 10_000;
            budget += fresh - t;
            hypeIn += fresh;
            hypeToTreasury += t;
            _sendHype(treasury, t);
            emit Split(fresh, t, fresh - t);
        }
        uint256 c = IERC20Buyback(cloak).balanceOf(address(this));
        if (c > 0) {
            cloakToBurner += c;
            _transfer(cloak, burner, c);
            _burnNow();
            emit CloakRevenueBurned(c);
        }
        if (fresh == 0 && c == 0) revert Nothing();
    }

    /// @notice Split a token that has arrived: 40% to the treasury, 60% kept to sell for HYPE. All of a token whose
    ///         launch opened on Ramses goes to the treasury. Wrapped HYPE is unwrapped instead, to be split as HYPE.
    ///         Anyone may call it.
    function sweep(address token) external nonReentrant returns (uint256 fresh) {
        if (token == cloak || token == address(0)) revert BadPool();
        fresh = IERC20Buyback(token).balanceOf(address(this)) - toSell[token];
        if (fresh == 0) revert Nothing();
        if (token == whype) {
            IWHYPEBuyback(whype).withdraw(fresh); // lands as HYPE; split() counts it
            emit Swept(token, fresh, 0, 0);
            return fresh;
        }
        uint256 t = onRamses(token) ? fresh : (fresh * TREASURY_BPS) / 10_000;
        toSell[token] += fresh - t;
        _transfer(token, treasury, t);
        emit Swept(token, fresh, t, fresh - t);
    }

    /// @notice Whether `token` is a Cloak launch that opened on Ramses, so it can't be sold here. A Ramses launch that
    ///         opened on the backup v4 pool isn't: that one sells through `sellHookC`.
    function onRamses(address token) public view returns (bool) {
        return ramsesSeeder != address(0) && IRamsesLaunches(ramsesSeeder).launchOf(token).pool != address(0);
    }

    /// @notice Sell up to `amountIn` of a token's 60% for HYPE in a native HYPE / token pool; the HYPE joins the
    ///         budget. Keeper only. The pool must be the token against native HYPE, with no hook or an allowed one.
    function sellToken(PoolKey calldata key, uint256 amountIn, uint256 minHypeOut)
        external
        nonReentrant
        returns (uint256 hypeOut)
    {
        if (msg.sender != keeper) revert NotKeeper();
        address token = key.currency1;
        if (
            key.currency0 != address(0) || token == cloak || token == address(0)
                || (key.hooks != address(0) && key.hooks != sellHookA && key.hooks != sellHookB && key.hooks != sellHookC)
        ) revert BadPool();
        if (amountIn == 0 || amountIn > toSell[token] || minHypeOut == 0) revert Nothing();

        uint256 before = address(this).balance;
        _inSwap = 2;
        bytes memory ret = poolManager.unlock(abi.encode(key, false, amountIn));
        _inSwap = 0;
        (uint256 paid, uint256 got) = abi.decode(ret, (uint256, uint256));
        hypeOut = address(this).balance - before;
        if (hypeOut != got || hypeOut < minHypeOut) revert ShortOutput(hypeOut, minHypeOut);
        toSell[token] -= paid;
        budget += hypeOut;
        emit Sold(token, paid, hypeOut);
    }

    // ───────────────────────────── buying ─────────────────────────────

    /// @notice $CLOAK's pool.
    function poolKey() public view returns (PoolKey memory) {
        return PoolKey(address(0), cloak, poolFee, poolTickSpacing, poolHooks);
    }

    /// @notice The pool's price now (sqrt of $CLOAK per HYPE, Q64.96) and its in-range liquidity.
    function poolState() public view returns (uint160 sqrtPriceX96, uint128 liquidity) {
        bytes32 id = keccak256(abi.encode(poolKey()));
        uint256 slot = uint256(keccak256(abi.encode(id, POOLS_SLOT)));
        IPoolManagerRead pm = IPoolManagerRead(address(poolManager));
        sqrtPriceX96 = uint160(uint256(pm.extsload(bytes32(slot))));
        liquidity = uint128(uint256(pm.extsload(bytes32(slot + LIQUIDITY_OFFSET))));
    }

    /// @notice Record the pool's price, at most once per `obsGap`. Anyone may call it; the keeper does regularly.
    function observe() public nonReentrant returns (bool recorded) {
        if (obsCount > 0 && block.timestamp < _obs[(obsCount - 1) % OBS_SLOTS].at + obsGap) return false;
        (uint160 sp,) = poolState();
        if (sp == 0) revert BadPool();
        _obs[obsCount % OBS_SLOTS] = Obs(uint64(block.timestamp), sp);
        obsCount++;
        emit Observed(block.timestamp, sp);
        return true;
    }

    /// @notice The median of the samples recorded in the last `window`, and how many there were.
    function median() public view returns (uint160 med, uint256 n) {
        uint256 have = obsCount < OBS_SLOTS ? obsCount : OBS_SLOTS;
        uint160[] memory xs = new uint160[](have);
        for (uint256 i = 0; i < have; i++) {
            Obs memory o = _obs[i];
            if (o.at + window >= block.timestamp) xs[n++] = o.sqrtPriceX96;
        }
        if (n == 0) return (0, 0);
        // insertion sort: at most 16
        for (uint256 i = 1; i < n; i++) {
            uint160 x = xs[i];
            uint256 j = i;
            while (j > 0 && xs[j - 1] > x) {
                xs[j] = xs[j - 1];
                j--;
            }
            xs[j] = x;
        }
        med = n % 2 == 1 ? xs[n / 2] : uint160((uint256(xs[n / 2 - 1]) + xs[n / 2]) / 2);
    }

    /// @notice What the next buy would spend now (0 if it can't run yet), and the least $CLOAK it must get.
    function nextBuy() public view returns (uint256 amount, uint256 minOut) {
        if (block.timestamp < lastBuyAt + minGap) return (0, 0);
        (uint160 med, uint256 n) = median();
        if (n < minObs) return (0, 0);
        (uint160 sp, uint128 liq) = poolState();
        if (sp == 0 || !_near(sp, med)) return (0, 0);
        amount = budget;
        if (amount > maxPerBuy) amount = maxPerBuy;
        uint256 today = spentOn[block.timestamp / 1 days];
        uint256 dayLeft = today >= maxPerDay ? 0 : maxPerDay - today;
        if (amount > dayLeft) amount = dayLeft;
        uint256 depth = (uint256(liq) << 96) / sp; // HYPE in the current range
        uint256 byDepth = (depth * maxImpactBps) / 10_000;
        if (amount > byDepth) amount = byDepth;
        if (amount == 0) return (0, 0);
        minOut = (quote(amount, med) * (10_000 - maxSlippageBps)) / 10_000;
    }

    /// @notice Buy $CLOAK with the next piece of the budget; 75% of it to the burner (burned now), 25% to the
    ///         treasury. The keeper calls it; anyone may once no buy has happened for `OPEN_AFTER`.
    function buy() external nonReentrant returns (uint256 spent, uint256 out) {
        if (msg.sender != keeper && block.timestamp < keeperClockAt + OPEN_AFTER) revert NotKeeper();
        if (block.timestamp < lastBuyAt + minGap) revert TooSoon();
        (uint160 med, uint256 n) = median();
        if (n < minObs) revert FewSamples(n, minObs);
        (uint160 sp,) = poolState();
        if (!_near(sp, med)) revert PriceOff(sp, med);
        (uint256 amount, uint256 minOut) = nextBuy();
        if (amount == 0) revert Nothing();

        _inSwap = 1;
        bytes memory ret = poolManager.unlock(abi.encode(poolKey(), true, amount));
        _inSwap = 0;
        (spent, out) = abi.decode(ret, (uint256, uint256));
        if (out < minOut) revert ShortOutput(out, minOut);

        budget -= spent;
        spentOn[block.timestamp / 1 days] += spent;
        lastBuyAt = block.timestamp;
        keeperClockAt = block.timestamp;
        hypeSpent += spent;
        cloakBought += out;

        uint256 b = (out * BURN_BPS) / 10_000;
        uint256 t = out - b;
        cloakToBurner += b;
        cloakToTreasury += t;
        _transfer(cloak, burner, b);
        _transfer(cloak, treasury, t);
        _burnNow();
        emit Bought(msg.sender, spent, out, b, t);
    }

    /// @notice $CLOAK for `amountIn` HYPE at `sqrtPriceX96` (before fees and impact).
    function quote(uint256 amountIn, uint160 sqrtPriceX96) public pure returns (uint256) {
        return _mulDiv(_mulDiv(amountIn, sqrtPriceX96, 1 << 96), sqrtPriceX96, 1 << 96);
    }

    // ───────────────────────────── keeper ─────────────────────────────

    /// @notice The treasury names who may sell swept tokens (zero: nobody).
    function setKeeper(address k) external {
        if (msg.sender != treasury) revert NotTreasury();
        keeper = k;
        emit KeeperSet(k);
    }

    // ───────────────────────────── swaps ─────────────────────────────

    /// @notice Called back by the PoolManager inside unlock(), only during a buy or a sale. Exact input.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || _inSwap == 0) revert NotPoolManager();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        if (zeroForOne != (_inSwap == 1)) revert NotPoolManager();
        int256 delta = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_PRICE + 1 : MAX_SQRT_PRICE - 1
            }),
            ""
        );
        int128 a0 = int128(delta >> 128);
        int128 a1 = int128(delta);
        int128 inD = zeroForOne ? a0 : a1;
        int128 outD = zeroForOne ? a1 : a0;
        if (inD > 0 || outD < 0) revert BadPool();
        uint256 paid = uint256(uint128(-inD));
        uint256 got = uint256(uint128(outD));
        if (paid > amountIn) revert BadPool();
        address payIn = zeroForOne ? key.currency0 : key.currency1;
        address takeOut = zeroForOne ? key.currency1 : key.currency0;
        if (payIn == address(0)) {
            poolManager.sync(address(0));
            poolManager.settle{value: paid}();
        } else {
            poolManager.sync(payIn);
            _transfer(payIn, address(poolManager), paid);
            poolManager.settle();
        }
        if (got > 0) poolManager.take(takeOut, address(this), got);
        return abi.encode(paid, got);
    }

    // ───────────────────────────── internals ─────────────────────────────

    function _near(uint160 sp, uint160 med) private view returns (bool) {
        // compare prices (squares) through a 1e18 quote, so the band is in price terms
        uint256 a = quote(1e18, sp);
        uint256 m = quote(1e18, med);
        if (m == 0) return false;
        uint256 diff = a > m ? a - m : m - a;
        return diff * 10_000 <= m * maxDeviationBps;
    }

    function _burnNow() private {
        try ICloakBurner(burner).burn() {} catch {}
    }

    function _sendHype(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert SendFailed();
    }

    function _transfer(address token, address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert SendFailed();
    }

    /// @dev Uniswap's FullMath.mulDiv (MIT): floor(a * b / d) with a 512-bit intermediate.
    function _mulDiv(uint256 a, uint256 b, uint256 d) private pure returns (uint256 result) {
        unchecked {
            uint256 prod0;
            uint256 prod1;
            assembly {
                let mm := mulmod(a, b, not(0))
                prod0 := mul(a, b)
                prod1 := sub(sub(mm, prod0), lt(mm, prod0))
            }
            if (prod1 == 0) {
                require(d > 0);
                assembly {
                    result := div(prod0, d)
                }
                return result;
            }
            require(d > prod1);
            uint256 remainder;
            assembly {
                remainder := mulmod(a, b, d)
                prod1 := sub(prod1, gt(remainder, prod0))
                prod0 := sub(prod0, remainder)
            }
            uint256 twos = (0 - d) & d;
            assembly {
                d := div(d, twos)
                prod0 := div(prod0, twos)
                twos := add(div(sub(0, twos), twos), 1)
            }
            prod0 |= prod1 * twos;
            uint256 inv = (3 * d) ^ 2;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            result = prod0 * inv;
        }
    }
}
