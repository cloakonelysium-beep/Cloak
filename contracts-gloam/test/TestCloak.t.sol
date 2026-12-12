// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TestCloak} from "../src/TestToken.sol";

/// Testnet's $CLOAK: capped at mainnet's supply, and its faucet can't be used to swing a vote or a burn total.
contract TestCloakTest is Test {
    TestCloak t;
    address alice = address(0xA11CE);

    function setUp() public {
        vm.warp(1_900_000_000);
        t = new TestCloak();
    }

    function test_half_to_the_deployer() public view {
        assertEq(t.totalSupply(), 500_000_000e18);
        assertEq(t.balanceOf(address(this)), 500_000_000e18);
    }

    function test_faucet_limits() public {
        vm.startPrank(alice);
        t.mint(alice, 100_000e18);
        assertEq(t.balanceOf(alice), 100_000e18);
        vm.expectRevert(bytes("once a day"));
        t.mint(alice, 1);
        skip(1 days);
        vm.expectRevert(bytes("max 100,000 a day"));
        t.mint(alice, 100_000e18 + 1);
        vm.expectRevert(bytes("self only"));
        t.mint(address(0xB0B), 1);
        t.mint(alice, 5e18);
        vm.stopPrank();
    }

    function test_supply_never_passes_the_cap() public {
        // drain the faucet's half with many addresses: it stops at 1B
        for (uint160 i = 1; i <= 5000; i++) {
            address a = address(i + 0x1000);
            vm.prank(a);
            t.mint(a, 100_000e18);
        }
        assertEq(t.totalSupply(), 1_000_000_000e18);
        vm.prank(alice);
        vm.expectRevert(bytes("faucet empty"));
        t.mint(alice, 1);
    }

    function test_burn_lowers_supply() public {
        t.burn(1_000e18);
        assertEq(t.totalSupply(), 500_000_000e18 - 1_000e18);
        vm.prank(alice);
        vm.expectRevert(bytes("balance"));
        t.burn(1);
    }
}
