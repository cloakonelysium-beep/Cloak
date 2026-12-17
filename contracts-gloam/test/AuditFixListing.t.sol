// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakRouterV5Test} from "./CloakRouter.t.sol";
import {CloakRouter} from "../src/CloakRouter.sol";
import {CloakEcosystemVault} from "../src/CloakEcosystemVault.sol";
import {CloakSwapBase} from "../src/CloakSwapBase.sol";
import {V2PairF} from "./CloakRouter.t.sol";

/// Audit fix (Phage M-07, a "checked once, assumed forever" case): Gloam can zero a token's limit while its notes are
/// still in Gloam's vault. That token must not become listable in Cloak's ecosystem vault (a second home), and the
/// router must keep sending its notes to Gloam.
contract AuditFixListing is CloakRouterV5Test {
    function _gloamZeroesUsdcWithNotesInside() internal {
        usdc.mint(address(this), 10e6);
        usdc.approve(address(gv), type(uint256).max);
        gv.shieldBound(address(usdc), 10e6, bytes32(uint256(0x6C)), hex"00");
        gv.lowerDepositLimit(address(usdc), 0, 0);
        (, uint128 total) = gv.depositLimit(address(usdc));
        assertEq(total, 0);
        assertEq(gv.deposited(address(usdc)), 10e6);
    }

    function test_M07_zeroedGloamTokenCantGetASecondHome() public {
        _gloamZeroesUsdcWithNotesInside();
        vm.expectRevert(CloakEcosystemVault.HomeElsewhere.selector);
        ev2.checkListable(address(usdc));
    }

    function test_M07_routerStillFindsGloamAndCanRecordIt() public {
        _gloamZeroesUsdcWithNotesInside();
        assertEq(address(rv.vaultFor(address(usdc))), address(gv), "notes still in Gloam find Gloam");
        vm.prank(mallory);
        rv.syncGloamToken(address(usdc));
        assertTrue(rv.isGloamToken(address(usdc)));
        // an unknown token can't be recorded
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.NotListed.selector, address(0xC0FFEE)));
        rv.syncGloamToken(address(0xC0FFEE));
    }

    /// Audit fix review M-07: whoever has a pending swap's proof sends its spend to the escrow first, and that note was
    /// Gloam's last of a token Gloam has zeroed. The asset lookup no longer finds Gloam, but the swap still goes through
    /// (the spent note is traced to Gloam's vault by its nullifier) instead of waiting for its deadline.
    function test_M07_lastNoteSpentFirstStillSwaps() public {
        _gloamZeroesUsdcWithNotesInside();
        V2PairF pair = _seed(uni, address(usdc), address(t2), 1_000e6, 1_000_000e18);
        Call memory c = _prep(bytes32(uint256(0x77)), address(usdc), 10e6, address(t2), 1_000e18, _v2(_one(address(pair))));
        CloakSwapBase.SwapKey memory k = rv.keyOf(c.s, c.d, c.route, ownerKey, c.deadline);
        // the copied proof, sent alone: Gloam's last USDC note leaves for the escrow
        vm.prank(mallory);
        gv.unshield(c.s.proof, c.s.root, c.s.nullifier, address(usdc), rv.escrowFor(k), 10e6);
        assertEq(gv.deposited(address(usdc)), 0);
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.NotListed.selector, address(usdc)));
        rv.vaultFor(address(usdc));
        // the swap still lands
        vm.prank(mallory);
        (bytes32 id, uint256 left) = _go(c);
        assertTrue(lv2.commitmentSeen(c.d.commitment), "the tokens arrived as the trader's note");
        (address asset, address key, uint256 amount) = rv.owed(id);
        assertEq(asset, address(usdc));
        assertEq(key, ownerKey);
        assertEq(amount, left);
    }

    /// A note that wasn't spent in Gloam's vault doesn't get Gloam's vault: an unlisted asset is still refused.
    function test_M07_unspentUnlistedNoteStillRefused() public {
        _gloamZeroesUsdcWithNotesInside();
        V2PairF pair = _seed(uni, address(usdc), address(t2), 1_000e6, 1_000_000e18);
        Call memory c = _prep(bytes32(uint256(0x78)), address(usdc), 10e6, address(t2), 1_000e18, _v2(_one(address(pair))));
        // the last note leaves some other way, so the lookup fails and this swap's own note was never spent
        gv.unshield(abi.encode(address(this)), c.s.root, bytes32(uint256(0x79)), address(usdc), address(this), 10e6);
        vm.expectRevert(abi.encodeWithSelector(CloakRouter.NotListed.selector, address(usdc)));
        _go(c);
    }
}
