// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {CloakConfig} from "cloak/CloakConfig.sol";
import {IMarketSeeder, IFeeLocker} from "cloak/CloakAuction.sol";
import {CloakAuctionPremium} from "cloak/CloakAuctionPremium.sol";
import {CloakPremiumFactory} from "cloak/CloakPremiumFactory.sol";
import {CloakPremiumConfig} from "cloak/CloakPremiumConfig.sol";
import {CloakToken} from "cloak/CloakToken.sol";
import {CloakVestingDeployer} from "cloak/CloakVesting.sol";
import {CloakFundsGate} from "cloak-gloam/CloakFundsGate.sol";
import {CloakV4Hook, ICloakLaunchFactory} from "../src/CloakV4Hook.sol";

/// Stands in for Gloam's funds verifier (the circuit is Gloam's, fixed): every proof passes, so this test is about
/// what the contracts do with one.
contract YesFunds {
    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[8] calldata)
        external
        pure
        returns (bool)
    {
        return true;
    }
}

/// A vault as far as the gate reads it: known roots, and which nullifiers are spent.
contract NoteVault {
    mapping(bytes32 => bool) public isSpent;

    function isKnownRoot(bytes32) external pure returns (bool) {
        return true;
    }

    function spend(bytes32 n) external {
        isSpent[n] = true;
    }
}

/**
 * A premium launch end to end on the real Uniswap v4 PoolManager and CloakV4Hook, with the real CloakFundsGate: a
 * holder proves privately into the launch's own gate, outbids a public bid with the boost, pays less, and the hook
 * opens the pool at the public price, unchanged. The hook takes the premium auction as it is (Params unchanged).
 */
contract CloakPremiumV4Test is Test {
    uint160 constant FLAGS = (1 << 13) | (1 << 11) | (1 << 9) | (1 << 7);

    PoolManager pm;
    CloakV4Hook hook;
    CloakPremiumFactory factory;
    CloakPremiumConfig premium;
    CloakFundsGate gate;
    NoteVault vault;
    CloakAuctionPremium auction;
    address cloak = makeAddr("cloak");
    address creator = makeAddr("creator");
    address holder = makeAddr("holder");
    address pub = makeAddr("public");

    uint256 constant SUPPLY = 1_000_000e18;
    uint256 constant MIN_PRICE = 0.0001 ether;
    uint256 constant TICK = 0.0001 ether;

    function setUp() public {
        vm.warp(1_900_000_000);
        pm = new PoolManager(address(this));
        hook = _deployHook();
        vault = new NoteVault();
        gate = new CloakFundsGate(address(new YesFunds()), address(vault), address(new NoteVault()));
        premium = new CloakPremiumConfig(cloak, address(gate), address(this), 1_500, 1_000_000e18);
        CloakConfig config = new CloakConfig(address(1), address(0));
        CloakVestingDeployer vd_factory = new CloakVestingDeployer(address(0));
        factory = new CloakPremiumFactory(config, vd_factory, IMarketSeeder(address(hook)), IFeeLocker(address(0)), premium, IMarketSeeder(address(0)));
        vd_factory.setFactory(address(factory));
        hook.setFactory(ICloakLaunchFactory(address(factory)));
        vm.deal(holder, 10_000 ether);
        vm.deal(pub, 10_000 ether);
    }

    function _deployHook() internal returns (CloakV4Hook h) {
        bytes memory init = abi.encodePacked(type(CloakV4Hook).creationCode, abi.encode(address(pm), address(this), uint24(3_000), uint24(100_000), uint32(300)));
        bytes32 ih = keccak256(init);
        for (uint256 s; s < 500_000; ++s) {
            address a = vm.computeCreate2Address(bytes32(s), ih, address(this));
            if (uint160(a) & ((1 << 14) - 1) == FLAGS) {
                return new CloakV4Hook{salt: bytes32(s)}(IPoolManager(address(pm)), address(this), 3_000, 100_000, 300);
            }
        }
        revert("no salt");
    }

    function _launch() internal {
        CloakAuctionPremium.Params memory p = CloakAuctionPremium.Params({
            creator: creator,
            saleSupply: SUPPLY,
            lpReserve: SUPPLY,
            minPrice: MIN_PRICE,
            tickSize: TICK,
            numTicks: 100,
            commitEnd: uint64(block.timestamp + 1 hours),
            revealEnd: uint64(block.timestamp + 2 hours),
            lpBps: 5_000,
            noRevealPenaltyBps: 2_000,
            lpLockUntil: type(uint64).max,
            tlockRound: 0,
            minRaise: 0
        });
        (address a,) = factory.createLaunch("Premium V4", "PV4", 0, 0, p, "");
        auction = CloakAuctionPremium(payable(a));
    }

    /// The holder's proof into the launch's gate, for its own bid account: [root, asset, threshold, context, nullifiers].
    function _prove(address wallet, bytes32 nullifier) internal {
        _prove(wallet, nullifier, "");
    }

    /// `err`: the error the gate's enter() must revert with (empty: none).
    function _prove(address wallet, bytes32 nullifier, bytes memory err) internal {
        uint256 id = auction.holderGateId();
        uint256[8] memory s;
        s[0] = 1;
        s[1] = uint256(uint160(cloak));
        s[2] = 1_000_000e18;
        s[3] = gate.contextFor(id, address(vault), wallet);
        s[4] = uint256(nullifier);
        uint256[2] memory a;
        uint256[2][2] memory b;
        uint256[2] memory c;
        if (err.length > 0) vm.expectRevert(err);
        vm.prank(wallet); // only the wallet itself may enter (audit H-07)
        gate.enter(id, address(vault), wallet, a, b, c, s);
    }

    function _commit(address who, uint16 tick, uint128 qty, bool asHolder) internal returns (uint256 id, bytes32 salt) {
        salt = keccak256(abi.encode(who, tick, qty));
        bytes32 h = auction.commitmentOf(who, tick, qty, salt);
        uint256 cost = auction.costOf(tick, qty);
        vm.prank(who);
        id = asHolder ? auction.commitHolder{value: cost}(h, "") : auction.commit{value: cost}(h, "");
    }

    function test_premium_launch_lists_on_the_real_hook() public {
        _launch();
        // the real gate, opened by the launch itself: $CLOAK, 1M, closing a second before bidding does
        (address gc, address asset, uint128 threshold, uint64 closesAt,,) = gate.gates(auction.holderGateId());
        assertEq(gc, address(auction));
        assertEq(asset, cloak);
        assertEq(threshold, 1_000_000e18);
        (,,,,,, uint64 commitEnd, uint64 revealEnd,,,,,) = auction.params();
        assertEq(closesAt, commitEnd - 1);

        _prove(holder, bytes32(uint256(0xAA)));
        (uint256 hid, bytes32 hs) = _commit(holder, 8, 600_000e18, true); // 0.0009 × 1.15 = 0.001035
        (uint256 pid, bytes32 ps) = _commit(pub, 9, 600_000e18, false); // 0.001
        vm.warp(commitEnd);
        auction.reveal(hid, 8, 600_000e18, hs);
        auction.reveal(pid, 9, 600_000e18, ps);
        assertTrue(gate.isConfirmed(auction.holderGateId(), holder));
        vm.warp(revealEnd);
        auction.settle();

        // the hook opened the pool at the public price
        assertFalse(auction.failed());
        assertEq(auction.clearingPrice(), auction.priceAt(9));
        assertTrue(address(auction.pair()) != address(0));
        (uint256 th, uint256 rh,) = auction.allocationOf(hid);
        (uint256 tp, uint256 rp,) = auction.allocationOf(pid);
        assertEq(th, 600_000e18);
        assertEq(tp, 400_000e18);
        // pool HYPE the hook didn't use goes back to winning bidders by tokens won (audit H-05), so take each bid's
        // share of it out of its refund to get the price it paid
        uint256 left = auction.lpLeftover();
        uint256 sold = auction.sold();
        rh -= (left * th) / sold;
        rp -= (left * tp) / sold;
        uint256 holderPerToken = ((auction.costOf(8, 600_000e18) - rh) * 1e18) / th;
        uint256 publicPerToken = ((auction.costOf(9, 600_000e18) - rp) * 1e18) / tp;
        assertEq(publicPerToken, auction.priceAt(9));
        assertApproxEqRel(holderPerToken, (auction.priceAt(9) * 10_000) / 11_500, 1e12);

        auction.claim(hid);
        auction.claim(pid);
        CloakToken t = CloakToken(address(auction.token()));
        assertEq(t.balanceOf(holder), th);
        assertEq(t.balanceOf(pub), tp);
        auction.withdrawProceeds();
    }

    /// The holder moves its notes before its bid is opened: the real gate refuses to confirm, and it bids as the public.
    function test_moved_notes_lose_the_boost_on_the_real_gate() public {
        _launch();
        _prove(holder, bytes32(uint256(0xBB)));
        (uint256 hid, bytes32 hs) = _commit(holder, 8, 600_000e18, true);
        vault.spend(bytes32(uint256(0xBB)));
        (,,,,,, uint64 commitEnd,,,,,,) = auction.params();
        vm.warp(commitEnd);
        auction.reveal(hid, 8, 600_000e18, hs);
        assertFalse(gate.isConfirmed(auction.holderGateId(), holder));
        assertEq(auction.demandHolder(8), 0);
        assertEq(auction.demand(8), 600_000e18);
    }

    /// The same notes can't back a second bid account in the same launch.
    function test_one_set_of_notes_backs_one_account() public {
        _launch();
        _prove(holder, bytes32(uint256(0xCC)));
        _prove(pub, bytes32(uint256(0xCC)), abi.encodeWithSelector(CloakFundsGate.NotesUsed.selector));
    }
}
