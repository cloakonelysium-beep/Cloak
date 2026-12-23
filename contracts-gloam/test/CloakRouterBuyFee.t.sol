// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./CloakRouterNotes.t.sol";

/// Cloak's fee on swaps out of Gloam's vault (`buyFees`): 0.25% of the input, or of the HYPE a token brings. Every test
/// of the router and of its pockets runs here again with the fee on.
contract CloakRouterBuyFeeTest is CloakRouterNotesTest {
    address gas = address(0x6A5);
    CloakTradeFee bf;

    function _buyFees() internal override returns (address) {
        bf = new CloakTradeFee(admin, gas, 25);
        return address(bf);
    }

    function _fund() internal returns (address usdcPair) {
        usdcPair = address(_seed(uni, address(weth), address(usdc), 100e18, 6_600e6)); // 1 HYPE = 66 USDC
        usdc.mint(address(this), 1_000e6);
        usdc.approve(address(gv), type(uint256).max);
        gv.shieldBound(address(usdc), 500e6, bytes32(uint256(0xC0)), hex"00");
        vm.deal(address(this), 1_000e18);
    }

    function test_buyFee_hypeToALaunchToken() public {
        (uint256 cut, address to) = rv.inputFee(address(0), address(t2), NET);
        assertEq(cut, NET / 400, "0.25% of what left the vault");
        assertEq(to, gas);
        (uint256 onTop,) = rv.tradeFee(address(0), address(t2), 9_000e18);
        assertEq(onTop, 0, "never both");
        uint256 l0 = lv2.deposited(address(t2));
        (bytes32 id, uint256 left) = _go(_buy(9_000e18));
        assertEq(lv2.deposited(address(t2)) - l0, 9_000e18, "the note is exact");
        assertEq(gas.balance, cut);
        assertEq(buyback.balance, 0);
        assertEq(address(rv).balance, left, "the router holds only what it owes");
        _claim(id, address(0), left);
        assertEq(address(rv).balance, 0);
    }

    function test_buyFee_severalNotesPayOnce() public {
        Call memory c = _buy(22_000e18);
        _send(c, 0xE1);
        _send(c, 0xE2);
        _go(c);
        assertEq(gas.balance, (3 * NET) / 400, "on the whole trade");
    }

    function test_buyFee_gloamTokenIntoHypePaysInHype() public {
        address pair = _fund();
        (uint256 cut,) = rv.inputFee(address(usdc), address(0), 100e6);
        assertEq(cut, 0, "never both");
        (uint256 fee, address to) = rv.tradeFee(address(usdc), address(0), 5e18);
        assertEq(to, gas);
        assertApproxEqAbs(fee, uint256(5e18) * 25 / 9_975, 1);
        uint256 g0 = gv.deposited(address(0));
        (bytes32 id, uint256 left) = _go(_prep(bytes32(uint256(0xC0)), address(usdc), 500e6, address(0), 5e18, _v2(_one(pair))));
        assertEq(gv.deposited(address(0)) - g0, 5e18, "the note is exact");
        assertEq(gas.balance, fee);
        assertEq(usdc.balanceOf(gas), 0);
        assertEq(usdc.balanceOf(address(rv)), left);
        (,, uint256 amount) = rv.owed(id);
        assertEq(amount, left);
    }

    function test_buyFee_gloamTokenToALaunchTokenPaysInWhatWasSpent() public {
        address[] memory ps = new address[](2);
        ps[0] = _fund();
        ps[1] = _pair(uni, address(weth), address(t2));
        _go(_prep(bytes32(uint256(0xC0)), address(usdc), 500e6, address(t2), 6_000e18, _v2(ps)));
        assertEq(usdc.balanceOf(gas), uint256(500e6) * 995 / 1000 / 400);
        assertEq(gas.balance, 0);
    }

    function test_buyFee_salesOutOfCloaksVaultsDontPayIt() public {
        (uint256 fee, address to) = rv.tradeFee(address(t2), address(0), 4e18);
        (uint256 cut,) = rv.inputFee(address(t2), address(0), TNET);
        assertEq(cut, 0);
        assertEq(to, buyback);
        _go(_sell(4e18));
        assertEq(buyback.balance, fee);
        assertEq(gas.balance + t2.balanceOf(gas), 0);
    }

    /// the pool can't be paid with the fee's share: a swap that would need it reverts whole, and no note is spent
    function test_buyFee_swapCantUseTheFeesShare() public {
        (uint256 cut,) = rv.inputFee(address(0), address(t2), NET);
        uint256 rH = weth.balanceOf(_pair(uni, address(weth), address(t2)));
        uint256 rT = t2.balanceOf(_pair(uni, address(weth), address(t2)));
        uint256 x = (NET - cut / 2) * 997;
        uint256 out = (x * rT) / (rH * 1000 + x); // needs more than NET - cut, less than NET
        Call memory c = _buy(out);
        vm.expectRevert();
        this.go(c);
        assertFalse(gv.isSpent(c.s.nullifier));
        assertEq(gas.balance, 0);
    }

    function test_buyFee_refundsPayNothing() public {
        Call memory c = _buy(9_000e18);
        _send(c, 0xE1);
        vm.warp(c.deadline + 1);
        assertEq(rv.rescue(_key(c)), NET, "all of it");
        _claim(rv.idOf(_key(c)), address(0), NET);
        assertEq(gas.balance, 0);
    }

    function test_buyFee_ownerLowersItAtOnceAndNeverOverOnePercent() public {
        vm.prank(admin);
        bf.lower(0);
        _go(_buy(9_000e18));
        assertEq(gas.balance, 0);
        vm.expectRevert(CloakTradeFee.TooHigh.selector);
        new CloakTradeFee(admin, gas, 101);
    }

    /// the last note of a token Gloam has stopped listing still pays, and still swaps (audit M-07)
    function test_buyFee_lastNoteOfADelistedToken() public {
        address pair = _fund();
        Call memory c = _prep(bytes32(uint256(0xC0)), address(usdc), 500e6, address(0), 5e18, _v2(_one(pair)));
        gv.lowerDepositLimit(address(usdc), 0, 0);
        (uint256 fee,) = rv.tradeFee(address(usdc), address(0), 5e18);
        _send(c, 0xC0);
        assertEq(gv.deposited(address(usdc)), 0);
        _go(c);
        assertEq(gas.balance, fee);
        assertGt(fee, 0);
    }

    function testFuzz_buyFee_everyWeiIsAccountedFor(uint256 out, uint16 bps) public {
        out = bound(out, 1e18, 8_900e18);
        vm.prank(admin);
        bf.lower(uint16(bound(bps, 0, 24)));
        address pair = _pair(uni, address(weth), address(t2));
        uint256 p0 = weth.balanceOf(pair);
        (uint256 cut,) = rv.inputFee(address(0), address(t2), NET);
        (, uint256 left) = _go(_buy(out));
        assertEq((weth.balanceOf(pair) - p0) + cut + left, NET, "pool + fee + owed back = what came in");
        assertEq(gas.balance, cut);
        assertEq(address(rv).balance, left);
    }
}
