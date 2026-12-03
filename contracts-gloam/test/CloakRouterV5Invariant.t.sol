// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ShieldPoolCore} from "gloam/ShieldPoolCore.sol";
import {CloakRouterV5} from "../src/CloakRouterV5.sol";
import {CloakLaunchSwapBase} from "../src/CloakLaunchSwap.sol";
import {TestToken} from "../src/TestToken.sol";
import {CloakRouterV5Test} from "./CloakRouterV5.t.sol";

/// Random buys, sells, claims, exits and rescues through CloakRouterV5's V2 kind.
contract V5Handler is Test {
    CloakRouterV5 rv;
    ShieldPoolCore gv;
    ShieldPoolCore lv2;
    TestToken t2;
    address pair;
    uint256 ownerPk;
    address ownerKey;
    uint256 n = 0x10_000;

    bytes32[] public ids;
    uint256 public swaps;

    constructor(CloakRouterV5 rv_, ShieldPoolCore gv_, ShieldPoolCore lv2_, TestToken t2_, address pair_, uint256 pk) {
        rv = rv_;
        gv = gv_;
        lv2 = lv2_;
        t2 = t2_;
        pair = pair_;
        ownerPk = pk;
        ownerKey = vm.addr(pk);
        t2.approve(address(lv2), type(uint256).max);
    }

    function idsCount() external view returns (uint256) {
        return ids.length;
    }

    function _route() internal view returns (bytes memory) {
        address[] memory p = new address[](1);
        p[0] = pair;
        return bytes.concat(bytes1(uint8(1)), abi.encode(p));
    }

    function _swap(address assetIn, uint256 amountIn, address assetOut, uint256 out) internal {
        n++;
        bytes32 nul = bytes32(n);
        if (assetIn == address(0)) {
            vm.deal(address(this), amountIn);
            gv.shieldBound{value: amountIn}(address(0), amountIn, nul, hex"00");
        } else {
            t2.mint(address(this), amountIn);
            lv2.shieldBound(address(t2), amountIn, nul, hex"00");
        }
        ShieldPoolCore vin = assetIn == address(0) ? gv : lv2;
        CloakLaunchSwapBase.Spend memory s = CloakLaunchSwapBase.Spend(hex"", vin.currentRoot(), nul, assetIn, amountIn);
        CloakLaunchSwapBase.Deposit memory d = CloakLaunchSwapBase.Deposit(hex"00", keccak256(abi.encode(nul, "o")), assetOut, out);
        bytes memory route = _route();
        uint256 deadline = block.timestamp + 600;
        s.proof = abi.encode(rv.escrowFor(rv.keyOf(s, d, route, ownerKey, deadline)));
        try rv.swap(s, d, route, ownerKey, deadline) returns (bytes32 id, uint256) {
            ids.push(id);
            swaps++;
        } catch {}
    }

    function buy(uint256 hype, uint256 outFrac) external {
        hype = bound(hype, 0.01e18, 50e18);
        uint256 out = bound(outFrac, 1, 99) * hype * 10; // up to ~1000 TWO per HYPE at most
        _swap(address(0), hype, address(t2), out);
    }

    function sell(uint256 tokens, uint256 outFrac) external {
        tokens = bound(tokens, 10e18, 50_000e18);
        uint256 out = bound(outFrac, 1, 99) * tokens / 100_000;
        _swap(address(t2), tokens, address(0), out);
    }

    function claim(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        (address asset,, uint256 amount) = rv.owed(id);
        if (amount == 0) return;
        bytes32 c = keccak256(abi.encode(id, "claim"));
        (uint8 v, bytes32 r, bytes32 s2) = vm.sign(ownerPk, rv.claimDigest(id, c));
        rv.claim(id, CloakLaunchSwapBase.Deposit(hex"00", c, asset, amount), abi.encodePacked(r, s2, v));
    }

    function exit(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        (,, uint256 amount) = rv.owed(id);
        if (amount == 0) return;
        address to = address(0x7070);
        (uint8 v, bytes32 r, bytes32 s2) = vm.sign(ownerPk, rv.exitDigest(id, to));
        rv.exit(id, to, abi.encodePacked(r, s2, v));
    }

    function wait(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 hours));
    }

    /// What the router owes in `asset`, summed over every swap.
    function owedIn(address asset) external view returns (uint256 sum) {
        for (uint256 i = 0; i < ids.length; i++) {
            (address a,, uint256 amount) = rv.owed(ids[i]);
            if (a == asset) sum += amount;
        }
    }

    receive() external payable {}
}

contract CloakRouterV5InvariantTest is CloakRouterV5Test {
    V5Handler h;
    address[5] assets;
    address[5] homes;

    function setUp() public override {
        super.setUp();
        h = new V5Handler(rv, gv, lv2, t2, uni.getPair(address(weth), address(t2)), ownerPk);
        targetContract(address(h));
        assets = [address(0), address(t1), address(t2), address(eco), address(usdc)];
        for (uint256 i = 0; i < 5; i++) homes[i] = address(rv.vaultFor(assets[i]));
    }

    /// The handler's swaps really go through (they sit in a try, so a broken setup would pass the invariants empty).
    function test_handlerSwapsGoThrough() public {
        h.buy(1e18, 50);
        h.sell(1_000e18, 50);
        assertEq(h.swaps(), 2);
        h.claim(0);
        h.exit(1);
        assertEq(h.owedIn(address(0)), 0);
        assertEq(h.owedIn(address(t2)), 0);
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 200
    /// The router never holds more or less than it owes: no money stuck, none taken.
    function invariant_holdsExactlyWhatItOwes() public view {
        assertEq(address(rv).balance, h.owedIn(address(0)), "HYPE");
        assertEq(t2.balanceOf(address(rv)), h.owedIn(address(t2)), "TWO");
        assertEq(weth.balanceOf(address(rv)), 0, "no WHYPE left");
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 200
    /// Each asset keeps one home, whatever was traded.
    function invariant_oneHomePerAsset() public view {
        for (uint256 i = 0; i < 5; i++) assertEq(address(rv.vaultFor(assets[i])), homes[i]);
    }
}
