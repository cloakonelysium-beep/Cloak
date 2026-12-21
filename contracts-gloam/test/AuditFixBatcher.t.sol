// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakBatcherRoundsTest} from "./CloakBatcherRounds.t.sol";
import {CloakBatcherBase} from "../src/CloakBatcherBase.sol";

/// Audit fix (Phage M-08, class B "terms not bound"): the price a round crosses at is held to the reference from
/// before the round, not to a spot the first order's sender could set.
contract AuditFixBatcher is CloakBatcherRoundsTest {
    /// Push the pool 10%, place the round's first order in the same block (spotStart = the pushed price), and hold the
    /// push through the round. The round's average then matches spotStart, which used to be enough to cross. Now it is
    /// checked only against the time-weighted price from before the round, so the round is refunded.
    function test_M08_pushedFirstOrderCantSetTheBand() public {
        launch.mint(address(pair), 10_000e18);
        pair.sync();
        _order(true, 1e18);
        _order(false, 1000e18);
        uint64 round = batcher.currentRound();
        _endRound();
        vm.expectRevert(CloakBatcherBase.Slipped.selector);
        batcher.settle(address(launch), round);
    }
}
