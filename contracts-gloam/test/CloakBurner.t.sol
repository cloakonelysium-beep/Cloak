// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CloakBurner} from "../src/CloakBurner.sol";
import {TestToken, TestBurnable} from "../src/TestToken.sol";

/// A token whose burn() returns fine but burns nothing.
contract NoopBurnToken is TestToken {
    constructor() TestToken("Noop", "NOOP", 18) {}

    function burn(uint256) external {}
}

/// A token whose burn() takes only half.
contract HalfBurnToken is TestToken {
    constructor() TestToken("Half", "HALF", 18) {}

    function burn(uint256 amount) external {
        uint256 a = amount / 2;
        balanceOf[msg.sender] -= a;
        totalSupply -= a;
    }
}

/// A token whose burn() moves the caller's balance somewhere else instead of burning it (supply unchanged).
contract FakeBurnToken is TestToken {
    constructor() TestToken("Fake", "FAKE", 18) {}

    function burn(uint256 amount) external {
        _move(msg.sender, address(0xBEEF), amount);
    }
}

/// A token whose transfer() returns nothing (like USDT).
contract NoBoolToken {
    mapping(address => uint256) public balanceOf;
    uint256 public totalSupply;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function transfer(address to, uint256 a) external {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
    }
}

/// A token whose transfer() returns false.
contract FalseToken {
    mapping(address => uint256) public balanceOf;
    uint256 public totalSupply;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// Calls back into the burner from its own burn().
contract ReenterToken is TestToken {
    CloakBurner public b;

    constructor() TestToken("Re", "RE", 18) {}

    function set(CloakBurner b_) external {
        b = b_;
    }

    function burn(uint256 amount) external {
        b.burn();
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
    }
}

contract CloakBurnerTest is Test {
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address alice = address(0xA11CE);

    event Burned(address indexed caller, uint256 fromSupply, uint256 toDead);

    function test_burns_with_the_tokens_own_burn() public {
        TestBurnable t = new TestBurnable();
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(this), 1000e18);
        t.transfer(address(b), 400e18);
        assertEq(b.pending(), 400e18);

        vm.expectEmit(true, false, false, true, address(b));
        emit Burned(alice, 400e18, 0);
        vm.prank(alice);
        (uint256 s, uint256 d) = b.burn();

        assertEq(s, 400e18);
        assertEq(d, 0);
        assertEq(t.totalSupply(), 600e18);
        assertEq(t.balanceOf(address(b)), 0);
        assertEq(t.balanceOf(DEAD), 0);
        assertEq(b.burnedFromSupply(), 400e18);
        assertEq(b.totalBurned(), 400e18);
        assertEq(b.rounds(), 1);
    }

    function test_falls_back_to_dead_without_burn() public {
        TestToken t = new TestToken("Plain", "P", 18);
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(b), 7e18);
        (uint256 s, uint256 d) = b.burn();
        assertEq(s, 0);
        assertEq(d, 7e18);
        assertEq(t.balanceOf(DEAD), 7e18);
        assertEq(t.balanceOf(address(b)), 0);
        assertEq(t.totalSupply(), 7e18);
        assertEq(b.sentToDead(), 7e18);
    }

    function test_a_burn_that_does_nothing_falls_back_to_dead() public {
        NoopBurnToken t = new NoopBurnToken();
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(b), 5e18);
        (uint256 s, uint256 d) = b.burn();
        assertEq(s, 0);
        assertEq(d, 5e18);
        assertEq(t.balanceOf(DEAD), 5e18);
    }

    function test_a_partial_burn_sends_the_rest_to_dead() public {
        HalfBurnToken t = new HalfBurnToken();
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(b), 10e18);
        (uint256 s, uint256 d) = b.burn();
        assertEq(s, 5e18);
        assertEq(d, 5e18);
        assertEq(t.totalSupply(), 5e18);
        assertEq(t.balanceOf(DEAD), 5e18);
        assertEq(b.totalBurned(), 10e18);
    }

    /// A burn() that moves tokens elsewhere without lowering the supply is never recorded as burned.
    function test_a_fake_burn_is_not_counted() public {
        FakeBurnToken t = new FakeBurnToken();
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(b), 3e18);
        (uint256 s, uint256 d) = b.burn();
        assertEq(s, 0);
        assertEq(d, 0);
        assertEq(b.totalBurned(), 0);
    }

    function test_token_without_a_return_value() public {
        NoBoolToken t = new NoBoolToken();
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(b), 2e18);
        (, uint256 d) = b.burn();
        assertEq(d, 2e18);
        assertEq(t.balanceOf(DEAD), 2e18);
    }

    function test_a_failed_transfer_reverts_and_keeps_the_tokens() public {
        FalseToken t = new FalseToken();
        CloakBurner b = new CloakBurner(address(t));
        t.mint(address(b), 1e18);
        vm.expectRevert(CloakBurner.TransferFailed.selector);
        b.burn();
        assertEq(t.balanceOf(address(b)), 1e18);
    }

    function test_nothing_to_burn_reverts() public {
        TestBurnable t = new TestBurnable();
        CloakBurner b = new CloakBurner(address(t));
        vm.expectRevert(CloakBurner.Nothing.selector);
        b.burn();
    }

    function test_reentry_is_refused() public {
        ReenterToken t = new ReenterToken();
        CloakBurner b = new CloakBurner(address(t));
        t.set(b);
        t.mint(address(b), 1e18);
        // The inner burn() reverts, so the token's burn() reverts, and the balance falls back to the dead address.
        (uint256 s, uint256 d) = b.burn();
        assertEq(s, 0);
        assertEq(d, 1e18);
    }

    function test_needs_a_token_contract() public {
        vm.expectRevert(CloakBurner.ZeroToken.selector);
        new CloakBurner(address(0));
        vm.expectRevert(CloakBurner.ZeroToken.selector);
        new CloakBurner(alice);
    }

    /// Several rounds add up; anyone can call; nothing ever leaves except by burning.
    function testFuzz_rounds_add_up(uint96[5] memory amounts, address caller) public {
        TestBurnable t = new TestBurnable();
        CloakBurner b = new CloakBurner(address(t));
        uint256 sum;
        uint256 n;
        for (uint256 i = 0; i < amounts.length; i++) {
            if (amounts[i] == 0) continue;
            t.mint(address(b), amounts[i]);
            vm.prank(caller);
            b.burn();
            sum += amounts[i];
            n++;
        }
        assertEq(b.burnedFromSupply(), sum);
        assertEq(b.totalBurned(), sum);
        assertEq(b.rounds(), n);
        assertEq(t.totalSupply(), 0);
        assertEq(t.balanceOf(DEAD), 0);
    }
}
