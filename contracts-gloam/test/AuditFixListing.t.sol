// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakRouterV5Test} from "./CloakRouter.t.sol";
import {CloakRouter} from "../src/CloakRouter.sol";
import {CloakEcosystemVault} from "../src/CloakEcosystemVault.sol";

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
}
