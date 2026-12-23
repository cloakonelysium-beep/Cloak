// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakPair, IERC20Min} from "./CloakPair.sol";
import {CloakConfig} from "./CloakConfig.sol";
import {CloakPremiumConfig, IHolderGate} from "./CloakPremiumConfig.sol";

// The interfaces CloakAuction declares, the same types here, so the factory and the seeders take either auction.
import {
    IMarketSeeder,
    IAuctionFactoryDoor,
    IAuctionBackup,
    IAuctionDoor,
    ILPToken,
    IFeeLocker,
    IERC20Approve,
    ILaunchVaultShield
} from "./CloakAuction.sol";

/// @title CloakAuctionPremium
/// @notice CloakAuction with $CLOAK holders' premium bids (D-02, docs/token/PREMIUM-BIDS.md). Everything else is
///         CloakAuction's: diff the two files to review it.
///
///  HOLDERS — a bid placed with `commitHolder` comes from an account that proves privately, through CloakFundsGate, that
///            it holds at least the threshold of $CLOAK (the gate this auction opened at its birth, closing a second
///            before bidding closes; the proof is made for that account and this launch only). Bids rank by score:
///            price × BPS for a public bid, price × (BPS + holder boost) for a holder bid. Public winners pay the
///            clearing score ÷ BPS per token; holder winners pay it ÷ (BPS + boost), never under the creator's minimum
///            price. The pool opens at the public price (or, if only holders won, the holders' price). A holder whose
///            notes are spent before its bid is opened bids as the public. The boost and threshold are copied from
///            CloakPremiumConfig when the auction is made.
///
/// @notice Sealed-bid, uniform-price token launch.
///
///  COMMIT  — `commit(hash, sealedBid)` with an over-collateralised HYPE deposit. Only a hash (and a drand-timelocked
///            ciphertext of the bid, opaque to the chain) is visible, so ordering and priority fees buy nothing.
///  REVEAL  — anyone can open any bid with its preimage (the keeper decrypts the timelock once the drand round passes).
///  SETTLE  — walks price ticks high→low to find the single clearing price; opens the market at exactly that price
///            (a Uniswap V2 pool where the chain has one, else a CloakPair, see CloakSeeder) and locks (or burns) the LP.
///  CLAIM   — every winner pays the same price; the rest of the deposit is refunded.
///
///  Money out is pull-based: the creator's proceeds and the launch fee are credited at settlement and withdrawn
///  separately, so a recipient that can't take HYPE can never block settlement or anyone's claim.
///  The launch fee and the deposit caps are read from CloakConfig when the auction is created and never change for it.
contract CloakAuctionPremium {
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant MAX_TICKS = 256;
    uint16 public constant MIN_NO_REVEAL_PENALTY_BPS = 2_000; // withholding a sealed bid always costs 20% (W-03)
    // drand quicknet (the network sealed bids are encrypted to)
    uint256 public constant DRAND_GENESIS = 1692803367;
    uint256 public constant DRAND_PERIOD = 3;
    /// @dev Seconds the keeper needs between the drand round and the end of reveals (decrypt, reveal, retry).
    uint256 public constant REVEAL_MARGIN = 120;
    /// @dev The shortest reveal window: a bid that isn't revealed loses its penalty, so an honest bidder must always have
    ///      time to be revealed, by the keeper or by themselves (review, Haider Ali, Nov 8).
    uint256 public constant MIN_REVEAL_WINDOW = 5 minutes;
    /// @dev The longest reveal window: bidders' money waits through it, so a launch can't hold it for years (stress
    ///      test W-08, Nov 9: the form used to allow 190 years).
    uint256 public constant MAX_REVEAL_WINDOW = 7 days;
    /// @dev The longest bidding can stay open: a bid can't be taken back before the end, so without a limit a launch
    ///      could hold deposits for years. The same as drops and OTC sales.
    uint256 public constant MAX_COMMIT_WINDOW = 30 days;

    struct Params {
        address creator; // receives the raise (minus LP) and, after the lock, the LP shares
        uint256 saleSupply; // tokens sold in the auction
        uint256 lpReserve; // tokens reserved to pair with HYPE in the pool
        uint256 minPrice; // wei of HYPE per 1e18 token units at tick 0
        uint256 tickSize; // price step between ticks
        uint16 numTicks; // number of price levels (1..256)
        uint64 commitEnd;
        uint64 revealEnd;
        uint16 lpBps; // share of the raise that goes into the pool
        uint16 noRevealPenaltyBps; // burned from deposits that never get revealed
        uint64 lpLockUntil; // 0 = LP burned forever; type(uint64).max = locked forever, the creator earns its trading fees
        uint64 tlockRound; // drand round the sealed bids are encrypted to (metadata for clients/keepers)
        uint128 minRaise; // the least HYPE (wei) the sale must raise to open its pool; below it the launch fails and every deposit comes back
    }

    struct Bid {
        address bidder;
        uint16 tick;
        bool revealed;
        bool claimed;
        bool holder; // a $CLOAK holder's premium bid (confirmed when opened; else it counts as public)
        uint128 deposit;
        uint128 quantity;
        bytes32 commitment;
    }

    struct Reveal {
        uint256 id;
        uint16 tick;
        uint128 quantity;
        bytes32 salt;
    }

    address public immutable factory;
    CloakConfig public immutable config;
    /// @notice The config entry naming Cloak's launch vault, where claimPrivate shields a winner's tokens.
    bytes32 public constant LAUNCH_VAULT = "launchVault";
    uint256 internal constant BPS = 10_000;
    /// @notice Holders' premium: the boost (0: off), the $CLOAK threshold, and the gate this auction opened for it.
    uint16 public immutable holderBoostBps;
    uint128 public immutable holderThreshold;
    IHolderGate public immutable holderGate;
    uint256 public immutable holderGateId;
    uint16 public immutable launchFeeBps;
    uint256 public immutable bidCap; // 0 = no cap
    uint256 public immutable depositCap; // 0 = no cap
    IMarketSeeder public immutable seeder;
    /// @notice Where "locked forever, creator earns fees" LP goes (0 on chains without one: the LP then stays here forever).
    IFeeLocker public immutable feeLocker;
    /// @notice lpLockUntil value for "locked forever, the creator earns the pool's trading fees".
    uint64 public constant LOCK_FOREVER_FEES = type(uint64).max;
    IERC20Approve public token;
    Params public params;

    Bid[] internal _bids;
    uint256[MAX_TICKS] public demand; // public bids
    uint256[MAX_TICKS] public demandHolder;
    /// @notice The largest public bid revealed at each tick (audit M-04)
    uint256[MAX_TICKS] public maxPublicBid;
    /// @notice Revealed public and holder bids at each tick (audit L-02)
    uint256[MAX_TICKS] public revealsPub;
    uint256[MAX_TICKS] public revealsHold;
    /// @notice Revealed bids at the clearing level (public and holder), for the rounding buffer (audit L-02)
    uint256 public clearingReveals;
    uint256 public totalDemand;
    uint256 public revealCount;
    uint256 public totalDeposits;

    bool public settled;
    bool public failed;
    uint16 public clearingTick;
    uint256 public clearingPrice;
    uint256 public sold;
    uint256 public marginalRemaining; // tokens available to the clearing tick
    uint256 public marginalDemand; // tokens demanded at the clearing tick
    /// @notice The clearing level: price × BPS (a holder level: price × (BPS + boost)). Bids above it fill, at it share.
    uint256 public clearingScore;
    uint256 public soldPublic; // of `sold`, to public bids
    uint256 public soldHolder; // of `sold`, to holder bids
    uint256 public raised;
    /// @notice The market, as Cloak's contracts trade it: a CloakV2Market (Uniswap V2 pool) or a CloakPair.
    CloakPair public pair;
    /// @notice The Uniswap V2 pool behind `pair`, 0 if the market is a CloakPair. Its LP token is what's locked or burned.
    address public uniPair;
    uint256 public lpShares;
    /// @notice True once the LP sits in the fee locker; `feePosition` is its id there.
    bool public creatorFees;
    uint256 public feePosition;
    bool public lpReleased;
    uint256 public creatorOwed; // proceeds waiting for withdrawProceeds()
    /// @notice The pool's HYPE budget it didn't use, shared back to winning bids by tokens (audit H-05).
    uint256 public lpLeftover;
    uint256 public feesOwed; // launch fee waiting for collectFees()
    uint256 public claimedCount;
    /// @notice Refunds a bidder's address couldn't take when claimed, waiting for withdrawRefund().
    mapping(address => uint256) public refundOwed;
    uint256 internal refundsHeld;

    event Committed(uint256 indexed id, address indexed bidder, uint256 deposit, bytes32 commitment, bytes sealedBid);
    event HolderBid(uint256 indexed id, bool confirmed);
    event Revealed(uint256 indexed id, address indexed bidder, uint16 tick, uint256 quantity);
    event Settled(uint16 clearingTick, uint256 clearingPrice, uint256 sold, uint256 raised);
    event FairLaunch(
        address indexed token,
        address pair,
        uint256 clearingPrice,
        uint256 sold,
        uint256 raised,
        uint256 lpHype,
        uint256 lpTokens,
        uint64 lpLockUntil,
        uint256 bidders,
        uint256 commits
    );
    event Failed();
    event Claimed(uint256 indexed id, address indexed bidder, uint256 tokens, uint256 refund, uint256 penalty);
    event ClaimedPrivately(uint256 indexed id, address indexed vault, bytes32 commitment);
    event LPReleased(address to, uint256 shares);
    event ProceedsWithdrawn(address to, uint256 amount);
    event FeesCollected(address to, uint256 amount);
    event DustSwept(uint256 hype, uint256 tokens);
    event RefundHeld(address indexed bidder, uint256 amount);
    event RefundWithdrawn(address indexed bidder, address to, uint256 amount);
    event UniswapMarket(address indexed uniPair, address market, uint256 lpShares);
    event CreatorFeesOn(address locker, uint256 position);

    modifier onlyFactory() {
        require(msg.sender == factory, "factory");
        _;
    }

    constructor(
        Params memory p,
        CloakConfig config_,
        IMarketSeeder seeder_,
        IFeeLocker feeLocker_,
        CloakPremiumConfig premium_
    ) {
        require(address(seeder_) != address(0), "seeder");
        require(p.creator != address(0), "creator");
        require(p.saleSupply > 0 && p.minPrice > 0, "supply/price");
        require(p.numTicks > 0 && p.numTicks <= MAX_TICKS, "ticks");
        require(p.numTicks == 1 || p.tickSize > 0, "tickSize");
        require(p.commitEnd > block.timestamp && p.commitEnd <= block.timestamp + MAX_COMMIT_WINDOW && p.revealEnd >= p.commitEnd + MIN_REVEAL_WINDOW && p.revealEnd <= p.commitEnd + MAX_REVEAL_WINDOW, "times");
        require(p.lpBps <= 10_000 && p.noRevealPenaltyBps <= 5_000, "bps");
        require(p.noRevealPenaltyBps >= MIN_NO_REVEAL_PENALTY_BPS, "penalty");
        require(p.lpLockUntil == 0 || p.lpLockUntil >= p.revealEnd, "lock");
        // Cloak's floors (CloakConfig.launchFloors, read once here): a real raise and a real pool, or no launch
        (uint128 floorRaise, uint16 floorLpBps) = config_.launchFloors();
        require(p.minRaise >= floorRaise, "min raise");
        require(p.lpBps >= floorLpBps, "pool share");
        // the reserve covers the pool's share of a sold-out sale at any price, so the pool always gets its full share
        require(p.lpReserve * 10_000 >= p.saleSupply * p.lpBps, "pool reserve");
        require(p.lpBps == 0 || p.lpReserve > 1e6, "pool reserve"); // audit L-04
        // a minimum the sale can actually reach (all of it sold at the top price)
        require(uint256(p.minRaise) <= ((p.minPrice + uint256(p.numTicks - 1) * p.tickSize) * p.saleSupply) / 1e18, "min raise unreachable");
        if (p.tlockRound != 0) {
            // the round must open after bidding closes and early enough for the keeper to reveal before the end
            uint256 at = DRAND_GENESIS + (uint256(p.tlockRound) - 1) * DRAND_PERIOD;
            require(at >= p.commitEnd && at + REVEAL_MARGIN <= p.revealEnd, "tlock round");
        }
        factory = msg.sender;
        seeder = seeder_;
        feeLocker = feeLocker_;
        params = p;
        config = config_;
        launchFeeBps = config_.launchFeeBps();
        (uint128 perBid, uint128 total) = config_.auctionLimit();
        bool capped = config_.depositLimitsOn();
        bidCap = capped ? perBid : 0;
        depositCap = capped ? total : 0;
        if (capped) require(perBid > 0 && total > 0, "auctions closed");
        // the holders' premium, as it stands now, for this launch's whole life. Its gate closes a second before bidding
        // does: a gate confirms only after it has closed, and the first reveals can come at commitEnd itself.
        (uint16 hb, uint128 ht) = premium_.current();
        holderBoostBps = hb;
        holderThreshold = ht;
        holderGate = premium_.gate();
        holderGateId = hb == 0 ? type(uint256).max : premium_.gate().createGate(premium_.token(), ht, p.commitEnd - 1);
    }

    /// @dev The backup seeder while it runs (audit H-04), so it can send back what its pool didn't use.
    address private seedingBackup;

    /// @notice Only the seeder (or the backup, while it seeds) sends HYPE back: the part of the LP budget the market
    ///         didn't need.
    receive() external payable {
        require(msg.sender == address(seeder) || (msg.sender == seedingBackup && msg.sender != address(0)), "direct HYPE");
    }

    function init(address token_) external onlyFactory {
        require(address(token) == address(0), "init");
        token = IERC20Approve(token_);
    }

    // ───────────────────────────── views ─────────────────────────────

    function priceAt(uint16 tick) public view returns (uint256) {
        return params.minPrice + uint256(tick) * params.tickSize;
    }

    /// @notice keccak256(abi.encode(auction, bidder, tick, quantity, salt)) — what `commit` expects.
    function commitmentOf(address bidder, uint16 tick, uint128 quantity, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), bidder, tick, quantity, salt));
    }

    function costOf(uint16 tick, uint256 quantity) public view returns (uint256) {
        return _mulDivUp(priceAt(tick), quantity, 1e18);
    }

    function bidsCount() external view returns (uint256) {
        return _bids.length;
    }

    function getBid(uint256 id) external view returns (Bid memory) {
        return _bids[id];
    }

    function demandCurve() external view returns (uint256[] memory curve) {
        curve = new uint256[](params.numTicks);
        for (uint256 t; t < params.numTicks; ++t) {
            curve[t] = demand[t];
        }
    }

    /// @notice 0 = commit, 1 = reveal, 2 = awaiting settle, 3 = settled.
    function phase() external view returns (uint8) {
        if (settled) return 3;
        if (block.timestamp < params.commitEnd) return 0;
        if (block.timestamp < params.revealEnd) return 1;
        return 2;
    }

    /// @notice A bid's rank: price × BPS for a public bid, price × (BPS + holder boost) for a holder bid.
    function scoreOf(uint16 tick, bool holder) public view returns (uint256) {
        return priceAt(tick) * (BPS + (holder ? holderBoostBps : 0));
    }

    /// @notice What `tokens` cost a winner at the clearing score: ÷ BPS for public, ÷ (BPS + boost) for a holder, never
    ///         under the creator's minimum price. Rounded up.
    function costAtClearing(uint256 tokens, bool holder) public view returns (uint256 cost) {
        if (!holder) return _mulDivUp(clearingScore, tokens, BPS * 1e18);
        cost = _mulDivUp(clearingScore, tokens, (BPS + holderBoostBps) * 1e18);
        uint256 floorCost = _mulDivUp(params.minPrice, tokens, 1e18);
        if (cost < floorCost) cost = floorCost;
    }

    /// @notice Tokens and refund a bid will receive once settled.
    function allocationOf(uint256 id) public view returns (uint256 tokens, uint256 refund, uint256 penalty) {
        Bid storage b = _bids[id];
        if (!settled) return (0, 0, 0);
        if (!b.revealed) {
            penalty = failed ? 0 : (uint256(b.deposit) * params.noRevealPenaltyBps) / 10_000;
            return (0, b.deposit - penalty, penalty);
        }
        uint256 s = scoreOf(b.tick, b.holder);
        if (failed || s < clearingScore) return (0, b.deposit, 0);
        tokens = s > clearingScore ? b.quantity : (uint256(b.quantity) * marginalRemaining) / marginalDemand;
        refund = b.deposit - costAtClearing(tokens, b.holder);
        if (lpLeftover != 0) refund += (lpLeftover * tokens) / sold;
    }

    // ───────────────────────────── commit ─────────────────────────────

    /// @param commitment keccak256(abi.encode(auction, msg.sender, tick, quantity, salt))
    /// @param sealedBid  drand-tlock ciphertext of the preimage; the chain never reads it, keepers decrypt it after the round
    function commit(bytes32 commitment, bytes calldata sealedBid) external payable returns (uint256 id) {
        id = _commit(commitment, sealedBid, false);
    }

    /// @notice A $CLOAK holder's premium bid. The caller (a private bid account) must have entered this launch's holder
    ///         gate with a funds proof, and its notes must stay unspent until the bid is opened.
    function commitHolder(bytes32 commitment, bytes calldata sealedBid) external payable returns (uint256 id) {
        require(holderBoostBps != 0, "no premium");
        require(holderGate.isEligible(holderGateId, msg.sender), "not a holder");
        id = _commit(commitment, sealedBid, true);
    }

    function _commit(bytes32 commitment, bytes calldata sealedBid, bool holder) internal returns (uint256 id) {
        require(address(token) != address(0), "init");
        require(block.timestamp < params.commitEnd, "commit closed");
        require(msg.value > 0 && msg.value <= type(uint128).max, "deposit");
        if (bidCap != 0) require(msg.value <= bidCap && totalDeposits + msg.value <= depositCap, "over cap");
        id = _bids.length;
        _bids.push(
            Bid({
                bidder: msg.sender,
                tick: 0,
                revealed: false,
                claimed: false,
                holder: holder,
                deposit: uint128(msg.value),
                quantity: 0,
                commitment: commitment
            })
        );
        totalDeposits += msg.value;
        emit Committed(id, msg.sender, msg.value, commitment, sealedBid);
    }

    // ───────────────────────────── reveal ─────────────────────────────

    /// @notice Anyone may reveal anyone's bid: knowledge of the preimage is the only authority needed.
    function reveal(uint256 id, uint16 tick, uint128 quantity, bytes32 salt) external {
        require(_inReveal(), "not reveal phase");
        require(_tryReveal(id, tick, quantity, salt), "invalid reveal");
    }

    /// @notice Keeper-friendly batch: invalid entries are skipped instead of reverting the batch.
    function revealBatch(Reveal[] calldata reveals) external returns (uint256 ok) {
        require(_inReveal(), "not reveal phase");
        for (uint256 i; i < reveals.length; ++i) {
            Reveal calldata r = reveals[i];
            if (_tryReveal(r.id, r.tick, r.quantity, r.salt)) ++ok;
        }
    }

    function _inReveal() internal view returns (bool) {
        return block.timestamp >= params.commitEnd && block.timestamp < params.revealEnd;
    }

    function _tryReveal(uint256 id, uint16 tick, uint128 quantity, bytes32 salt) internal returns (bool) {
        if (id >= _bids.length) return false;
        Bid storage b = _bids[id];
        if (b.revealed || tick >= params.numTicks || quantity == 0) return false;
        if (commitmentOf(b.bidder, tick, quantity, salt) != b.commitment) return false;
        if (costOf(tick, quantity) > b.deposit) return false;
        b.revealed = true;
        b.tick = tick;
        b.quantity = quantity;
        if (b.holder) {
            // fix the holding for good now that bidding has closed; notes spent since then make it a public bid
            try holderGate.confirm(holderGateId, b.bidder) {} catch {}
            if (!holderGate.isConfirmed(holderGateId, b.bidder)) b.holder = false;
            emit HolderBid(id, b.holder);
        }
        if (b.holder) {
            demandHolder[tick] += quantity;
            ++revealsHold[tick];
        } else {
            demand[tick] += quantity;
            ++revealsPub[tick];
            if (quantity > maxPublicBid[tick]) maxPublicBid[tick] = quantity;
        }
        totalDemand += quantity;
        ++revealCount;
        emit Revealed(id, b.bidder, tick, quantity);
        return true;
    }

    // ───────────────────────────── settle ─────────────────────────────

    /// @dev Where a failed launch's tokens go: back to the creator, except the one-time door's token (GLOAK), which is
    ///      burned. Its door can't be used again, and it must never reach a public wallet without its surcharge.
    function _unsoldTo(address creator) internal view returns (address) {
        try IAuctionFactoryDoor(factory).vestingDeployer() returns (address d) {
            if (d.code.length != 0) {
                try IAuctionDoor(d).doorToken() returns (address t) {
                    if (t != address(0) && t == address(token)) return DEAD;
                } catch {}
            }
        } catch {}
        return creator;
    }

    /// @dev Gas the backup seeder always gets, so whoever settles can't starve it to fail the launch (audit H-04).
    uint256 internal constant BACKUP_GAS = 5_000_000;
    /// @dev How long after the reveals a refusing backup keeps the launch open to settle again, before it can fail.
    uint256 internal constant BACKUP_GRACE = 3 days;

    /// @dev Hand the pool budget (`hype`, `tokens`) to seeder `s`; it sends back what it didn't use.
    function _seedWith(address s, uint256 hype, uint256 tokens, uint256 price, address lpTo)
        internal
        returns (address m, address u, uint256 sh, uint256 h, uint256 t)
    {
        require(token.approve(s, tokens), "approve");
        (m, u, sh, h, t) = IMarketSeeder(s).seed{value: hype}(address(token), tokens, price, lpTo);
        require(token.approve(s, 0), "approve");
    }

    /// @dev Audit H-04: when the main seeder (Ramses) couldn't open the market, because someone set up its pool in
    ///      advance, try the factory's backup: a Uniswap v4 pool behind Cloak's hook, which only the hook can create,
    ///      so nobody can set it up in advance. Runs only when the main seeder sent everything back. It gets a fixed gas
    ///      budget, so the caller can't starve it. If it refuses, `settle` reverts and can be called again; from
    ///      BACKUP_GRACE after the reveals on, the launch fails instead, so no deposit is ever stuck.
    function _seedBackup(uint256 hype, uint256 tokens, uint256 price, address lpTo)
        internal
        returns (address m, address u, uint256 sh, uint256 h, uint256 t)
    {
        address b;
        try IAuctionBackup(factory).backupSeeder() returns (address x) {
            b = x;
        } catch {}
        if (b == address(0) || b == address(seeder) || b.code.length == 0) return (m, u, sh, h, t);
        require(gasleft() > (BACKUP_GAS * 64) / 63 + 200_000, "gas");
        require(token.approve(b, tokens), "approve");
        seedingBackup = b;
        try IMarketSeeder(b).seed{value: hype, gas: BACKUP_GAS}(address(token), tokens, price, lpTo) returns (
            address m_, address u_, uint256 sh_, uint256 h_, uint256 t_
        ) {
            (m, u, sh, h, t) = (m_, u_, sh_, h_, t_);
        } catch {
            // one caller's transaction can't decide that the launch failed: it can be settled again, and only a backup that
            // still refuses BACKUP_GRACE after the reveals lets the launch fail and refund everyone
            require(block.timestamp >= uint256(params.revealEnd) + BACKUP_GRACE, "backup");
        }
        delete seedingBackup;
        require(token.approve(b, 0), "approve");
    }

    function settle() external {
        require(block.timestamp >= params.revealEnd, "reveal open");
        require(!settled, "settled");
        settled = true;
        Params memory p = params;

        if (totalDemand == 0) {
            failed = true;
            require(token.transfer(_unsoldTo(p.creator), p.saleSupply + p.lpReserve), "t");
            emit Failed();
            return;
        }

        // Walk the public and holder levels high → low by score, as one merged list. The first level where cumulative
        // demand covers supply is the clearing level; if supply is never covered, everyone fills and the lowest revealed
        // level sets the price.
        _walk(p.saleSupply);
        uint256 hb = holderBoostBps;
        // per 1e18 tokens: the public price, and the holders' (never under the creator's minimum)
        uint256 pubUnit = clearingScore / BPS;
        uint256 holdUnit = clearingScore / (BPS + hb);
        if (holdUnit < p.minPrice) holdUnit = p.minPrice;
        // the pool opens at the public price, or the holders' if only holders won
        uint256 price = soldPublic > 0 ? pubUnit : holdUnit;
        clearingPrice = price;
        // Pro-rata fills round down and payments round up, so bidders always pay at least the unit price × filled. The
        // buffer keeps the contract solvent against the gap between `sold` and the sum of rounded-down fills.
        // audit fix review L-07: at full precision, as costAtClearing charges each winner, not with the unit prices
        // rounded down (which counted a launch funded exactly at its minimum as short of it)
        uint256 holdPaid = (clearingScore * soldHolder) / (BPS + hb);
        if (holdPaid < p.minPrice * soldHolder) holdPaid = p.minPrice * soldHolder;
        uint256 gross = ((clearingScore * soldPublic) / BPS + holdPaid) / 1e18;
        uint256 buffer = marginalRemaining < marginalDemand ? clearingReveals * (price / 1e18 + 1) : 0;
        raised = gross > buffer ? gross - buffer : 0;

        // under the launch's minimum raise: no pool and no fee. It fails like a launch with no bids, so every deposit
        // comes back in full (no penalty) and the tokens go back to the creator.
        // audit L-02: the minimum is checked against what bidders actually pay (gross); the buffer only covers rounding
        if (gross < p.minRaise || (p.minRaise > 0 && raised == 0)) {
            failed = true;
            require(token.transfer(_unsoldTo(p.creator), p.saleSupply + p.lpReserve), "t");
            emit Failed();
            return;
        }

        uint256 fee = (raised * launchFeeBps) / 10_000;
        uint256 net = raised - fee;
        uint256 lpHype = (net * p.lpBps) / 10_000;
        uint256 lpTokens = lpHype == 0 ? 0 : (lpHype * 1e18) / price;
        if (lpTokens > p.lpReserve) {
            lpTokens = p.lpReserve;
            lpHype = (lpTokens * price) / 1e18;
        }
        // audit L-04: a launch that promised a pool and can't fund one fails, rather than sending the pool's HYPE
        // to the creator
        if (p.lpBps > 0 && (lpHype <= 1e6 || lpTokens <= 1e6)) {
            failed = true;
            require(token.transfer(_unsoldTo(p.creator), p.saleSupply + p.lpReserve), "t");
            emit Failed();
            return;
        }
        // the fee is owed only once the launch is sure to settle (audit H-04)
        feesOwed = fee;
        if (lpHype > 1e6 && lpTokens > 1e6) {
            // what the market doesn't use comes back: HYPE to the winning bidders (audit H-05), tokens to the burn below
            address lpTo = p.lpLockUntil == 0 ? DEAD : address(this);
            (address m, address u, uint256 sh, uint256 hUsed, uint256 tUsed) = _seedWith(address(seeder), lpHype, lpTokens, price, lpTo);
            // audit H-04: no market and nothing used, so the backup (a Cloak v4 pool) gets the same budget
            if ((m == address(0) || sh == 0) && hUsed == 0 && tUsed == 0) (m, u, sh, hUsed, tUsed) = _seedBackup(lpHype, lpTokens, price, lpTo);
            // audit H-04/H-05: no market, or a market with no liquidity, means the launch failed. Bidders paid for
            // tokens with a pool behind them, so they get every deposit back instead of the pool's HYPE going to the
            // creator (the seeder has sent back what it didn't use). No fee is taken.
            if (m == address(0) || sh == 0) {
                failed = true;
                feesOwed = 0;
                require(token.transfer(_unsoldTo(p.creator), p.saleSupply + p.lpReserve), "t");
                emit Failed();
                return;
            }
            pair = CloakPair(payable(m));
            uniPair = u;
            lpShares = sh;
            // audit H-05: HYPE the pool didn't use goes back to the winning bidders (allocationOf), not to the creator
            lpLeftover = lpHype - hUsed;
            (lpHype, lpTokens) = (hUsed, tUsed);
            if (u != address(0)) emit UniswapMarket(u, m, sh);
            // forever with fees: the Uniswap LP goes to the locker for the creator (a CloakPair's shares stay here forever)
            if (p.lpLockUntil == LOCK_FOREVER_FEES && u != address(0) && address(feeLocker) != address(0)) {
                require(ILPToken(u).approve(address(feeLocker), sh), "approve lp");
                feePosition = feeLocker.lockFor(u, sh, p.creator);
                creatorFees = true;
                emit CreatorFeesOn(address(feeLocker), feePosition);
            }
        } else {
            lpHype = 0;
            lpTokens = 0;
        }

        uint256 unused = (p.saleSupply - sold) + (p.lpReserve - lpTokens);
        if (unused > 0) require(token.transfer(DEAD, unused), "burn");
        creatorOwed = net - lpHype - lpLeftover;

        emit Settled(clearingTick, price, sold, raised);
        emit FairLaunch(
            address(token),
            address(pair),
            price,
            sold,
            raised,
            lpHype,
            lpTokens,
            p.lpLockUntil,
            revealCount,
            _bids.length
        );
    }

    /// @dev Running totals of the walk below (a struct keeps the stack shallow).
    struct Walk {
        uint256 cum;
        uint256 cumPub;
        uint256 cumHold;
        uint256 lowScore;
        uint256 lowPub;
        uint256 lowHold;
    }

    /// @dev Finds the clearing score and how much of `supply` goes to public and to holder bids.
    function _walk(uint256 supply) internal {
        Walk memory w;
        int256 i = int256(uint256(params.numTicks)) - 1;
        int256 j = i;
        while (i >= 0 || j >= 0) {
            uint256 sp = i >= 0 ? priceAt(uint16(uint256(i))) * BPS : 0;
            uint256 sh = j >= 0 ? priceAt(uint16(uint256(j))) * (BPS + holderBoostBps) : 0;
            uint256 score = sp > sh ? sp : sh;
            uint256 dp;
            uint256 dh;
            uint256 maxPub;
            uint256 reveals;
            uint16 t; // the level's tick: the public one when it has demand, else the holder one
            if (j >= 0 && sh == score) {
                dh = demandHolder[uint256(j)];
                reveals = revealsHold[uint256(j)];
                t = uint16(uint256(j));
                --j;
            }
            if (i >= 0 && sp == score) {
                dp = demand[uint256(i)];
                maxPub = maxPublicBid[uint256(i)];
                reveals += revealsPub[uint256(i)];
                if (dp > 0 || dh == 0) t = uint16(uint256(i));
                --i;
            }
            if (dp + dh == 0) continue;
            if (w.cum + dp + dh >= supply) {
                clearingReveals = reveals;
                _clearAt(score, t, supply, w, dp, dh, maxPub);
                return;
            }
            w.cum += dp + dh;
            w.cumPub += dp;
            w.cumHold += dh;
            (w.lowScore, w.lowPub, w.lowHold) = (score, dp, dh);
            clearingTick = t;
        }
        // never covered: everyone fills, at the lowest level anyone bid
        clearingScore = w.lowScore;
        marginalRemaining = w.lowPub + w.lowHold;
        marginalDemand = w.lowPub + w.lowHold;
        sold = w.cum;
        soldPublic = w.cumPub;
        soldHolder = w.cumHold;
    }

    /// @dev The level at `score` covers supply: it's the clearing level, and shares what's left pro rata.
    function _clearAt(uint256 score, uint16 t, uint256 supply, Walk memory w, uint256 dp, uint256 dh, uint256 maxPub) internal {
        uint256 d = dp + dh;
        clearingScore = score;
        clearingTick = t;
        marginalRemaining = supply - w.cum;
        marginalDemand = d;
        sold = supply;
        // audit M-04: count marginal public demand only if some marginal public bid gets a token. When every public
        // bid at the clearing level rounds down to 0, soldPublic > 0 used to open the pool at the public price while
        // only holders (paying the lower holder price) actually bought
        uint256 marginalPub = (marginalRemaining * maxPub) >= d ? (marginalRemaining * dp) / d : 0;
        soldPublic = w.cumPub + marginalPub;
        soldHolder = w.cumHold + (marginalRemaining * dh) / d;
    }

    // ───────────────────────────── claim ─────────────────────────────

    /// @notice Anyone can push a bid's tokens and refund to its bidder.
    function claim(uint256 id) public {
        require(settled, "not settled");
        Bid storage b = _bids[id];
        require(!b.claimed, "claimed");
        (uint256 tokens, uint256 refund, uint256 penalty) = allocationOf(id);
        b.claimed = true;
        ++claimedCount;
        if (tokens > 0) require(token.transfer(b.bidder, tokens), "t");
        _settleRest(id, b.bidder, tokens, refund, penalty);
    }

    /// @notice The bidder claims its tokens straight into Cloak's launch vault, as a private note, in one transaction
    ///         (audit L-05, the report's second option). `commitment` and `proof` are the vault's value-bound shield for
    ///         exactly `tokens` of this launch's token (allocationOf(id)), so the note can't be worth more than what
    ///         arrives. The vault is the one this launch's config registers as "launchVault". The refund, if any, still
    ///         goes to the bidder.
    function claimPrivate(uint256 id, bytes32 commitment, bytes calldata proof) external {
        require(settled, "not settled");
        Bid storage b = _bids[id];
        require(msg.sender == b.bidder, "bidder");
        require(!b.claimed, "claimed");
        (uint256 tokens, uint256 refund, uint256 penalty) = allocationOf(id);
        require(tokens > 0, "no tokens");
        b.claimed = true;
        ++claimedCount;
        address vault = config.current(LAUNCH_VAULT);
        require(vault != address(0), "no vault");
        uint256 before = token.balanceOf(address(this));
        require(token.approve(vault, tokens), "approve");
        ILaunchVaultShield(vault).shieldBound(address(token), tokens, commitment, proof);
        require(token.approve(vault, 0), "approve");
        // exactly the bid's tokens left this contract, so no other bidder's tokens are touched
        require(before - token.balanceOf(address(this)) == tokens, "shield");
        emit ClaimedPrivately(id, vault, commitment);
        _settleRest(id, b.bidder, tokens, refund, penalty);
    }


    function _settleRest(uint256 id, address bidder, uint256 tokens, uint256 refund, uint256 penalty) internal {
        if (penalty > 0) _sendHype(DEAD, penalty);
        // A bidder whose address can't take HYPE (or burns the gas it's given) must not block its own tokens, a
        // keeper's batch or the dust sweep: the refund is held for it instead, to pull to any address.
        if (refund > 0 && !_trySendHype(bidder, refund)) {
            refundOwed[bidder] += refund;
            refundsHeld += refund;
            emit RefundHeld(bidder, refund);
        }
        emit Claimed(id, bidder, tokens, refund, penalty);
    }

    /// @notice Pull a refund that couldn't be sent at claim time, to any address (only the bidder can).
    function withdrawRefund(address to) external {
        uint256 amount = refundOwed[msg.sender];
        require(amount > 0, "nothing");
        refundOwed[msg.sender] = 0;
        refundsHeld -= amount;
        _sendHype(to, amount);
        emit RefundWithdrawn(msg.sender, to, amount);
    }

    function claimBatch(uint256[] calldata ids) external {
        for (uint256 i; i < ids.length; ++i) {
            if (!_bids[ids[i]].claimed) claim(ids[i]);
        }
    }

    /// @notice Pay the creator's proceeds (anyone can call; the destination is fixed).
    function withdrawProceeds() external {
        _withdrawProceeds(params.creator);
    }

    /// @notice The creator's proceeds to another address, for a creator contract that can't take HYPE (audit L-03).
    function withdrawProceedsTo(address to) external {
        require(msg.sender == params.creator, "creator");
        require(to != address(0), "to");
        _withdrawProceeds(to);
    }

    function _withdrawProceeds(address to) internal {
        uint256 amount = creatorOwed;
        require(amount > 0, "nothing");
        creatorOwed = 0;
        _sendHype(to, amount);
        emit ProceedsWithdrawn(to, amount);
    }

    /// @notice Send the launch fee to the treasury set in CloakConfig (anyone can call).
    function collectFees() external {
        uint256 amount = feesOwed;
        address to = config.feeRecipient();
        require(amount > 0 && to != address(0), "nothing");
        feesOwed = 0;
        _sendHype(to, amount);
        emit FeesCollected(to, amount);
    }

    /// @notice Once every bid is claimed, rounding dust goes to the treasury (HYPE) and the burn address (tokens).
    function sweepDust() external {
        require(settled && claimedCount == _bids.length, "claims open");
        uint256 hype = address(this).balance - creatorOwed - feesOwed - refundsHeld;
        uint256 tokens = token.balanceOf(address(this));
        if (hype > 0) feesOwed += hype;
        if (tokens > 0) require(token.transfer(DEAD, tokens), "burn");
        emit DustSwept(hype, tokens);
    }

    function releaseLP() external {
        require(settled && address(pair) != address(0), "no lp");
        require(params.lpLockUntil != 0 && params.lpLockUntil != LOCK_FOREVER_FEES && block.timestamp >= params.lpLockUntil, "locked");
        require(!lpReleased, "released");
        lpReleased = true;
        if (uniPair != address(0)) require(ILPToken(uniPair).transfer(params.creator, lpShares), "lp");
        else pair.transferShares(params.creator, lpShares);
        emit LPReleased(params.creator, lpShares);
    }

    /// Gas for a refund send in claim(): plenty for a smart wallet's receive, too little to grief a batch.
    uint256 internal constant REFUND_SEND_GAS = 100_000;

    /// A bounded-gas native send that copies no return data, so a recipient can't burn the caller's gas.
    function _trySendHype(address to, uint256 amount) internal returns (bool ok) {
        uint256 g = REFUND_SEND_GAS;
        assembly {
            ok := call(g, to, amount, 0, 0, 0, 0)
        }
    }

    function _sendHype(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        require(ok, "send");
    }

    function _mulDivUp(uint256 a, uint256 b, uint256 d) internal pure returns (uint256) {
        uint256 x = a * b;
        return x == 0 ? 0 : (x - 1) / d + 1;
    }
}
