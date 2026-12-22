// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The funds gate as far as a premium sale needs it (CloakFundsGate, contracts-gloam).
interface IHolderGate {
    function createGate(address asset, uint128 threshold, uint64 closesAt) external returns (uint256 gateId);
    function isEligible(uint256 gateId, address wallet) external view returns (bool);
    function confirm(uint256 gateId, address wallet) external;
    function isConfirmed(uint256 gateId, address wallet) external view returns (bool);
}

/**
 * @title CloakPremiumConfig
 * @notice The settings for $CLOAK holders' premium bids (D-02): how much a holder's bid is boosted, and how much $CLOAK
 *         a bidder must hold privately to get it. Launches and drops copy them when they're created, so a change never
 *         touches a sale already running.
 *
 * Holding is proved privately: a funds proof (Gloam's circuit, CloakFundsGate) that the bid's own account holds at
 * least the threshold in a vault, made for that account and that sale only. No snapshot, no public wallet.
 *
 * Changes follow one rule: anything that gives holders more (a higher boost, a lower threshold) waits 3 days in public,
 * then lapses if nobody applies it within 14 days; anything that gives them less applies at once. The owner is Cloak's owner wallet; it can't touch any sale or any
 * money, only these numbers.
 */
contract CloakPremiumConfig {
    uint16 public constant MAX_BOOST_BPS = 3_000; // 30%, as CloakDrop's
    uint256 public constant DELAY = 3 days;
    /// @notice How long queued numbers can be applied once their wait is over. After that they lapse.
    uint256 public constant GRACE = 14 days;

    /// @notice $CLOAK.
    address public immutable token;
    /// @notice The funds gate holders prove through.
    IHolderGate public immutable gate;

    address public owner;
    address public pendingOwner;
    uint16 public boostBps;
    uint128 public threshold;

    uint16 public queuedBoostBps;
    uint128 public queuedThreshold;
    uint256 public queuedAt; // 0: nothing queued

    event Changed(uint16 boostBps, uint128 threshold);
    event Queued(uint16 boostBps, uint128 threshold, uint256 at);
    event QueueCleared();
    event OwnerOffered(address to);
    event OwnerChanged(address to);

    error NotOwner();
    error BadValue();
    error TooEarly();
    error Expired();
    error NothingQueued();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address token_, address gate_, address owner_, uint16 boostBps_, uint128 threshold_) {
        if (token_ == address(0) || gate_ == address(0) || owner_ == address(0)) revert BadValue();
        if (boostBps_ > MAX_BOOST_BPS || threshold_ == 0) revert BadValue();
        token = token_;
        gate = IHolderGate(gate_);
        owner = owner_;
        boostBps = boostBps_;
        threshold = threshold_;
        emit Changed(boostBps_, threshold_);
    }

    /// @notice What a sale created now copies: the boost (0: no premium) and the threshold.
    function current() external view returns (uint16, uint128) {
        return (boostBps, threshold);
    }

    /// @notice Give holders less, at once: a lower boost (0 turns premium off) and/or a higher threshold. Clears any
    ///         queued change, which was queued against the old numbers.
    function tighten(uint16 boostBps_, uint128 threshold_) external onlyOwner {
        if (boostBps_ > boostBps || threshold_ < threshold) revert BadValue();
        boostBps = boostBps_;
        threshold = threshold_;
        if (queuedAt != 0) {
            queuedAt = 0;
            emit QueueCleared();
        }
        emit Changed(boostBps_, threshold_);
    }

    /// @notice Queue new numbers that give holders more; they apply 3 days from now. Queuing again replaces it.
    function queue(uint16 boostBps_, uint128 threshold_) external onlyOwner {
        if (boostBps_ > MAX_BOOST_BPS || threshold_ == 0) revert BadValue();
        queuedBoostBps = boostBps_;
        queuedThreshold = threshold_;
        queuedAt = block.timestamp;
        emit Queued(boostBps_, threshold_, block.timestamp);
    }

    /// @notice Drop a queued change.
    function cancelQueued() external onlyOwner {
        if (queuedAt == 0) revert NothingQueued();
        queuedAt = 0;
        emit QueueCleared();
    }

    /// @notice Apply the queued numbers once 3 days have passed, within the 14 days after that. Anyone may call it.
    function applyQueued() external {
        if (queuedAt == 0) revert NothingQueued();
        if (block.timestamp < queuedAt + DELAY) revert TooEarly();
        if (block.timestamp > queuedAt + DELAY + GRACE) revert Expired();
        boostBps = queuedBoostBps;
        threshold = queuedThreshold;
        queuedAt = 0;
        emit Changed(boostBps, threshold);
    }

    function offerOwner(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnerOffered(to);
    }

    function acceptOwner() external {
        if (msg.sender != pendingOwner || msg.sender == address(0)) revert NotOwner();
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnerChanged(msg.sender);
    }
}
