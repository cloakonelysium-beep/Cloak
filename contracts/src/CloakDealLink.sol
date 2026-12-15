// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakOtcFees, CloakOtcTokenList} from "./CloakOtcTokenList.sol";

interface IERC20Deal {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title CloakDealLink
/// @notice Cloak OTC deal links (docs/specs/OTC.md 5.2): one block of tokens for one buyer at an agreed price in HYPE.
///         The seller's tokens wait here until the buyer pays, or the deal expires. One contract holds every deal.
///
///  BUYER  — a named wallet, or whoever holds the link's code. The code is a one-time private key: the deal stores only
///           its address (`codeSigner`), and taking the deal needs a signature by that key over this deal and the
///           taker's own address. Someone who copies a `take` from the mempool can't reuse it for themselves.
///  TAKE   — `take` pays the exact price and receives the tokens in one transaction. The seller's HYPE (less the fee)
///           is sent straight away, or held for them to withdraw if their address refuses it.
///  CANCEL — the seller can take the tokens back any time before the deal is taken. After `expiry` anyone can send them
///           back to the seller, so no deal is ever stuck.
///  FEE    — the factory fee (0.5% at launch, Bob, Dec 9), read once when the deal is made, off the seller's price.
///  TOKENS — only tokens on CloakOtcTokenList, and a token that arrives short (a fee on transfer) is refused.
contract CloakDealLink is CloakOtcFees {
    uint256 internal constant BPS = 10_000;
    uint256 public constant MAX_LIFE = 30 days;
    uint256 public constant TRANSFER_GAS = 300_000;

    enum State {
        None,
        Open,
        Taken,
        Returned
    }

    struct Deal {
        address seller;
        address token;
        uint256 amount;
        uint128 price; // wei of HYPE for the whole block
        uint16 feeBps;
        uint64 expiry;
        address buyer; // 0: whoever signs with the code
        address codeSigner; // 0: a named buyer only
        State state;
    }

    CloakOtcTokenList public immutable tokens;
    Deal[] internal _deals;
    mapping(address => uint256) public owed; // HYPE a seller's address refused, to withdraw
    uint256 public feesOwed;
    uint256 private _lock = 1;

    event DealCreated(uint256 indexed id, address indexed seller, address indexed token, uint256 amount, uint256 price, address buyer, address codeSigner, uint64 expiry);
    event DealTaken(uint256 indexed id, address indexed buyer, uint256 price, uint256 fee);
    event DealReturned(uint256 indexed id, address indexed by);
    event Withdrawn(address indexed who, address to, uint256 amount);
    event FeesCollected(address to, uint256 amount);

    modifier nonReentrant() {
        require(_lock == 1, "busy");
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(CloakOtcTokenList tokens_, address feeOwner_, address feeRecipient_, uint16 feeBps_) CloakOtcFees(feeOwner_, feeRecipient_, feeBps_) {
        require(address(tokens_) != address(0), "tokens");
        tokens = tokens_;
    }

    /// @notice Escrow `amount` of `token` (approved to this contract) for one buyer at `price` HYPE.
    /// @param buyer the buyer's wallet, or 0 for a code link
    /// @param codeSigner the address of the link's one-time key, or 0 for a named buyer
    function create(address token, uint256 amount, uint128 price, address buyer, address codeSigner, uint64 expiry) external nonReentrant returns (uint256 id) {
        require(tokens.allowed(token), "token not listed");
        require(amount > 0 && price > 0, "amount");
        require((buyer == address(0)) != (codeSigner == address(0)), "buyer or code");
        require(buyer != msg.sender, "buyer");
        require(expiry > block.timestamp && expiry <= block.timestamp + MAX_LIFE, "expiry");
        uint256 before = IERC20Deal(token).balanceOf(address(this));
        require(IERC20Deal(token).transferFrom(msg.sender, address(this), amount), "transfer");
        require(IERC20Deal(token).balanceOf(address(this)) - before == amount, "short transfer");
        id = _deals.length;
        _deals.push(Deal({seller: msg.sender, token: token, amount: amount, price: price, feeBps: feeBps, expiry: expiry, buyer: buyer, codeSigner: codeSigner, state: State.Open}));
        emit DealCreated(id, msg.sender, token, amount, price, buyer, codeSigner, expiry);
    }

    /// @notice What a code link's key signs to let `taker` take deal `id`.
    function takeDigest(uint256 id, address taker) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", keccak256(abi.encode(block.chainid, address(this), id, taker))));
    }

    /// @notice Pay the price, receive the tokens. A code link needs `sig`: the link's key signing `takeDigest(id, msg.sender)`.
    function take(uint256 id, bytes calldata sig) external payable nonReentrant {
        Deal storage d = _deals[id];
        require(d.state == State.Open, "not open");
        require(block.timestamp < d.expiry, "expired");
        require(msg.value == d.price, "price");
        if (d.buyer != address(0)) require(msg.sender == d.buyer, "not the buyer");
        else require(_recover(takeDigest(id, msg.sender), sig) == d.codeSigner, "code");
        d.state = State.Taken;
        require(_sendTokens(d.token, msg.sender, d.amount, true), "token refused");
        uint256 fee = (uint256(d.price) * d.feeBps) / BPS;
        feesOwed += fee;
        _pay(d.seller, d.price - fee);
        emit DealTaken(id, msg.sender, d.price, fee);
    }

    /// @notice Send the tokens back to the seller: the seller any time before it's taken, anyone after expiry.
    function giveBack(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        require(d.state == State.Open, "not open");
        require(msg.sender == d.seller || block.timestamp >= d.expiry, "not yet");
        d.state = State.Returned;
        require(_sendTokens(d.token, d.seller, d.amount, false), "token refused");
        emit DealReturned(id, msg.sender);
    }

    function withdraw(address to) external nonReentrant {
        uint256 a = owed[msg.sender];
        require(a > 0 && to != address(0), "nothing");
        owed[msg.sender] = 0;
        (bool ok,) = to.call{value: a}("");
        require(ok, "send");
        emit Withdrawn(msg.sender, to, a);
    }

    function collectFees() external nonReentrant {
        uint256 a = feesOwed;
        require(a > 0, "nothing");
        feesOwed = 0;
        (bool ok,) = feeRecipient.call{value: a}("");
        require(ok, "send");
        emit FeesCollected(feeRecipient, a);
    }

    function getDeal(uint256 id) external view returns (Deal memory) {
        return _deals[id];
    }

    function dealsCount() external view returns (uint256) {
        return _deals.length;
    }

    // ───────────────────────────── helpers ─────────────────────────────

    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        bool ok;
        uint256 g = 100_000;
        assembly {
            ok := call(g, to, amount, 0, 0, 0, 0)
        }
        if (!ok) owed[to] += amount;
    }

    /// With `exactAtRecipient`, also check that `to` received the whole amount, so a buyer never pays full price for
    /// fewer tokens from a token that takes a cut on transfer (team review FS-C-4). The seller taking their own tokens
    /// back takes whatever their token gives.
    function _sendTokens(address token, address to, uint256 amount, bool exactAtRecipient) internal returns (bool) {
        uint256 before = IERC20Deal(token).balanceOf(address(this));
        uint256 toBefore = exactAtRecipient ? IERC20Deal(token).balanceOf(to) : 0;
        (bool ok, bytes memory r) = token.call{gas: TRANSFER_GAS}(abi.encodeCall(IERC20Deal.transfer, (to, amount)));
        if (!ok || (r.length > 0 && (r.length < 32 || abi.decode(r, (uint256)) != 1))) return false;
        if (IERC20Deal(token).balanceOf(address(this)) != before - amount) return false;
        return !exactAtRecipient || IERC20Deal(token).balanceOf(to) == toBefore + amount;
    }

    /// Plain ecrecover, refusing high-s and malformed signatures (one signature, one form).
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
