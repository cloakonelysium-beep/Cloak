// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMarketSeeder} from "./CloakAuction.sol";
import {mulDiv} from "./CloakV2Market.sol";

interface IERC20R {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function approve(address spender, uint256 value) external returns (bool);
    function balanceOf(address a) external view returns (uint256);
}

interface IWHYPE is IERC20R {
    function deposit() external payable;
    function withdraw(uint256) external;
}

/// Ramses V3 (a Uniswap v3 fork whose pools are keyed by tick spacing), as far as the seeder needs it.
interface IRamsesV3Factory {
    function getPool(address a, address b, int24 tickSpacing) external view returns (address);
    function createPool(address a, address b, int24 tickSpacing, uint160 sqrtPriceX96) external returns (address);
}

interface IRamsesV3Pool {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

interface IRamsesPositionManager {
    struct MintParams {
        address token0;
        address token1;
        int24 tickSpacing;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function mint(MintParams calldata p) external payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
    function collect(CollectParams calldata p) external payable returns (uint256 amount0, uint256 amount1);
    function getReward(uint256 tokenId, address[] calldata tokens) external;
}

/// The launch factory, as the seeder reads it.
interface ICloakLaunchFactoryR {
    function isAuction(address a) external view returns (bool);
    function config() external view returns (address);
}

interface ICloakTreasuryR {
    function feeRecipient() external view returns (address);
}

interface ICloakAuctionParamsR {
    function params()
        external
        view
        returns (
            address creator,
            uint256 saleSupply,
            uint256 lpReserve,
            uint256 minPrice,
            uint256 tickSize,
            uint16 numTicks,
            uint64 commitEnd,
            uint64 revealEnd,
            uint16 lpBps,
            uint16 noRevealPenaltyBps,
            uint64 lpLockUntil,
            uint64 tlockRound
        );
}

/// @title CloakRamsesSeeder: opens a settled Cloak launch's market as a Ramses V3 pool, and keeps its liquidity forever.
/// @notice A launch factory's seeder (docs/specs/RAMSES-LAUNCHES.md). At settlement the auction hands it the LP budget
///         (HYPE and tokens) and the clearing price. The seeder:
///
///         1. wraps the HYPE into WHYPE (Ramses pools pair with WHYPE, not native HYPE);
///         2. finds the token's WHYPE pool at `TICK_SPACING` (2%), or creates it at the clearing price;
///         3. moves a pool someone made first to the clearing price, by swapping into it. Every trade on the way happens
///            at a price better than the clearing price for the launch (it buys tokens below it, or sells them above
///            it), so a pool made early at a bad price costs its maker, never the launch. The move must reach the clearing
///            price, and every trade in it must be at least as good as the clearing price after the swap fee; otherwise
///            that tier's attempt fails and the next tier is tried (audit H-05, H-06);
///         4. adds what it holds as one full-range position, which it keeps for good (the position NFT never leaves);
///         5. records the launch (`Listed`).
///
///         **It never reverts on a pool problem.** `settle()` calls the seeder with no fallback, so a seeder that
///         refuses would leave the auction stuck with everyone's deposits. Steps 1 to 4 run in a self-call; if anything
///         there fails, the whole attempt rolls back.
///
///         **Then it tries the next tier** (security review R-2): 2%, then 1%, each its own pool, each attempt with
///         `ATTEMPT_GAS`. Two tiers, not four (audit fix review H-09): four griefed tiers burned 28M of a transaction's
///         32M gas and left too little for the auction's Cloak v4 backup pool, so `settle` always reverted. Pools are open to anyone, so someone could make the 2% pool first and fill it
///         with so many tiny positions that moving it to the clearing price runs out of gas; the launch then opens in
///         the next tier instead. Only if every tier fails does the seeder hand everything back to the auction, which
///         reports no market (`SeedFailed` for each tier), and the auction fails the launch and refunds every bid (audit
///         H-04: this comment used to say "nothing is lost" while the auction handed the pool's HYPE to the creator).
///
///         **Fees.** Anyone can call `collectFees(token)`: the position's swap fees go 20% (`PROTOCOL_SHARE_BPS`) to
///         Cloak's treasury and 80% to the launch's creator (0x…dEaD for a launch that burned its LP), as with Cloak's
///         Uniswap v4 hook. HYPE is paid as native HYPE; a creator address that refuses it has it held for
///         `claimHeldFees`. If Ramses' admin ever puts a gauge on the pool, its swap fees go to voters and the position
///         earns rewards instead: `collectRewards(token, rewardTokens)` claims those and splits them the same way.
///
///         What Ramses pools don't have, compared with Cloak's v4 pools: no anti-snipe fee (no hooks), no private-only
///         pool, and Ramses' admin can change the pool's fee or put a gauge on it. The launch page says so.
/// @dev Holds nothing between calls except the position NFTs and held HYPE fees. No owner. The factory is set once by
///      the deployer, as with CloakV4Hook.
contract CloakRamsesSeeder is IMarketSeeder {
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// @notice A Ramses launch's pool tier: tick spacing 200, the 2% tier (Bob, Dec 5). Ramses' admin sets the fee.
    int24 public constant TICK_SPACING = 200;
    /// @dev TickMath's MAX_TICK; a full-range position uses the furthest multiple of the tier's spacing inside it
    int24 internal constant TICK_LIMIT = 887272;
    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;
    /// @notice Cloak's share of every launch pool's fees and rewards, in basis points. Fixed, as in CloakV4Hook.
    uint256 public constant PROTOCOL_SHARE_BPS = 2_000;
    /// @notice Gas for each tier's attempt: a fresh pool takes about 5.6M (creating the pool is most of it). Both
    ///         attempts, the auction's backup (5M) and the rest of settle stay well inside a transaction's 32M gas. `seed` needs all of it left before it starts, so a caller
    ///         can't force a fallback or the no-market outcome by sending too little gas.
    uint256 public constant ATTEMPT_GAS = 7_000_000;

    /// @notice The tiers a launch tries, in order: 2%, then 1% (tick spacings 200, 100). If both are blocked, the
    ///         auction's backup opens a Cloak v4 pool instead (audit H-04, H-09).
    function tiers() public pure returns (int24[2] memory) {
        return [int24(200), int24(100)];
    }

    IRamsesV3Factory public immutable ramsesFactory;
    IRamsesPositionManager public immutable positions;
    IWHYPE public immutable whype;
    address public immutable deployer;

    ICloakLaunchFactoryR public factory;

    struct Launch {
        address pool;
        uint256 tokenId;
        address feeTo;
        uint64 listedAt;
    }

    mapping(address => Launch) internal _launches; // token → its launch
    /// @notice HYPE fees whose recipient wouldn't take them: it claims them to another address with claimHeldFees.
    mapping(address => uint256) public heldFees;

    uint256 private _heldTotal; // HYPE held for recipients that refused it, never part of a refund
    uint256 private _lock = 1;
    address private _swapPool; // the pool a swap is running in, for its callback

    event Listed(address indexed token, address indexed pool, uint256 tokenId, address feeTo, uint160 sqrtPriceX96, uint128 liquidity, uint256 hype, uint256 tokens);
    event Moved(address indexed token, address indexed pool, uint160 fromSqrtPriceX96, uint160 toSqrtPriceX96);
    event SeedFailed(address indexed token, bytes reason);
    event FeesCollected(address indexed token, address indexed to, uint256 hype, uint256 tokens);
    event ProtocolFeesCollected(address indexed token, address indexed treasury, uint256 hype, uint256 tokens);
    event RewardsCollected(address indexed token, address indexed rewardToken, address to, uint256 amount, address treasury, uint256 protocolAmount);
    event FeesHeld(address indexed to, uint256 hype);
    event HeldFeesClaimed(address indexed by, address indexed to, uint256 hype);

    modifier nonReentrant() {
        require(_lock == 1, "reentrant");
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @param admin_ who may name the launch factory, once
    constructor(IRamsesV3Factory ramsesFactory_, IRamsesPositionManager positions_, IWHYPE whype_, address admin_) {
        require(address(ramsesFactory_) != address(0) && address(positions_) != address(0) && address(whype_) != address(0), "zero");
        require(admin_ != address(0), "admin");
        ramsesFactory = ramsesFactory_;
        positions = positions_;
        whype = whype_;
        deployer = admin_;
    }

    /// @notice The position stays here, so a launch can't lock its liquidity until a date and then take it back.
    function timedLocks() external pure returns (bool) {
        return false;
    }

    /// @notice The launch factory whose auctions may list here. Set once, by the deployer.
    function setFactory(ICloakLaunchFactoryR f) external {
        require(msg.sender == deployer && address(factory) == address(0) && address(f) != address(0), "factory");
        factory = f;
    }

    function launchOf(address token) external view returns (Launch memory) {
        return _launches[token];
    }

    /// @notice HYPE comes from WHYPE (unwrapping) and from the auction is never expected.
    receive() external payable {
        require(msg.sender == address(whype), "direct HYPE");
    }

    /// @notice The position NFT arrives here at mint.
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    // ───────────────────────────── seeding (IMarketSeeder) ─────────────────────────────

    /// @notice Open the market for `token` at `price` (wei of HYPE per 1e18 tokens) with up to msg.value HYPE and up to
    ///         `tokenAmount` tokens pulled from the caller, which must be one of the factory's auctions. `lpTo` is
    ///         0x…dEaD for a launch that burns its LP (fees then go to 0x…dEaD too); anything else means the creator earns
    ///         the fees. Returns the Ramses pool as `market` and `uniPair`, the position's liquidity as `shares`, and what
    ///         was used; the rest goes back to the caller. If the pool can't be opened, returns zeros and hands it all
    ///         back.
    function seed(address token, uint256 tokenAmount, uint256 price, address lpTo)
        external
        payable
        nonReentrant
        returns (address market, address uniPair, uint256 shares, uint256 hypeUsed, uint256 tokensUsed)
    {
        require(address(factory) != address(0) && factory.isAuction(msg.sender), "not a launch");
        require(msg.value > 0 && tokenAmount > 0 && price > 0, "zero");
        require(_launches[token].pool == address(0), "listed");
        // what was here before this launch: held fees, and anything anyone sent or forced in (selfdestruct can push HYPE
        // into any contract). Only this launch's own leftovers go back, so nothing sent in early can make a refund
        // larger than what came in, or the "used" sums negative, and revert the settlement
        uint256 hPre = address(this).balance - msg.value;
        uint256 wPre = whype.balanceOf(address(this));
        uint256 tPre = IERC20R(token).balanceOf(address(this));
        require(IERC20R(token).transferFrom(msg.sender, address(this), tokenAmount), "tf");
        int24[2] memory ts = tiers();
        require(gasleft() > ts.length * ATTEMPT_GAS + 300_000, "gas");

        address feeTo = lpTo == DEAD ? DEAD : _creatorOf(msg.sender);
        for (uint256 i; i < ts.length; i++) {
            try this.open{value: msg.value, gas: ATTEMPT_GAS}(token, tokenAmount, price, ts[i]) returns (address pool, uint256 tokenId, uint128 liquidity, uint160 sqrtP, uint256 h, uint256 t) {
                _launches[token] = Launch(pool, tokenId, feeTo, uint64(block.timestamp));
                (market, uniPair, shares, hypeUsed, tokensUsed) = (pool, pool, liquidity, h, t);
                emit Listed(token, pool, tokenId, feeTo, sqrtP, liquidity, h, t);
                break;
            } catch (bytes memory reason) {
                emit SeedFailed(token, reason);
            }
        }

        // this launch's leftovers go back: tokens to the auction (it burns them), HYPE to its winning bidders (audit H-05). Each is what's
        // here now beyond what was here before, and never more than came in
        uint256 tLeft = _over(IERC20R(token).balanceOf(address(this)), tPre, tokenAmount);
        if (tLeft > 0) require(IERC20R(token).transfer(msg.sender, tLeft), "t");
        uint256 wNow = whype.balanceOf(address(this));
        if (wNow > wPre) whype.withdraw(wNow - wPre);
        uint256 hLeft = _over(address(this).balance, hPre, msg.value);
        if (hLeft > 0) {
            (bool ok,) = msg.sender.call{value: hLeft}("");
            require(ok, "refund");
        }
        hypeUsed = msg.value - hLeft;
        tokensUsed = tokenAmount - tLeft;
    }

    /// @dev `now_ - pre`, at least 0 and at most `cap`.
    function _over(uint256 now_, uint256 pre, uint256 cap) private pure returns (uint256 d) {
        d = now_ > pre ? now_ - pre : 0;
        if (d > cap) d = cap;
    }

    /// @dev The Ramses attempt. Only this contract may call it (from `seed`); any revert rolls all of it back.
    function open(address token, uint256 tokenAmount, uint256 price, int24 spacing)
        external
        payable
        returns (address pool, uint256 tokenId, uint128 liquidity, uint160 sqrtP, uint256 hypeIn, uint256 tokensIn)
    {
        require(msg.sender == address(this), "self");
        whype.deposit{value: msg.value}();
        bool tokenIs0 = token < address(whype);
        sqrtP = sqrtPriceFor(price, tokenIs0);

        pool = ramsesFactory.getPool(token, address(whype), spacing);
        if (pool == address(0)) {
            pool = ramsesFactory.createPool(token, address(whype), spacing, sqrtP);
        } else {
            _moveTo(token, pool, sqrtP, price, tokenIs0, msg.value, tokenAmount);
        }

        (address t0, address t1) = tokenIs0 ? (token, address(whype)) : (address(whype), token);
        uint256 b0 = IERC20R(t0).balanceOf(address(this));
        uint256 b1 = IERC20R(t1).balanceOf(address(this));
        require(IERC20R(t0).approve(address(positions), b0) && IERC20R(t1).approve(address(positions), b1), "approve");
        uint256 a0;
        uint256 a1;
        (tokenId, liquidity, a0, a1) = positions.mint(
            IRamsesPositionManager.MintParams(t0, t1, spacing, -(TICK_LIMIT / spacing) * spacing, (TICK_LIMIT / spacing) * spacing, b0, b1, 0, 0, address(this), block.timestamp)
        );
        require(liquidity > 0, "liquidity");
        require(IERC20R(t0).approve(address(positions), 0) && IERC20R(t1).approve(address(positions), 0), "approve");
        (tokensIn, hypeIn) = tokenIs0 ? (a0, a1) : (a1, a0);
    }

    /// @dev Swap a pool made before settlement to the clearing price. Moving the token's price up buys tokens below
    ///      the clearing price (at most half the HYPE); moving it down sells tokens above it (at most half the tokens).
    ///      If that budget runs out before the price gets there, the attempt reverts (audit H-05: it used to open the
    ///      position where the price stopped, at a price nobody bid). The swap's own deltas must also show the trade was
    ///      no worse than the clearing price once the pool's fee is paid (audit H-06).
    function _moveTo(address token, address pool, uint160 target, uint256 price, bool tokenIs0, uint256 hype, uint256 tokens) private {
        uint160 now_ = _sqrtPriceOf(pool);
        if (now_ == target) return;
        // zeroForOne lowers the pool price (token1 per token0)
        bool zeroForOne = now_ > target;
        // token0 in: when zeroForOne. Is that the token or WHYPE?
        bool payToken = zeroForOne == tokenIs0;
        uint256 budget = payToken ? tokens / 2 : hype / 2;
        if (budget == 0 || budget > uint256(type(int256).max)) return;
        _swapPool = pool;
        (int256 d0, int256 d1) = IRamsesV3Pool(pool).swap(address(this), zeroForOne, int256(budget), target, abi.encode(token));
        _swapPool = address(0);
        (int256 dt, int256 dw) = tokenIs0 ? (d0, d1) : (d1, d0);
        if (payToken) {
            // sold tokens: the WHYPE received must be at least their value at the clearing price
            if (dt > 0) require(dw < 0 && uint256(-dw) >= mulDiv(uint256(dt), price, 1e18), "below clearing");
        } else {
            // bought tokens: their value at the clearing price must be at least the WHYPE paid
            if (dw > 0) require(dt < 0 && mulDiv(uint256(-dt), price, 1e18) >= uint256(dw), "above clearing");
        }
        uint160 after_ = _sqrtPriceOf(pool);
        require(after_ == target, "price");
        emit Moved(token, pool, now_, after_);
    }

    /// @dev slot0's first word (the price), read without assuming the rest of slot0's layout
    function _sqrtPriceOf(address pool) private view returns (uint160 p) {
        (bool ok, bytes memory r) = pool.staticcall(abi.encodeWithSignature("slot0()"));
        require(ok && r.length >= 32, "slot0");
        p = uint160(uint256(bytes32(r)));
    }

    /// @notice Ramses pools call this during the seeder's own swap: pay what the swap took in.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        require(msg.sender == _swapPool && _swapPool != address(0), "pool");
        address token = abi.decode(data, (address));
        bool tokenIs0 = token < address(whype);
        (address t0, address t1) = tokenIs0 ? (token, address(whype)) : (address(whype), token);
        if (amount0Delta > 0) require(IERC20R(t0).transfer(msg.sender, uint256(amount0Delta)), "pay0");
        if (amount1Delta > 0) require(IERC20R(t1).transfer(msg.sender, uint256(amount1Delta)), "pay1");
    }

    function _creatorOf(address auction) internal view returns (address creator) {
        (creator,,,,,,,,,,,) = ICloakAuctionParamsR(auction).params();
        if (creator == address(0)) creator = DEAD;
    }

    /// @notice The pool price for `price` wei of HYPE per 1e18 tokens, as Uniswap v3's sqrt(token1 per token0) × 2^96.
    function sqrtPriceFor(uint256 price, bool tokenIs0) public pure returns (uint160) {
        // token0 = the token: token1 (WHYPE) per token = price / 1e18. Else: tokens per WHYPE = 1e18 / price
        uint256 ratioX192 = tokenIs0 ? mulDiv(price, 1 << 192, 1e18) : mulDiv(1e18, 1 << 192, price);
        uint256 s = _sqrt(ratioX192);
        require(s > MIN_SQRT_RATIO && s < MAX_SQRT_RATIO, "price out of range");
        return uint160(s);
    }

    // ───────────────────────────── fees and rewards ─────────────────────────────

    /// @notice Pay a launch's swap fees so far: `PROTOCOL_SHARE_BPS` to Cloak's treasury, the rest to its creator (or
    ///         0x…dEaD). Anyone can call it. Returns the creator's part.
    function collectFees(address token) external nonReentrant returns (uint256 hype, uint256 tokens) {
        Launch storage l = _launches[token];
        require(l.pool != address(0), "not listed");
        (uint256 a0, uint256 a1) = positions.collect(
            IRamsesPositionManager.CollectParams(l.tokenId, address(this), type(uint128).max, type(uint128).max)
        );
        (uint256 ft, uint256 fw) = token < address(whype) ? (a0, a1) : (a1, a0);
        address treasury = treasuryOf();
        uint256 pt = treasury == address(0) ? 0 : (ft * PROTOCOL_SHARE_BPS) / 10_000;
        uint256 pw = treasury == address(0) ? 0 : (fw * PROTOCOL_SHARE_BPS) / 10_000;
        (hype, tokens) = (fw - pw, ft - pt);
        if (fw > 0) whype.withdraw(fw);
        if (pt > 0) require(IERC20R(token).transfer(treasury, pt), "t");
        if (pw > 0) _payHype(treasury, pw);
        if (tokens > 0) require(IERC20R(token).transfer(l.feeTo, tokens), "t");
        if (hype > 0) _payHype(l.feeTo, hype);
        emit FeesCollected(token, l.feeTo, hype, tokens);
        if (pt > 0 || pw > 0) emit ProtocolFeesCollected(token, treasury, pw, pt);
    }

    /// @notice A gauged pool's position rewards (if Ramses' admin puts a gauge on the pool, its swap fees go to voters
    ///         and the position earns these instead), split as fees are. Anyone can call it, naming the reward tokens.
    ///         A reward token's transfers are trusted only as far as moving that same token.
    function collectRewards(address token, address[] calldata rewardTokens) external nonReentrant {
        Launch storage l = _launches[token];
        require(l.pool != address(0), "not listed");
        uint256 n = rewardTokens.length;
        uint256[] memory before = new uint256[](n);
        for (uint256 i; i < n; i++) {
            before[i] = IERC20R(rewardTokens[i]).balanceOf(address(this));
        }
        positions.getReward(l.tokenId, rewardTokens);
        address treasury = treasuryOf();
        for (uint256 i; i < n; i++) {
            uint256 got = IERC20R(rewardTokens[i]).balanceOf(address(this)) - before[i];
            if (got == 0) continue;
            uint256 p = treasury == address(0) ? 0 : (got * PROTOCOL_SHARE_BPS) / 10_000;
            // audit M-02: a gauge paying in WHYPE or the launch token used to be refused, leaving those rewards stuck.
            // The balance change around getReward is only what the gauge paid, so they're split like any other; WHYPE
            // is paid as native HYPE, as fees are, so a creator that refuses HYPE has it held.
            if (rewardTokens[i] == address(whype)) {
                whype.withdraw(got);
                if (p > 0) _payHype(treasury, p);
                _payHype(l.feeTo, got - p);
            } else {
                if (p > 0) require(IERC20R(rewardTokens[i]).transfer(treasury, p), "t");
                require(IERC20R(rewardTokens[i]).transfer(l.feeTo, got - p), "t");
            }
            emit RewardsCollected(token, rewardTokens[i], l.feeTo, got - p, treasury, p);
        }
    }

    /// @notice A recipient whose address refused its HYPE takes it to another address.
    function claimHeldFees(address payable to) external nonReentrant {
        uint256 amount = heldFees[msg.sender];
        require(amount > 0, "nothing held");
        heldFees[msg.sender] = 0;
        _heldTotal -= amount;
        (bool ok,) = to.call{value: amount}("");
        require(ok, "send");
        emit HeldFeesClaimed(msg.sender, to, amount);
    }

    /// @notice Where Cloak's share goes: the launch factory's CloakConfig treasury (address(0) if it can't be read,
    ///         and then the creator gets it all, so collecting never gets stuck).
    function treasuryOf() public view returns (address t) {
        if (address(factory) == address(0)) return address(0);
        try factory.config() returns (address c) {
            try ICloakTreasuryR(c).feeRecipient() returns (address r) {
                t = r;
            } catch {}
        } catch {}
    }

    /// @dev HYPE to `to`, held for it if it refuses, so one refusing address never blocks the others' payouts.
    function _payHype(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount, gas: 50_000}("");
        if (!ok) {
            heldFees[to] += amount;
            _heldTotal += amount;
            emit FeesHeld(to, amount);
        }
    }

    function _sqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        z = x;
        uint256 y = (x >> 1) + 1;
        while (y < z) {
            z = y;
            y = (x / y + y) >> 1;
        }
    }
}
