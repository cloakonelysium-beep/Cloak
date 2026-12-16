// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {CloakConfig} from "cloak/CloakConfig.sol";
import {CloakAuction, IMarketSeeder, IFeeLocker} from "cloak/CloakAuction.sol";
import {CloakFactory} from "cloak/CloakFactory.sol";
import {CloakVestingDeployer} from "cloak/CloakVesting.sol";
import {CloakV4Hook, ICloakLaunchFactory} from "../src/CloakV4Hook.sol";

interface IERC20B {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// Stands in for CloakRamsesSeeder when someone has set up the launch's Ramses pool in advance (audit H-04): it opens
/// nothing and sends everything back, as the real seeder does.
contract BlockedRamses is IMarketSeeder {
    bool public constant timedLocks = false;

    function seed(address token, uint256 tokenAmount, uint256, address)
        external
        payable
        returns (address, address, uint256, uint256, uint256)
    {
        require(IERC20B(token).transferFrom(msg.sender, address(this), tokenAmount), "tf");
        require(IERC20B(token).transfer(msg.sender, tokenAmount), "t");
        (bool ok,) = msg.sender.call{value: msg.value}("");
        require(ok, "back");
        return (address(0), address(0), 0, 0, 0);
    }
}

/**
 * Audit H-04, end to end on the real Uniswap v4 PoolManager and CloakV4Hook: a Ramses launch whose pool was blocked
 * opens on a Cloak v4 pool instead, inside the fixed gas the auction gives the backup.
 */
contract RamsesBackupV4Test is Test {
    uint160 constant FLAGS = (1 << 13) | (1 << 11) | (1 << 9) | (1 << 7);

    PoolManager pm;
    CloakV4Hook hook;
    CloakFactory factory;
    BlockedRamses ramses;
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");

    function setUp() public {
        vm.warp(1_900_000_000);
        pm = new PoolManager(address(this));
        hook = _deployHook();
        ramses = new BlockedRamses();
        CloakConfig config = new CloakConfig(address(1), address(0));
        CloakVestingDeployer vd = new CloakVestingDeployer(address(0));
        factory = new CloakFactory(config, vd, IMarketSeeder(address(ramses)), IFeeLocker(address(0)), IMarketSeeder(address(hook)));
        vd.setFactory(address(factory));
        hook.setFactory(ICloakLaunchFactory(address(factory)));
        vm.deal(alice, 10_000 ether);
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

    function test_H04_blockedRamsesLaunchOpensOnTheV4Backup() public {
        uint256 t0 = block.timestamp;
        CloakAuction.Params memory p = CloakAuction.Params({
            creator: creator,
            saleSupply: 1_000_000e18,
            lpReserve: 1_000_000e18,
            minPrice: 0.0001 ether,
            tickSize: 0.0001 ether,
            numTicks: 100,
            commitEnd: uint64(t0 + 1 hours),
            revealEnd: uint64(t0 + 2 hours),
            lpBps: 5_000,
            noRevealPenaltyBps: 2_000,
            lpLockUntil: type(uint64).max,
            tlockRound: 0,
            minRaise: 0
        });
        (address a, address token) = factory.createLaunch("Ramses Backup", "RBK", 0, 0, p, "");
        CloakAuction auction = CloakAuction(payable(a));
        bytes32 salt = keccak256("alice");
        bytes32 h = auction.commitmentOf(alice, 9, 1_000_000e18, salt);
        vm.prank(alice);
        uint256 id = auction.commit{value: 1_000 ether}(h, "");
        vm.warp(t0 + 1 hours);
        auction.reveal(id, 9, 1_000_000e18, salt);
        vm.warp(t0 + 2 hours);
        auction.settle();

        assertFalse(auction.failed(), "the launch goes on");
        assertEq(address(auction.pair()), address(hook.launchOf(token).market), "its market is the Cloak v4 pool");
        assertTrue(address(auction.pair()) != address(0));
        assertEq(address(ramses).balance, 0, "the blocked seeder kept nothing");
        assertGt(auction.lpShares(), 0, "the pool has liquidity");
        (uint256 tokens,,) = auction.allocationOf(id);
        assertEq(tokens, 1_000_000e18);
    }
}
