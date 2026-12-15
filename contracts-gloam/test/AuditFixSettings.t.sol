// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakRouterV5Test} from "./CloakRouter.t.sol";
import {CloakRouterSettings} from "../src/CloakRouterSettings.sol";
import {CloakDelayed} from "../src/CloakDelayed.sol";
import {CloakTradeFee} from "../src/CloakTradeFee.sol";

/// Sweep for Phage M-06's class ("a cut doesn't cancel a raise already queued", class B: terms not bound) beyond the
/// OTC fees: the settings timelock (the team's own FS-C-2) and the trade fee.
contract AuditFixSettings is CloakRouterV5Test {
    /// FS-C-2: an old loosening queued before an instant tightening used to stay appliable by anyone for 14 days.
    function test_FSC2_tighteningDropsQueuedLoosenings() public {
        bytes memory add = abi.encodeCall(CloakRouterSettings.addV2Factory, (address(other), 25));
        vm.prank(admin);
        st.queueSetting(add);
        vm.prank(admin);
        st.lowerMaxHops(2); // an instant tightening
        vm.warp(block.timestamp + 3 days);
        vm.prank(mallory);
        vm.expectRevert(CloakDelayed.SettingNotQueued.selector);
        st.applySetting(add);
        assertEq(st.v2FeeBps(address(other)), 0);
        // the admin can queue it again, in public, and it applies after its own 3 days
        vm.prank(admin);
        st.queueSetting(add);
        vm.warp(block.timestamp + 3 days);
        st.applySetting(add);
        assertEq(st.v2FeeBps(address(other)), 25);
    }

    /// The same at an admin handover: the new admin doesn't inherit the old admin's queued loosenings.
    function test_FSC2_handoverDropsQueuedLoosenings() public {
        bytes memory add = abi.encodeCall(CloakRouterSettings.addV2Factory, (address(other), 25));
        vm.prank(admin);
        st.queueSetting(add);
        vm.prank(admin);
        st.transferAdmin(address(0x5AFE));
        vm.prank(address(0x5AFE));
        st.acceptAdmin();
        vm.warp(block.timestamp + 3 days);
        vm.expectRevert(CloakDelayed.SettingNotQueued.selector);
        st.applySetting(add);
    }

    /// Sweep extra: CloakTradeFee.lower didn't cancel a queued raise, so anyone could apply the raise after the cut.
    function test_tradeFeeCutCancelsAQueuedRaise() public {
        CloakTradeFee f = new CloakTradeFee(address(this), buyback, 25);
        f.queue(100, buyback); // a raise to 1%, public for its delay
        f.lower(10); // then a cut
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(CloakTradeFee.NotQueued.selector);
        f.applyQueued();
        (uint16 bps,) = f.current();
        assertEq(bps, 10);
    }
}
