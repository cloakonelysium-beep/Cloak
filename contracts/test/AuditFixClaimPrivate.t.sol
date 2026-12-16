// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IFeeLocker, IMarketSeeder, CloakAuction} from "../src/CloakAuction.sol";
import {CloakAuctionPremium} from "../src/CloakAuctionPremium.sol";
import {CloakFactory} from "../src/CloakFactory.sol";
import {CloakPremiumFactory} from "../src/CloakPremiumFactory.sol";
import {CloakPremiumConfig} from "../src/CloakPremiumConfig.sol";
import {CloakToken} from "../src/CloakToken.sol";
import {CloakConfig} from "../src/CloakConfig.sol";
import {CloakVestingDeployer} from "../src/CloakVesting.sol";
import {PartialSeeder} from "./AuditFixAuction.t.sol";
import {MockGate} from "./CloakDropPremium.t.sol";

interface IERC20V {
    function transferFrom(address, address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
}

/// Stands in for CloakLaunchVault.shieldBound: a proof that isn't "ok" fails, as the real verifier would refuse it;
/// otherwise it pulls exactly `amount` and records the note.
contract MockLaunchVault {
    mapping(bytes32 => uint256) public noteAmount;
    mapping(bytes32 => address) public noteAsset;

    function shieldBound(address asset, uint256 amount, bytes32 commitment, bytes calldata proof) external payable {
        require(keccak256(proof) == keccak256("ok"), "InvalidProof");
        require(noteAmount[commitment] == 0, "DuplicateCommitment");
        require(IERC20V(asset).transferFrom(msg.sender, address(this), amount), "pull");
        noteAmount[commitment] = amount;
        noteAsset[commitment] = asset;
    }
}

/// Audit L-05, the report's second option: a winner claims straight into the launch vault in one transaction.
contract AuditFixClaimPrivateTest is Test {
    CloakConfig config;
    CloakFactory factory;
    CloakPremiumFactory premiumFactory;
    MockGate gate;
    PartialSeeder seeder;
    MockLaunchVault vault;
    CloakAuction auction;
    CloakToken token;

    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address mallory = makeAddr("mallory");

    function setUp() public {
        config = new CloakConfig(address(1), address(0));
        seeder = new PartialSeeder();
        vault = new MockLaunchVault();
        CloakVestingDeployer vd = new CloakVestingDeployer(address(0));
        factory = new CloakFactory(config, vd, IMarketSeeder(address(seeder)), IFeeLocker(address(0)), IMarketSeeder(address(0)));
        vd.setFactory(address(factory));
        gate = new MockGate();
        CloakPremiumConfig premium = new CloakPremiumConfig(makeAddr("cloak"), address(gate), makeAddr("owner"), 1_500, 1_000_000e18);
        CloakVestingDeployer vd2 = new CloakVestingDeployer(address(0));
        premiumFactory = new CloakPremiumFactory(config, vd2, IMarketSeeder(address(seeder)), IFeeLocker(address(0)), premium, IMarketSeeder(address(0)));
        vd2.setFactory(address(premiumFactory));
        vm.deal(alice, 10_000 ether);
        vm.deal(bob, 10_000 ether);
    }

    function _params() internal view returns (CloakAuction.Params memory) {
        return CloakAuction.Params({
            creator: creator,
            saleSupply: 1_000_000e18,
            lpReserve: 1_000_000e18,
            minPrice: 0.0001 ether,
            tickSize: 0.0001 ether,
            numTicks: 100,
            commitEnd: uint64(block.timestamp + 1 hours),
            revealEnd: uint64(block.timestamp + 2 hours),
            lpBps: 5_000,
            noRevealPenaltyBps: 2_000,
            lpLockUntil: 0,
            tlockRound: 0,
            minRaise: 0
        });
    }

    function _register() internal {
        config.register(auction.LAUNCH_VAULT(), address(vault), 2, uint64(block.number));
    }

    function _launchPlain() internal {
        (address a, address t) = factory.createLaunch("Cloak Test", "CLK", 0, 0, _params(), "");
        auction = CloakAuction(payable(a));
        token = CloakToken(t);
    }

    /// alice wins 600k, bob 400k, both at tick 9, with 1,000 HYPE deposits (so each gets a refund)
    function _bidAndSettle() internal returns (uint256 a, uint256 b) {
        bytes32 sa = keccak256("a");
        bytes32 sb = keccak256("b");
        uint256 t0 = block.timestamp;
        bytes32 ha = auction.commitmentOf(alice, 9, 600_000e18, sa);
        bytes32 hb = auction.commitmentOf(bob, 9, 400_000e18, sb);
        vm.prank(alice);
        a = auction.commit{value: 1_000 ether}(ha, hex"");
        vm.prank(bob);
        b = auction.commit{value: 1_000 ether}(hb, hex"");
        vm.warp(t0 + 1 hours);
        auction.reveal(a, 9, 600_000e18, sa);
        auction.reveal(b, 9, 400_000e18, sb);
        vm.warp(t0 + 2 hours);
        auction.settle();
        assertFalse(auction.failed());
    }

    function test_L05_claimPrivateShieldsExactlyTheBidsTokens() public {
        _launchPlain();
        _register();
        (uint256 a, uint256 b) = _bidAndSettle();
        (uint256 tokens, uint256 refund,) = auction.allocationOf(a);
        assertGt(tokens, 0);
        assertGt(refund, 0);
        uint256 hypeBefore = alice.balance;
        uint256 heldBefore = token.balanceOf(address(auction));

        vm.prank(alice);
        auction.claimPrivate(a, bytes32(uint256(1)), "ok");

        // the note holds exactly alice's tokens, nothing reached her wallet, and her refund still came
        assertEq(vault.noteAmount(bytes32(uint256(1))), tokens);
        assertEq(vault.noteAsset(bytes32(uint256(1))), address(token));
        assertEq(token.balanceOf(alice), 0);
        assertEq(token.balanceOf(address(auction)), heldBefore - tokens);
        assertEq(alice.balance, hypeBefore + refund);
        // no approval left behind, and the bid can't be claimed twice
        assertEq(IERC20V(address(token)).allowance(address(auction), address(vault)), 0);
        vm.prank(alice);
        vm.expectRevert(bytes("claimed"));
        auction.claimPrivate(a, bytes32(uint256(2)), "ok");
        vm.expectRevert(bytes("claimed"));
        auction.claim(a);

        // bob's tokens are untouched and he can still claim in public
        (uint256 tb,,) = auction.allocationOf(b);
        auction.claim(b);
        assertEq(token.balanceOf(bob), tb);
    }

    function test_L05_onlyTheBidderClaimsPrivately() public {
        _launchPlain();
        _register();
        (uint256 a,) = _bidAndSettle();
        vm.prank(mallory);
        vm.expectRevert(bytes("bidder"));
        auction.claimPrivate(a, bytes32(uint256(1)), "ok");
    }

    /// No vault registered, or a proof the vault refuses: the call reverts whole and the bid stays claimable.
    function test_L05_failedPrivateClaimLeavesTheBidClaimable() public {
        _launchPlain();
        (uint256 a,) = _bidAndSettle();
        vm.prank(alice);
        vm.expectRevert(bytes("no vault"));
        auction.claimPrivate(a, bytes32(uint256(1)), "ok");

        _register();
        vm.prank(alice);
        vm.expectRevert(bytes("InvalidProof"));
        auction.claimPrivate(a, bytes32(uint256(1)), "bad");

        (uint256 tokens,,) = auction.allocationOf(a);
        auction.claim(a);
        assertEq(token.balanceOf(alice), tokens);
    }

    /// The same claim on a premium launch (same code path as CloakAuction).
    function test_L05_premiumClaimPrivate() public {
        CloakAuction.Params memory p = _params();
        CloakAuctionPremium.Params memory pp;
        assembly {
            pp := p // the same struct, field for field
        }
        (address a_, address t_) = premiumFactory.createLaunch("Premium", "PRM", 0, 0, pp, "");
        CloakAuctionPremium pa = CloakAuctionPremium(payable(a_));
        config.register(pa.LAUNCH_VAULT(), address(vault), 2, uint64(block.number));
        bytes32 s = keccak256("p");
        uint256 t0 = block.timestamp;
        bytes32 h = pa.commitmentOf(alice, 9, 600_000e18, s);
        vm.prank(alice);
        uint256 id = pa.commit{value: 1_000 ether}(h, hex"");
        vm.warp(t0 + 1 hours);
        pa.reveal(id, 9, 600_000e18, s);
        vm.warp(t0 + 2 hours);
        pa.settle();
        (uint256 tokens,,) = pa.allocationOf(id);
        assertGt(tokens, 0);
        vm.prank(mallory);
        vm.expectRevert(bytes("bidder"));
        pa.claimPrivate(id, bytes32(uint256(7)), "ok");
        vm.prank(alice);
        pa.claimPrivate(id, bytes32(uint256(7)), "ok");
        assertEq(vault.noteAmount(bytes32(uint256(7))), tokens);
        assertEq(CloakToken(t_).balanceOf(alice), 0);
        assertEq(IERC20V(t_).allowance(a_, address(vault)), 0);
    }
}
