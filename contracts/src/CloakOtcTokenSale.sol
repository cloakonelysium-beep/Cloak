// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakConfig} from "./CloakConfig.sol";
import {CloakDrop} from "./CloakDrop.sol";
import {CloakPremiumConfig, IHolderGate} from "./CloakPremiumConfig.sol";
import {CloakOtcFees, CloakOtcTokenList} from "./CloakOtcTokenList.sol";
import {CodeStore} from "./CodeStore.sol";

interface IERC20Otc {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title CloakOtcTokenSale
/// @notice A sealed auction of a block of tokens, sold in lots (Cloak OTC, docs/specs/OTC.md). The auction is
///         CloakEscrowDropPremium's, line for line where it can be: sealed bids to a drand round, a WL boost, $CLOAK
///         holders' premium bids, one clearing price for every winner and a fair draw for ties. What changes is the item:
///         `supply` lots of `lotSize` tokens each, instead of NFTs. Diff it against CloakEscrowDropPremium to review it.
///
///  ESCROW   — CloakOtcTokenSaleFactory moves `supply × lotSize` tokens from the seller into this contract in the
///             transaction that creates it, and refuses a token that arrives short (a fee on transfer). Bidding can't
///             open on an empty or short escrow. Anyone can check `held()`.
///  FLOOR    — the seller's lowest price per lot is public (Bob, Dec 9). A hidden reserve may come later as an option.
///  PRICE    — HYPE only in this release (Bob, Dec 9). Each bid asks for a number of lots at one price level.
///  CANCEL   — the seller can cancel and take the tokens back only before the first bid. Bidders can't be strung along.
///  CLAIM    — anyone can deliver a bid: its lots to the bidder, the rest of its deposit back. If the token refuses the
///             transfer (paused, blocklisted), the winner gets back what it paid for those lots and the lots go back to
///             the seller. A bid kept sealed loses NO_REVEAL_PENALTY_BPS of its deposit, as in drops.
///  UNSOLD   — what nobody bought (everything, if the auction failed) goes back to the seller with `mintUnsold` (the
///             name kept from CloakDrop's view surface, so one client reads both).
///  WAY OUT  — `settle` and `claim` are open to anyone once bidding and reveals are over, so no deposit depends on the
///             seller, the keeper or Cloak being around.
///  FEE      — the factory's OTC fee (1% at launch, Bob, Dec 9), read once at creation, off the seller's proceeds.
///
///  The bid surface (`commit`, `commitHolder`, `reveal`, `claim`) and the views match CloakEscrowDropPremium's, so the
///  site, the keeper and CloakGloamBids (private bids) work on it unchanged; `quantity` counts lots.
contract CloakOtcTokenSale {
    uint256 public constant MAX_TICKS = 256;
    /// Lots move in one transfer, so far more than an NFT drop's 500 are fine.
    uint32 public constant MAX_LOTS = 10_000;
    uint16 public constant MAX_BOOST_BPS = 3_000;
    uint16 public constant NO_REVEAL_PENALTY_BPS = 2_500;
    uint256 internal constant BPS = 10_000;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant DRAND_GENESIS = 1692803367;
    uint256 public constant DRAND_PERIOD = 3;
    uint256 public constant REVEAL_MARGIN = 120;
    uint256 public constant MIN_REVEAL_WINDOW = 5 minutes;
    /// @notice As CloakAuction: a reveal window can't be set so long that deposits wait on it for ever (audit H-08).
    uint256 public constant MAX_REVEAL_WINDOW = 7 days;
    /// @notice Bidding can't be set to run for more than this from creation (audit H-08), which also bounds gtdEnd.
    uint256 public constant MAX_COMMIT_WINDOW = 30 days;
    /// Gas a token transfer may use: a token can't make delivering a bid run out of gas.
    uint256 public constant TRANSFER_GAS = 300_000;

    struct Bid {
        address bidder;
        uint16 tick;
        bool wl;
        bool holder;
        bool revealed;
        bool claimed;
        uint32 quantity; // lots
        uint32 tieStart;
        uint128 deposit;
        bytes32 commitment;
    }

    address public immutable factory;
    CloakConfig public immutable config;
    IERC20Otc public immutable token;
    uint256 public immutable lotSize;
    uint16 public immutable feeBps;
    address public immutable feeRecipient;
    /// @notice Gasless sales: who paid the seller's deposit gas (the relay) and how much, repaid first from proceeds.
    address public immutable gasPayee;
    uint256 public immutable gasOwed;
    uint256 public immutable bidCap;
    uint256 public immutable depositCap;
    uint16 public immutable holderBoostBps;
    uint128 public immutable holderThreshold;
    IHolderGate public immutable holderGate;
    uint256 public immutable holderGateId;

    CloakDrop.Params internal _p;
    string public name;
    string public symbol;
    string public constant baseURI = "";
    bool public funded;
    bool public cancelled;

    Bid[] internal _bids;
    uint32[MAX_TICKS] public demandPublic;
    uint32[MAX_TICKS] public demandWl;
    uint32[MAX_TICKS] public demandHolder;
    uint256 public totalDemand;
    uint256 public revealCount;
    uint256 public totalDeposits;
    uint256 internal saltMix;

    bool public settled;
    bool public failed;
    uint256 public clearingScore;
    uint32 public sold;
    uint32 public tieSupply;
    uint32 public tieDemand;
    uint256 public tieRandom;
    uint64 public seedBlock;
    bool public seeded;
    uint256 public tieCursor;
    uint32 public tieAssigned;
    bool public tiesReady;
    uint32 public unsoldMinted; // lots returned to the seller
    uint32 public delivered; // lots delivered to winners
    uint32 public undeliveredLots; // lots the token refused to deliver (winners refunded), owed back to the seller

    uint256 public creatorOwed;
    uint256 public feesOwed;
    uint256 public claimedCount;
    mapping(address => uint256) public refundOwed;
    uint256 internal refundsHeld;
    uint256 private _lock = 1;

    event Funded(address indexed token, uint256 lots, uint256 lotSize);
    event Cancelled();
    event Committed(uint256 indexed id, address indexed bidder, uint256 deposit, bool wl, bytes32 commitment, bytes sealedBid);
    event HolderBid(uint256 indexed id, bool confirmed);
    event Revealed(uint256 indexed id, address indexed bidder, uint16 tick, uint256 quantity);
    event Settled(uint256 clearingScore, uint32 sold, uint32 tieSupply, uint32 tieDemand);
    event Failed();
    event TiesReady(uint256 random);
    event DeliveryFailed(uint256 indexed id, uint32 lots, uint256 refunded);
    event Claimed(uint256 indexed id, address indexed bidder, address to, uint32 lots, uint256 paid, uint256 refund, uint256 penalty);
    event RefundHeld(address indexed bidder, uint256 amount);
    event RefundWithdrawn(address indexed bidder, address to, uint256 amount);
    event ProceedsWithdrawn(address to, uint256 amount);
    event FeesCollected(address to, uint256 amount);
    event UnsoldMinted(address to, uint32 quantity);

    modifier nonReentrant() {
        require(_lock == 1, "busy");
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(
        CloakDrop.Params memory p,
        IERC20Otc token_,
        uint256 lotSize_,
        string memory name_,
        string memory symbol_,
        CloakConfig config_,
        CloakPremiumConfig premium_,
        uint16 feeBps_,
        address feeRecipient_,
        address gasPayee_,
        uint256 gasOwed_
    ) {
        require(p.creator != address(0), "creator");
        require(address(token_).code.length > 0, "token");
        require(lotSize_ > 0, "lot size");
        require(p.supply > 0 && p.supply <= MAX_LOTS, "supply");
        require(p.maxPerBid > 0 && p.maxPerBid <= p.supply, "per bid");
        require(p.numTicks > 0 && p.numTicks <= MAX_TICKS, "ticks");
        require(p.numTicks == 1 || p.tickSize > 0, "tickSize");
        require(p.floor > 0, "floor");
        require(p.gtdRoot == bytes32(0) && p.gtdPrice == 0, "no gtd");
        require(p.wlBoostBps <= MAX_BOOST_BPS && (p.wlRoot != bytes32(0) || p.wlBoostBps == 0), "boost");
        require(p.royaltyBps == 0, "royalty");
        require(p.gtdEnd >= block.timestamp && p.commitEnd > p.gtdEnd && p.commitEnd <= block.timestamp + MAX_COMMIT_WINDOW && p.revealEnd >= p.commitEnd + MIN_REVEAL_WINDOW && p.revealEnd <= p.commitEnd + MAX_REVEAL_WINDOW, "times");
        if (p.tlockRound != 0) {
            uint256 at = DRAND_GENESIS + (uint256(p.tlockRound) - 1) * DRAND_PERIOD;
            require(at >= p.commitEnd && at + REVEAL_MARGIN <= p.revealEnd, "tlock round");
        }
        require(bytes(name_).length > 0 && bytes(name_).length <= 64 && bytes(symbol_).length > 0 && bytes(symbol_).length <= 16, "name");
        require(feeRecipient_ != address(0), "fee recipient");
        factory = msg.sender;
        config = config_;
        token = token_;
        lotSize = lotSize_;
        _p = p;
        name = name_;
        symbol = symbol_;
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        require(gasOwed_ == 0 || gasPayee_ != address(0), "gas payee");
        gasPayee = gasPayee_;
        gasOwed = gasOwed_;
        (uint128 perBid, uint128 total) = config_.auctionLimit();
        bool capped = config_.depositLimitsOn();
        bidCap = capped ? perBid : 0;
        depositCap = capped ? total : 0;
        if (capped) require(perBid > 0 && total > 0, "sales closed");
        (uint16 hb, uint128 ht) = premium_.current();
        require(hb <= MAX_BOOST_BPS, "holder boost");
        holderBoostBps = hb;
        holderThreshold = ht;
        holderGate = premium_.gate();
        holderGateId = hb == 0 ? type(uint256).max : premium_.gate().createGate(premium_.token(), ht, p.commitEnd - 1);
    }

    /// @notice Called by the factory once the tokens are in: bidding can't open on an empty or short escrow.
    function activate() external {
        require(msg.sender == factory && !funded, "factory");
        require(held() >= uint256(_p.supply) * lotSize, "not escrowed");
        funded = true;
        emit Funded(address(token), _p.supply, lotSize);
    }

    /// @notice The seller takes the tokens back, only before anyone has bid.
    function cancel() external nonReentrant {
        require(msg.sender == _p.creator, "creator");
        require(_bids.length == 0 && !settled, "has bids");
        settled = true;
        failed = true;
        cancelled = true;
        unsoldMinted = _p.supply;
        require(_sendTokens(_p.creator, uint256(_p.supply) * lotSize), "token refused");
        emit Cancelled();
        emit Failed();
    }

    // ───────────────────────────── views ─────────────────────────────

    function params() external view returns (CloakDrop.Params memory) {
        return _p;
    }

    /// @notice Tokens this contract holds right now.
    function held() public view returns (uint256) {
        return token.balanceOf(address(this));
    }

    function priceAt(uint16 tick) public view returns (uint256) {
        return uint256(_p.floor) + uint256(tick) * _p.tickSize;
    }

    function scoreOf(uint16 tick, bool wl) public view returns (uint256) {
        return priceAt(tick) * (BPS + (wl ? _p.wlBoostBps : 0));
    }

    function holderScoreOf(uint16 tick) public view returns (uint256) {
        return priceAt(tick) * (BPS + holderBoostBps);
    }

    function _scoreOfBid(Bid storage b) internal view returns (uint256) {
        return b.holder ? holderScoreOf(b.tick) : scoreOf(b.tick, b.wl);
    }

    function commitmentOf(address bidder, uint16 tick, uint128 quantity, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), bidder, tick, quantity, salt));
    }

    function costOf(uint16 tick, uint256 quantity) public view returns (uint256) {
        return priceAt(tick) * quantity;
    }

    function bidsCount() external view returns (uint256) {
        return _bids.length;
    }

    function getBid(uint256 id) external view returns (Bid memory) {
        return _bids[id];
    }

    function gtdMinted() external pure returns (uint32) {
        return 0;
    }

    function gtdMintedBy(address) external pure returns (uint32) {
        return 0;
    }

    function auctionSupply() public view returns (uint32) {
        return _p.supply;
    }

    /// @notice Lots that have left the escrow to winners.
    function totalSupply() external view returns (uint256) {
        return delivered;
    }

    /// @notice 0 = not open yet, 1 = bidding, 2 = reveal, 3 = awaiting settle, 4 = numbering ties, 5 = settled.
    function phase() external view returns (uint8) {
        if (settled) return failed || tiesReady ? 5 : 4;
        if (block.timestamp < _p.gtdEnd) return 0;
        if (block.timestamp < _p.commitEnd) return 1;
        if (block.timestamp < _p.revealEnd && !_allOpen()) return 2;
        return 3;
    }

    function unitPrice(bool wl) public view returns (uint256) {
        if (!wl) return _ceilDiv(clearingScore, BPS);
        uint256 pay = _ceilDiv(clearingScore, BPS + _p.wlBoostBps);
        return pay < _p.floor ? _p.floor : pay;
    }

    function holderUnitPrice() public view returns (uint256) {
        uint256 pay = _ceilDiv(clearingScore, BPS + holderBoostBps);
        return pay < _p.floor ? _p.floor : pay;
    }

    /// @notice What a bid gets: `lots` won, what it pays, what comes back, and the penalty for a bid never opened.
    function allocationOf(uint256 id) public view returns (uint32 lots, uint256 paid, uint256 refund, uint256 penalty) {
        Bid storage b = _bids[id];
        if (!settled) return (0, 0, 0, 0);
        if (!b.revealed) {
            penalty = failed ? 0 : (uint256(b.deposit) * NO_REVEAL_PENALTY_BPS) / BPS;
            return (0, 0, b.deposit - penalty, penalty);
        }
        if (failed) return (0, 0, b.deposit, 0);
        lots = _won(b);
        paid = uint256(lots) * (b.holder ? holderUnitPrice() : unitPrice(b.wl));
        refund = b.deposit - paid;
    }

    // ───────────────────────────── bidding ─────────────────────────────

    function commit(bytes32 commitment, bytes calldata sealedBid, bool wl, bytes32[] calldata wlProof)
        external
        payable
        returns (uint256 id)
    {
        if (wl) {
            require(_p.wlRoot != bytes32(0) && _verify(wlProof, _p.wlRoot, keccak256(bytes.concat(keccak256(abi.encode(msg.sender))))), "not on wl");
        }
        id = _commit(commitment, sealedBid, wl, false);
    }

    function commitHolder(bytes32 commitment, bytes calldata sealedBid) external payable returns (uint256 id) {
        require(holderBoostBps != 0, "no premium");
        require(holderGate.isEligible(holderGateId, msg.sender), "not a holder");
        id = _commit(commitment, sealedBid, false, true);
    }

    function _commit(bytes32 commitment, bytes calldata sealedBid, bool wl, bool holder) internal returns (uint256 id) {
        require(funded && !cancelled, "not escrowed");
        require(block.timestamp >= _p.gtdEnd, "not open");
        require(block.timestamp < _p.commitEnd, "bidding closed");
        require(msg.value >= _p.floor && msg.value <= type(uint128).max, "deposit");
        if (bidCap != 0) require(msg.value <= bidCap && totalDeposits + msg.value <= depositCap, "over cap");
        id = _bids.length;
        _bids.push(Bid({bidder: msg.sender, tick: 0, wl: wl, holder: holder, revealed: false, claimed: false, quantity: 0, tieStart: 0, deposit: uint128(msg.value), commitment: commitment}));
        totalDeposits += msg.value;
        emit Committed(id, msg.sender, msg.value, wl, commitment, sealedBid);
    }

    function reveal(uint256 id, uint16 tick, uint128 quantity, bytes32 salt) external {
        require(_inReveal(), "not reveal phase");
        require(_tryReveal(id, tick, quantity, salt), "invalid reveal");
    }

    function revealBatch(CloakDrop.Reveal[] calldata reveals) external returns (uint256 ok) {
        require(_inReveal(), "not reveal phase");
        for (uint256 i; i < reveals.length; ++i) {
            CloakDrop.Reveal calldata r = reveals[i];
            if (_tryReveal(r.id, r.tick, r.quantity, r.salt)) ++ok;
        }
    }

    function _inReveal() internal view returns (bool) {
        return !settled && block.timestamp >= _p.commitEnd && block.timestamp < _p.revealEnd;
    }

    function _allOpen() internal view returns (bool) {
        return _bids.length > 0 && revealCount == _bids.length;
    }

    function _tryReveal(uint256 id, uint16 tick, uint128 quantity, bytes32 salt) internal returns (bool) {
        if (id >= _bids.length) return false;
        Bid storage b = _bids[id];
        if (b.revealed || tick >= _p.numTicks || quantity == 0 || quantity > _p.maxPerBid) return false;
        if (commitmentOf(b.bidder, tick, quantity, salt) != b.commitment) return false;
        if (costOf(tick, quantity) > b.deposit) return false;
        b.revealed = true;
        b.tick = tick;
        b.quantity = uint32(quantity);
        if (b.holder) {
            try holderGate.confirm(holderGateId, b.bidder) {} catch {}
            if (!holderGate.isConfirmed(holderGateId, b.bidder)) b.holder = false;
            emit HolderBid(id, b.holder);
        }
        if (b.holder) demandHolder[tick] += uint32(quantity);
        else if (b.wl) demandWl[tick] += uint32(quantity);
        else demandPublic[tick] += uint32(quantity);
        totalDemand += quantity;
        ++revealCount;
        saltMix ^= uint256(keccak256(abi.encode(salt, id)));
        emit Revealed(id, b.bidder, tick, quantity);
        return true;
    }

    // ───────────────────────────── settle ─────────────────────────────

    function settle() external {
        require(block.timestamp >= _p.revealEnd || (block.timestamp >= _p.commitEnd && _allOpen()), "reveal open");
        require(!settled, "settled");
        settled = true;
        uint32 supply = _p.supply;
        if (totalDemand == 0) {
            failed = true;
            emit Failed();
            return;
        }
        uint256 cum;
        int256 i = int256(uint256(_p.numTicks)) - 1;
        int256 j = i;
        int256 h = i;
        bool covered;
        uint16 boost = _p.wlBoostBps;
        uint16 hBoost = holderBoostBps;
        while (i >= 0 || j >= 0 || h >= 0) {
            uint256 sp = i >= 0 ? priceAt(uint16(uint256(i))) * BPS : 0;
            uint256 sw = j >= 0 ? priceAt(uint16(uint256(j))) * (BPS + boost) : 0;
            uint256 sh = h >= 0 ? priceAt(uint16(uint256(h))) * (BPS + hBoost) : 0;
            uint256 score = sp > sw ? sp : sw;
            if (sh > score) score = sh;
            uint256 d;
            if (i >= 0 && sp == score) {
                d += demandPublic[uint256(i)];
                --i;
            }
            if (j >= 0 && sw == score) {
                d += demandWl[uint256(j)];
                --j;
            }
            if (h >= 0 && sh == score) {
                d += demandHolder[uint256(h)];
                --h;
            }
            if (d == 0) continue;
            if (cum + d >= supply) {
                clearingScore = score;
                sold = supply;
                if (cum + d > supply) {
                    tieSupply = uint32(supply - cum);
                    tieDemand = uint32(d);
                }
                covered = true;
                break;
            }
            cum += d;
        }
        if (!covered) {
            clearingScore = uint256(_p.floor) * BPS;
            sold = uint32(totalDemand);
        }
        seedBlock = uint64(block.number + 1);
        emit Settled(clearingScore, sold, tieSupply, tieDemand);
    }

    /// @notice Give tied bids their lottery tickets, in bid order, `maxSteps` bids at a time. Lots are all alike, so
    ///         there are no slots to number: with no tie this finishes in one call.
    function numberTies(uint256 maxSteps) external {
        require(settled && !failed && !tiesReady, "nothing to number");
        if (tieSupply == 0) {
            tiesReady = true;
            emit TiesReady(0);
            return;
        }
        if (!seeded) {
            if (!_drawSeed()) return;
            seeded = true;
        }
        uint256 end = tieCursor + maxSteps;
        if (end > _bids.length) end = _bids.length;
        uint32 tickets = tieAssigned;
        for (uint256 k = tieCursor; k < end; ++k) {
            Bid storage b = _bids[k];
            if (!b.revealed) continue;
            if (_scoreOfBid(b) == clearingScore) {
                b.tieStart = tickets;
                tickets += b.quantity;
            }
        }
        tieAssigned = tickets;
        tieCursor = end;
        if (end == _bids.length) {
            tiesReady = true;
            emit TiesReady(tieRandom);
        }
    }

    function _drawSeed() internal returns (bool) {
        if (block.number <= seedBlock) return false;
        bytes32 h = blockhash(seedBlock);
        if (h == bytes32(0)) {
            seedBlock = uint64(block.number + 1);
            return false;
        }
        tieRandom = uint256(keccak256(abi.encode(saltMix, h, address(this))));
        return true;
    }

    function _won(Bid storage b) internal view returns (uint32) {
        uint256 s = _scoreOfBid(b);
        if (s > clearingScore) return b.quantity;
        if (s < clearingScore) return 0;
        return tieSupply == 0 ? b.quantity : _ticketsWon(b.tieStart, b.quantity);
    }

    function _ticketsWon(uint32 start, uint32 q) internal view returns (uint32) {
        uint256 n = tieDemand;
        uint256 w0 = tieRandom % n;
        uint256 w1 = w0 + tieSupply;
        uint256 a = start;
        uint256 b = uint256(start) + q;
        uint256 won = _overlap(a, b, w0, w1 < n ? w1 : n);
        if (w1 > n) won += _overlap(a, b, 0, w1 - n);
        return uint32(won);
    }

    function _overlap(uint256 a0, uint256 a1, uint256 b0, uint256 b1) internal pure returns (uint256) {
        uint256 lo = a0 > b0 ? a0 : b0;
        uint256 hi = a1 < b1 ? a1 : b1;
        return hi > lo ? hi - lo : 0;
    }

    // ───────────────────────────── claim ─────────────────────────────

    function claim(uint256 id) public nonReentrant {
        _claim(id, _bids[id].bidder);
    }

    function claimTo(uint256 id, address to) external nonReentrant {
        require(msg.sender == _bids[id].bidder, "bidder");
        require(to != address(0) && to != address(this) && to != address(token), "to");
        _claim(id, to);
    }

    function claimBatch(uint256[] calldata ids) external nonReentrant {
        for (uint256 k; k < ids.length; ++k) {
            if (!_bids[ids[k]].claimed) _claim(ids[k], _bids[ids[k]].bidder);
        }
    }

    function _claim(uint256 id, address to) internal {
        require(settled, "not settled");
        require(failed || tiesReady, "ties not numbered");
        Bid storage b = _bids[id];
        require(!b.claimed, "claimed");
        (uint32 lots, uint256 paid, uint256 refund, uint256 penalty) = allocationOf(id);
        b.claimed = true;
        ++claimedCount;
        uint256 kept;
        if (lots > 0) {
            if (_deliver(to, uint256(lots) * lotSize)) {
                delivered += lots;
                kept = paid;
            } else {
                // A refund for a failed delivery is only for a token that refuses the winner itself. When the winner
                // chose another recipient, the choice is theirs: revert, so a bad `to` (this sale, a blocked address)
                // can't turn a won bid into a free, risk-less option (audit H-02).
                require(to == b.bidder, "delivery failed");
                // the token refused: the winner gets back what it paid, the seller gets the lots back
                undeliveredLots += lots;
                refund += paid;
                emit DeliveryFailed(id, lots, paid);
                lots = 0;
            }
        }
        if (kept > 0) _credit(kept);
        if (penalty > 0) _sendHype(DEAD, penalty);
        if (refund > 0 && !_trySendHype(b.bidder, refund)) {
            refundOwed[b.bidder] += refund;
            refundsHeld += refund;
            emit RefundHeld(b.bidder, refund);
        }
        emit Claimed(id, b.bidder, to, lots, kept, refund, penalty);
    }

    function withdrawRefund(address to) external nonReentrant {
        uint256 amount = refundOwed[msg.sender];
        require(amount > 0, "nothing");
        refundOwed[msg.sender] = 0;
        refundsHeld -= amount;
        _sendHype(to, amount);
        emit RefundWithdrawn(msg.sender, to, amount);
    }

    /// @notice After settling, the seller takes back `quantity` lots nobody bought (everything, if the auction failed).
    function mintUnsold(address to, uint32 quantity) external nonReentrant {
        require(msg.sender == _p.creator, "creator");
        require(settled && !cancelled && to != address(0), "not settled");
        uint32 soldNow = failed ? 0 : sold;
        uint32 left = _p.supply - soldNow - unsoldMinted;
        require(quantity > 0 && quantity <= left, "none left");
        unsoldMinted += quantity;
        require(_sendTokens(to, uint256(quantity) * lotSize), "token refused");
        emit UnsoldMinted(to, quantity);
    }

    /// @notice The seller takes back lots the token refused to deliver to their winners (who were refunded).
    function recoverUndelivered(address to) external nonReentrant {
        require(msg.sender == _p.creator && to != address(0), "creator");
        uint32 n = undeliveredLots;
        require(n > 0, "nothing");
        undeliveredLots = 0;
        require(_sendTokens(to, uint256(n) * lotSize), "token refused");
    }

    function withdrawProceeds() external nonReentrant {
        _withdrawProceeds(_p.creator);
    }

    /// @notice The creator's proceeds to another address, for a creator contract that can't take HYPE (audit L-03).
    ///         The relay's gas is still repaid first.
    function withdrawProceedsTo(address to) external nonReentrant {
        require(msg.sender == _p.creator, "creator");
        require(to != address(0), "to");
        _withdrawProceeds(to);
    }

    function _withdrawProceeds(address to) internal {
        uint256 amount = creatorOwed;
        require(amount > 0, "nothing");
        creatorOwed = 0;
        // a gasless sale repays the relay's deposit gas first, once, never more than the proceeds
        uint256 gas = gasOwed - gasRepaid;
        if (gas > amount) gas = amount;
        if (gas > 0) {
            gasRepaid += gas;
            amount -= gas;
            if (!_trySendHype(gasPayee, gas)) amount += gas; // a payee that refuses forfeits it to the seller
        }
        _sendHype(to, amount);
        emit ProceedsWithdrawn(to, amount);
    }

    uint256 public gasRepaid;

    function collectFees() external nonReentrant {
        uint256 amount = feesOwed;
        require(amount > 0, "nothing");
        feesOwed = 0;
        _sendHype(feeRecipient, amount);
        emit FeesCollected(feeRecipient, amount);
    }

    function _credit(uint256 amount) internal {
        uint256 fee = (amount * feeBps) / BPS;
        feesOwed += fee;
        creatorOwed += amount - fee;
    }

    // ───────────────────────────── helpers ─────────────────────────────

    /// Move `amount` tokens to `to` with bounded gas, and check this contract's balance fell by exactly that. False if
    /// the token refused, returned false, or moved a different amount.
    function _sendTokens(address to, uint256 amount) internal returns (bool) {
        return _sendTokens(to, amount, false);
    }

    /// A winner's delivery: all of it reaches `to`, or none of it moves. The exact send runs in a self-call so that a
    /// short arrival is rolled back whole (the caller then refunds) instead of leaving the cut tokens with the winner.
    function _deliver(address to, uint256 amount) internal returns (bool) {
        try this.deliverExact(to, amount) {
            return true;
        } catch {
            return false;
        }
    }

    /// @dev Only this contract calls it, from `_deliver`.
    function deliverExact(address to, uint256 amount) external {
        require(msg.sender == address(this), "self");
        require(_sendTokens(to, amount, true), "short");
    }

    /// With `exactAtRecipient`, also check that `to` received the whole amount, so a buyer is never short-changed by a
    /// token that takes a cut on transfer (team review FS-C-4). Used for deliveries to buyers; a seller taking back
    /// their own token's lots takes whatever its token gives.
    function _sendTokens(address to, uint256 amount, bool exactAtRecipient) internal returns (bool) {
        uint256 before = token.balanceOf(address(this));
        if (before < amount) return false;
        uint256 toBefore = exactAtRecipient ? token.balanceOf(to) : 0;
        (bool ok, bytes memory r) = address(token).call{gas: TRANSFER_GAS}(abi.encodeCall(IERC20Otc.transfer, (to, amount)));
        if (!ok || (r.length > 0 && (r.length < 32 || abi.decode(r, (uint256)) != 1))) return false;
        if (token.balanceOf(address(this)) != before - amount) return false;
        return !exactAtRecipient || token.balanceOf(to) == toBefore + amount;
    }

    function _verify(bytes32[] calldata proof, bytes32 root, bytes32 leaf) internal pure returns (bool) {
        bytes32 h = leaf;
        for (uint256 k; k < proof.length; ++k) {
            bytes32 x = proof[k];
            h = h < x ? keccak256(abi.encode(h, x)) : keccak256(abi.encode(x, h));
        }
        return h == root;
    }

    uint256 internal constant REFUND_SEND_GAS = 100_000;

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

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }
}

/// @title CloakOtcTokenSaleFactory
/// @notice Creates Cloak OTC token-block auctions. The seller lists a token on CloakOtcTokenList (approved to this
///         factory); the factory creates the sale and moves `supply × lotSize` tokens into it in the same transaction,
///         refusing a token that arrives short. The OTC fee (CloakOtcFees: 1% at launch) is fixed into each sale.
contract CloakOtcTokenSaleFactory is CloakOtcFees {
    CloakConfig public immutable config;
    CloakPremiumConfig public immutable premium;
    CloakOtcTokenList public immutable tokens;
    address[] public drops; // the name kept from the drop factories, so one client lists both
    uint256 public constant MAX_DETAILS = 96_000;
    address[] internal _code;

    event DropCreated(uint256 indexed index, address indexed drop, address indexed creator, string name, string symbol);
    event DropDetails(address indexed drop, string details);
    event TokensEscrowed(address indexed drop, address indexed token, uint256 lots, uint256 lotSize);

    constructor(CloakConfig config_, CloakPremiumConfig premium_, CloakOtcTokenList tokens_, address feeOwner_, address feeRecipient_, uint16 feeBps_)
        CloakOtcFees(feeOwner_, feeRecipient_, feeBps_)
    {
        require(address(premium_) != address(0) && address(tokens_) != address(0), "setup");
        config = config_;
        premium = premium_;
        tokens = tokens_;
        _code = CodeStore.store(type(CloakOtcTokenSale).creationCode);
    }

    function createSale(
        CloakDrop.Params memory p,
        IERC20Otc token,
        uint256 lotSize,
        string calldata name,
        string calldata symbol,
        string calldata details
    ) external returns (CloakOtcTokenSale s) {
        require(bytes(details).length <= MAX_DETAILS, "details");
        require(tokens.allowed(address(token)), "token not listed");
        p.creator = msg.sender;
        s = _create(p, token, lotSize, name, symbol, details, msg.sender, address(0), 0);
    }

    // ───────────────────────────── gasless ─────────────────────────────

    /// @notice What a seller signs for a gasless sale (EIP-712): the relay sends it and pays the deposit's gas, and can
    ///         change nothing. `gasOwed` (at most MAX_GAS_OWED) is repaid to the relay from the proceeds, if any.
    bytes32 public constant SALE_TYPEHASH = keccak256(
        "CreateSale(address seller,address token,uint256 lotSize,bytes32 params,bytes32 names,uint256 gasOwed,uint256 nonce,uint256 deadline)"
    );
    uint256 public constant MAX_GAS_OWED = 0.01 ether;
    mapping(address => uint256) public nonces;

    struct Gasless {
        address seller;
        uint256 gasOwed;
        uint256 deadline;
        bytes sig; // the seller's EIP-712 signature over CreateSale
        // EIP-2612 permit for the token, when it has one (deadline 0: the seller approved this factory already)
        uint256 permitDeadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("CloakOtcTokenSaleFactory"),
            keccak256("1"),
            block.chainid,
            address(this)
        ));
    }

    function saleDigest(CloakDrop.Params memory p, address token, uint256 lotSize, string calldata name, string calldata symbol, string calldata details, address seller, uint256 gasOwed, uint256 nonce, uint256 deadline) public view returns (bytes32) {
        p.creator = seller;
        bytes32 h = keccak256(abi.encode(SALE_TYPEHASH, seller, token, lotSize, keccak256(abi.encode(p)), keccak256(abi.encode(name, symbol, details)), gasOwed, nonce, deadline));
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), h));
    }

    /// @notice A sale the seller signed, sent by anyone (Cloak's keeper): the seller needs no gas.
    function createSaleFor(
        CloakDrop.Params memory p,
        IERC20Otc token,
        uint256 lotSize,
        string calldata name,
        string calldata symbol,
        string calldata details,
        Gasless calldata g
    ) external returns (CloakOtcTokenSale s) {
        require(block.timestamp <= g.deadline, "expired");
        require(g.gasOwed <= MAX_GAS_OWED, "gas");
        bytes32 digest = saleDigest(p, address(token), lotSize, name, symbol, details, g.seller, g.gasOwed, nonces[g.seller], g.deadline);
        require(g.seller != address(0) && _recover(digest, g.sig) == g.seller, "signature");
        ++nonces[g.seller];
        if (g.permitDeadline != 0) {
            // a permit sent ahead by someone else is fine: the allowance is what matters
            try IERC20Permit(address(token)).permit(g.seller, address(this), uint256(p.supply) * lotSize, g.permitDeadline, g.v, g.r, g.s) {} catch {}
        }
        s = _create(p, token, lotSize, name, symbol, details, g.seller, msg.sender, g.gasOwed);
    }

    function _create(
        CloakDrop.Params memory p,
        IERC20Otc token,
        uint256 lotSize,
        string calldata name,
        string calldata symbol,
        string calldata details,
        address seller,
        address gasPayee,
        uint256 gasOwed
    ) internal returns (CloakOtcTokenSale s) {
        require(bytes(details).length <= MAX_DETAILS, "details");
        require(tokens.allowed(address(token)), "token not listed");
        p.creator = seller;
        s = CloakOtcTokenSale(payable(CodeStore.create(_code, abi.encode(p, token, lotSize, name, symbol, config, premium, feeBps, feeRecipient, gasPayee, gasOwed))));
        uint256 amount = uint256(p.supply) * lotSize;
        uint256 before = token.balanceOf(address(s));
        require(token.transferFrom(seller, address(s), amount), "transfer");
        // a token that takes a fee on transfer (or moves a different amount) is refused
        require(token.balanceOf(address(s)) - before == amount, "short transfer");
        s.activate();
        drops.push(address(s));
        emit DropCreated(drops.length - 1, address(s), seller, name, symbol);
        emit DropDetails(address(s), details);
        emit TokensEscrowed(address(s), address(token), p.supply, lotSize);
    }

    function dropsCount() external view returns (uint256) {
        return drops.length;
    }

    function codeChunks() external view returns (address[] memory) {
        return _code;
    }

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (v < 27) v += 27;
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(digest, v, r, s);
    }
}

interface IERC20Permit {
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external;
}
