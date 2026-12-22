// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IFeeLocker, IMarketSeeder} from "../src/CloakAuction.sol";
import {CloakSeeder} from "../src/CloakSeeder.sol";
import {IUniswapV2Factory, IWETH} from "../src/uniswap/IUniswapV2.sol";
import {CloakFactory} from "../src/CloakFactory.sol";
import {CloakAuction} from "../src/CloakAuction.sol";
import {CloakPremiumFactory} from "../src/CloakPremiumFactory.sol";
import {CloakAuctionPremium} from "../src/CloakAuctionPremium.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakToken} from "../src/CloakToken.sol";
import {CloakVestingDeployer} from "../src/CloakVesting.sol";
import {MockGate} from "./CloakDropPremium.t.sol";

/// The creator's 20% cap counts only tokens a sold-out launch leaves in circulation (a reserve the pool can't use is
/// burned), and bidding can't stay open for more than 30 days. The same on both factories.
contract AuditFixCreatorCapTest is Test {
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    CloakFactory plain;
    CloakPremiumFactory premium;
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");

    uint256 constant SALE = 1_000_000e18;
    uint256 constant MIN_PRICE = 0.0001 ether;

    function _seeder() internal returns (CloakSeeder) {
        return new CloakSeeder(IUniswapV2Factory(address(0)), IWETH(address(0)), 997);
    }

    function setUp() public {
        vm.warp(1_900_000_000);
        CloakConfig config = new CloakConfig(address(1), address(0));
        CloakPremiumConfig pc = new CloakPremiumConfig(makeAddr("cloak"), address(new MockGate()), address(this), 1_500, 1_000_000e18);
        CloakVestingDeployer a = new CloakVestingDeployer(address(0));
        plain = new CloakFactory(config, a, _seeder(), IFeeLocker(address(0)), IMarketSeeder(address(0)));
        a.setFactory(address(plain));
        CloakVestingDeployer b = new CloakVestingDeployer(address(0));
        premium = new CloakPremiumFactory(config, b, _seeder(), IFeeLocker(address(0)), pc, IMarketSeeder(address(0)));
        b.setFactory(address(premium));
        vm.deal(alice, 1_000_000 ether);
    }

    function _p(uint256 reserve, uint16 lpBps) internal view returns (CloakAuction.Params memory) {
        return CloakAuction.Params({
            creator: creator,
            saleSupply: SALE,
            lpReserve: reserve,
            minPrice: MIN_PRICE,
            tickSize: MIN_PRICE,
            numTicks: 100,
            commitEnd: uint64(block.timestamp + 1 hours),
            revealEnd: uint64(block.timestamp + 2 hours),
            lpBps: lpBps,
            noRevealPenaltyBps: 2_000,
            lpLockUntil: 0,
            tlockRound: 0,
            minRaise: 0
        });
    }

    function _pp(CloakAuction.Params memory p) internal pure returns (CloakAuctionPremium.Params memory pp) {
        assembly {
            pp := p // the same struct, field for field
        }
    }

    function _create(bool prem, uint256 alloc, CloakAuction.Params memory p) internal returns (CloakAuction a, CloakToken t) {
        address x;
        address y;
        if (prem) (x, y) = premium.createLaunch("Cap", "CAP", alloc, 30 days, _pp(p), "");
        else (x, y) = plain.createLaunch("Cap", "CAP", alloc, 30 days, p, "");
        (a, t) = (CloakAuction(payable(x)), CloakToken(y));
    }

    function _refused(bool prem, uint256 alloc, CloakAuction.Params memory p, string memory why) internal {
        CloakAuctionPremium.Params memory pp = _pp(p);
        vm.expectRevert(bytes(why));
        if (prem) premium.createLaunch("Cap", "CAP", alloc, 30 days, pp, "");
        else plain.createLaunch("Cap", "CAP", alloc, 30 days, p, "");
    }

    /// A reserve of 99 sales, nearly all of it burned at settlement.
    function test_aHugeReserveNoLongerRaisesTheCap() public {
        for (uint256 i; i < 2; ++i) {
            bool prem = i == 1;
            _refused(prem, (SALE * 100) / 4, _p(SALE * 99, 5_000), "creator share");
            // 20% of 1.5 sales plus itself, whatever the reserve, to the wei
            uint256 most = (SALE * 3) / 2 / 4;
            _refused(prem, most + 1, _p(SALE * 99, 5_000), "creator share");
            _refused(prem, most + 1, _p(SALE / 2, 5_000), "creator share");
            _create(prem, most, _p(SALE * 99, 5_000));
            _create(prem, most, _p(SALE / 2, 5_000));
        }
    }

    /// Sold out at any price, with any pool share and any reserve, the creator never holds over 20% of what isn't burned.
    function testFuzz_soldOutCreatorHoldsAtMostAFifth(bool prem, uint16 lpBps, uint256 extra, uint16 tick) public {
        lpBps = uint16(bound(lpBps, 1, 10_000));
        extra = bound(extra, 0, SALE * 50);
        tick = uint16(bound(tick, 0, 99));
        uint256 use = (SALE * lpBps) / 10_000;
        uint256 alloc = (SALE + use) / 4;
        CloakAuction.Params memory p = _p(use + extra, lpBps);
        (CloakAuction a, CloakToken t) = _create(prem, alloc, p);
        bytes32 h = a.commitmentOf(alice, tick, uint128(SALE), bytes32("s"));
        uint256 cost = a.costOf(tick, SALE);
        vm.prank(alice);
        uint256 id = a.commit{value: cost}(h, "");
        vm.warp(p.commitEnd);
        a.reveal(id, tick, uint128(SALE), bytes32("s"));
        vm.warp(p.revealEnd);
        a.settle();
        assertFalse(a.failed());
        uint256 live = t.totalSupply() - t.balanceOf(DEAD);
        // Cloak's fee is 0 here, so the pool takes its full share; a wei-size allowance for rounding in the price
        assertLe(alloc * 10_000, live * 2_000 + 1e18);
    }

    function test_biddingLastsAtMostThirtyDays() public {
        for (uint256 i; i < 2; ++i) {
            bool prem = i == 1;
            CloakAuction.Params memory p = _p(SALE / 2, 5_000);
            p.commitEnd = uint64(block.timestamp + 30 days + 1);
            p.revealEnd = p.commitEnd + 1 hours;
            // the premium factory creates from stored code, which hides the auction's reason
            if (prem) {
                CloakAuctionPremium.Params memory pp = _pp(p);
                vm.expectRevert();
                premium.createLaunch("Cap", "CAP", 0, 0, pp, "");
            } else {
                _refused(false, 0, p, "times");
            }
            p.commitEnd -= 1; // exactly 30 days is allowed
            _create(prem, 0, p);
        }
    }
}
