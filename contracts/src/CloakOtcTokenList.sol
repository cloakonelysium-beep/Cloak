// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CloakOtcTokenList
/// @notice Which tokens Cloak OTC may sell (docs/specs/OTC.md, Bob's decision Dec 9: Cloak launches and tokens listed
///         in Cloak's ecosystem vault or Gloam's vault, until the audit). Read by the OTC factories when a sale or deal
///         is created; a sale already made isn't touched by a later change.
///
///  ADD     — `queueAdd` then `applyAdd` after 3 days, within 14: loosening waits in public (D-16) and lapses.
///  REMOVE  — `remove`, instant: tightening never waits.
///  OWNER   — two steps (`offerOwner`, `acceptOwner`).
contract CloakOtcTokenList {
    uint256 public constant DELAY = 3 days;
    /// @notice How long a queued token can be added once its wait is over. After that it lapses: queue it again.
    uint256 public constant GRACE = 14 days;

    address public owner;
    address public pendingOwner;
    mapping(address => bool) public allowed;
    /// @notice When a queued token may be added (0: nothing queued).
    mapping(address => uint256) public addableAt;

    event AddQueued(address indexed token, uint256 at);
    event AddCancelled(address indexed token);
    event Added(address indexed token);
    event Removed(address indexed token);
    event OwnerOffered(address indexed to);
    event OwnerChanged(address indexed from, address indexed to);

    modifier onlyOwner() {
        require(msg.sender == owner, "owner");
        _;
    }

    constructor(address owner_, address[] memory initial) {
        require(owner_ != address(0), "owner");
        owner = owner_;
        for (uint256 i; i < initial.length; ++i) {
            require(initial[i].code.length > 0, "token");
            allowed[initial[i]] = true;
            emit Added(initial[i]);
        }
    }

    function queueAdd(address token) external onlyOwner {
        require(token.code.length > 0 && !allowed[token], "token");
        addableAt[token] = block.timestamp + DELAY;
        emit AddQueued(token, block.timestamp + DELAY);
    }

    function cancelAdd(address token) external onlyOwner {
        require(addableAt[token] != 0, "nothing");
        addableAt[token] = 0;
        emit AddCancelled(token);
    }

    function applyAdd(address token) external {
        uint256 at = addableAt[token];
        require(at != 0 && block.timestamp >= at, "too early");
        require(block.timestamp <= at + GRACE, "lapsed");
        addableAt[token] = 0;
        allowed[token] = true;
        emit Added(token);
    }

    function remove(address token) external onlyOwner {
        require(allowed[token] || addableAt[token] != 0, "not listed");
        allowed[token] = false;
        addableAt[token] = 0;
        emit Removed(token);
    }

    function offerOwner(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnerOffered(to);
    }

    function acceptOwner() external {
        require(msg.sender == pendingOwner && msg.sender != address(0), "pending");
        emit OwnerChanged(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }
}

/// @title CloakOtcFees
/// @notice One OTC fee, in basis points, for one factory. Raising it waits 3 days in public (and lapses 14 days later); lowering is instant. Read
///         by each sale or deal when it is created, kept for that sale's whole life.
abstract contract CloakOtcFees {
    uint256 public constant FEE_DELAY = 3 days;
    /// @notice How long a queued fee can be applied once its wait is over. After that it lapses.
    uint256 public constant FEE_GRACE = 14 days;
    uint16 public constant MAX_FEE_BPS = 300;

    address public feeOwner;
    address public feeRecipient;
    uint16 public feeBps;
    uint16 public queuedFeeBps;
    uint256 public feeAt;

    event FeeQueued(uint16 bps, uint256 at);
    event FeeSet(uint16 bps);
    event FeeCancelled();
    event FeeRecipientSet(address to);

    constructor(address owner_, address recipient_, uint16 bps_) {
        require(owner_ != address(0) && recipient_ != address(0) && bps_ <= MAX_FEE_BPS, "fees");
        feeOwner = owner_;
        feeRecipient = recipient_;
        feeBps = bps_;
    }

    function queueFee(uint16 bps) external {
        require(msg.sender == feeOwner, "owner");
        require(bps <= MAX_FEE_BPS, "bps");
        queuedFeeBps = bps;
        feeAt = block.timestamp + FEE_DELAY;
        emit FeeQueued(bps, feeAt);
    }

    function applyFee() external {
        require(feeAt != 0 && block.timestamp >= feeAt, "too early");
        require(block.timestamp <= feeAt + FEE_GRACE, "lapsed");
        feeBps = queuedFeeBps;
        queuedFeeBps = 0;
        feeAt = 0;
        emit FeeSet(feeBps);
    }

    function lowerFee(uint16 bps) external {
        require(msg.sender == feeOwner, "owner");
        require(bps < feeBps, "not lower");
        feeBps = bps;
        // a queued change was announced against the old fee: lowering cancels it, or anyone could still apply the
        // raise after the owner lowered (audit M-06). Queue it again if it is still wanted.
        if (feeAt != 0) {
            queuedFeeBps = 0;
            feeAt = 0;
            emit FeeCancelled();
        }
        emit FeeSet(bps);
    }

    /// @notice Drop a queued fee change without lowering the current fee (audit M-06).
    function cancelFee() external {
        require(msg.sender == feeOwner, "owner");
        require(feeAt != 0, "nothing");
        queuedFeeBps = 0;
        feeAt = 0;
        emit FeeCancelled();
    }

    /// @notice Where fees go. The recipient is Cloak's treasury; moving it is the owner's call (it never touches a sale's
    ///         buyers or seller, only where the fee lands).
    function setFeeRecipient(address to) external {
        require(msg.sender == feeOwner && to != address(0), "owner");
        feeRecipient = to;
        emit FeeRecipientSet(to);
    }
}
