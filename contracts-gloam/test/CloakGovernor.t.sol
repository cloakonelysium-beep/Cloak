// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, stdJson} from "forge-std/Test.sol";
import {ShieldPoolPayments} from "gloam/ShieldPoolPayments.sol";
import {CloakGovernor, GovAccount} from "../src/CloakGovernor.sol";
import {TestToken} from "../src/TestToken.sol";
import {CloakBurner} from "../src/CloakBurner.sol";
import {AcceptVerifier, ToBindingVerifier} from "./helpers/Mocks.sol";

/// CloakGovernor on Gloam's real vault code (ShieldPoolPayments with its 0.5% fee and deposit limits). The unshield
/// verifier stands in for a Groth16 proof that binds `to`, as in the other escrow tests.
contract CloakGovernorTest is Test {
    using stdJson for string;

    ShieldPoolPayments pool;
    TestToken cloak;
    CloakGovernor gov;

    address guardian = address(0x6A2D);
    address relayer = address(0x5E1A);
    address mallory = address(0xBAD);
    address fallbackTo = address(0xFA11);
    address BURNER; // CloakBurner: burned deposits land here, and are burned at once
    CloakGovernor.Deposit[] internal NOHYPE;

    uint256 constant SUPPLY = 1_000_000_000e18;
    uint256 constant SUB = 10_000e18;
    uint256 constant DEC = 500_000e18;
    uint256 nextNote = 1;

    function setUp() public {
        vm.warp(1_900_000_000);
        pool = new ShieldPoolPayments(_poseidon(), address(new ToBindingVerifier()));
        pool.setShieldVerifier(address(new AcceptVerifier()));
        pool.setWithdrawFee(50, address(0xFEE));
        pool.turnOnDepositLimits();
        cloak = new TestToken("Cloak", "CLOAK", 18);
        cloak.mint(address(this), SUPPLY);
        pool.setDepositLimit(address(cloak), 100_000_000e18, 1_000_000_000e18);
        BURNER = address(new CloakBurner(address(cloak)));
        gov = new CloakGovernor(address(cloak), address(pool), BURNER, guardian, _params(), type(uint256).max);
        cloak.approve(address(pool), type(uint256).max);
    }

    /// What reached the burner: still there, or burned (TestToken has no burn(), so to the dead address).
    function _burned() internal view returns (uint256) {
        return cloak.balanceOf(BURNER) + CloakBurner(BURNER).totalBurned();
    }

    function _poseidon() internal returns (address addr) {
        bytes memory code = vm.readFile("../vendor/gloam/contracts/test/fixtures/Poseidon2.json").readBytes(".bytecode");
        assembly {
            addr := create(0, add(code, 0x20), mload(code))
        }
    }

    function _params() internal pure returns (CloakGovernor.Params memory) {
        return CloakGovernor.Params({
            submissionDeposit: uint128(SUB),
            decisionDeposit: uint128(DEC),
            decideTimeout: 3 days,
            votingPeriod: 7 days,
            confirmPeriod: 1 days,
            enactDelay: 1 days,
            lockPeriod: 7 days,
            maxDeciding: 3,
            minApprovalBps: 5000,
            minSupportBps: 100
        });
    }

    // ───────── helpers ─────────

    function _arrived(uint256 a) internal pure returns (uint256) {
        return a - ((a / 10_000) * 50 + ((a % 10_000) * 50) / 10_000);
    }

    /// A note of `amount` $CLOAK in the vault, and a key for `action` owned by `ownerPk`.
    function _key(uint256 amount, uint256 ownerPk, bytes32 action) internal returns (CloakGovernor.Key memory k) {
        bytes32 commitment = bytes32(uint256(keccak256(abi.encode("note", nextNote))));
        pool.shieldBound(address(cloak), amount, commitment, hex"00");
        k = CloakGovernor.Key(bytes32(nextNote), amount, vm.addr(ownerPk), fallbackTo, 0, action);
        nextNote++;
    }

    function _spend(CloakGovernor.Key memory k) internal view returns (CloakGovernor.Spend memory) {
        return CloakGovernor.Spend(abi.encode(gov.accountFor(k)), pool.currentRoot(), k.nullifier, k.amount);
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _propose(uint256 pk, bytes32 content) internal returns (uint256 id, CloakGovernor.Key memory k) {
        k = _key(SUB * 2, pk, gov.actionPropose(content));
        vm.prank(relayer);
        id = gov.propose(_spend(k), k, content, "ipfs://text");
    }

    function _decide(uint256 id, uint256 pk) internal returns (CloakGovernor.Key memory k) {
        k = _key(DEC * 2, pk, gov.actionDecide(id));
        vm.prank(relayer);
        gov.placeDecisionDeposit(_spend(k), k, id);
    }

    function _vote(uint256 id, uint256 amount, CloakGovernor.Choice c, uint8 conv, uint256 pk) internal returns (CloakGovernor.Key memory k) {
        k = _key(amount, pk, gov.actionVote(id, c, conv));
        vm.prank(relayer);
        gov.vote(_spend(k), k, id, c, conv);
    }

    function _open(uint256 pk) internal returns (uint256 id) {
        (id,) = _propose(pk, keccak256(abi.encode("p", pk)));
        _decide(id, pk + 1000);
    }

    function _releaseAll(CloakGovernor.Key memory k, uint256 pk, uint256 amount) internal {
        address account = gov.accountFor(k);
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](1);
        ds[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(keccak256(abi.encode("back", account, amount)))), amount);
        bytes memory sig = _sign(pk, gov.finishDigest(account, ds, NOHYPE));
        vm.prank(relayer);
        gov.release(k, ds, NOHYPE, sig);
    }

    function _held(CloakGovernor.Key memory k) internal view returns (uint256 amount) {
        (,,,,, amount,) = gov.positions(gov.accountFor(k));
    }

    // ───────── proposing and deciding ─────────

    function test_propose_locks_what_arrived_and_needs_the_deposit() public {
        (uint256 id, CloakGovernor.Key memory k) = _propose(11, keccak256("x"));
        assertEq(id, 0);
        // the submission deposit is burned at once (D-12); what the note brought above it stays the proposer's
        assertEq(_burned(), SUB);
        assertEq(_held(k), _arrived(SUB * 2) - SUB);
        assertEq(gov.totalLocked(), _arrived(SUB * 2) - SUB);
        assertEq(cloak.balanceOf(address(gov)), gov.totalLocked());
        assertEq(uint8(gov.proposal(0).state), uint8(CloakGovernor.State.Submitted));

        // too little: the note brings less than the submission deposit
        CloakGovernor.Key memory small = _key(SUB, 12, gov.actionPropose(keccak256("y")));
        CloakGovernor.Spend memory s = _spend(small);
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Short.selector, _arrived(SUB), SUB));
        gov.propose(s, small, keccak256("y"), "");
    }

    function test_the_action_is_bound_by_the_proof() public {
        bytes32 content = keccak256("real");
        CloakGovernor.Key memory k = _key(SUB * 2, 11, gov.actionPropose(content));
        CloakGovernor.Spend memory s = _spend(k);
        // a copier can't swap the content: the key's action no longer matches
        vm.expectRevert(CloakGovernor.BadAction.selector);
        gov.propose(s, k, keccak256("other"), "");
        // nor the key: a different action gives another account, and the proof (bound to the first) fails
        CloakGovernor.Key memory k2 = k;
        k2.action = gov.actionPropose(keccak256("other"));
        vm.expectRevert();
        gov.propose(s, k2, keccak256("other"), "");
        // nor the owner key
        CloakGovernor.Key memory k3 = k;
        k3.ownerKey = mallory;
        vm.expectRevert();
        gov.propose(s, k3, content, "");
    }

    function test_a_spend_sent_alone_still_acts() public {
        bytes32 content = keccak256("alone");
        CloakGovernor.Key memory k = _key(SUB * 2, 11, gov.actionPropose(content));
        CloakGovernor.Spend memory s = _spend(k);
        address account = gov.accountFor(k);
        // someone copies the spend from the mempool and sends only the unshield
        pool.unshield(s.proof, s.root, s.nullifier, address(cloak), account, s.amount);
        assertEq(cloak.balanceOf(account), _arrived(SUB * 2));
        gov.propose(s, k, content, "");
        assertEq(_held(k), _arrived(SUB * 2) - SUB);
        assertEq(cloak.balanceOf(account), 0);
    }

    function test_decision_deposit_starts_deciding_and_queues_past_capacity() public {
        uint256 a = _open(1);
        uint256 b = _open(2);
        uint256 c = _open(3);
        (uint256 d,) = _propose(4, keccak256("d"));
        _decide(d, 1004);
        assertEq(gov.deciding(), 3);
        assertEq(uint8(gov.proposal(d).state), uint8(CloakGovernor.State.Queued));
        assertEq(gov.queued().length, 1);
        // a deciding one ends: the queued one starts
        vm.warp(block.timestamp + 7 days);
        gov.finish(a);
        assertEq(uint8(gov.proposal(d).state), uint8(CloakGovernor.State.Deciding));
        assertEq(gov.deciding(), 3);
        b;
        c;
    }

    function test_no_decision_deposit_in_time_expires() public {
        (uint256 id, CloakGovernor.Key memory k) = _propose(11, keccak256("x"));
        vm.expectRevert(CloakGovernor.TooEarly.selector);
        gov.expire(id);
        vm.warp(block.timestamp + 3 days + 1);
        // too late for a decision deposit
        CloakGovernor.Key memory dk = _key(DEC * 2, 22, gov.actionDecide(id));
        CloakGovernor.Spend memory ds = _spend(dk);
        vm.expectRevert(CloakGovernor.TooLate.selector);
        gov.placeDecisionDeposit(ds, dk, id);
        gov.expire(id);
        assertEq(_burned(), SUB);
        assertEq(_held(k), _arrived(SUB * 2) - SUB);
        _releaseAll(k, 11, _arrived(SUB * 2) - SUB);
        assertEq(cloak.balanceOf(address(gov)), 0);
    }

    // ───────── voting ─────────

    function test_conviction_weights_and_lock_periods() public {
        assertEq(gov.weight(100, 0), 10);
        for (uint8 c = 1; c <= 6; c++) assertEq(gov.weight(100, c), 100 * uint256(c));
        uint256 id = _open(1);
        CloakGovernor.Key[7] memory ks;
        for (uint8 c = 0; c <= 6; c++) ks[c] = _vote(id, 1_000e18, CloakGovernor.Choice.Aye, c, 100 + c);
        // plenty of support so it passes
        _vote(id, 20_000_000e18, CloakGovernor.Choice.Abstain, 0, 200);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        uint256 end = gov.proposal(id).finishedAt;
        uint256[7] memory periods = [uint256(0), 1, 2, 4, 8, 16, 32];
        for (uint8 c = 0; c <= 6; c++) assertEq(gov.freeAt(gov.accountFor(ks[c])), c == 0 ? 0 : end + periods[c] * 7 days);
    }

    function test_abstain_counts_for_support_only_and_cannot_carry_conviction() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory k = _key(1_000e18, 5, gov.actionVote(id, CloakGovernor.Choice.Abstain, 1));
        CloakGovernor.Spend memory s = _spend(k);
        vm.expectRevert(CloakGovernor.BadAction.selector);
        gov.vote(s, k, id, CloakGovernor.Choice.Abstain, 1);
        _vote(id, 1_000e18, CloakGovernor.Choice.Abstain, 0, 6);
        CloakGovernor.Proposal memory p = gov.proposal(id);
        assertEq(p.ayes, 0);
        assertEq(p.nays, 0);
        assertEq(p.support, _arrived(1_000e18));
    }

    function test_approval_is_conviction_weighted() public {
        uint256 id = _open(1);
        _vote(id, 12_000_000e18, CloakGovernor.Choice.Aye, 1, 7); // ~12M
        _vote(id, 5_000_000e18, CloakGovernor.Choice.Nay, 6, 8); // ~30M
        assertFalse(gov.passing(id));
        _vote(id, 4_000_000e18, CloakGovernor.Choice.Aye, 6, 9); // +~24M: ~36M > ~30M
        assertTrue(gov.passing(id));
    }

    function test_approved_flow_refunds_deposits_and_locks_winning_conviction() public {
        (uint256 id, CloakGovernor.Key memory pk) = _propose(1, keccak256("go"));
        CloakGovernor.Key memory dk = _decide(id, 2);
        CloakGovernor.Key memory aye = _vote(id, 12_000_000e18, CloakGovernor.Choice.Aye, 3, 7);
        CloakGovernor.Key memory nay = _vote(id, 1_000_000e18, CloakGovernor.Choice.Nay, 6, 8);
        vm.expectRevert(CloakGovernor.TooEarly.selector);
        gov.finish(id);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        CloakGovernor.Proposal memory p = gov.proposal(id);
        assertEq(uint8(p.state), uint8(CloakGovernor.State.Approved));
        assertEq(p.enactAt, block.timestamp + 1 days);
        assertEq(_burned(), SUB); // only the submission deposit, burned when it opened
        // the decision deposit, the proposer's excess and the losing side come back at once
        _releaseAll(pk, 1, _arrived(SUB * 2) - SUB);
        _releaseAll(dk, 2, _arrived(DEC * 2));
        _releaseAll(nay, 8, _arrived(1_000_000e18));
        // the winning Aye with conviction 3 (4 periods) waits 28 days
        address acct = gov.accountFor(aye);
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](1);
        ds[0] = CloakGovernor.Deposit(hex"00", keccak256("aye-back"), _arrived(12_000_000e18));
        bytes memory sig = _sign(7, gov.finishDigest(acct, ds, NOHYPE));
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Locked.selector, uint256(p.finishedAt) + 28 days));
        gov.release(aye, ds, NOHYPE, sig);
        vm.warp(uint256(p.finishedAt) + 28 days);
        gov.release(aye, ds, NOHYPE, sig);
        assertEq(gov.totalLocked(), 0);
        assertEq(cloak.balanceOf(address(gov)), 0);
    }

    function test_rejected_burns_both_deposits_and_locks_winning_nays() public {
        (uint256 id, CloakGovernor.Key memory pk) = _propose(1, keccak256("no"));
        CloakGovernor.Key memory dk = _decide(id, 2);
        CloakGovernor.Key memory nay = _vote(id, 2_000_000e18, CloakGovernor.Choice.Nay, 1, 8);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Rejected));
        assertEq(_burned(), SUB); // the seed is forfeit, burned when anyone asks (or on release)
        address dAcct = gov.accountFor(dk);
        gov.burnForfeited(dAcct);
        assertEq(_burned(), SUB + DEC);
        vm.expectRevert(CloakGovernor.BadState.selector);
        gov.burnForfeited(dAcct); // only once
        assertEq(_held(pk), _arrived(SUB * 2) - SUB);
        assertEq(_held(dk), _arrived(DEC * 2) - DEC);
        assertEq(gov.freeAt(gov.accountFor(nay)), uint256(gov.proposal(id).finishedAt) + 7 days);
    }

    function test_a_late_aye_keeps_voting_open_until_it_has_held_for_the_confirm_period() public {
        uint256 id = _open(1);
        vm.warp(block.timestamp + 7 days - 1 hours);
        _vote(id, 12_000_000e18, CloakGovernor.Choice.Aye, 1, 7);
        vm.warp(block.timestamp + 2 hours); // past the voting period
        vm.expectRevert(CloakGovernor.TooEarly.selector);
        gov.finish(id);
        // opponents can still answer: voting stays open while it confirms
        _vote(id, 20_000_000e18, CloakGovernor.Choice.Nay, 1, 8);
        assertFalse(gov.passing(id));
        gov.finish(id);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Rejected));
    }

    function test_a_late_aye_that_holds_passes_after_the_confirm_period() public {
        uint256 id = _open(1);
        vm.warp(block.timestamp + 7 days - 1 hours);
        _vote(id, 12_000_000e18, CloakGovernor.Choice.Aye, 1, 7);
        vm.warp(block.timestamp + 1 days);
        gov.finish(id);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Approved));
    }

    function test_voting_closes_after_the_period_when_not_passing() public {
        uint256 id = _open(1);
        vm.warp(block.timestamp + 7 days);
        CloakGovernor.Key memory k = _key(1_000e18, 9, gov.actionVote(id, CloakGovernor.Choice.Aye, 1));
        CloakGovernor.Spend memory s = _spend(k);
        vm.expectRevert(CloakGovernor.BadState.selector);
        gov.vote(s, k, id, CloakGovernor.Choice.Aye, 1);
    }

    function test_revote_and_remove_need_the_owner_signature_once() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory k = _vote(id, 12_000_000e18, CloakGovernor.Choice.Aye, 1, 7);
        address acct = gov.accountFor(k);
        bytes memory bad = _sign(99, gov.revoteDigest(acct, CloakGovernor.Choice.Nay, 2, 0));
        vm.expectRevert(CloakGovernor.BadSignature.selector);
        gov.revote(k, CloakGovernor.Choice.Nay, 2, bad);
        bytes memory sig = _sign(7, gov.revoteDigest(acct, CloakGovernor.Choice.Nay, 2, 0));
        gov.revote(k, CloakGovernor.Choice.Nay, 2, sig);
        CloakGovernor.Proposal memory p = gov.proposal(id);
        assertEq(p.ayes, 0);
        assertEq(p.nays, _arrived(12_000_000e18) * 2);
        vm.expectRevert(CloakGovernor.BadSignature.selector); // replay: the nonce moved on
        gov.revote(k, CloakGovernor.Choice.Nay, 2, sig);
        gov.removeVote(k, _sign(7, gov.removeDigest(acct, 1)));
        p = gov.proposal(id);
        assertEq(p.nays, 0);
        assertEq(gov.freeAt(acct), 0);
        _releaseAll(k, 7, _arrived(12_000_000e18));
    }

    // ───────── guardian ─────────

    function test_cancel_returns_the_decision_deposit_kill_burns_it() public {
        (uint256 a, CloakGovernor.Key memory pa) = _propose(1, keccak256("a"));
        CloakGovernor.Key memory da = _decide(a, 2);
        CloakGovernor.Key memory va = _vote(a, 1_000e18, CloakGovernor.Choice.Aye, 6, 3);
        (uint256 b, CloakGovernor.Key memory pb) = _propose(4, keccak256("b"));
        CloakGovernor.Key memory db = _decide(b, 5);
        CloakGovernor.Key memory vb = _vote(b, 1_000e18, CloakGovernor.Choice.Aye, 6, 6);

        vm.expectRevert(CloakGovernor.NotGuardian.selector);
        gov.cancel(a, "x");
        vm.startPrank(guardian);
        gov.cancel(a, "duplicate");
        gov.kill(b, "spam");
        vm.stopPrank();
        assertEq(gov.deciding(), 0);
        address daAcct = gov.accountFor(da);
        vm.expectRevert(CloakGovernor.BadState.selector);
        gov.burnForfeited(daAcct); // a was cancelled: its seed comes back, nothing to burn
        gov.burnForfeited(gov.accountFor(db));
        assertEq(_burned(), SUB + SUB + DEC); // both submission deposits, and b's decision deposit
        _releaseAll(pa, 1, _arrived(SUB * 2) - SUB);
        _releaseAll(da, 2, _arrived(DEC * 2));
        _releaseAll(va, 3, _arrived(1_000e18));
        _releaseAll(pb, 4, _arrived(SUB * 2) - SUB);
        _releaseAll(db, 5, _arrived(DEC * 2) - DEC);
        _releaseAll(vb, 6, _arrived(1_000e18));
        assertEq(gov.totalLocked(), 0);
        assertEq(cloak.balanceOf(address(gov)), 0);
    }

    function test_guardian_cannot_move_held_cloak() public {
        uint256 id = _open(1);
        _vote(id, 1_000e18, CloakGovernor.Choice.Aye, 6, 3);
        // the guardian has no function that sends $CLOAK anywhere: only burns of deposits by kill
        vm.prank(guardian);
        gov.kill(id, "spam");
        assertEq(cloak.balanceOf(address(gov)), gov.totalLocked());
    }

    function test_queued_params_lapse_after_fourteen_days() public {
        uint256 t0 = vm.getBlockTimestamp();
        CloakGovernor.Params memory p = _params();
        p.submissionDeposit = uint128(SUB * 3);
        vm.prank(guardian);
        gov.queueParams(p, type(uint256).max);
        vm.warp(t0 + 17 days + 1);
        vm.expectRevert(CloakGovernor.TooLate.selector);
        gov.applyParams();
        vm.warp(t0 + 17 days); // the last second they can run
        gov.applyParams();
        assertEq(gov.queuedParamsAt(), 0);
        CloakGovernor.Key memory k = _key(SUB * 4, 1, gov.actionPropose(keccak256("later")));
        uint256 id = gov.propose(_spend(k), k, keccak256("later"), "");
        assertEq(gov.proposal(id).p.submissionDeposit, SUB * 3);
    }

    function test_params_wait_three_days_and_apply_to_later_proposals() public {
        (uint256 id,) = _propose(1, keccak256("before"));
        CloakGovernor.Params memory p = _params();
        p.submissionDeposit = uint128(SUB * 3);
        vm.prank(guardian);
        gov.queueParams(p, type(uint256).max);
        vm.expectRevert(CloakGovernor.TooEarly.selector);
        gov.applyParams();
        vm.warp(block.timestamp + 3 days);
        gov.applyParams();
        assertEq(gov.proposal(id).p.submissionDeposit, SUB); // the earlier proposal keeps its rules
        CloakGovernor.Key memory k = _key(SUB * 2, 2, gov.actionPropose(keccak256("after")));
        CloakGovernor.Spend memory s = _spend(k);
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Short.selector, _arrived(SUB * 2), SUB * 3));
        gov.propose(s, k, keccak256("after"), "");
    }

    function test_bad_params_are_refused() public {
        CloakGovernor.Params memory p = _params();
        p.minApprovalBps = 4999;
        vm.prank(guardian);
        vm.expectRevert(CloakGovernor.BadParams.selector);
        gov.queueParams(p, 1);
        p = _params();
        p.maxDeciding = 0;
        vm.prank(guardian);
        vm.expectRevert(CloakGovernor.BadParams.selector);
        gov.queueParams(p, 1);
    }

    function test_cap_on_what_the_governor_holds() public {
        vm.prank(guardian);
        gov.lowerMaxLocked(SUB * 2);
        _propose(1, keccak256("a"));
        CloakGovernor.Key memory k = _key(SUB * 2, 2, gov.actionPropose(keccak256("b")));
        CloakGovernor.Spend memory s = _spend(k);
        vm.expectRevert(CloakGovernor.OverCap.selector);
        gov.propose(s, k, keccak256("b"), "");
    }

    function test_guardian_moves_in_two_steps() public {
        vm.prank(guardian);
        gov.offerGuardian(address(0xB0B));
        vm.prank(mallory);
        vm.expectRevert(CloakGovernor.NotGuardian.selector);
        gov.acceptGuardian();
        vm.prank(address(0xB0B));
        gov.acceptGuardian();
        assertEq(gov.guardian(), address(0xB0B));
    }

    // ───────── getting it back ─────────

    function test_release_needs_the_owner_and_never_more_than_held() public {
        (, CloakGovernor.Key memory k) = _propose(1, keccak256("x"));
        vm.prank(guardian);
        gov.cancel(0, "test");
        address acct = gov.accountFor(k);
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](1);
        ds[0] = CloakGovernor.Deposit(hex"00", keccak256("c"), _arrived(SUB * 2) - SUB + 1);
        bytes memory sig = _sign(1, gov.finishDigest(acct, ds, NOHYPE));
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Short.selector, _arrived(SUB * 2) - SUB, _arrived(SUB * 2) - SUB + 1));
        gov.release(k, ds, NOHYPE, sig);
        ds[0].amount = _arrived(SUB * 2) - SUB;
        bytes memory wrong = _sign(2, gov.finishDigest(acct, ds, NOHYPE));
        vm.expectRevert(CloakGovernor.BadSignature.selector);
        gov.release(k, ds, NOHYPE, wrong);
        // split into two notes
        CloakGovernor.Deposit[] memory two = new CloakGovernor.Deposit[](2);
        two[0] = CloakGovernor.Deposit(hex"00", keccak256("c1"), SUB / 2);
        two[1] = CloakGovernor.Deposit(hex"00", keccak256("c2"), _arrived(SUB * 2) - SUB - SUB / 2);
        gov.release(k, two, NOHYPE, _sign(1, gov.finishDigest(acct, two, NOHYPE)));
        assertTrue(pool.commitmentSeen(keccak256("c1")) && pool.commitmentSeen(keccak256("c2")));
        assertEq(cloak.balanceOf(address(gov)), 0);
    }

    function test_when_the_vault_is_full_the_cloak_waits_here() public {
        (, CloakGovernor.Key memory k) = _propose(1, keccak256("x"));
        vm.prank(guardian);
        gov.cancel(0, "test");
        pool.lowerDepositLimit(address(cloak), 1e18, 1_000_000_000e18); // per deposit far below the amount
        address acct = gov.accountFor(k);
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](1);
        ds[0] = CloakGovernor.Deposit(hex"00", keccak256("c"), _arrived(SUB * 2) - SUB);
        bytes memory sig = _sign(1, gov.finishDigest(acct, ds, NOHYPE));
        vm.expectRevert();
        gov.release(k, ds, NOHYPE, sig);
        assertEq(_held(k), _arrived(SUB * 2) - SUB); // nothing moved, nothing sent anywhere public
    }

    function test_exit_by_owner_and_after_timeout_only_when_free() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory k = _key(1_000e18, 7, gov.actionVote(id, CloakGovernor.Choice.Aye, 1));
        k.exitAfter = block.timestamp + 1 days;
        vm.prank(relayer);
        gov.vote(_spend(k), k, id, CloakGovernor.Choice.Aye, 1);
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Locked.selector, type(uint256).max));
        gov.exitAfterTimeout(k);
        address acct = gov.accountFor(k);
        bytes memory sig = _sign(7, gov.exitDigest(acct, address(0xCAFE), 0));
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Locked.selector, type(uint256).max));
        gov.exit(k, address(0xCAFE), sig);
        vm.prank(guardian);
        gov.cancel(id, "test");
        gov.exitAfterTimeout(k);
        assertEq(cloak.balanceOf(fallbackTo), _arrived(1_000e18));
    }

    function test_a_strangers_top_up_is_never_counted_and_goes_back_to_the_owner() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory k = _key(1_000e18, 7, gov.actionVote(id, CloakGovernor.Choice.Aye, 1));
        address acct = gov.accountFor(k);
        cloak.transfer(acct, 5_000_000e18); // a stranger tries to inflate the vote
        vm.prank(relayer);
        gov.vote(_spend(k), k, id, CloakGovernor.Choice.Aye, 1);
        assertEq(gov.proposal(id).ayes, _arrived(1_000e18));
        vm.prank(guardian);
        gov.cancel(id, "test");
        _releaseAll(k, 7, _arrived(1_000e18) + 5_000_000e18);
        assertEq(_held(k), 0);
        assertEq(cloak.balanceOf(address(gov)), gov.totalLocked());
    }

    function test_a_spend_sent_alone_and_never_acted_on_comes_back() public {
        CloakGovernor.Key memory k = _key(1_000e18, 7, gov.actionPropose(keccak256("never")));
        CloakGovernor.Spend memory s = _spend(k);
        pool.unshield(s.proof, s.root, s.nullifier, address(cloak), gov.accountFor(k), s.amount);
        _releaseAll(k, 7, _arrived(1_000e18));
        assertEq(cloak.balanceOf(gov.accountFor(k)), 0);
    }

    function test_one_action_per_account() public {
        bytes32 content = keccak256("once");
        CloakGovernor.Key memory k = _key(SUB * 2, 1, gov.actionPropose(content));
        CloakGovernor.Spend memory s = _spend(k);
        gov.propose(s, k, content, "");
        vm.expectRevert(CloakGovernor.BadState.selector);
        gov.propose(s, k, content, "");
    }

    // ───────── fuzz ─────────

    /// Any mix of votes: the tallies equal the sums, and what the governor holds equals totalLocked.
    function testFuzz_tallies_and_holdings_add_up(uint256 seed) public {
        uint256 id = _open(1);
        uint256 ayes;
        uint256 nays;
        uint256 support;
        for (uint256 i = 0; i < 12; i++) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 amount = 1e18 + (r % 3_000_000e18);
            CloakGovernor.Choice c = CloakGovernor.Choice(1 + (r >> 64) % 3);
            uint8 conv = c == CloakGovernor.Choice.Abstain ? 0 : uint8((r >> 128) % 7);
            _vote(id, amount, c, conv, 500 + i);
            uint256 got = _arrived(amount);
            uint256 w = gov.weight(got, conv);
            if (c == CloakGovernor.Choice.Aye) {
                ayes += w;
                support += got;
            } else if (c == CloakGovernor.Choice.Nay) {
                nays += w;
            } else {
                support += got;
            }
        }
        CloakGovernor.Proposal memory p = gov.proposal(id);
        assertEq(p.ayes, ayes);
        assertEq(p.nays, nays);
        assertEq(p.support, support);
        assertEq(cloak.balanceOf(address(gov)), gov.totalLocked());
        vm.warp(block.timestamp + 8 days);
        if (gov.passing(id)) gov.finish(id);
        else gov.finish(id);
        assertEq(cloak.balanceOf(address(gov)), gov.totalLocked());
    }

    function testFuzz_weight_never_overflows_or_loses(uint128 amount, uint8 conv) public view {
        conv = uint8(bound(conv, 0, 6));
        uint256 w = gov.weight(amount, conv);
        if (conv == 0) assertEq(w, uint256(amount) / 10);
        else assertEq(w, uint256(amount) * conv);
    }

    // ── holder rewards: lockers earn the HYPE on their locked $CLOAK (D-17) ──

    function _hype(uint256 v) internal {
        vm.deal(address(this), v);
        (bool ok,) = address(gov).call{value: v}("");
        assertTrue(ok);
    }

    function _owed(CloakGovernor.Key memory k) internal view returns (uint256) {
        return gov.rewardsOf(gov.accountFor(k));
    }

    /// Release with every bit of the action's $CLOAK and `hypeBack` of its HYPE, as notes.
    function _releaseWithHype(CloakGovernor.Key memory k, uint256 pk, uint256 hypeBack) internal {
        address account = gov.accountFor(k);
        uint256 amount = _held(k);
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](amount > 0 ? 1 : 0);
        if (amount > 0) ds[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(keccak256(abi.encode("back", account, amount)))), amount);
        CloakGovernor.Deposit[] memory hy = new CloakGovernor.Deposit[](1);
        hy[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(keccak256(abi.encode("hype", account, hypeBack)))), hypeBack);
        bytes memory sig = _sign(pk, gov.finishDigest(account, ds, hy));
        vm.prank(relayer);
        gov.release(k, ds, hy, sig);
    }

    function _openHype() internal {
        pool.setDepositLimit(address(0), 1_000 ether, 1_000_000 ether);
    }

    /// Each lock earns by its amount while it's held: 1:3 for the first HYPE, 1:3:4 once a third joins.
    function test_rewards_split_by_amount_and_time() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory a = _vote(id, 1_000_000e18, CloakGovernor.Choice.Aye, 0, 11);
        CloakGovernor.Key memory b = _vote(id, 3_000_000e18, CloakGovernor.Choice.Nay, 0, 12);
        // the proposal's own actions hold $CLOAK too: count them in
        uint256 others = gov.totalLocked() - _held(a) - _held(b);
        _hype(4 ether);
        gov.collectHolderRewards();
        uint256 total = gov.totalLocked();
        assertApproxEqAbs(_owed(a), (4 ether * _held(a)) / total, 2);
        assertApproxEqAbs(_owed(b), (4 ether * _held(b)) / total, 2);
        assertApproxEqAbs(_owed(b), 3 * _owed(a), 4);
        CloakGovernor.Key memory c = _vote(id, 4_000_000e18, CloakGovernor.Choice.Aye, 0, 13);
        assertEq(_owed(c), 0, "a new lock earns nothing that arrived before it");
        uint256 aBefore = _owed(a);
        _hype(8 ether);
        gov.collectHolderRewards();
        uint256 total2 = gov.totalLocked();
        assertApproxEqAbs(_owed(c), (8 ether * _held(c)) / total2, 2);
        assertApproxEqAbs(_owed(a) - aBefore, (8 ether * _held(a)) / total2, 2);
        assertApproxEqAbs(_owed(c), 4 * (_owed(a) - aBefore), 8);
        assertGt(others, 0);
    }

    /// HYPE that arrives with nothing held waits for the next lockers.
    function test_hype_with_nothing_held_waits() public {
        _hype(1 ether);
        gov.collectHolderRewards();
        assertEq(gov.rewardPerLocked(), 0);
        (uint256 id, CloakGovernor.Key memory p) = _propose(1, keccak256("w"));
        id;
        // the proposer's action is the only one held: it gets all of it
        assertApproxEqAbs(_owed(p), 1 ether, 1);
    }

    /// At release, a lock's HYPE goes back as notes next to its $CLOAK; never more than it earned.
    function test_release_pays_hype_as_notes() public {
        _openHype();
        uint256 id = _open(1);
        CloakGovernor.Key memory a = _vote(id, 2_000_000e18, CloakGovernor.Choice.Aye, 0, 11);
        _hype(1 ether);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        uint256 owed = _owed(a);
        assertGt(owed, 0);
        address account = gov.accountFor(a);
        // more than earned is refused
        CloakGovernor.Deposit[] memory ds = new CloakGovernor.Deposit[](0);
        CloakGovernor.Deposit[] memory hy = new CloakGovernor.Deposit[](1);
        hy[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(1)), owed + 1);
        bytes memory sig = _sign(11, gov.finishDigest(account, ds, hy));
        vm.expectRevert(abi.encodeWithSelector(CloakGovernor.Short.selector, owed, owed + 1));
        gov.release(a, ds, hy, sig);
        // HYPE signed for can't be swapped for other notes
        hy[0] = CloakGovernor.Deposit(hex"00", bytes32(uint256(2)), owed);
        vm.expectRevert(CloakGovernor.BadSignature.selector);
        gov.release(a, ds, hy, sig);
        uint256 vaultBefore = address(pool).balance;
        uint256 govBefore = address(gov).balance;
        _releaseWithHype(a, 11, owed);
        assertEq(address(pool).balance - vaultBefore, owed);
        assertEq(govBefore - address(gov).balance, owed);
        assertEq(_owed(a), 0);
        assertEq(_held(a), 0);
    }

    /// HYPE can also come back on its own, after the $CLOAK, in a later release.
    function test_hype_after_the_cloak() public {
        _openHype();
        uint256 id = _open(1);
        CloakGovernor.Key memory a = _vote(id, 2_000_000e18, CloakGovernor.Choice.Aye, 0, 11);
        _hype(1 ether);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        _releaseAll(a, 11, _held(a));
        uint256 owed = _owed(a);
        assertGt(owed, 0, "earned while held, still owed after the $CLOAK left");
        _hype(1 ether); // after it left: none of this is its
        gov.collectHolderRewards();
        assertEq(_owed(a), owed);
        _releaseWithHype(a, 11, owed);
        assertEq(_owed(a), 0);
    }

    /// A vote taken back early earns only while it was held.
    function test_early_leaver_gets_only_what_it_earned() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory a = _vote(id, 1_000_000e18, CloakGovernor.Choice.Aye, 0, 11);
        CloakGovernor.Key memory b = _vote(id, 1_000_000e18, CloakGovernor.Choice.Aye, 0, 12);
        _hype(2 ether);
        bytes memory sig = _sign(11, gov.removeDigest(gov.accountFor(a), 0));
        gov.removeVote(a, sig);
        _releaseAll(a, 11, _held(a)); // counts the 2 HYPE first, then a leaves
        uint256 aOwed = _owed(a);
        uint256 bMid = _owed(b);
        assertApproxEqAbs(aOwed, bMid, 2);
        _hype(5 ether);
        gov.collectHolderRewards();
        assertEq(_owed(a), aOwed, "nothing after it left");
        assertGt(_owed(b) - bMid, 0);
    }

    /// Exit pays the HYPE with the $CLOAK, in the clear; if the address won't take HYPE it stays owed.
    function test_exit_pays_hype_too() public {
        uint256 id = _open(1);
        CloakGovernor.Key memory a = _vote(id, 1_000_000e18, CloakGovernor.Choice.Aye, 0, 11);
        CloakGovernor.Key memory b = _vote(id, 1_000_000e18, CloakGovernor.Choice.Aye, 0, 12);
        _hype(2 ether);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        address to = address(0xCAFE);
        uint256 owed = _owed(a);
        bytes memory sig = _sign(11, gov.exitDigest(gov.accountFor(a), to, 0));
        gov.exit(a, to, sig);
        assertEq(to.balance, owed);
        assertEq(_owed(a), 0);
        // a contract that refuses HYPE: the $CLOAK leaves, the HYPE stays owed
        Refuser r = new Refuser();
        uint256 bOwed = _owed(b);
        bytes memory sig2 = _sign(12, gov.exitDigest(gov.accountFor(b), address(r), 0));
        gov.exit(b, address(r), sig2);
        assertEq(_held(b), 0);
        assertGt(cloak.balanceOf(address(r)), 0);
        assertEq(_owed(b), bOwed);
        assertEq(address(r).balance, 0);
    }

    /// Before any change to what's held, the governor claims from $CLOAK, so a newcomer can't take an earlier share.
    function test_claims_before_a_new_lock() public {
        RewardToken rt = new RewardToken();
        cloak = rt;
        cloak.mint(address(this), SUPPLY);
        pool.setDepositLimit(address(rt), 100_000_000e18, 1_000_000_000e18);
        gov = new CloakGovernor(address(rt), address(pool), BURNER, guardian, _params(), type(uint256).max);
        cloak.approve(address(pool), type(uint256).max);
        uint256 id = _open(1);
        CloakGovernor.Key memory a = _vote(id, 1_000_000e18, CloakGovernor.Choice.Aye, 0, 11);
        vm.deal(address(rt), 10 ether);
        rt.setEarned(address(gov), 3 ether);
        uint256 before = gov.totalLocked();
        CloakGovernor.Key memory late = _vote(id, 50_000_000e18, CloakGovernor.Choice.Aye, 0, 12);
        assertEq(address(gov).balance, 3 ether, "claimed while the newcomer came in");
        assertEq(_owed(late), 0);
        assertApproxEqAbs(_owed(a), (3 ether * _held(a)) / before, 2);
        // anyone may collect
        rt.setEarned(address(gov), 1 ether);
        vm.prank(mallory);
        gov.collectHolderRewards();
        assertEq(address(gov).balance, 4 ether);
    }

    /// A burned deposit earned while it was held; the proposer keeps that.
    function test_burned_part_earned_until_burned() public {
        (uint256 id, CloakGovernor.Key memory p) = _propose(1, keccak256("b"));
        id;
        _hype(1 ether);
        gov.collectHolderRewards();
        // the proposer's action holds what the note brought above the burned deposit
        assertApproxEqAbs(_owed(p), 1 ether, 1);
    }

    function test_constructor_checks() public {
        vm.expectRevert(CloakGovernor.BadParams.selector);
        new CloakGovernor(address(cloak), address(pool), BURNER, address(0), _params(), type(uint256).max);
    }

    // ───────── seeding the decision deposit ─────────

    function _seed(uint256 id, uint256 note, uint256 pk) internal returns (CloakGovernor.Key memory k) {
        k = _key(note, pk, gov.actionDecide(id));
        vm.prank(relayer);
        gov.placeDecisionDeposit(_spend(k), k, id);
    }

    function test_several_seeders_fill_the_deposit_and_the_vote_starts() public {
        (uint256 id,) = _propose(1, keccak256("seed"));
        CloakGovernor.Key memory a = _seed(id, 200_000e18, 21);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Submitted));
        assertEq(gov.proposal(id).seeded, _arrived(200_000e18));
        CloakGovernor.Key memory b = _seed(id, 200_000e18, 22);
        assertEq(gov.proposal(id).seeders, 2);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Submitted));
        // the last seed brings more than is left: only what's left counts
        uint256 left = DEC - gov.proposal(id).seeded;
        CloakGovernor.Key memory c = _seed(id, 300_000e18, 23);
        assertEq(gov.proposal(id).seeded, DEC);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Deciding));
        (,,,,,, uint256 counted) = gov.positions(gov.accountFor(c));
        assertEq(counted, left);
        assertEq(_held(a) + _held(b) + _held(c), _arrived(200_000e18) * 2 + _arrived(300_000e18));
        // the deposit is full: no more seeds
        CloakGovernor.Key memory d = _key(1_000e18, 24, gov.actionDecide(id));
        CloakGovernor.Spend memory sd = _spend(d);
        vm.prank(relayer);
        vm.expectRevert(CloakGovernor.BadState.selector);
        gov.placeDecisionDeposit(sd, d, id);
    }

    function test_an_unfilled_deposit_expires_and_every_seed_comes_back() public {
        (uint256 id,) = _propose(1, keccak256("short"));
        CloakGovernor.Key memory a = _seed(id, 100_000e18, 31);
        CloakGovernor.Key memory b = _seed(id, 50_000e18, 32);
        vm.warp(block.timestamp + 3 days + 1);
        CloakGovernor.Key memory late = _key(1_000_000e18, 33, gov.actionDecide(id));
        CloakGovernor.Spend memory sl = _spend(late);
        vm.prank(relayer);
        vm.expectRevert(CloakGovernor.TooLate.selector);
        gov.placeDecisionDeposit(sl, late, id);
        gov.expire(id);
        uint256 burnedBefore = _burned();
        _releaseAll(a, 31, _arrived(100_000e18));
        _releaseAll(b, 32, _arrived(50_000e18));
        assertEq(_burned(), burnedBefore); // nothing of the seeds burned
        assertEq(_held(a) + _held(b), 0);
    }

    function test_a_rejected_proposal_burns_each_seeds_counted_part_and_returns_the_rest() public {
        (uint256 id,) = _propose(1, keccak256("lose"));
        CloakGovernor.Key memory a = _seed(id, 300_000e18, 41);
        uint256 left = DEC - gov.proposal(id).seeded;
        CloakGovernor.Key memory b = _seed(id, 400_000e18, 42); // brings more than is left
        _vote(id, 2_000_000e18, CloakGovernor.Choice.Nay, 0, 43);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id);
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Rejected));
        uint256 burnedBefore = _burned();
        // release burns the counted part first, and only the extra comes back
        _releaseAll(b, 42, _arrived(400_000e18) - left);
        assertEq(_burned(), burnedBefore + left);
        gov.burnForfeited(gov.accountFor(a));
        assertEq(_burned(), burnedBefore + DEC);
        assertEq(_held(a), 0);
    }

    function test_a_passed_proposal_returns_every_seed() public {
        (uint256 id,) = _propose(1, keccak256("win"));
        CloakGovernor.Key memory a = _seed(id, 250_000e18, 51);
        CloakGovernor.Key memory b = _seed(id, 260_000e18, 52);
        _vote(id, 20_000_000e18, CloakGovernor.Choice.Aye, 1, 53);
        vm.warp(block.timestamp + 7 days);
        gov.finish(id); // passing since the vote, so past its confirm period already
        assertEq(uint8(gov.proposal(id).state), uint8(CloakGovernor.State.Approved));
        uint256 burnedBefore = _burned();
        _releaseAll(a, 51, _arrived(250_000e18));
        _releaseAll(b, 52, _arrived(260_000e18));
        assertEq(_burned(), burnedBefore);
    }

}

/// $CLOAK as Montra made it, for the governor's purposes: a holder claims its HYPE rewards.
contract RewardToken is TestToken {
    mapping(address => uint256) public earned;

    constructor() TestToken("Cloak", "CLOAK", 18) {}

    function setEarned(address a, uint256 v) external {
        earned[a] = v;
    }

    function claimRewards() external returns (uint256 v) {
        v = earned[msg.sender];
        earned[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: v}("");
        require(ok, "push");
    }

    receive() external payable {}

}

/// Takes $CLOAK, refuses HYPE.
contract Refuser {
    receive() external payable {
        revert("no");
    }
}
