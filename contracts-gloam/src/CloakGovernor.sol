// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IGloamVault} from "gloam/GloamVaultSwap.sol";

interface IERC20Gov {
    function balanceOf(address) external view returns (uint256);
    function totalSupply() external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function approve(address, uint256) external returns (bool);
}

/// @notice $CLOAK on Montra pays its holders HYPE; the governor claims what its locked $CLOAK earns.
interface IHolderRewardsGov {
    function claimRewards() external returns (uint256);
}

interface IBurnerGov {
    function burn() external returns (uint256, uint256);
}

interface IFeeBpsGov {
    function withdrawFeeBps() external view returns (uint16);
}

/// @notice One private governance action's own address. The vault's unshield proof names it as `to`, so everything in
///         the action's key (the note, the owner key, the action itself) is bound by the proof. Only its factory can
///         move what it holds.
contract GovAccount {
    address public immutable factory;

    constructor() {
        factory = msg.sender;
    }

    function run(address target, bytes calldata data) external returns (bytes memory ret) {
        require(msg.sender == factory, "factory");
        bool ok;
        (ok, ret) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}

/**
 * @title CloakGovernor
 * @notice $CLOAK governance by conviction voting (Polkadot's model, scaled down), from private balances only.
 *
 * Every proposal, deposit and vote is a note of $CLOAK spent from the vault (Gloam's) to a one-time account whose
 * CREATE2 address is derived from its Key: the note, the owner key, a fallback and the action (propose this content,
 * place a decision deposit on that proposal, vote this way with this conviction). The unshield proof names that
 * address, so a copier can't change any of it. The governor takes what arrived (the note less the vault's fee) and
 * holds it until the action's lock ends, then puts it back into the vault as new notes the owner key signs for. No
 * wallet ever acts: the relay sends everything, so the public sees the action and the amount, never who.
 *
 * Rules (per proposal, snapshot at submission):
 *  - a submission deposit opens a proposal and is burned at once, whatever happens to the proposal (D-12: opening
 *    one costs skin in the game); what the note brought above the deposit stays the proposer's;
 *  - a decision deposit (anyone, from a private balance) starts it deciding; back if it passes or is cancelled,
 *    burned if it's rejected or killed; without one within `decideTimeout` the proposal expires;
 *  - at most `maxDeciding` decide at once, the rest queue in order;
 *  - votes: Aye, Nay or Abstain, weighted by conviction (0.1x with no lock, then 1x..6x for 1..32 lock periods);
 *  - it passes when, after the voting period, Ayes beat `minApprovalBps` of Aye+Nay (conviction-weighted) and
 *    Aye+Abstain reach `minSupportBps` of $CLOAK's supply, and that has held for `confirmPeriod`; a proposal that
 *    becomes passing late keeps voting open until it has held that long (or stops passing);
 *  - a winning vote with conviction stays locked for its lock periods after the end; every other vote is free at the
 *    end, and a removed vote at once.
 *
 * The guardian (Cloak's owner wallet) can cancel or kill a proposal with a public reason, lower the cap on what the
 * governor holds, and change the rules after a public delay. It can't move anyone's $CLOAK: every way out of the
 * governor is a note back into the vault or a transfer the owner key signed, except the burns the rules above name.
 * Results bind by process in v1: the guardian carries out what passes.
 *
 * Lockers earn the HYPE on their locked $CLOAK (D-17). $CLOAK pays its holders HYPE, and the governor holds every
 * action's $CLOAK, so each action earns its share of every bit of HYPE that reaches the governor while its $CLOAK is
 * here: its amount times how long it was held, by a reward-per-locked-token index. Before any change to what's held,
 * the governor claims from $CLOAK, so a share is counted before the $CLOAK leaves. An action's HYPE is paid with its
 * $CLOAK: at release, as HYPE notes into the vault the owner key signed for, or at exit, to the same address. Every
 * action is its own one-time account, so nobody learns who earned what. HYPE that arrives while nothing is held waits
 * for the next lockers.
 */
contract CloakGovernor {
    // ───────────────────────────── types ─────────────────────────────

    struct Spend {
        bytes proof;
        bytes32 root;
        bytes32 nullifier;
        uint256 amount;
    }

    /// @notice A private action's key. `action` is actionPropose/actionDecide/actionVote; `exitAfter` 0 turns the
    ///         timeout exit off.
    struct Key {
        bytes32 nullifier;
        uint256 amount;
        address ownerKey;
        address fallbackTo;
        uint256 exitAfter;
        bytes32 action;
    }

    /// @notice A note back into the vault (its shield proof binds the commitment to the amount).
    struct Deposit {
        bytes proof;
        bytes32 commitment;
        uint256 amount;
    }

    struct Params {
        uint128 submissionDeposit;
        uint128 decisionDeposit;
        uint32 decideTimeout;
        uint32 votingPeriod;
        uint32 confirmPeriod;
        uint32 enactDelay;
        uint32 lockPeriod;
        uint16 maxDeciding;
        uint16 minApprovalBps;
        uint16 minSupportBps;
    }

    enum State {
        None,
        Submitted,
        Queued,
        Deciding,
        Approved,
        Rejected,
        Expired,
        Cancelled,
        Killed
    }

    enum Kind {
        None,
        Propose,
        Decide,
        Vote
    }

    enum Choice {
        None,
        Aye,
        Nay,
        Abstain
    }

    struct Proposal {
        State state;
        uint64 submittedAt;
        uint64 decidingAt;
        uint64 endsAt;
        uint64 confirmingSince;
        uint64 finishedAt;
        uint64 enactAt;
        address proposer;
        uint256 seeded; // decision deposit counted so far, from every seeder (never above the deposit)
        uint256 seeders; // how many accounts added to it
        bytes32 content;
        uint256 ayes;
        uint256 nays;
        uint256 support;
        Params p;
    }

    struct Position {
        Kind kind;
        Choice choice;
        uint8 conviction;
        bool removed;
        uint256 proposalId;
        uint256 amount; // what the governor holds for this account (what goes back)
        uint256 votedAmount; // a vote's counted amount, or the part of a seed counted toward the decision deposit
    }

    // ───────────────────────────── state ─────────────────────────────

    IERC20Gov public immutable cloak;
    IGloamVault public immutable vault;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// @notice Where burned deposits go (CloakBurner: it burns what it holds, and nothing leaves it otherwise).
    address public immutable burner;
    uint256 public constant PARAMS_DELAY = 3 days;
    /// @notice How long queued rules can be applied once their wait is over. After that they lapse.
    uint256 public constant PARAMS_GRACE = 14 days;
    uint8 public constant MAX_CONVICTION = 6;

    bytes32 private constant PROPOSE = keccak256("cloak.gov.propose.v1");
    bytes32 private constant DECIDE = keccak256("cloak.gov.decide.v1");
    bytes32 private constant VOTE = keccak256("cloak.gov.vote.v1");
    bytes32 private constant REVOTE_DOMAIN = keccak256("cloak.gov.revote.v1");
    bytes32 private constant REMOVE_DOMAIN = keccak256("cloak.gov.remove.v1");
    bytes32 private constant FINISH_DOMAIN = keccak256("cloak.gov.finish.v1");
    bytes32 private constant EXIT_DOMAIN = keccak256("cloak.gov.exit.v1");
    /// @notice The one GovAccount every action's account runs (each account is an EIP-1167 proxy to it). Made in the
    ///         constructor, so its factory, the only address its `run` answers, is this governor. Keeping GovAccount's
    ///         own code out of this contract's runtime code keeps the governor under Elysium's 24,576-byte limit.
    address public immutable accountImpl;
    /// @notice The init code hash of an action's account (an EIP-1167 proxy to `accountImpl`), for `accountFor`.
    bytes32 public immutable ACCOUNT_CODE_HASH;

    address public guardian;
    address public pendingGuardian;
    Params public params;
    Params public queuedParams;
    uint256 public queuedParamsAt; // 0: none queued
    /// @notice Most $CLOAK the governor may hold. The guardian lowers it at once; raising it goes with the rules.
    uint256 public maxLocked;
    uint256 public queuedMaxLocked;
    uint256 public totalLocked;

    Proposal[] internal _proposals;
    mapping(address => Position) public positions;
    /// @notice Owner-signed changes made per account (each signature names the next nonce).
    mapping(address => uint256) public nonces;
    uint256 public deciding;
    uint256[] internal _queue;
    uint256 public queueHead;

    /// @notice HYPE earned per locked $CLOAK so far, scaled by REWARD_SCALE.
    uint256 public rewardPerLocked;
    /// @notice The HYPE balance already counted into rewardPerLocked (what's owed plus rounding dust); anything above
    ///         it is new.
    uint256 public hypeCounted;
    uint256 public constant REWARD_SCALE = 1e27;
    /// @notice rewardPerLocked when an action's HYPE was last brought up to date.
    mapping(address => uint256) public rewardIndexOf;
    /// @notice HYPE an action has earned and not been paid, as of its last update (rewardsOf adds what's accrued since).
    mapping(address => uint256) public rewardsOwed;

    uint256 private _entered;

    event Proposed(uint256 indexed id, address indexed account, bytes32 content, string uri, uint256 deposit);
    /// @notice `counted` is the part of `deposit` that went toward the decision deposit, `seeded` the total so far.
    ///         `started` once the deposit is full: the proposal then starts deciding, or `queued` when slots are full.
    event DecisionDeposit(uint256 indexed id, address indexed account, uint256 deposit, uint256 counted, uint256 seeded, bool started, bool queued);
    event DecidingStarted(uint256 indexed id, uint64 endsAt);
    event Voted(uint256 indexed id, address indexed account, Choice choice, uint8 conviction, uint256 amount);
    event VoteRemoved(uint256 indexed id, address indexed account);
    event Finished(uint256 indexed id, State state, uint256 ayes, uint256 nays, uint256 support, uint64 enactAt);
    event Expired(uint256 indexed id);
    event Cancelled(uint256 indexed id, string reason);
    event Killed(uint256 indexed id, string reason);
    event Burned(uint256 indexed id, address indexed account, uint256 amount);
    event Released(address indexed account, uint256 amount, uint256 notes);
    event Exited(address indexed account, address indexed to, uint256 amount);
    event HolderRewardsCounted(uint256 hype, uint256 rewardPerLocked);
    event RewardsPaid(address indexed account, address indexed to, uint256 hype, uint256 notes);
    event ParamsQueued(Params p, uint256 maxLocked, uint256 at);
    event ParamsApplied(Params p, uint256 maxLocked);
    event MaxLockedLowered(uint256 maxLocked);
    event GuardianOffered(address to);
    event GuardianChanged(address to);

    error Reentrancy();
    error BadKey();
    error BadAction();
    error BadState();
    error BadParams();
    error BadSignature();
    error NotGuardian();
    error TooEarly();
    error TooLate();
    error Short(uint256 have, uint256 want);
    error OverCap();
    error Locked(uint256 until);
    error NotSpent();

    modifier nonReentrant() {
        if (_entered == 1) revert Reentrancy();
        _entered = 1;
        _;
        _entered = 0;
    }

    modifier onlyGuardian() {
        if (msg.sender != guardian) revert NotGuardian();
        _;
    }

    constructor(
        address cloak_,
        address vault_,
        address burner_,
        address guardian_,
        Params memory p,
        uint256 maxLocked_
    ) {
        if (
            cloak_ == address(0) || vault_ == address(0) || burner_ == address(0) || guardian_ == address(0)
        ) {
            revert BadParams();
        }
        _check(p);
        cloak = IERC20Gov(cloak_);
        vault = IGloamVault(vault_);
        burner = burner_;
        guardian = guardian_;
        params = p;
        maxLocked = maxLocked_;
        address impl = address(new GovAccount());
        accountImpl = impl;
        ACCOUNT_CODE_HASH = keccak256(_accountCode(impl));
    }

    // ───────────────────────────── keys and actions ─────────────────────────────

    function actionPropose(bytes32 content) public pure returns (bytes32) {
        return keccak256(abi.encode(PROPOSE, content));
    }

    function actionDecide(uint256 id) public pure returns (bytes32) {
        return keccak256(abi.encode(DECIDE, id));
    }

    function actionVote(uint256 id, Choice choice, uint8 conviction) public pure returns (bytes32) {
        return keccak256(abi.encode(VOTE, id, choice, conviction));
    }

    /// @notice The address an action's unshield proof must name as `to`.
    function accountFor(Key calldata k) public view returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), keccak256(abi.encode(k)), ACCOUNT_CODE_HASH)))));
    }

    // ───────────────────────────── actions (anyone sends them; the relay does) ─────────────────────────────

    /// @notice Open a proposal with a submission deposit, which is burned here and now (D-12). `content` is the hash
    ///         of the text at `uri`.
    function propose(Spend calldata s, Key calldata k, bytes32 content, string calldata uri) external nonReentrant returns (uint256 id) {
        if (k.action != actionPropose(content) || content == bytes32(0)) revert BadAction();
        (address account, uint256 amount) = _take(s, k);
        Params memory p = params;
        if (amount < p.submissionDeposit) revert Short(amount, p.submissionDeposit);
        id = _proposals.length;
        Proposal storage pr = _proposals.push();
        pr.state = State.Submitted;
        pr.submittedAt = uint64(block.timestamp);
        pr.proposer = account;
        pr.content = content;
        pr.p = p;
        positions[account] = Position(Kind.Propose, Choice.None, 0, false, id, amount, 0);
        emit Proposed(id, account, content, uri, amount);
        _burnDeposit(id, account, p.submissionDeposit);
    }

    /// @notice Place a proposal's decision deposit; it starts deciding, or queues when `maxDeciding` are deciding.
    /// @notice Add to a proposal's decision deposit. Anyone can seed it, in any amount, until it is full; the vote
    ///         starts (or queues) when it fills. Each seeder's share comes back if the proposal passes, is cancelled,
    ///         or the deposit isn't filled before the decide timeout. If it is rejected or killed, the counted part of
    ///         every seed is burned. What a seed brings above the remaining deposit is never counted and always comes
    ///         back.
    function placeDecisionDeposit(Spend calldata s, Key calldata k, uint256 id) external nonReentrant {
        if (k.action != actionDecide(id)) revert BadAction();
        Proposal storage pr = _proposals[id];
        if (pr.state != State.Submitted) revert BadState();
        if (block.timestamp > pr.submittedAt + pr.p.decideTimeout) revert TooLate();
        (address account, uint256 amount) = _take(s, k);
        uint256 left = pr.p.decisionDeposit - pr.seeded;
        uint256 counted = amount < left ? amount : left;
        pr.seeded += counted;
        pr.seeders++;
        positions[account] = Position(Kind.Decide, Choice.None, 0, false, id, amount, counted);
        bool started = pr.seeded >= pr.p.decisionDeposit;
        bool isQueued;
        if (started) {
            isQueued = deciding >= params.maxDeciding;
            if (isQueued) {
                pr.state = State.Queued;
                _queue.push(id);
            } else {
                _startDeciding(id);
            }
        }
        emit DecisionDeposit(id, account, amount, counted, pr.seeded, started, isQueued);
    }

    function vote(Spend calldata s, Key calldata k, uint256 id, Choice choice, uint8 conviction) external nonReentrant {
        if (k.action != actionVote(id, choice, conviction)) revert BadAction();
        _checkVote(choice, conviction);
        Proposal storage pr = _proposals[id];
        if (!_open(pr)) revert BadState();
        (address account, uint256 amount) = _take(s, k);
        positions[account] = Position(Kind.Vote, choice, conviction, false, id, amount, amount);
        _tally(pr, choice, conviction, amount, true);
        emit Voted(id, account, choice, conviction, amount);
    }

    function revoteDigest(address account, Choice choice, uint8 conviction, uint256 nonce) public view returns (bytes32) {
        return keccak256(abi.encode(REVOTE_DOMAIN, block.chainid, address(this), account, choice, conviction, nonce));
    }

    /// @notice Change a vote while voting is open, as the owner key signed.
    function revote(Key calldata k, Choice choice, uint8 conviction, bytes calldata sig) external nonReentrant {
        address account = accountFor(k);
        Position storage pos = positions[account];
        if (pos.kind != Kind.Vote || pos.removed) revert BadState();
        _checkVote(choice, conviction);
        _checkSigned(revoteDigest(account, choice, conviction, nonces[account]), sig, k.ownerKey);
        nonces[account]++;
        Proposal storage pr = _proposals[pos.proposalId];
        if (!_open(pr)) revert BadState();
        // audit M-03: take the old vote out without judging the half-way tally, so a revote can't reset the clock
        _applyTally(pr, pos.choice, pos.conviction, pos.votedAmount, false);
        pos.choice = choice;
        pos.conviction = conviction;
        _tally(pr, choice, conviction, pos.votedAmount, true);
        emit Voted(pos.proposalId, account, choice, conviction, pos.votedAmount);
    }

    function removeDigest(address account, uint256 nonce) public view returns (bytes32) {
        return keccak256(abi.encode(REMOVE_DOMAIN, block.chainid, address(this), account, nonce));
    }

    /// @notice Take a vote back while voting is open, as the owner key signed. Its $CLOAK is free at once.
    function removeVote(Key calldata k, bytes calldata sig) external nonReentrant {
        address account = accountFor(k);
        Position storage pos = positions[account];
        if (pos.kind != Kind.Vote || pos.removed) revert BadState();
        _checkSigned(removeDigest(account, nonces[account]), sig, k.ownerKey);
        nonces[account]++;
        Proposal storage pr = _proposals[pos.proposalId];
        if (!_open(pr)) revert BadState();
        _tally(pr, pos.choice, pos.conviction, pos.votedAmount, false);
        pos.removed = true;
        emit VoteRemoved(pos.proposalId, account);
    }

    // ───────────────────────────── lifecycle (anyone) ─────────────────────────────

    /// @notice End a proposal whose voting is over: approved, or rejected. Then the next queued one starts.
    function finish(uint256 id) external nonReentrant {
        Proposal storage pr = _proposals[id];
        if (pr.state != State.Deciding) revert BadState();
        if (block.timestamp < pr.endsAt) revert TooEarly();
        bool pass = _passing(pr);
        if (pass) {
            if (pr.confirmingSince == 0) {
                // passing now but nothing recorded it (the supply fell): it starts confirming here
                pr.confirmingSince = uint64(block.timestamp);
                return;
            }
            if (block.timestamp < pr.confirmingSince + pr.p.confirmPeriod) revert TooEarly();
            pr.state = State.Approved;
            pr.enactAt = uint64(block.timestamp + pr.p.enactDelay);
        } else {
            pr.state = State.Rejected; // every seed's counted part is now forfeit (_forfeit)
        }
        pr.finishedAt = uint64(block.timestamp);
        emit Finished(id, pr.state, pr.ayes, pr.nays, pr.support, pr.enactAt);
        _freeSlot();
    }

    /// @notice A proposal nobody placed a decision deposit on in time expires (its submission deposit was burned when
    ///         it opened).
    function expire(uint256 id) external nonReentrant {
        Proposal storage pr = _proposals[id];
        if (pr.state != State.Submitted) revert BadState();
        if (block.timestamp <= pr.submittedAt + pr.p.decideTimeout) revert TooEarly();
        pr.state = State.Expired;
        pr.finishedAt = uint64(block.timestamp);
        emit Expired(id);
    }

    /// @notice Start the next queued proposal when a slot is free (finish, cancel and kill do this already).
    function advance() external nonReentrant {
        _fillSlots();
    }

    // ───────────────────────────── guardian ─────────────────────────────

    /// @notice Stop a proposal; the decision deposit and every vote come back (the submission deposit was burned when
    ///         it opened).
    function cancel(uint256 id, string calldata reason) external nonReentrant onlyGuardian {
        Proposal storage pr = _proposals[id];
        State st = pr.state;
        if (st != State.Submitted && st != State.Queued && st != State.Deciding) revert BadState();
        pr.state = State.Cancelled;
        pr.finishedAt = uint64(block.timestamp);
        emit Cancelled(id, reason);
        if (st == State.Deciding) _freeSlot();
    }

    /// @notice Stop a proposal as spam or malicious: its decision deposit is burned too, votes come back.
    function kill(uint256 id, string calldata reason) external nonReentrant onlyGuardian {
        Proposal storage pr = _proposals[id];
        State st = pr.state;
        if (st != State.Submitted && st != State.Queued && st != State.Deciding) revert BadState();
        pr.state = State.Killed;
        pr.finishedAt = uint64(block.timestamp);
        emit Killed(id, reason); // every seed's counted part is now forfeit (_forfeit)
        if (st == State.Deciding) _freeSlot();
    }

    /// @notice Queue new rules (and cap); they apply after PARAMS_DELAY (and lapse PARAMS_GRACE later), to proposals
    ///         submitted after that.
    function queueParams(Params calldata p, uint256 maxLocked_) external onlyGuardian {
        _check(p);
        queuedParams = p;
        queuedMaxLocked = maxLocked_;
        queuedParamsAt = block.timestamp;
        emit ParamsQueued(p, maxLocked_, block.timestamp);
    }

    function applyParams() external {
        if (queuedParamsAt == 0) revert BadState();
        if (block.timestamp < queuedParamsAt + PARAMS_DELAY) revert TooEarly();
        if (block.timestamp > queuedParamsAt + PARAMS_DELAY + PARAMS_GRACE) revert TooLate();
        params = queuedParams;
        maxLocked = queuedMaxLocked;
        queuedParamsAt = 0;
        emit ParamsApplied(params, maxLocked);
        _fillSlots();
    }

    /// @notice Lower the cap at once (new actions above it are refused; nothing held moves).
    function lowerMaxLocked(uint256 to) external onlyGuardian {
        if (to >= maxLocked) revert BadParams();
        maxLocked = to;
        // The brake must hold: rules queued before it (with a higher cap) can't be applied by anyone afterwards.
        queuedParamsAt = 0;
        emit MaxLockedLowered(to);
    }

    function offerGuardian(address to) external onlyGuardian {
        pendingGuardian = to;
        emit GuardianOffered(to);
    }

    function acceptGuardian() external {
        if (msg.sender != pendingGuardian || msg.sender == address(0)) revert NotGuardian();
        guardian = msg.sender;
        pendingGuardian = address(0);
        emit GuardianChanged(msg.sender);
    }

    // ───────────────────────────── getting $CLOAK back ─────────────────────────────

    function finishDigest(address account, Deposit[] calldata ds, Deposit[] calldata hype) public view returns (bytes32) {
        return keccak256(abi.encode(FINISH_DOMAIN, block.chainid, address(this), account, nonces[account], _depositsHash(ds), _depositsHash(hype)));
    }

    /**
     * @notice Put an action's $CLOAK back into the vault as exactly the notes `ds`, and its HYPE as the notes `hype`, as
     *         the owner key signed, once it's free. Anyone can send it. What the notes don't cover stays for a later
     *         release or exit. If the vault won't take it yet (its caps), this reverts and both wait here.
     */
    function release(Key calldata k, Deposit[] calldata ds, Deposit[] calldata hype, bytes calldata sig) external nonReentrant {
        address account = accountFor(k);
        _checkSigned(finishDigest(account, ds, hype), sig, k.ownerKey);
        nonces[account]++;
        _collect();
        _forfeit(account);
        Position storage pos = positions[account];
        _checkFree(pos);
        _settle(account);
        uint256 total;
        for (uint256 i = 0; i < ds.length; i++) total += ds[i].amount;
        // audit H-01: the position pays first; anything else at the account (a note spent alone and never acted on, or
        // a stranger's top-up) is pulled only for the part the position doesn't cover, and is never counted as locked
        uint256 extra = cloak.balanceOf(account);
        if (total > pos.amount + extra) revert Short(pos.amount + extra, total);
        uint256 fromPos = total < pos.amount ? total : pos.amount;
        pos.amount -= fromPos;
        totalLocked -= fromPos;
        if (total > fromPos) _pullExtra(k, account, total - fromPos);
        cloak.approve(address(vault), total);
        for (uint256 i = 0; i < ds.length; i++) vault.shieldBound(address(cloak), ds[i].amount, ds[i].commitment, ds[i].proof);
        cloak.approve(address(vault), 0);
        emit Released(account, total, ds.length);
        if (hype.length > 0) {
            uint256 paid;
            for (uint256 i = 0; i < hype.length; i++) paid += hype[i].amount;
            uint256 owed = rewardsOwed[account];
            if (paid > owed) revert Short(owed, paid);
            rewardsOwed[account] = owed - paid;
            hypeCounted -= paid;
            for (uint256 i = 0; i < hype.length; i++) {
                vault.shieldBound{value: hype[i].amount}(address(0), hype[i].amount, hype[i].commitment, hype[i].proof);
            }
            emit RewardsPaid(account, address(vault), paid, hype.length);
        }
    }

    function exitDigest(address account, address to, uint256 nonce) public view returns (bytes32) {
        return keccak256(abi.encode(EXIT_DOMAIN, block.chainid, address(this), account, to, nonce));
    }

    /// @notice The owner key sends an action's free $CLOAK to `to`, in the clear (its own choice).
    function exit(Key calldata k, address to, bytes calldata sig) external nonReentrant {
        address account = accountFor(k);
        _checkSigned(exitDigest(account, to, nonces[account]), sig, k.ownerKey);
        nonces[account]++;
        _collect();
        _exit(k, account, to);
    }

    /// @notice After the key's timeout (if it set one), anyone may send its free $CLOAK to the key's fallback.
    function exitAfterTimeout(Key calldata k) external nonReentrant {
        if (k.exitAfter == 0 || block.timestamp < k.exitAfter) revert TooEarly();
        _collect();
        _exit(k, accountFor(k), k.fallbackTo);
    }

    /// @notice Burn a seed's forfeit part now (a rejected or killed proposal). Anyone may call it, so forfeit $CLOAK
    ///         never waits on its owner. Release and exit do the same first.
    function burnForfeited(address account) external nonReentrant {
        _collect();
        if (!_forfeit(account)) revert BadState();
    }

    // ───────────────────────────── holder rewards (D-17) ─────────────────────────────

    /// @notice HYPE arrives from $CLOAK's holder rewards (claimed here, or sent).
    receive() external payable {}

    /// @notice Claim what the governor's $CLOAK has earned and count it for the actions holding $CLOAK now. Anyone may
    ///         call it (the keeper does, so rewards are counted often); every change to what's held does it first.
    function collectHolderRewards() external nonReentrant {
        _collect();
    }

    /// @notice HYPE an action has earned and not been paid, up to the last count (collectHolderRewards brings it up
    ///         to now).
    function rewardsOf(address account) public view returns (uint256) {
        uint256 idx = rewardPerLocked;
        uint256 bal = address(this).balance;
        if (bal > hypeCounted && totalLocked > 0) idx += ((bal - hypeCounted) * REWARD_SCALE) / totalLocked;
        return rewardsOwed[account] + (positions[account].amount * (idx - rewardIndexOf[account])) / REWARD_SCALE;
    }

    // ───────────────────────────── views ─────────────────────────────

    /// @notice An action's position, as one struct.
    function positionOf(address account) external view returns (Position memory) {
        return positions[account];
    }

    function proposalCount() external view returns (uint256) {
        return _proposals.length;
    }

    function proposal(uint256 id) external view returns (Proposal memory) {
        return _proposals[id];
    }

    function queued() external view returns (uint256[] memory out) {
        out = new uint256[](_queue.length - queueHead);
        for (uint256 i = 0; i < out.length; i++) out[i] = _queue[queueHead + i];
    }

    /// @notice Whether a proposal would pass if voting ended now.
    function passing(uint256 id) external view returns (bool) {
        return _passing(_proposals[id]);
    }

    /// @notice When an action's $CLOAK is free (0: now; type(uint256).max: not yet known, the proposal is still on).
    function freeAt(address account) public view returns (uint256) {
        return _freeAtPos(positions[account]);
    }

    /// @notice $CLOAK's supply less what sits at the dead address and in the burner waiting to be burned: what support
    ///         is measured against.
    function circulating() public view returns (uint256) {
        return cloak.totalSupply() - cloak.balanceOf(DEAD) - cloak.balanceOf(burner);
    }

    /// @notice A vote's weight for `amount` at `conviction`: 0.1x, 1x, 2x .. 6x.
    function weight(uint256 amount, uint8 conviction) public pure returns (uint256) {
        if (conviction == 0) return amount / 10;
        return amount * conviction;
    }

    // ───────────────────────────── internals ─────────────────────────────

    function _periods(uint8 c) private pure returns (uint256) {
        return c == 0 ? 0 : 1 << (c - 1); // 1, 2, 4, 8, 16, 32
    }

    function _check(Params memory p) private pure {
        if (
            p.votingPeriod < 1 hours || p.votingPeriod > 90 days || p.confirmPeriod > p.votingPeriod || p.decideTimeout < 1 hours
                || p.decideTimeout > 30 days || p.enactDelay > 30 days || p.lockPeriod < 1 hours || p.lockPeriod > 30 days
                || p.maxDeciding == 0 || p.maxDeciding > 50 || p.minApprovalBps < 5000 || p.minApprovalBps >= 10_000
                || p.minSupportBps == 0 || p.minSupportBps > 10_000
        ) revert BadParams();
    }

    function _checkVote(Choice choice, uint8 conviction) private pure {
        if (choice == Choice.None || conviction > MAX_CONVICTION || (choice == Choice.Abstain && conviction != 0)) revert BadAction();
    }

    /// @dev Spend the note to the action's account (unless it was spent there already) and move what the note
    ///      brought into the governor. Takes the arrived amount, not the account's balance: a stranger's top-up
    ///      can't change what's locked or counted (it stays for the owner's release or exit).
    function _take(Spend calldata s, Key calldata k) private returns (address account, uint256 amount) {
        if (s.nullifier != k.nullifier || s.amount != k.amount || k.ownerKey == address(0)) revert BadKey();
        account = accountFor(k);
        if (positions[account].kind != Kind.None) revert BadState();
        if (!vault.isSpent(s.nullifier)) {
            vault.unshield(s.proof, s.root, s.nullifier, address(cloak), account, s.amount);
        }
        amount = _arrived(k.amount);
        if (cloak.balanceOf(account) < amount) revert Short(cloak.balanceOf(account), amount);
        if (amount == 0) revert Short(0, 1);
        if (totalLocked + amount > maxLocked) revert OverCap();
        _collect();
        rewardIndexOf[account] = rewardPerLocked; // a new action earns from now on
        _pull(k, account, amount);
        totalLocked += amount;
    }

    /// @dev Moves `amount` from the account into the governor, checking what actually arrived.
    function _pull(Key calldata k, address account, uint256 amount) private {
        GovAccount a = _openAccount(k, account);
        uint256 before = cloak.balanceOf(address(this));
        a.run(address(cloak), abi.encodeCall(IERC20Gov.transfer, (address(this), amount)));
        if (cloak.balanceOf(address(this)) - before != amount) revert Short(cloak.balanceOf(address(this)) - before, amount);
    }

    /// @dev Pulls `amount` of what else sits at the account (a note spent alone and never acted on, or a stranger's
    ///      top-up) so release or exit can hand it on. Audit H-01: this used to add the balance to the position and
    ///      totalLocked, trusting that whatever sits at the address was locked through an action. A balance proves
    ///      nothing about who sent it (any spent nullifier passes the check below), so it is never locked, never
    ///      counted toward maxLocked or a tally, and earns no HYPE.
    function _pullExtra(Key calldata k, address account, uint256 amount) private {
        if (!vault.isSpent(k.nullifier) && account.code.length == 0) revert NotSpent();
        _pull(k, account, amount);
    }

    function _exit(Key calldata k, address account, address to) private {
        if (to == address(0) || to == account || to == address(this) || to == address(vault)) revert BadKey();
        _forfeit(account);
        Position storage pos = positions[account];
        _checkFree(pos);
        _settle(account);
        uint256 amt = pos.amount;
        pos.amount = 0;
        totalLocked -= amt;
        // audit H-01: what else sits at the account leaves with it, but was never locked and earns nothing
        uint256 extra = cloak.balanceOf(account);
        if (extra > 0) _pullExtra(k, account, extra);
        amt += extra;
        if (amt > 0 && !cloak.transfer(to, amt)) revert Short(0, amt);
        emit Exited(account, to, amt);
        uint256 owed = rewardsOwed[account];
        if (owed > 0) {
            // if `to` won't take HYPE, it stays owed (a later release pays it as notes): the $CLOAK still leaves
            rewardsOwed[account] = 0;
            hypeCounted -= owed;
            (bool ok,) = payable(to).call{value: owed}("");
            if (ok) {
                emit RewardsPaid(account, to, owed, 0);
            } else {
                rewardsOwed[account] = owed;
                hypeCounted += owed;
            }
        }
    }

    function _checkFree(Position storage pos) private view {
        uint256 at = _freeAtPos(pos);
        if (at == type(uint256).max || block.timestamp < at) revert Locked(at);
    }

    function _freeAtPos(Position storage pos) private view returns (uint256) {
        if (pos.kind == Kind.None) return 0;
        if (pos.kind == Kind.Vote && pos.removed) return 0;
        Proposal storage pr = _proposals[pos.proposalId];
        State st = pr.state;
        if (st == State.Submitted || st == State.Queued || st == State.Deciding) return type(uint256).max;
        if (pos.kind != Kind.Vote || pos.conviction == 0) return 0;
        Choice won = st == State.Approved ? Choice.Aye : st == State.Rejected ? Choice.Nay : Choice.None;
        if (pos.choice != won) return 0;
        return uint256(pr.finishedAt) + uint256(pr.p.lockPeriod) * _periods(pos.conviction);
    }

    function _open(Proposal storage pr) private view returns (bool) {
        if (pr.state != State.Deciding) return false;
        if (block.timestamp < pr.endsAt) return true;
        // after the voting period: open only while it's passing and still confirming
        return pr.confirmingSince != 0 && block.timestamp < pr.confirmingSince + pr.p.confirmPeriod && _passing(pr);
    }

    function _tally(Proposal storage pr, Choice choice, uint8 conviction, uint256 amount, bool add) private {
        _applyTally(pr, choice, conviction, amount, add);
        bool pass = _passing(pr);
        if (pass && pr.confirmingSince == 0) pr.confirmingSince = uint64(block.timestamp);
        else if (!pass) pr.confirmingSince = 0;
    }

    function _applyTally(Proposal storage pr, Choice choice, uint8 conviction, uint256 amount, bool add) private {
        uint256 w = weight(amount, conviction);
        if (choice == Choice.Aye) {
            pr.ayes = add ? pr.ayes + w : pr.ayes - w;
            pr.support = add ? pr.support + amount : pr.support - amount;
        } else if (choice == Choice.Nay) {
            pr.nays = add ? pr.nays + w : pr.nays - w;
        } else {
            pr.support = add ? pr.support + amount : pr.support - amount;
        }
    }

    function _passing(Proposal storage pr) private view returns (bool) {
        uint256 a = pr.ayes;
        if (a == 0) return false;
        bool approval = a * 10_000 > (a + pr.nays) * pr.p.minApprovalBps;
        bool support = pr.support * 10_000 >= circulating() * pr.p.minSupportBps;
        return approval && support;
    }

    function _startDeciding(uint256 id) private {
        Proposal storage pr = _proposals[id];
        pr.state = State.Deciding;
        pr.decidingAt = uint64(block.timestamp);
        pr.endsAt = uint64(block.timestamp + pr.p.votingPeriod);
        deciding++;
        emit DecidingStarted(id, pr.endsAt);
    }

    function _freeSlot() private {
        deciding--;
        _fillSlots();
    }

    function _fillSlots() private {
        uint256 cap = params.maxDeciding;
        while (deciding < cap && queueHead < _queue.length) {
            uint256 id = _queue[queueHead++];
            if (_proposals[id].state == State.Queued) _startDeciding(id);
        }
    }

    /// @dev Burns up to `deposit` of an action's held $CLOAK (what's above the deposit stays the owner's).
    function _burnDeposit(uint256 id, address account, uint256 deposit) private {
        Position storage pos = positions[account];
        uint256 amt = deposit < pos.amount ? deposit : pos.amount;
        if (amt == 0) return;
        _settle(account);
        pos.amount -= amt;
        totalLocked -= amt;
        if (!cloak.transfer(burner, amt)) revert Short(0, amt);
        try IBurnerGov(burner).burn() {} catch {} // burned now, so the burner never sits on $CLOAK
        emit Burned(id, account, amt);
    }

    /// @dev A seed on a rejected or killed proposal loses its counted part: burned once, the rest stays its owner's.
    ///      `removed` marks a seed already burned. Returns whether it burned anything.
    function _forfeit(address account) private returns (bool) {
        Position storage pos = positions[account];
        if (pos.kind != Kind.Decide || pos.removed) return false;
        State st = _proposals[pos.proposalId].state;
        if (st != State.Rejected && st != State.Killed) return false;
        pos.removed = true;
        uint256 amt = pos.votedAmount < pos.amount ? pos.votedAmount : pos.amount;
        if (amt == 0) return false;
        _settle(account);
        pos.amount -= amt;
        totalLocked -= amt;
        if (!cloak.transfer(burner, amt)) revert Short(0, amt);
        try IBurnerGov(burner).burn() {} catch {} // burned now, so the burner never sits on $CLOAK
        emit Burned(pos.proposalId, account, amt);
        return true;
    }

    /// @dev Claim $CLOAK's holder rewards (a token without them just has no claim) and count new HYPE.
    function _collect() private {
        try IHolderRewardsGov(address(cloak)).claimRewards() {} catch {}
        _count();
    }

    /// @dev Count HYPE above what's counted for the $CLOAK held now. With nothing held it waits for the next lockers.
    function _count() private {
        uint256 bal = address(this).balance;
        if (bal <= hypeCounted || totalLocked == 0) return;
        uint256 add = bal - hypeCounted;
        rewardPerLocked += (add * REWARD_SCALE) / totalLocked;
        hypeCounted = bal;
        emit HolderRewardsCounted(add, rewardPerLocked);
    }

    /// @dev Bring an action's HYPE up to date before what it holds changes.
    function _settle(address account) private {
        _count();
        uint256 idx = rewardPerLocked;
        uint256 amt = positions[account].amount;
        if (amt > 0) rewardsOwed[account] += (amt * (idx - rewardIndexOf[account])) / REWARD_SCALE;
        rewardIndexOf[account] = idx;
    }

    function _depositsHash(Deposit[] calldata ds) private pure returns (bytes32) {
        bytes32[] memory parts = new bytes32[](ds.length);
        for (uint256 i = 0; i < ds.length; i++) parts[i] = keccak256(abi.encode(ds[i].commitment, ds[i].amount));
        return keccak256(abi.encodePacked(parts));
    }

    function _arrived(uint256 amount) private view returns (uint256) {
        uint256 bps = IFeeBpsGov(address(vault)).withdrawFeeBps();
        return amount - ((amount / 10_000) * bps + ((amount % 10_000) * bps) / 10_000);
    }

    function _openAccount(Key calldata k, address account) private returns (GovAccount) {
        if (account.code.length == 0) {
            bytes memory code = _accountCode(accountImpl);
            bytes32 salt = keccak256(abi.encode(k));
            address created;
            assembly {
                created := create2(0, add(code, 0x20), mload(code), salt)
            }
            if (created == address(0) || created != account) revert BadKey();
        }
        return GovAccount(account);
    }

    /// @dev EIP-1167's minimal proxy init code for `impl`: every call is delegated to it, so an account behaves as a
    ///      GovAccount whose factory is this governor, and holds what it receives at its own address.
    function _accountCode(address impl) private pure returns (bytes memory) {
        return abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3");
    }

    function _checkSigned(bytes32 digest, bytes calldata sig, address key) private pure {
        if (key == address(0) || sig.length != 65) revert BadSignature();
        address got = ecrecover(digest, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
        if (got != key) revert BadSignature();
    }
}
