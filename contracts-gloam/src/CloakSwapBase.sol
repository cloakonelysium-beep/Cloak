// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IGloamVault} from "gloam/GloamVaultSwap.sol";
import {SwapPocket} from "./SwapPocket.sol";

interface IV2FactoryL {
    function getPair(address a, address b) external view returns (address);
}

interface IV2PairL {
    function token0() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

interface IWETHL {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface IERC20L {
    function balanceOf(address) external view returns (uint256);
}

/**
 * @title CloakLaunchSwap
 * @notice Private swaps between notes in Cloak's launch vault through Uniswap V2 pairs, where the price buffer comes
 *         back to the trader instead of going to a treasury.
 *
 *         A deposit needs its exact amount up front (its proof binds it), and a swap's leftover is known only once it
 *         runs, so Gloam's own swap base sends leftovers to its treasury. Here the leftover stays in this contract,
 *         owed to the swap, and the owner's app takes it back later as one note of exactly that amount (claim), or in
 *         the clear to an address it names (exit).
 *
 * Entering. The unshield proof names a SwapPocket made from the swap's key (the spend, the new note, the route, the
 * owner key, the deadline), so a copier who changes any of them gets another address and the proof fails.
 *
 * Several notes, one swap. The vault pays a spend to any address its proof names, so a trade bigger than the owner's
 * largest note sends its other notes to the pocket first, each in its own transaction, and swap() last with the note in
 * the key. The swap uses everything the pocket holds. If that isn't enough for the output it reverts whole and the
 * notes sent earlier wait in the pocket.
 *
 * Never stuck. The note is still in the vault (the whole swap reverted), or the new note is in the vault and the
 * leftover is owed here, or money waits at the pocket. A pocket can be collected again and again: by the swap itself,
 * by the owner key at any time (cancel, which also ends the swap), or by anyone once the swap has run, was cancelled
 * or is past its deadline (rescue). Each collection is owed to the owner key as an entry of its own with a fixed amount
 * (owedIdOf), so nothing a stranger sends to the pocket can change an entry the owner is claiming.
 *
 * @dev No owner, no fee, no allowlist: a hop may use only the pair the immutable V2 factory reports. No approval is
 *      given to pairs (they are paid by transfer), and the vault's approval is reset to zero after each deposit.
 *      A bad pair or token can at most cost the swap that uses it.
 */
abstract contract CloakSwapBase {
    struct Spend {
        bytes proof;
        bytes32 root;
        bytes32 nullifier;
        address asset;
        uint256 amount;
    }

    struct Deposit {
        bytes proof;
        bytes32 commitment;
        address asset;
        uint256 amount;
    }

    struct SwapKey {
        bytes32 nullifier;
        address assetIn;
        uint256 amountIn;
        bytes32 outCommitment;
        address assetOut;
        uint256 amountOut;
        bytes32 routeHash;
        address ownerKey;
        uint256 deadline;
    }

    struct Owed {
        address asset;
        address ownerKey;
        uint256 amount;
    }

    address internal constant NATIVE = address(0);
    uint256 public constant MAX_HOPS = 3;
    bytes32 private constant CLAIM_DOMAIN = keccak256("cloak.launch-swap.claim.v1");
    bytes32 private constant CLAIM_MANY_DOMAIN = keccak256("cloak.launch-swap.claim-many.v1");
    bytes32 private constant CANCEL_DOMAIN = keccak256("cloak.launch-swap.cancel.v1");
    bytes32 private constant EXIT_DOMAIN = keccak256("cloak.launch-swap.exit.v1");

    IGloamVault public immutable vault;

    /// @notice What each swap is owed, by owedIdOf(id, n): its leftover, and whatever was collected from its pocket.
    mapping(bytes32 => Owed) public owed;

    /// @notice A swap (by keccak256 of its SwapKey) that ran or was cancelled. It never runs again.
    mapping(bytes32 => bool) public closed;

    /// @notice How many entries a swap has had in `owed` (paid ones included).
    mapping(bytes32 => uint256) public entries;

    uint256 private _entered;
    bool private _openingNow;
    bool private _swappingNow;

    event LaunchSwap(bytes32 indexed id, address indexed assetIn, address indexed assetOut, uint256 amountIn, uint256 amountOut, uint256 leftover);
    event Cancelled(bytes32 indexed id);
    event Rescued(bytes32 indexed id, address indexed asset, uint256 amount);
    event OwedPaid(bytes32 indexed id, address indexed asset, uint256 amount, bool toVault);
    /// @notice Cloak's fee on a sale out of its vaults, paid in what the sale brought (CloakRouterV4).
    event TradeFeePaid(bytes32 indexed id, address indexed asset, address indexed to, uint256 amount);

    error Reentrancy();
    error ZeroAddress();
    error SameAsset();
    error BadKey();
    error Expired();
    error NotYet();
    error Used();
    error BadRoute();
    error NoPair(address a, address b);
    error OverInput(uint256 need, uint256 have);
    error ShortOutput(uint256 got, uint256 want);
    error NothingOwed();
    error WrongAmount(uint256 owed);
    error BadSignature();
    error BadExit();
    error NativeRefused();
    error TokenCallFailed();

    modifier nonReentrant() {
        if (_entered == 1) revert Reentrancy();
        _entered = 1;
        _;
        _entered = 0;
    }

    constructor(address vault_) {
        if (vault_ == address(0)) revert ZeroAddress();
        vault = IGloamVault(vault_);
    }

    /// @notice HYPE comes in from a pocket as it is collected. A venue lets its own contracts pay in during a swap.
    receive() external payable virtual {
        if (!_openingNow) revert NativeRefused();
    }

    /// @dev A pocket is being collected (paying this contract).
    function _opening() internal view returns (bool) {
        return _openingNow;
    }

    /// @dev A swap is running (between paying the venue and taking its output).
    function _inSwap() internal view returns (bool) {
        return _swappingNow;
    }

    /// @notice The vault that holds `asset`: a note of it is spent from there and a note of it is deposited there. One
    ///         vault here; CloakRouterV4 splits launch tokens (Cloak's launch vault) from HYPE and USDC (Gloam's).
    function vaultFor(address) public view virtual returns (IGloamVault) {
        return vault;
    }

    /// @dev The vault a swap's input note comes from. Routers that know more than one vault override this to find a
    ///      note that was already spent (audit fix review M-07).
    function _vaultOfSpend(Spend calldata s) internal view virtual returns (IGloamVault) {
        return vaultFor(s.asset);
    }

    /// @notice Cloak's fee on a swap from `assetIn` to `assetOut`: what it takes (on top of the note's exact amount) and
    ///         where it goes. None here; CloakRouterV4 charges sales out of Cloak's vaults.
    function tradeFee(address assetIn, address assetOut, uint256 amountOut) public view virtual returns (uint256 fee, address to) {
        assetIn;
        assetOut;
        amountOut;
        return (0, address(0));
    }

    /// @dev The fee on a swap whose input note was spent from `vIn` (audit M-07: the vault resolved when the note was
    ///      spent, not looked up again after it left). Routers that charge by vault override this.
    function _tradeFeeFrom(IGloamVault vIn, address assetIn, address assetOut, uint256 amountOut)
        internal
        view
        virtual
        returns (uint256 fee, address to)
    {
        vIn;
        return tradeFee(assetIn, assetOut, amountOut);
    }

    /// @dev Cloak's fee on the input: what it takes of the `available` that came out of `vIn` before the swap runs, and
    ///      where it goes. None here; CloakRouter charges swaps of HYPE out of Gloam's vault.
    function _inputFeeFrom(IGloamVault vIn, address assetIn, address assetOut, uint256 available)
        internal
        view
        virtual
        returns (uint256 fee, address to)
    {
        vIn;
        assetIn;
        assetOut;
        available;
        return (0, address(0));
    }

    /// @dev The venue's own contracts, where money sent in an exit would stop.
    function _stopsHere(address) internal view virtual returns (bool) {
        return false;
    }

    /// @dev Buy exactly `amountOut` of `assetOut` with at most `maxIn` of `assetIn` held here, leaving the output here.
    function _swapExactOut(address assetIn, address assetOut, uint256 amountOut, uint256 maxIn, bytes calldata route)
        internal
        virtual
        returns (uint256 amountIn);

    function idOf(SwapKey memory k) public pure returns (bytes32) {
        return keccak256(abi.encode(k));
    }

    function keyOf(Spend calldata s, Deposit calldata d, bytes calldata route, address ownerKey, uint256 deadline)
        public
        pure
        returns (SwapKey memory)
    {
        return SwapKey(s.nullifier, s.asset, s.amount, d.commitment, d.asset, d.amount, keccak256(route), ownerKey, deadline);
    }

    /// @notice The address every spend for a swap must name: its SwapPocket.
    function escrowFor(SwapKey memory k) public view returns (address) {
        return _pocketAt(idOf(k));
    }

    function _pocketAt(bytes32 id) private view returns (address) {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), id, keccak256(type(SwapPocket).creationCode)))))
        );
    }

    /// @notice Where `owed` keeps a swap's nth entry (from 0): the swap's own id first, then one id per later entry.
    function owedIdOf(bytes32 id, uint256 n) public pure returns (bytes32) {
        return n == 0 ? id : keccak256(abi.encode(id, n));
    }

    /**
     * @notice Spend note `s`, buy exactly `d.amount` of `d.asset` through `route` with everything in the swap's pocket
     *         (`s` and any notes sent there before), deposit it as note `d`, and owe the leftover to this swap.
     *         route = abi.encode(address[] path), WHYPE standing for HYPE.
     */
    function swap(Spend calldata s, Deposit calldata d, bytes calldata route, address ownerKey, uint256 deadline)
        external
        nonReentrant
        returns (bytes32 id, uint256 leftover)
    {
        if (s.asset == d.asset) revert SameAsset();
        if (d.amount == 0 || ownerKey == address(0)) revert BadKey();
        if (block.timestamp > deadline) revert Expired();
        IGloamVault vIn;
        (id, vIn) = _enter(s, keyOf(s, d, route, ownerKey, deadline));
        if (closed[id]) revert Used();
        closed[id] = true;
        uint256 available = _collect(id, s.asset);
        if (available == 0) revert Used();
        available -= _payInputFee(id, vIn, s.asset, d.asset, available);
        uint256 amountIn = _buy(id, d, available, s.asset, vIn, route);
        leftover = available - amountIn;
        if (leftover != 0) _owe(id, s.asset, ownerKey, leftover);
        emit LaunchSwap(id, s.asset, d.asset, amountIn, d.amount, leftover);
    }

    /// @dev Pays the note to the swap's pocket, unless a spend sent alone already did.
    function _enter(Spend calldata s, SwapKey memory k) private returns (bytes32 id, IGloamVault v) {
        id = idOf(k);
        v = _vaultOfSpend(s);
        if (!v.isSpent(s.nullifier)) v.unshield(s.proof, s.root, s.nullifier, s.asset, escrowFor(k), s.amount);
    }

    /// @dev Buys exactly d.amount (plus Cloak's fee, if any) and deposits d.amount as note d, the fee to the treasury.
    ///      Returns the input spent.
    function _buy(bytes32 id, Deposit calldata d, uint256 available, address assetIn, IGloamVault vIn, bytes calldata route)
        private
        returns (uint256 amountIn)
    {
        (uint256 fee, address feeTo) = _tradeFeeFrom(vIn, assetIn, d.asset, d.amount);
        uint256 want = d.amount + fee;
        uint256 outBefore = _balance(d.asset);
        _swappingNow = true;
        amountIn = _swapExactOut(assetIn, d.asset, want, available, route);
        _swappingNow = false;
        uint256 got = _balance(d.asset) - outBefore;
        if (got < want) revert ShortOutput(got, want);
        _deposit(d.asset, d.amount, d.commitment, d.proof);
        _payFee(id, d.asset, feeTo, fee);
    }

    /// @dev Takes Cloak's fee on the input, if any, before the swap runs, so the pool can never be paid with it.
    function _payInputFee(bytes32 id, IGloamVault vIn, address assetIn, address assetOut, uint256 available)
        private
        returns (uint256 fee)
    {
        address to;
        (fee, to) = _inputFeeFrom(vIn, assetIn, assetOut, available);
        _payFee(id, assetIn, to, fee);
    }

    function _payFee(bytes32 id, address asset, address to, uint256 fee) private {
        if (fee == 0) return;
        _pay(asset, to, fee);
        emit TradeFeePaid(id, asset, to, fee);
    }

    function _pay(address asset, address to, uint256 amount) private {
        if (asset == NATIVE) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TokenCallFailed();
        } else {
            _call(asset, abi.encodeWithSelector(0xa9059cbb, to, amount));
        }
    }

    /// @notice Collect what waits in a swap's pocket and owe it to the owner key. Anyone may call it once the swap has run
    ///         or was cancelled, or after its deadline, and as often as something lands there.
    function rescue(SwapKey calldata k) external nonReentrant returns (uint256 amount) {
        bytes32 id = idOf(k);
        if (block.timestamp <= k.deadline && !closed[id]) revert NotYet();
        amount = _rescue(id, k);
    }

    /// @notice End a swap now instead of waiting for its deadline, as its owner key signed: it can't run any more, and
    ///         what its pocket holds is owed back. Refused while the pocket is empty: there is nothing to end yet.
    function cancel(SwapKey calldata k, bytes calldata signature) external nonReentrant returns (uint256 amount) {
        bytes32 id = idOf(k);
        if (_recover(cancelDigest(id), signature) != k.ownerKey) revert BadSignature();
        if (!closed[id]) {
            closed[id] = true;
            emit Cancelled(id);
        }
        amount = _rescue(id, k);
    }

    function _rescue(bytes32 id, SwapKey calldata k) private returns (uint256 amount) {
        if (k.ownerKey == address(0)) revert BadKey();
        amount = _collect(id, k.assetIn);
        if (amount == 0) revert Used();
        _owe(id, k.assetIn, k.ownerKey, amount);
        emit Rescued(id, k.assetIn, amount);
    }

    /// @dev Books `amount` as the swap's next entry. An entry's amount never changes after this, except as its
    ///      owner claims or exits it.
    function _owe(bytes32 id, address asset, address ownerKey, uint256 amount) private {
        owed[owedIdOf(id, entries[id]++)] = Owed(asset, ownerKey, amount);
    }

    function cancelDigest(bytes32 id) public view returns (bytes32) {
        return keccak256(abi.encode(CANCEL_DOMAIN, block.chainid, address(this), id));
    }

    function claimDigest(bytes32 id, bytes32 commitment) public view returns (bytes32) {
        return keccak256(abi.encode(CLAIM_DOMAIN, block.chainid, address(this), id, commitment));
    }

    function exitDigest(bytes32 id, address to) public view returns (bytes32) {
        return keccak256(abi.encode(EXIT_DOMAIN, block.chainid, address(this), id, to));
    }

    /// @notice Deposit what a swap is owed as one note of exactly that amount, as its owner key signed.
    function claim(bytes32 id, Deposit calldata d, bytes calldata signature) external nonReentrant {
        Owed memory o = owed[id];
        if (o.amount == 0) revert NothingOwed();
        if (d.asset != o.asset || d.amount != o.amount) revert WrongAmount(o.amount);
        if (_recover(claimDigest(id, d.commitment), signature) != o.ownerKey) revert BadSignature();
        delete owed[id];
        _deposit(o.asset, o.amount, d.commitment, d.proof);
        emit OwedPaid(id, o.asset, o.amount, true);
    }

    function claimManyDigest(bytes32 id, bytes32[] memory commitments) public view returns (bytes32) {
        return keccak256(abi.encode(CLAIM_MANY_DOMAIN, block.chainid, address(this), id, keccak256(abi.encode(commitments))));
    }

    /// @notice Deposit what a swap is owed as several notes, as its owner key signed: for an entry over the vault's
    ///         per-deposit cap. The notes may add up to less than the entry, and the rest stays owed for a next call.
    /// @dev The same call can't run twice: the vault refuses a commitment it has seen.
    function claimMany(bytes32 id, Deposit[] calldata ds, bytes calldata signature) external nonReentrant {
        Owed memory o = owed[id];
        if (o.amount == 0) revert NothingOwed();
        uint256 sum;
        bytes32[] memory cs = new bytes32[](ds.length);
        for (uint256 i; i < ds.length; ++i) {
            if (ds[i].asset != o.asset) revert WrongAmount(o.amount);
            cs[i] = ds[i].commitment;
            sum += ds[i].amount;
        }
        if (sum == 0 || sum > o.amount) revert WrongAmount(o.amount);
        if (_recover(claimManyDigest(id, cs), signature) != o.ownerKey) revert BadSignature();
        if (sum == o.amount) delete owed[id];
        else owed[id].amount = o.amount - sum;
        for (uint256 i; i < ds.length; ++i) _deposit(o.asset, ds[i].amount, ds[i].commitment, ds[i].proof);
        emit OwedPaid(id, o.asset, sum, true);
    }

    /// @notice Pay what a swap is owed to `to` in the clear, as its owner key signed.
    function exit(bytes32 id, address to, bytes calldata signature) external nonReentrant {
        Owed memory o = owed[id];
        if (o.amount == 0) revert NothingOwed();
        if (to == address(0) || to == address(this) || to == address(vault) || to == o.asset || _stopsHere(to)) revert BadExit();
        if (_recover(exitDigest(id, to), signature) != o.ownerKey) revert BadSignature();
        delete owed[id];
        if (o.asset == NATIVE) {
            (bool ok,) = to.call{value: o.amount}("");
            if (!ok) revert TokenCallFailed();
        } else {
            _call(o.asset, abi.encodeWithSelector(0xa9059cbb, to, o.amount));
        }
        emit OwedPaid(id, o.asset, o.amount, false);
    }

    // ── internals ──────────────────────────────────────────────────────

    /// @dev Everything in the swap's pocket, to this contract. The pocket is deployed the first time.
    function _collect(bytes32 id, address token) private returns (uint256 arrived) {
        address p = _pocketAt(id);
        uint256 before = _balance(token);
        if (p.code.length == 0) new SwapPocket{salt: id}();
        _openingNow = true;
        SwapPocket(payable(p)).collect(token);
        _openingNow = false;
        arrived = _balance(token) - before;
    }

    function _deposit(address asset, uint256 amount, bytes32 commitment, bytes calldata proof) private {
        IGloamVault v = vaultFor(asset);
        if (asset == NATIVE) {
            v.shieldBound{value: amount}(NATIVE, amount, commitment, proof);
            return;
        }
        _call(asset, abi.encodeWithSelector(0x095ea7b3, address(v), amount));
        v.shieldBound(asset, amount, commitment, proof);
        _call(asset, abi.encodeWithSelector(0x095ea7b3, address(v), 0));
    }

    function _balance(address token) internal view returns (uint256) {
        return token == NATIVE ? address(this).balance : IERC20L(token).balanceOf(address(this));
    }

    function _call(address token, bytes memory data) internal {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TokenCallFailed();
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        return ecrecover(digest, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
    }
}
