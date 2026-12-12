// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, stdJson} from "forge-std/Test.sol";
import {ShieldPoolPayments} from "gloam/ShieldPoolPayments.sol";
import {CloakGovernor} from "../src/CloakGovernor.sol";
import {TestToken, TestBurnable} from "../src/TestToken.sol";
import {CloakBurner} from "../src/CloakBurner.sol";
import {AcceptVerifier, ToBindingVerifier} from "./helpers/Mocks.sol";

/// Drives the governor with random actions from many private owners. The invariants check its books after each.
contract GovHandler is Test {
    ShieldPoolPayments public pool;
    TestToken public cloak;
    CloakGovernor public gov;
    address public guardian;

    CloakGovernor.Key[] public keys;
    uint256[] public pks;
    uint256 public nextNote = 1;
    uint256 public burnedExpected;
    uint256 public releasedOrExited;
    uint256 public hypeSent;
    uint256 public hypePaid;
    CloakGovernor.Deposit[] internal NOHYPE;

    constructor(ShieldPoolPayments p, TestToken c, CloakGovernor g, address gd) {
        pool = p;
        cloak = c;
        gov = g;
        guardian = gd;
        cloak.approve(address(pool), type(uint256).max);
    }

    function keyCount() external view returns (uint256) {
        return keys.length;
    }

    function keyAt(uint256 i) external view returns (CloakGovernor.Key memory) {
        return keys[i];
    }

    function _key(uint256 amount, uint256 pk, bytes32 action) internal returns (CloakGovernor.Key memory k) {
        pool.shieldBound(address(cloak), amount, bytes32(uint256(keccak256(abi.encode("n", nextNote)))), hex"00");
        k = CloakGovernor.Key(bytes32(nextNote), amount, vm.addr(pk), address(0xFA11), 0, action);
        nextNote++;
    }

    function _spend(CloakGovernor.Key memory k) internal view returns (CloakGovernor.Spend memory) {
        return CloakGovernor.Spend(abi.encode(gov.accountFor(k)), pool.currentRoot(), k.nullifier, k.amount);
    }

    function _sign(uint256 pk, bytes32 d) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, d);
        return abi.encodePacked(r, s, v);
    }

    function propose(uint256 seed) external {
        uint256 pk = 1 + (seed % 1e9);
        bytes32 content = keccak256(abi.encode("c", seed, nextNote));
        CloakGovernor.Key memory k = _key(20_000e18 + (seed % 1_000_000e18), pk, gov.actionPropose(content));
        uint256 id = gov.propose(_spend(k), k, content, "");
        burnedExpected += gov.proposal(id).p.submissionDeposit; // D-12: burned the moment it opens
        keys.push(k);
        pks.push(pk);
    }

    function decide(uint256 seed) external {
        uint256 n = gov.proposalCount();
        if (n == 0) return;
        uint256 id = seed % n;
        if (gov.proposal(id).state != CloakGovernor.State.Submitted) return;
        if (block.timestamp > gov.proposal(id).submittedAt + 3 days) return;
        uint256 pk = 1 + (seed % 1e9);
        CloakGovernor.Key memory k = _key(1e18 + ((seed >> 40) % 700_000e18), pk, gov.actionDecide(id));
        gov.placeDecisionDeposit(_spend(k), k, id);
        keys.push(k);
        pks.push(pk);
    }

    function vote(uint256 seed) external {
        uint256 n = gov.proposalCount();
        if (n == 0) return;
        uint256 id = seed % n;
        CloakGovernor.Proposal memory p = gov.proposal(id);
        if (p.state != CloakGovernor.State.Deciding) return;
        if (block.timestamp >= p.endsAt) return; // keep it simple: only inside the period
        CloakGovernor.Choice c = CloakGovernor.Choice(1 + (seed >> 8) % 3);
        uint8 conv = c == CloakGovernor.Choice.Abstain ? 0 : uint8((seed >> 16) % 7);
        uint256 pk = 1 + (seed % 1e9);
        CloakGovernor.Key memory k = _key(1e18 + (seed >> 32) % 8_000_000e18, pk, gov.actionVote(id, c, conv));
        gov.vote(_spend(k), k, id, c, conv);
        keys.push(k);
        pks.push(pk);
    }

    /// The account of key i if it holds a live vote on a proposal still inside its voting period.
    function _liveVote(uint256 i) internal view returns (address acct, bool ok) {
        acct = gov.accountFor(keys[i]);
        CloakGovernor.Position memory pos = gov.positionOf(acct);
        if (pos.kind != CloakGovernor.Kind.Vote || pos.removed) return (acct, false);
        CloakGovernor.Proposal memory p = gov.proposal(pos.proposalId);
        ok = p.state == CloakGovernor.State.Deciding && block.timestamp < p.endsAt;
    }

    function revote(uint256 seed) external {
        if (keys.length == 0) return;
        uint256 i = seed % keys.length;
        (address acct, bool ok) = _liveVote(i);
        if (!ok) return;
        CloakGovernor.Choice c = CloakGovernor.Choice(1 + (seed >> 8) % 3);
        uint8 conv = c == CloakGovernor.Choice.Abstain ? 0 : uint8((seed >> 16) % 7);
        bytes memory sig = _sign(pks[i], gov.revoteDigest(acct, c, conv, gov.nonces(acct)));
        _revote(i, c, conv, sig);
    }

    function _revote(uint256 i, CloakGovernor.Choice c, uint8 conv, bytes memory sig) internal {
        CloakGovernor.Key memory k = keys[i];
        gov.revote(k, c, conv, sig);
    }

    function remove(uint256 seed) external {
        if (keys.length == 0) return;
        uint256 i = seed % keys.length;
        (address acct, bool ok) = _liveVote(i);
        if (!ok) return;
        bytes memory sig = _sign(pks[i], gov.removeDigest(acct, gov.nonces(acct)));
        CloakGovernor.Key memory k = keys[i];
        gov.removeVote(k, sig);
    }

    function finishOrExpire(uint256 seed) external {
        uint256 n = gov.proposalCount();
        if (n == 0) return;
        uint256 id = seed % n;
        CloakGovernor.Proposal memory p = gov.proposal(id);
        if (p.state == CloakGovernor.State.Deciding && block.timestamp >= p.endsAt) {
            try gov.finish(id) {} catch {}
            // a rejection makes every seed's counted part forfeit; it burns when released, exited or burnForfeited
        } else if (p.state == CloakGovernor.State.Submitted && block.timestamp > p.submittedAt + 3 days) {
            gov.expire(id); // nothing more: the submission deposit went when it opened
        }
    }

    function guard(uint256 seed) external {
        uint256 n = gov.proposalCount();
        if (n == 0) return;
        uint256 id = seed % n;
        CloakGovernor.State st = gov.proposal(id).state;
        if (st != CloakGovernor.State.Submitted && st != CloakGovernor.State.Queued && st != CloakGovernor.State.Deciding) return;
        vm.prank(guardian);
        if (seed % 2 == 0) {
            gov.cancel(id, "x"); // nothing more burned: the decision deposit and votes come back
        } else {
            gov.kill(id, "y"); // every seed's counted part is forfeit from here
        }
    }

    /// Everything that ever reached the burner: still there, or burned.

    /// What a seed on a rejected or killed proposal must lose (its counted part), or 0.
    function _forfeitOf(address acct) internal view returns (uint256) {
        CloakGovernor.Position memory pos = gov.positionOf(acct);
        if (pos.kind != CloakGovernor.Kind.Decide || pos.removed) return 0;
        CloakGovernor.State st = gov.proposal(pos.proposalId).state;
        if (st != CloakGovernor.State.Rejected && st != CloakGovernor.State.Killed) return 0;
        return pos.votedAmount < pos.amount ? pos.votedAmount : pos.amount;
    }

    /// Anyone may burn a forfeit seed.
    function burnForfeited(uint256 seed) external {
        if (keys.length == 0) return;
        address acct = gov.accountFor(keys[seed % keys.length]);
        uint256 f = _forfeitOf(acct);
        if (f == 0) return;
        gov.burnForfeited(acct);
        burnedExpected += f;
    }

    /// Anyone may burn what the burner holds, at any time.
    function burnNow() external {
        CloakBurner b = CloakBurner(gov.burner());
        if (b.pending() == 0) return;
        b.burn();
    }

    function release(uint256 seed) external {
        if (keys.length == 0) return;
        uint256 i = seed % keys.length;
        CloakGovernor.Key memory k = keys[i];
        address acct = gov.accountFor(k);
        uint256 at = gov.freeAt(acct);
        if (at == type(uint256).max || block.timestamp < at) return;
        uint256 f = _forfeitOf(acct); // release burns it first
        uint256 amount = gov.positionOf(acct).amount - f;
        if (amount == 0) return;
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](1);
        ds[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(keccak256(abi.encode("b", acct, nextNote++)))), amount);
        // half the time its HYPE comes back with it, as a note (what's owed once the release has counted it)
        CloakGovernor.Deposit[] memory hy = new CloakGovernor.Deposit[](0);
        uint256 owed = gov.rewardsOf(acct);
        if (seed % 2 == 0 && owed > 0) {
            hy = new CloakGovernor.Deposit[](1);
            hy[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(keccak256(abi.encode("h", acct, nextNote++)))), owed);
        }
        gov.release(k, ds, hy, _sign(pks[i], gov.finishDigest(acct, ds, hy)));
        if (hy.length > 0) hypePaid += owed;
        releasedOrExited += amount;
        burnedExpected += f;
    }

    /// $CLOAK's holder rewards reaching the governor.
    function sendHype(uint256 seed) external {
        uint256 v = 1 + (seed % 3 ether);
        vm.deal(address(this), v);
        (bool ok,) = address(gov).call{value: v}("");
        require(ok);
        hypeSent += v;
        if (seed % 3 == 0) gov.collectHolderRewards();
    }

    function warp(uint256 seed) external {
        vm.warp(block.timestamp + 1 + (seed % 5 days));
    }
}

contract CloakGovernorInvariantTest is Test {
    uint256 constant SUPPLY0 = 1_000_000_000_000e18;
    using stdJson for string;

    ShieldPoolPayments pool;
    TestToken cloak;
    CloakGovernor gov;
    GovHandler h;
    address guardian = address(0x6A2D);

    function setUp() public {
        vm.warp(1_900_000_000);
        bytes memory code = vm.readFile("../vendor/gloam/contracts/test/fixtures/Poseidon2.json").readBytes(".bytecode");
        address pos;
        assembly {
            pos := create(0, add(code, 0x20), mload(code))
        }
        pool = new ShieldPoolPayments(pos, address(new ToBindingVerifier()));
        pool.setShieldVerifier(address(new AcceptVerifier()));
        pool.setWithdrawFee(50, address(0xFEE));
        cloak = new TestBurnable();
        gov = new CloakGovernor(
            address(cloak), address(pool), address(new CloakBurner(address(cloak))), guardian, _params(), type(uint256).max
        );
        h = new GovHandler(pool, cloak, gov, guardian);
        cloak.mint(address(h), SUPPLY0);
        targetContract(address(h));
    }

    function _params() internal pure returns (CloakGovernor.Params memory p) {
        p.submissionDeposit = 10_000e18;
        p.decisionDeposit = 500_000e18;
        p.decideTimeout = 3 days;
        p.votingPeriod = 7 days;
        p.confirmPeriod = 1 days;
        p.enactDelay = 1 days;
        p.lockPeriod = 7 days;
        p.maxDeciding = 2;
        p.minApprovalBps = 5000;
        p.minSupportBps = 100;
    }

    /// What the governor holds is exactly what its books say it holds.
    function invariant_holdings_match_the_books() public view {
        assertEq(cloak.balanceOf(address(gov)), gov.totalLocked());
        uint256 sum;
        for (uint256 i = 0; i < h.keyCount(); i++) {
            sum += gov.positionOf(gov.accountFor(h.keyAt(i))).amount;
        }
        assertEq(sum, gov.totalLocked());
    }

    /// HYPE only leaves as a locker's paid rewards; what's held covers every lock's rewards, and once anything is
    /// locked all of it is owed to locks, short of rounding dust (under a wei per count per lock).
    function invariant_hype_held_is_hype_owed() public view {
        uint256 bal = address(gov).balance;
        assertEq(bal, h.hypeSent() - h.hypePaid());
        uint256 sum;
        for (uint256 i = 0; i < h.keyCount(); i++) sum += gov.rewardsOf(gov.accountFor(h.keyAt(i)));
        assertLe(sum, bal);
        assertLe(gov.hypeCounted(), bal);
        if (gov.totalLocked() > 0) assertLe(bal - sum, 1e6);
    }

    /// Only the rules' burns ever reach the burner, and all of it is either waiting there or burned.
    function invariant_burns_are_only_deposits() public view {
        CloakBurner b = CloakBurner(gov.burner());
        assertEq(cloak.balanceOf(address(b)) + b.totalBurned(), h.burnedExpected());
        assertEq(b.sentToDead(), 0); // TestBurnable has burn(): nothing should need the dead address
        assertEq(cloak.totalSupply() + b.burnedFromSupply(), SUPPLY0);
    }

    /// Never more deciding than the cap, and the count matches the proposals in Deciding.
    function invariant_deciding_count() public view {
        uint256 n;
        for (uint256 i = 0; i < gov.proposalCount(); i++) if (gov.proposal(i).state == CloakGovernor.State.Deciding) n++;
        assertEq(n, gov.deciding());
        assertLe(gov.deciding(), 2);
    }

    /// Each proposal's tallies equal the sum of its live votes.
    function invariant_tallies_match_votes() public view {
        uint256 n = gov.proposalCount();
        for (uint256 id = 0; id < n; id++) {
            (uint256 ayes, uint256 nays, uint256 support) = _sums(id);
            CloakGovernor.Proposal memory p = gov.proposal(id);
            assertEq(p.ayes, ayes);
            assertEq(p.nays, nays);
            assertEq(p.support, support);
        }
    }

    function _sums(uint256 id) internal view returns (uint256 ayes, uint256 nays, uint256 support) {
        for (uint256 i = 0; i < h.keyCount(); i++) {
            (uint256 a, uint256 n, uint256 s) = _one(i, id);
            ayes += a;
            nays += n;
            support += s;
        }
    }

    function _one(uint256 i, uint256 id) internal view returns (uint256, uint256, uint256) {
        CloakGovernor.Position memory pos = gov.positionOf(gov.accountFor(h.keyAt(i)));
        if (pos.kind != CloakGovernor.Kind.Vote || pos.removed || pos.proposalId != id) return (0, 0, 0);
        if (pos.choice == CloakGovernor.Choice.Aye) return (gov.weight(pos.votedAmount, pos.conviction), 0, pos.votedAmount);
        if (pos.choice == CloakGovernor.Choice.Nay) return (0, gov.weight(pos.votedAmount, pos.conviction), 0);
        return (0, 0, pos.votedAmount);
    }
}
