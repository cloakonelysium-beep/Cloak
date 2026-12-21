// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakGovernorTest} from "./CloakGovernor.t.sol";
import {CloakGovernor} from "../src/CloakGovernor.sol";

/// Audit fixes (Phage H-01, M-03): the PoCs that used to pass now show each attack failing.
/// Class A (H-01): the governor no longer treats whatever sits at an action's account as locked $CLOAK.
/// Class B (M-03): a revote can't restart the confirmation timer of a proposal that stays passing.
contract AuditFixGov is CloakGovernorTest {
    address attacker = address(0xA77);

    /// A note unshielded straight out of the vault: its nullifier is now spent, owned by nobody in the governor.
    function _spentNullifier() internal returns (bytes32 n) {
        bytes32 commitment = bytes32(uint256(keccak256(abi.encode("note", nextNote))));
        pool.shieldBound(address(cloak), 1_000e18, commitment, hex"00");
        n = bytes32(nextNote);
        nextNote++;
        pool.unshield(abi.encode(address(0x1234)), pool.currentRoot(), n, address(cloak), address(0x1234), 1_000e18);
        assertTrue(pool.isSpent(n));
    }

    // H-01 (a), flipped: 1 wei of public $CLOAK no longer buys the governor's idle HYPE
    function test_H01_idleHypeNotDrainedWithOneWei() public {
        bytes32 n = _spentNullifier();
        assertEq(gov.totalLocked(), 0);
        vm.deal(address(gov), 5 ether); // holder rewards waiting for the next lockers

        CloakGovernor.Key memory k = CloakGovernor.Key(n, 1, attacker, attacker, 1, bytes32("anything"));
        cloak.transfer(gov.accountFor(k), 1); // 1 wei public $CLOAK
        uint256 before = attacker.balance;
        gov.exitAfterTimeout(k);
        assertEq(attacker.balance - before, 0, "no HYPE for a balance that was never locked");
        assertEq(cloak.balanceOf(attacker), 1, "its own wei comes back");
        assertEq(address(gov).balance, 5 ether, "the idle HYPE stays for real lockers");
        assertEq(gov.totalLocked(), 0);
    }

    // H-01 (b), flipped: public $CLOAK sent to an account is held apart, never counted as locked, so the cap holds
    function test_H01_publicCloakCantFillTheCap() public {
        gov = new CloakGovernor(address(cloak), address(pool), BURNER, guardian, _params(), 300_000_000e18);
        uint256 id = _open(21); // a live proposal, deciding
        uint256 lockedBefore = gov.totalLocked();
        bytes32 n = _spentNullifier();
        uint256 pk = 0xA77A;
        CloakGovernor.Key memory k = CloakGovernor.Key(n, 1, vm.addr(pk), attacker, 0, bytes32("x"));
        address acct = gov.accountFor(k);
        cloak.transfer(acct, 300_000_000e18);
        CloakGovernor.Deposit[] memory none;
        bytes memory sig = _sign(pk, gov.finishDigest(acct, none, none));
        gov.release(k, none, none, sig); // an empty release no longer turns the balance into a position
        assertEq(gov.totalLocked(), lockedBefore, "locked total unchanged");
        assertEq(gov.positionOf(acct).amount, 0, "no position, no votes, no rewards");

        // an honest vote still goes through
        CloakGovernor.Key memory kv = _key(1_000_000e18, 31, gov.actionVote(id, CloakGovernor.Choice.Nay, 1));
        CloakGovernor.Spend memory s = _spend(kv);
        vm.prank(relayer);
        gov.vote(s, kv, id, CloakGovernor.Choice.Nay, 1);

        // the sender can still take its own $CLOAK back, and the locked total doesn't move
        uint256 lockedWithVote = gov.totalLocked();
        bytes memory esig = _sign(pk, gov.exitDigest(acct, attacker, gov.nonces(acct)));
        gov.exit(k, attacker, esig);
        assertEq(cloak.balanceOf(attacker), 300_000_000e18);
        assertEq(gov.totalLocked(), lockedWithVote);
    }

    // M-03, flipped: revoting the same way doesn't push back the end of a passing proposal
    function test_M03_revoteNoLongerStallsFinish() public {
        uint256 id = _open(41);
        _vote(id, 60_000_000e18, CloakGovernor.Choice.Aye, 1, 51); // honest ayes
        _vote(id, 10_000_000e18, CloakGovernor.Choice.Nay, 6, 52); // attacker: nays weight == ayes weight
        uint256 pk = 53;
        CloakGovernor.Key memory k = _vote(id, 100e18, CloakGovernor.Choice.Aye, 0, pk); // attacker's tie-breaker
        assertTrue(gov.passing(id));
        uint64 since = gov.proposal(id).confirmingSince;
        CloakGovernor.Proposal memory pr = gov.proposal(id);
        vm.warp(pr.endsAt - 1);
        address acct = gov.accountFor(k);
        bytes memory sig = _sign(pk, gov.revoteDigest(acct, CloakGovernor.Choice.Aye, 0, gov.nonces(acct)));
        gov.revote(k, CloakGovernor.Choice.Aye, 0, sig);
        assertEq(gov.proposal(id).confirmingSince, since, "timer not restarted");
        vm.warp(block.timestamp + 1 days);
        gov.finish(id);
        assertTrue(gov.proposal(id).state != CloakGovernor.State.Deciding, "decided");
    }

    /// Sweep extra (class B): the guardian's brake (lowerMaxLocked) didn't cancel rules queued before it, so anyone
    /// could apply them 3 days later and lift the cap again.
    function test_brakeCancelsQueuedRules() public {
        vm.prank(guardian);
        gov.queueParams(_params(), type(uint256).max);
        vm.prank(guardian);
        gov.lowerMaxLocked(1);
        vm.warp(block.timestamp + 3 days);
        vm.expectRevert(CloakGovernor.BadState.selector);
        gov.applyParams();
        assertEq(gov.maxLocked(), 1);
    }
}
