// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Cloak's post-quantum holder-proof verifier (PQFundsVerifier, Gloam's PQVerifier interface), or its PQInputCheck.
interface IFundsVerifierG {
    function verify(bytes calldata proof, uint256[] calldata publicInputs) external view returns (bool);
}

interface IVaultG {
    function isKnownRoot(bytes32 root) external view returns (bool);
    function isSpent(bytes32 nullifier) external view returns (bool);
}

/**
 * @title CloakFundsGate
 * @notice Allocation gates for Cloak launches and drops: "only wallets that privately hold at least X of an asset may
 *         join", proved with Cloak's post-quantum holder proof (PQFundsVerifier, pq-prover-cloak) on Gloam's vault or Cloak's
 *         launch vault, without the wallet showing its balance or the notes it owns.
 *
 * Making a gate. Anyone creates one: an asset, a threshold and a closing time. The creator (a launch's creator) reads the
 * confirmed wallets once it closes, for the launch's allowlist.
 *
 * Entering. The holder proof covers one note (the post-quantum verifier's size limit), so a holder whose balance sits
 * in several notes adds them one by one, up to MAX_NOTES: each proof shows that one unspent note holds at least a part
 * the holder picks, and the wallet is in once the parts reach the threshold. Each proof is about 152 KB, so a relay sends
 * it in parts through GloamProofStage (this contract never checks who calls it). A proof is bound by its context to this
 * gate, this vault, one wallet and the entry's key (Gloam's proofContext, kind "funds", expiring at the gate's close,
 * computed here on chain), so a proof made for one wallet, gate or key can't be used for another.
 *
 * The entry's key. The holder picks a signing key for the entry (the SDK derives it from the account's seed, so an
 * interrupted entry resumes on any device) and signs each note with it. Nobody else can add a note to the entry, so
 * nobody can hang a note of their own on it and then spend that note to knock the wallet out. All of an entry's notes
 * come from one vault.
 *
 * Staying in. Each note's nullifier is recorded: the same note can't count twice in this gate. A wallet whose notes are
 * all unspent stays eligible; spending any of them before the close drops it out. After the close, anyone (the keeper)
 * confirms each wallet whose notes are still unspent; a confirmed wallet stays eligible for good, and its owner is free
 * to spend.
 *
 * What it shows: that the wallet holds at least the threshold, how many notes it used and the part each one proved (the
 * SDK proves the threshold in even parts, not the notes' amounts), and, like every funds proof, each note's nullifier,
 * so whoever watches sees when those notes are later spent. No owner, nothing to pay, no funds held.
 */
contract CloakFundsGate {
    struct Gate {
        address creator;
        address asset;
        uint128 threshold;
        uint64 closesAt;
        uint32 entered;
        uint32 confirmed;
    }

    struct Entry {
        address vault;
        address key;
        bool complete;
        bool confirmed;
        uint8 notes;
        uint256 proven;
        bytes32[4] nullifiers;
    }

    uint256 internal constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 internal constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
    /// @notice The most notes one entry may use.
    uint256 public constant MAX_NOTES = 4;

    IFundsVerifierG public immutable verifier;
    /// @notice The vaults a proof may come from: Gloam's vault and Cloak's launch vault.
    IVaultG public immutable vaultA;
    IVaultG public immutable vaultB;

    Gate[] public gates;
    mapping(uint256 => mapping(address => Entry)) internal _entries;
    mapping(uint256 => address[]) internal _wallets;
    /// @notice gate => vault => nullifier => used by an entry already
    mapping(uint256 => mapping(address => mapping(bytes32 => bool))) public nullifierUsed;

    event GateCreated(uint256 indexed gateId, address indexed creator, address indexed asset, uint256 threshold, uint64 closesAt);
    event NoteAdded(uint256 indexed gateId, address indexed wallet, uint256 notes, uint256 proven);
    event Entered(uint256 indexed gateId, address indexed wallet, address vault);
    event Confirmed(uint256 indexed gateId, address indexed wallet);

    error BadGate();
    error Closed();
    error NotClosed();
    error BadVault();
    error BadProof();
    error BadSignature();
    error WrongKey();
    error AlreadyIn();
    error TooManyNotes();
    error NotIn();
    error NotesUsed();
    error NotesSpent();

    constructor(address verifier_, address vaultA_, address vaultB_) {
        require(verifier_ != address(0) && vaultA_ != address(0) && vaultB_ != address(0) && vaultA_ != vaultB_, "params");
        verifier = IFundsVerifierG(verifier_);
        vaultA = IVaultG(vaultA_);
        vaultB = IVaultG(vaultB_);
    }

    function createGate(address asset, uint128 threshold, uint64 closesAt) external returns (uint256 gateId) {
        if (threshold == 0 || closesAt <= block.timestamp) revert BadGate();
        gateId = gates.length;
        gates.push(Gate(msg.sender, asset, threshold, closesAt, 0, 0));
        emit GateCreated(gateId, msg.sender, asset, threshold, closesAt);
    }

    function gatesCount() external view returns (uint256) {
        return gates.length;
    }

    /// @notice Who a proof for this gate is made for, as Gloam's proofContext `verifier` string.
    function verifierString(uint256 gateId, address wallet, address key) public view returns (string memory) {
        return string.concat("cloak.gate:", _hex(address(this)), ":", _dec(gateId), ":", _hex(wallet), ":", _hex(key));
    }

    /// @notice The context a proof for (gate, vault, wallet, key) must carry: Gloam's proofContext, kind "funds".
    function contextFor(uint256 gateId, address vault, address wallet, address key) public view returns (uint256) {
        Gate storage g = gates[gateId];
        bytes memory enc = abi.encode("gloam.proof.v1", "funds", block.chainid, vault, uint64(g.closesAt), verifierString(gateId, wallet, key));
        return uint256(keccak256(enc)) % FIELD;
    }

    /// @notice What the entry's key signs (as an Ethereum signed message) to add a note to (gate, wallet).
    function noteDigest(uint256 gateId, address vault, address wallet, bytes32 nullifier) public view returns (bytes32) {
        return keccak256(abi.encode("cloak.gate.note", block.chainid, address(this), gateId, vault, wallet, nullifier));
    }

    /**
     * @notice Add one note to `wallet`'s entry. Public inputs: [root, asset, part, context, nullifier]: the note holds at
     *         least `part`. The first note sets the entry's vault and key; the wallet is in once the parts reach the
     *         threshold. `sig` is the key's signature of noteDigest.
     */
    function enter(uint256 gateId, address vault, address wallet, address key, bytes calldata proof, uint256[5] calldata pub, bytes calldata sig)
        external
    {
        if (gateId >= gates.length) revert BadGate();
        Gate storage g = gates[gateId];
        if (block.timestamp > g.closesAt) revert Closed();
        if (vault != address(vaultA) && vault != address(vaultB)) revert BadVault();
        if (wallet == address(0) || key == address(0)) revert BadProof();
        Entry storage e = _entries[gateId][wallet];
        if (e.complete) revert AlreadyIn();
        if (e.notes == 0) {
            e.vault = vault;
            e.key = key;
        } else if (e.key != key || e.vault != vault) {
            revert WrongKey();
        }
        if (e.notes == MAX_NOTES) revert TooManyNotes();
        uint256 part = pub[2];
        if (pub[1] != uint256(uint160(g.asset)) || part == 0 || pub[3] != contextFor(gateId, vault, wallet, key)) revert BadProof();
        if (!IVaultG(vault).isKnownRoot(bytes32(pub[0]))) revert BadProof();
        bytes32 n = bytes32(pub[4]);
        if (n == 0) revert BadProof();
        if (_signer(noteDigest(gateId, vault, wallet, n), sig) != key) revert BadSignature();
        if (IVaultG(vault).isSpent(n)) revert NotesSpent();
        if (nullifierUsed[gateId][vault][n]) revert NotesUsed();
        nullifierUsed[gateId][vault][n] = true;
        uint256[] memory inputs = new uint256[](5);
        for (uint256 i = 0; i < 5; i++) inputs[i] = pub[i];
        if (!verifier.verify(proof, inputs)) revert BadProof();
        e.nullifiers[e.notes] = n;
        e.notes += 1;
        e.proven += part;
        emit NoteAdded(gateId, wallet, e.notes, e.proven);
        if (e.proven >= g.threshold) {
            e.complete = true;
            g.entered += 1;
            _wallets[gateId].push(wallet);
            emit Entered(gateId, wallet, vault);
        }
    }

    /// @notice True while the wallet's entry stands: complete and every note unspent, or confirmed after the close.
    function isEligible(uint256 gateId, address wallet) public view returns (bool) {
        Entry storage e = _entries[gateId][wallet];
        if (!e.complete) return false;
        if (e.confirmed) return true;
        for (uint256 i = 0; i < e.notes; i++) {
            if (IVaultG(e.vault).isSpent(e.nullifiers[i])) return false;
        }
        return true;
    }

    /// @notice After the close, fix a wallet whose notes are still unspent as eligible for good. Anyone may call it.
    function confirm(uint256 gateId, address wallet) external {
        Gate storage g = gates[gateId];
        if (block.timestamp <= g.closesAt) revert NotClosed();
        Entry storage e = _entries[gateId][wallet];
        if (!e.complete) revert NotIn();
        if (e.confirmed) return;
        if (!isEligible(gateId, wallet)) revert NotesSpent();
        e.confirmed = true;
        g.confirmed += 1;
        emit Confirmed(gateId, wallet);
    }

    function isConfirmed(uint256 gateId, address wallet) external view returns (bool) {
        return _entries[gateId][wallet].confirmed;
    }

    /// @notice The wallets that entered, from `start`, at most `count` (for the keeper and the creator's allowlist).
    function wallets(uint256 gateId, uint256 start, uint256 count) external view returns (address[] memory out) {
        address[] storage w = _wallets[gateId];
        if (start >= w.length) return out;
        uint256 end = start + count > w.length ? w.length : start + count;
        out = new address[](end - start);
        for (uint256 i = start; i < end; i++) out[i - start] = w[i];
    }

    function entryOf(uint256 gateId, address wallet)
        external
        view
        returns (address vault, address key, bool complete, bool confirmed, uint256 proven, bytes32[] memory nullifiers)
    {
        Entry storage e = _entries[gateId][wallet];
        nullifiers = new bytes32[](e.notes);
        for (uint256 i = 0; i < e.notes; i++) nullifiers[i] = e.nullifiers[i];
        return (e.vault, e.key, e.complete, e.confirmed, e.proven, nullifiers);
    }

    /// @dev The signer of `digest` as an Ethereum signed message (65-byte r, s, v; low s only), or zero.
    function _signer(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) return address(0);
        return ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)), v, r, s);
    }

    // ── strings, as viem prints them (lowercase hex, plain decimal) ──

    function _hex(address x) private pure returns (string memory) {
        bytes memory s = new bytes(42);
        s[0] = "0";
        s[1] = "x";
        uint160 v = uint160(x);
        for (uint256 i = 0; i < 20; i++) {
            uint8 bt = uint8(v >> (8 * (19 - i)));
            s[2 + 2 * i] = _nib(bt >> 4);
            s[3 + 2 * i] = _nib(bt & 0x0f);
        }
        return string(s);
    }

    function _nib(uint8 n) private pure returns (bytes1) {
        return bytes1(n < 10 ? n + 0x30 : n + 0x57);
    }

    function _dec(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) len++;
        bytes memory s = new bytes(len);
        for (; v != 0; v /= 10) s[--len] = bytes1(uint8(0x30 + (v % 10)));
        return string(s);
    }
}
