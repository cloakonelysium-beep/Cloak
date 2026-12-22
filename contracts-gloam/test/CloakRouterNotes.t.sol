// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./CloakRouter.t.sol";
import {SwapPocket} from "../src/SwapPocket.sol";

/// Several notes in one swap, the swap's pocket, cancel, and the entries a swap is owed.
contract CloakRouterNotesTest is CloakRouterV5Test {
    uint256 constant NET = NOTE * 995 / 1000; // a 10 HYPE note after the vault's 0.5%
    uint256 constant TNOTE = 5_000e18;
    uint256 constant TNET = TNOTE * 995 / 1000;

    function setUp() public override {
        super.setUp();
        t2.mint(address(this), 100_000e18);
        for (uint256 i = 1; i < 6; i++) lv2.shieldBound(address(t2), TNOTE, bytes32(0x2A + i), hex"00");
    }

    function _pairs() internal view returns (bytes memory) {
        return _v2(_one(_pair(uni, address(weth), address(t2))));
    }

    function _buy(uint256 out) internal view returns (Call memory) {
        return _prep(bytes32(uint256(0xE0)), address(0), NOTE, address(t2), out, _pairs());
    }

    function _sell(uint256 out) internal view returns (Call memory) {
        return _prep(bytes32(uint256(0x2A)), address(t2), TNOTE, address(0), out, _pairs());
    }

    function _key(Call memory c) internal view returns (CloakSwapBase.SwapKey memory) {
        return rv.keyOf(c.s, c.d, c.route, ownerKey, c.deadline);
    }

    /// a note paid to the swap's pocket in its own transaction
    function _send(Call memory c, uint256 n) internal {
        address to = rv.escrowFor(_key(c));
        ShieldPoolCore v = ShieldPoolCore(payable(address(rv.vaultFor(c.s.asset))));
        v.unshield(abi.encode(to), v.currentRoot(), bytes32(n), c.s.asset, to, c.s.amount);
    }

    function _sig(bytes32 digest, uint256 pk) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _claim(bytes32 owedId, address asset, uint256 amount) internal {
        bytes32 cm = keccak256(abi.encode(owedId, "back"));
        rv.claim(owedId, CloakSwapBase.Deposit(hex"00", cm, asset, amount), _sig(rv.claimDigest(owedId, cm), ownerPk));
    }

    // ── several notes, one swap ────────────────────────────────────────

    function test_notes_threeHypeNotesOneSwap() public {
        Call memory c = _buy(22_000e18); // one note buys about 9,000
        _send(c, 0xE1);
        vm.expectRevert(); // two notes are short: the swap reverts whole
        this.go(c);
        assertFalse(gv.isSpent(c.s.nullifier), "the note in the key is still in the vault");
        _send(c, 0xE2);
        uint256 l0 = lv2.deposited(address(t2));
        (bytes32 id, uint256 left) = _go(c);
        assertEq(lv2.deposited(address(t2)) - l0, 22_000e18, "one new note for the whole trade");
        (,, uint256 amount) = rv.owed(id);
        assertEq(amount, left);
        assertEq(address(rv).balance, left);
        _claim(id, address(0), left);
        assertEq(address(rv).balance, 0);
    }

    function test_notes_threeTokenNotesOneSwap() public {
        Call memory c = _sell(12e18);
        _send(c, 0x2B);
        _send(c, 0x2C);
        uint256 g0 = gv.deposited(address(0));
        (uint256 fee,) = rv.tradeFee(address(t2), address(0), 12e18);
        (bytes32 id, uint256 left) = _go(c);
        assertEq(gv.deposited(address(0)) - g0, 12e18);
        assertEq(buyback.balance, fee, "the sale fee on the whole trade");
        _claim(id, address(t2), left);
        assertEq(t2.balanceOf(address(rv)), 0);
    }

    function go(Call memory c) external returns (bytes32, uint256) {
        return _go(c);
    }

    // ── whatever lands, whenever it lands, can be collected ────────────

    function test_pocket_notesLandingAfterTheSwap() public {
        for (uint256 t = 0; t < 2; t++) {
            Call memory c = t == 0 ? _buy(9_000e18) : _sell(4e18);
            address asset = c.s.asset;
            uint256 net = t == 0 ? NET : TNET;
            (bytes32 id, uint256 left) = _go(c);
            uint256 first = rv.entries(id);
            _send(c, t == 0 ? 0xE1 : 0x2B);
            assertEq(rv.rescue(_key(c)), net, "no wait once the swap has run");
            _send(c, t == 0 ? 0xE2 : 0x2C);
            assertEq(rv.rescue(_key(c)), net, "and again");
            assertEq(rv.entries(id), first + 2);
            _claim(id, asset, left);
            _claim(rv.owedIdOf(id, 1), asset, net);
            _claim(rv.owedIdOf(id, 2), asset, net);
        }
        assertEq(address(rv).balance, 0);
        assertEq(t2.balanceOf(address(rv)), 0);
    }

    /// someone else collects the pocket early in its life, before the owner's note gets there
    function test_pocket_collectedBeforeTheNoteArrives() public {
        for (uint256 t = 0; t < 2; t++) {
            Call memory c = t == 0 ? _buy(9_000e18) : _sell(4e18);
            bytes32 id = rv.idOf(_key(c));
            address pocket = rv.escrowFor(_key(c));
            vm.warp(c.deadline + 1);
            if (t == 0) {
                vm.deal(mallory, 1);
                vm.prank(mallory);
                (bool ok,) = pocket.call{value: 1}("");
                assertTrue(ok);
            } else {
                t2.mint(pocket, 1);
            }
            vm.prank(mallory);
            assertEq(rv.rescue(_key(c)), 1);
            vm.prank(mallory);
            _send(c, uint256(c.s.nullifier));
            vm.prank(mallory);
            uint256 back = rv.rescue(_key(c));
            assertEq(back, t == 0 ? NET : TNET, "the whole note is owed to its owner");
            (address asset, address key, uint256 amount) = rv.owed(rv.owedIdOf(id, 1));
            assertEq(asset, c.s.asset);
            assertEq(key, ownerKey);
            assertEq(amount, back);
            _claim(rv.owedIdOf(id, 1), asset, back);
        }
    }

    /// what a stranger adds becomes an entry of its own: the amount the owner signed for doesn't move
    function test_pocket_dustDoesntMoveAnEntry() public {
        Call memory c = _sell(4e18);
        (bytes32 id, uint256 left) = _go(c);
        address pocket = rv.escrowFor(_key(c));
        for (uint256 i = 0; i < 3; i++) {
            t2.mint(pocket, 1);
            vm.prank(mallory);
            rv.rescue(_key(c));
        }
        _claim(id, address(t2), left);
        assertEq(t2.balanceOf(address(rv)), 3);
    }

    function test_pocket_onlyItsRouterCollects() public {
        Call memory c = _sell(4e18);
        _go(c);
        SwapPocket p = SwapPocket(payable(rv.escrowFor(_key(c))));
        t2.mint(address(p), 5e18);
        vm.prank(mallory);
        vm.expectRevert(bytes("router"));
        p.collect(address(t2));
    }

    function test_pocket_strangerCantCollectEarly() public {
        Call memory c = _buy(22_000e18);
        _send(c, 0xE1);
        CloakSwapBase.SwapKey memory k = _key(c);
        vm.expectRevert(CloakSwapBase.NotYet.selector);
        rv.rescue(k);
        vm.warp(c.deadline); // the swap may still run in this second
        vm.expectRevert(CloakSwapBase.NotYet.selector);
        rv.rescue(k);
    }

    // ── cancel ─────────────────────────────────────────────────────────

    function test_cancel_ownerGetsEveryNoteBackAsOneNow() public {
        Call memory c = _buy(29_000e18);
        _send(c, 0xE1);
        _send(c, 0xE2);
        bytes32 id = rv.idOf(_key(c));
        assertEq(rv.cancel(_key(c), _sig(rv.cancelDigest(id), ownerPk)), 2 * NET);
        _claim(id, address(0), 2 * NET);
        vm.expectRevert(CloakSwapBase.Used.selector);
        this.go(c);
        assertFalse(gv.isSpent(c.s.nullifier), "a cancelled swap spends nothing");
    }

    function test_cancel_needsTheOwnerKey() public {
        Call memory c = _buy(22_000e18);
        _send(c, 0xE1);
        CloakSwapBase.SwapKey memory k = _key(c);
        bytes32 id = rv.idOf(k);
        bytes memory theirs = _sig(rv.cancelDigest(id), 0xBAD);
        bytes memory other = _sig(rv.claimDigest(id, bytes32(0)), ownerPk);
        vm.expectRevert(CloakSwapBase.BadSignature.selector);
        rv.cancel(k, theirs);
        vm.expectRevert(CloakSwapBase.BadSignature.selector);
        rv.cancel(k, other);
        vm.expectRevert(CloakSwapBase.BadSignature.selector);
        rv.cancel(k, hex"");
        // no owner key at all: a bad signature recovers to zero, and that is refused too
        k.ownerKey = address(0);
        vm.expectRevert(CloakSwapBase.BadKey.selector);
        rv.cancel(k, hex"");
    }

    function test_cancel_emptyPocketIsRefusedAndTheSwapStillRuns() public {
        Call memory c = _buy(9_000e18);
        CloakSwapBase.SwapKey memory k = _key(c);
        bytes memory sig = _sig(rv.cancelDigest(rv.idOf(k)), ownerPk);
        vm.expectRevert(CloakSwapBase.Used.selector);
        rv.cancel(k, sig);
        _go(c);
    }

    // ── claimMany ──────────────────────────────────────────────────────

    function _many(bytes32 id, uint256[3] memory amounts) internal view returns (CloakSwapBase.Deposit[] memory ds, bytes memory sig) {
        ds = new CloakSwapBase.Deposit[](3);
        bytes32[] memory cs = new bytes32[](3);
        for (uint256 i = 0; i < 3; i++) {
            cs[i] = keccak256(abi.encode(id, i, amounts[i]));
            ds[i] = CloakSwapBase.Deposit(hex"00", cs[i], address(0), amounts[i]);
        }
        sig = _sig(rv.claimManyDigest(id, cs), ownerPk);
    }

    function test_claimMany_severalNotesThenTheRest() public {
        Call memory c = _buy(29_000e18);
        _send(c, 0xE1);
        _send(c, 0xE2);
        bytes32 id = rv.idOf(_key(c));
        rv.cancel(_key(c), _sig(rv.cancelDigest(id), ownerPk));
        (CloakSwapBase.Deposit[] memory ds, bytes memory sig) = _many(id, [uint256(5e18), 6e18, 7e18]);
        uint256 g0 = gv.deposited(address(0));
        rv.claimMany(id, ds, sig);
        assertEq(gv.deposited(address(0)) - g0, 18e18);
        (,, uint256 rest) = rv.owed(id);
        assertEq(rest, 2 * NET - 18e18, "the rest stays owed");
        assertEq(address(rv).balance, rest);
        // the same call again: 1.9 HYPE is left, so it can't even add up
        vm.expectRevert(abi.encodeWithSelector(CloakSwapBase.WrongAmount.selector, rest));
        rv.claimMany(id, ds, sig);
        _claim(id, address(0), rest);
        assertEq(address(rv).balance, 0);
    }

    function test_claimMany_replayIsRefusedByTheVault() public {
        Call memory c = _buy(29_000e18);
        _send(c, 0xE1);
        _send(c, 0xE2);
        bytes32 id = rv.idOf(_key(c));
        rv.cancel(_key(c), _sig(rv.cancelDigest(id), ownerPk));
        (CloakSwapBase.Deposit[] memory ds, bytes memory sig) = _many(id, [uint256(1e18), 1e18, 1e18]);
        rv.claimMany(id, ds, sig);
        vm.expectRevert(ShieldPoolCore.DuplicateCommitment.selector);
        rv.claimMany(id, ds, sig);
        (,, uint256 rest) = rv.owed(id);
        assertEq(rest, 2 * NET - 3e18);
    }

    function test_claimMany_onlyAsSignedAndNeverMore() public {
        Call memory c = _buy(9_000e18);
        (bytes32 id, uint256 left) = _go(c);
        (CloakSwapBase.Deposit[] memory ds, bytes memory sig) = _many(id, [left, 1, 1]);
        vm.expectRevert(abi.encodeWithSelector(CloakSwapBase.WrongAmount.selector, left));
        rv.claimMany(id, ds, sig);
        (ds, sig) = _many(id, [left / 2, 1, 1]);
        ds[1].commitment = bytes32(uint256(0xBAD));
        vm.expectRevert(CloakSwapBase.BadSignature.selector);
        rv.claimMany(id, ds, sig);
        (ds, sig) = _many(id, [left / 2, 1, 1]);
        ds[2].asset = address(t2);
        vm.expectRevert(abi.encodeWithSelector(CloakSwapBase.WrongAmount.selector, left));
        rv.claimMany(id, ds, sig);
        vm.expectRevert(abi.encodeWithSelector(CloakSwapBase.WrongAmount.selector, left));
        rv.claimMany(id, new CloakSwapBase.Deposit[](0), sig);
    }

    function test_swap_neverRunsTwice() public {
        Call memory c = _buy(9_000e18);
        _go(c);
        _send(c, 0xE1); // the pocket has money again
        vm.expectRevert(CloakSwapBase.Used.selector);
        this.go(c);
    }

    // ── any order of events, nothing lost ──────────────────────────────

    /// notes land in any order around a swap or a cancel, with strangers collecting and adding dust at every step:
    /// the owner always ends up with every note that landed, and the router ends empty
    function testFuzz_nothingIsLost(uint256 seed) public {
        bool sell = seed & 1 == 1;
        Call memory c = sell ? _sell(4e18) : _buy(9_000e18);
        f = Fuzz(0, 0, 0, sell ? 0x2B : 0xE1, sell ? 0x2F : 0xE3, sell ? TNET : NET);
        for (uint256 i = 0; i < 12; i++) _step(c, uint256(keccak256(abi.encode(seed, i))) % 6, seed % 3 == 0);
        _settle(c);
    }

    struct Fuzz {
        uint256 landed;
        uint256 used;
        uint256 dust;
        uint256 next;
        uint256 max;
        uint256 net;
    }

    Fuzz f;

    function _held(Call memory c) internal view returns (uint256) {
        return _bal(c.s.asset, rv.escrowFor(_key(c))) + _bal(c.s.asset, address(rv));
    }

    function _step(Call memory c, uint256 a, bool mayCancel) internal {
        if (a == 0 && f.next <= f.max) {
            _send(c, f.next++);
            f.landed += f.net;
        } else if (a == 1) {
            uint256 before = _held(c) + f.net; // the note in the key goes in with the swap
            try this.go(c) returns (bytes32, uint256) {
                f.landed += f.net;
                f.used += before - _held(c);
            } catch {}
        } else if (a == 2) {
            vm.prank(mallory);
            try rv.rescue(_key(c)) {} catch {}
        } else if (a == 3) {
            address pocket = rv.escrowFor(_key(c));
            if (c.s.asset != address(0)) {
                t2.mint(pocket, 7);
            } else {
                vm.deal(address(this), 1e18);
                (bool ok,) = pocket.call{value: 7}("");
                assertTrue(ok, "a pocket always takes HYPE");
            }
            f.dust += 7;
        } else if (a == 4) {
            vm.warp(block.timestamp + 200);
        } else if (mayCancel) {
            bytes memory sig = _sig(rv.cancelDigest(rv.idOf(_key(c))), ownerPk);
            try rv.cancel(_key(c), sig) {} catch {}
        }
    }

    function _settle(Call memory c) internal {
        vm.warp(c.deadline + 1);
        try rv.rescue(_key(c)) {} catch {}
        bytes32 id = rv.idOf(_key(c));
        uint256 back;
        for (uint256 n = 0; n < rv.entries(id); n++) {
            (, address key, uint256 amount) = rv.owed(rv.owedIdOf(id, n));
            assertEq(key, ownerKey);
            back += amount;
            _claim(rv.owedIdOf(id, n), c.s.asset, amount);
        }
        assertEq(back + f.used, f.landed + f.dust, "all of it is the owner's");
        assertEq(_held(c), 0, "and nothing stays behind");
    }

    function _bal(address a, address who) internal view returns (uint256) {
        return a == address(0) ? who.balance : TestToken(a).balanceOf(who);
    }

    receive() external payable {}
}
