// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakOtcFees, CloakOtcTokenList} from "./CloakOtcTokenList.sol";

interface IERC20Want {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title CloakWantedPost
/// @notice Cloak OTC wanted posts (docs/specs/OTC.md 3): the buyer asks first. A buyer posts "I want N of TOKEN" and
///         locks the most they'll pay in HYPE. Holders send sealed offers that only the buyer can read. The buyer accepts
///         one, and that seller fills it: tokens in, HYPE out, in one transaction.
///
///  PAY FIRST — the HYPE is locked when the post goes up, so a seller never sends tokens to a buyer who can't pay.
///  OFFERS    — `offer` only publishes bytes encrypted to the post's one-time key (`offerKey`), so nobody else, Cloak
///              included, can read them. The contract never reads an offer: anyone can send one, through the relay.
///  ACCEPT    — the buyer names the seller, the amount of tokens and the price (at most what's locked). That seller has
///              until `fillBy` (at least MIN_FILL_WINDOW away, never past `expiry`) to fill; nobody else can.
///  FILL      — the seller names the amount and price it agreed to; if the post's terms differ, the fill reverts. The
///              seller's tokens go to the buyer and the price (less the fee) to the seller in one transaction. A token
///              that arrives short is refused. What the buyer locked above the price goes back to the buyer.
///              (Audit H-03: the buyer could re-accept at 1 wei between the seller's approve and its fill; the fill
///              used whatever terms stood at that moment.)
///  WAY OUT   — the buyer can close the post and take the HYPE back any time it isn't mid-fill; after `expiry`, or after
///              an accepted seller misses `fillBy`, anyone can return it to the buyer.
///  FEE       — the factory fee (0.5% at launch, the deal-link rate: the price is agreed), off the seller's price.
contract CloakWantedPost is CloakOtcFees {
    uint256 internal constant BPS = 10_000;
    uint256 public constant MAX_LIFE = 30 days;
    uint256 public constant MAX_FILL_WINDOW = 1 days;
    /// @notice An accepted seller always gets at least this long to fill, so a window can't be set to lapse before the
    ///         seller's transaction lands (audit H-03).
    uint256 public constant MIN_FILL_WINDOW = 5 minutes;
    uint256 public constant MAX_OFFER_BYTES = 2_048;
    uint256 public constant TRANSFER_GAS = 300_000;

    enum State {
        None,
        Open,
        Accepted,
        Filled,
        Closed
    }

    struct Post {
        address buyer;
        address token;
        uint256 wantAmount; // what the buyer asks for (offers may differ; the accepted amount is what counts)
        uint128 locked; // HYPE locked by the buyer
        uint16 feeBps;
        uint64 expiry;
        bytes32 offerKey; // the post's one-time public key, for sealed offers (X25519 or similar; read off chain)
        State state;
        // once accepted
        address seller;
        uint256 amount;
        uint128 price;
        uint64 fillBy;
    }

    CloakOtcTokenList public immutable tokens;
    Post[] internal _posts;
    mapping(address => uint256) public owed;
    uint256 public feesOwed;
    uint256 private _lock = 1;

    event Posted(uint256 indexed id, address indexed buyer, address indexed token, uint256 wantAmount, uint256 locked, uint64 expiry, bytes32 offerKey);
    event Offered(uint256 indexed id, bytes sealedOffer);
    event Accepted(uint256 indexed id, address indexed seller, uint256 amount, uint256 price, uint64 fillBy);
    event Filled(uint256 indexed id, address indexed seller, uint256 amount, uint256 price, uint256 fee);
    event Closed(uint256 indexed id, address by, uint256 returned);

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

    /// @notice Lock `msg.value` HYPE and ask for `wantAmount` of `token` until `expiry`.
    function post(address token, uint256 wantAmount, uint64 expiry, bytes32 offerKey) external payable returns (uint256 id) {
        require(tokens.allowed(token), "token not listed");
        require(wantAmount > 0 && msg.value > 0 && msg.value <= type(uint128).max, "amount");
        require(expiry > block.timestamp && expiry <= block.timestamp + MAX_LIFE, "expiry");
        require(offerKey != bytes32(0), "offer key");
        id = _posts.length;
        _posts.push(Post({buyer: msg.sender, token: token, wantAmount: wantAmount, locked: uint128(msg.value), feeBps: feeBps, expiry: expiry, offerKey: offerKey, state: State.Open, seller: address(0), amount: 0, price: 0, fillBy: 0}));
        emit Posted(id, msg.sender, token, wantAmount, msg.value, expiry, offerKey);
    }

    /// @notice Publish a sealed offer for post `id`. Only the buyer can read it.
    function offer(uint256 id, bytes calldata sealedOffer) external {
        Post storage p = _posts[id];
        require(p.state == State.Open && block.timestamp < p.expiry, "not open");
        require(sealedOffer.length > 0 && sealedOffer.length <= MAX_OFFER_BYTES, "offer");
        emit Offered(id, sealedOffer);
    }

    /// @notice The buyer accepts one offer: `seller` may deliver `amount` for `price` until `fillBy`. The buyer can accept
    ///         again (another seller) once the window passes unfilled.
    function accept(uint256 id, address seller, uint256 amount, uint128 price, uint64 fillBy) external {
        Post storage p = _posts[id];
        require(msg.sender == p.buyer, "buyer");
        require(p.state == State.Open || (p.state == State.Accepted && block.timestamp >= p.fillBy), "not open");
        require(block.timestamp < p.expiry, "expired");
        require(seller != address(0) && seller != p.buyer && amount > 0 && price > 0 && price <= p.locked, "terms");
        require(fillBy >= block.timestamp + MIN_FILL_WINDOW && fillBy <= block.timestamp + MAX_FILL_WINDOW, "fill window");
        // the fill window ends by the post's expiry, so nobody can close the post under an accepted seller (audit M-09)
        require(fillBy <= p.expiry, "past expiry");
        p.state = State.Accepted;
        p.seller = seller;
        p.amount = amount;
        p.price = price;
        p.fillBy = fillBy;
        emit Accepted(id, seller, amount, price, fillBy);
    }

    /// @notice The accepted seller delivers (tokens approved to this contract) and is paid, in one transaction, on the
    ///         exact terms it agreed to: `amount` tokens for `price` HYPE.
    function fill(uint256 id, uint256 expectedAmount, uint128 expectedPrice) external nonReentrant {
        Post storage p = _posts[id];
        require(p.state == State.Accepted && block.timestamp < p.fillBy, "not accepted");
        require(msg.sender == p.seller, "seller");
        require(p.amount == expectedAmount && p.price == expectedPrice, "terms changed");
        p.state = State.Filled;
        uint256 before = IERC20Want(p.token).balanceOf(p.buyer);
        require(IERC20Want(p.token).transferFrom(msg.sender, p.buyer, p.amount), "transfer");
        require(IERC20Want(p.token).balanceOf(p.buyer) - before == p.amount, "short transfer");
        uint256 fee = (uint256(p.price) * p.feeBps) / BPS;
        feesOwed += fee;
        _pay(msg.sender, p.price - fee);
        _pay(p.buyer, p.locked - p.price);
        emit Filled(id, msg.sender, p.amount, p.price, fee);
    }

    /// @notice Return the locked HYPE to the buyer: the buyer any time it isn't mid-fill, anyone after expiry or after
    ///         an accepted seller missed the window.
    function close(uint256 id) external nonReentrant {
        Post storage p = _posts[id];
        bool midFill = p.state == State.Accepted && block.timestamp < p.fillBy;
        require(p.state == State.Open || p.state == State.Accepted, "not open");
        // audit M-09: nobody, the buyer included, closes a post while its accepted seller is inside the fill window
        require(!midFill && (msg.sender == p.buyer || block.timestamp >= p.expiry || p.state == State.Accepted), "not yet");
        p.state = State.Closed;
        _pay(p.buyer, p.locked);
        emit Closed(id, msg.sender, p.locked);
    }

    function withdraw(address to) external nonReentrant {
        uint256 a = owed[msg.sender];
        require(a > 0 && to != address(0), "nothing");
        owed[msg.sender] = 0;
        (bool ok,) = to.call{value: a}("");
        require(ok, "send");
    }

    function collectFees() external nonReentrant {
        uint256 a = feesOwed;
        require(a > 0, "nothing");
        feesOwed = 0;
        (bool ok,) = feeRecipient.call{value: a}("");
        require(ok, "send");
    }

    function getPost(uint256 id) external view returns (Post memory) {
        return _posts[id];
    }

    function postsCount() external view returns (uint256) {
        return _posts.length;
    }

    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        bool ok;
        uint256 g = 100_000;
        assembly {
            ok := call(g, to, amount, 0, 0, 0, 0)
        }
        if (!ok) owed[to] += amount;
    }
}
