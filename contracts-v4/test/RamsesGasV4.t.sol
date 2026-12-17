// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {CloakConfig} from "cloak/CloakConfig.sol";
import {CloakAuction, IMarketSeeder, IFeeLocker} from "cloak/CloakAuction.sol";
import {CloakFactory} from "cloak/CloakFactory.sol";
import {CloakVestingDeployer} from "cloak/CloakVesting.sol";
import {CloakRamsesSeeder, IRamsesV3Factory, IRamsesPositionManager, IWHYPE, ICloakLaunchFactoryR} from "cloak/CloakRamsesSeeder.sol";
import {CloakV4Hook, ICloakLaunchFactory} from "../src/CloakV4Hook.sol";

/// Every Ramses pool the seeder looks up has been set up to run any attempt out of gas: each tier burns its whole
/// ATTEMPT_GAS, the worst case of the H-04 setup (pools stuffed with dust positions).
contract GriefedRamses {
    function getPool(address, address, int24) external view returns (address) {
        uint256 x;
        while (gasleft() > 1_000) x++;
        return address(uint160(x));
    }

    function createPool(address, address, int24, uint160) external pure returns (address) {
        revert("unused");
    }
}

contract MiniWHYPE {
    mapping(address => uint256) public balanceOf;

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 a) external {
        balanceOf[msg.sender] -= a;
        (bool ok,) = msg.sender.call{value: a}("");
        require(ok, "w");
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }
}

/**
 * Audit fix review H-09: with every Ramses tier griefed, the seeder's attempts and the auction's Cloak v4 backup must
 * fit in one Elysium transaction (32M gas), so the launch settles on the backup instead of reverting for good.
 */
contract RamsesGasV4Test is Test {
    uint160 constant FLAGS = (1 << 13) | (1 << 11) | (1 << 9) | (1 << 7);
    uint256 constant ELYSIUM_TX_GAS = 32_000_000;

    PoolManager pm;
    CloakV4Hook hook;
    CloakFactory factory;
    CloakRamsesSeeder seeder;
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");

    function setUp() public {
        vm.warp(1_900_000_000);
        pm = new PoolManager(address(this));
        hook = _deployHook();
        seeder = new CloakRamsesSeeder(
            IRamsesV3Factory(address(new GriefedRamses())), IRamsesPositionManager(address(0xBEEF)), IWHYPE(address(new MiniWHYPE())), address(this)
        );
        CloakConfig config = new CloakConfig(address(1), address(0));
        CloakVestingDeployer vd = new CloakVestingDeployer(address(0));
        factory = new CloakFactory(config, vd, IMarketSeeder(address(seeder)), IFeeLocker(address(0)), IMarketSeeder(address(hook)));
        vd.setFactory(address(factory));
        seeder.setFactory(ICloakLaunchFactoryR(address(factory)));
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

    function test_H09_everyTierGriefed_settlesOnTheBackupInOneTransaction() public {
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
        (address a, address token) = factory.createLaunch("Griefed", "GRF", 0, 0, p, "");
        CloakAuction auction = CloakAuction(payable(a));
        bytes32 salt = keccak256("alice");
        bytes32 h = auction.commitmentOf(alice, 9, 1_000_000e18, salt);
        vm.prank(alice);
        uint256 id = auction.commit{value: 1_000 ether}(h, "");
        vm.warp(t0 + 1 hours);
        auction.reveal(id, 9, 1_000_000e18, salt);
        vm.warp(t0 + 2 hours);

        uint256 g = gasleft();
        auction.settle{gas: ELYSIUM_TX_GAS - 21_000}();
        uint256 used = g - gasleft();
        emit log_named_uint("settle gas with every tier griefed", used);

        assertLt(used, ELYSIUM_TX_GAS - 21_000);
        assertFalse(auction.failed(), "the launch goes on");
        assertEq(address(auction.pair()), address(hook.launchOf(token).market), "on the Cloak v4 pool");
        assertGt(auction.lpShares(), 0);
        (uint256 tokens,,) = auction.allocationOf(id);
        assertEq(tokens, 1_000_000e18);
    }
}
