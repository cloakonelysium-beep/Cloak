// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {
    CloakRamsesSeeder,
    IRamsesV3Factory,
    IRamsesPositionManager,
    IWHYPE,
    ICloakLaunchFactoryR
} from "../src/CloakRamsesSeeder.sol";
import {mulDiv} from "../src/CloakV2Market.sol";

/// A plain token, deployed at a chosen address so tests cover both orders against WHYPE.
contract TT {
    string public name = "Launch";
    string public symbol = "LNCH";
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        if (allowance[f][msg.sender] != type(uint256).max) allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// Stands in for the launch factory and its CloakConfig.
contract FakeFactory {
    mapping(address => bool) public isAuction;
    address public feeRecipient;

    constructor(address treasury) {
        feeRecipient = treasury;
    }

    function add(address a) external {
        isAuction[a] = true;
    }

    function config() external view returns (address) {
        return address(this);
    }
}

/// Stands in for a settling auction: hands the seeder the LP budget, takes back what isn't used.
contract FakeAuction {
    address public creator;

    constructor(address c) {
        creator = c;
    }

    function params()
        external
        view
        returns (address, uint256, uint256, uint256, uint256, uint16, uint64, uint64, uint16, uint16, uint64, uint64)
    {
        return (creator, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    }

    function settle(CloakRamsesSeeder s, address token, uint256 tokens, uint256 price, address lpTo)
        external
        payable
        returns (address market, address uniPair, uint256 shares, uint256 hypeUsed, uint256 tokensUsed)
    {
        TT(token).approve(address(s), tokens);
        return s.seed{value: msg.value}(token, tokens, price, lpTo);
    }

    receive() external payable {}
}

contract Refuser {
    receive() external payable {
        revert("no");
    }
}

interface IPoolT {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256, int256);
    function liquidity() external view returns (uint128);
}

interface IERC721T {
    function ownerOf(uint256) external view returns (address);
}

/// Against Ramses' real contracts on a fork of Elysium mainnet. Each test switches the fork's EVM to Cancun
/// (setUp): Ramses' contracts use Cancun opcodes, which this project's default (shanghai) refuses. Elysium runs Cancun.
contract CloakRamsesSeederTest is Test {
    IRamsesV3Factory constant RF = IRamsesV3Factory(0x29cd8852FF040CfE74fb20277A121eD1293AFb41);
    IRamsesPositionManager constant NPM = IRamsesPositionManager(0x6F17dB548544a19162E82b20c67aBee99960a89a);
    IWHYPE constant WHYPE = IWHYPE(0xbA876237B0F021A6c6D852d6c26E107997cC5E81);
    address constant LOW = 0x0000000000000000000000000000000000c10A11; // sorts before WHYPE
    address constant HIGH = 0xFfffFfFFfFfFFFFFFFfFfFFFfffffFfFFFc10a11; // sorts after WHYPE
    uint160 constant MIN_SQRT = 4295128740;
    uint160 constant MAX_SQRT = 1461446703485210103287273052203988822378723970341;

    CloakRamsesSeeder seeder;
    FakeFactory factory;
    FakeAuction auction;
    address treasury = makeAddr("treasury");
    address creator = makeAddr("creator");
    address maker = makeAddr("maker"); // makes the pool before settlement
    uint256 constant PRICE = 2e12; // 0.000002 HYPE per token
    uint256 constant HYPE_IN = 10 ether;
    uint256 constant TOKENS_IN = 5_000_000e18; // = 10 HYPE at the price

    function setUp() public {
        vm.createSelectFork(vm.envOr("MAINNET_RPC", string("https://rpc.elysium.kinetiq.xyz")));
        vm.setEvmVersion("cancun"); // Ramses' contracts use Cancun opcodes (Elysium runs Cancun)
        seeder = new CloakRamsesSeeder(RF, NPM, WHYPE, address(this));
        factory = new FakeFactory(treasury);
        auction = new FakeAuction(creator);
        factory.add(address(auction));
        seeder.setFactory(ICloakLaunchFactoryR(address(factory)));
        vm.deal(address(auction), 0);
        vm.deal(address(this), 1_000 ether);
    }

    function _token(address at) internal returns (TT t) {
        deployCodeTo("CloakRamsesSeeder.t.sol:TT", at);
        t = TT(at);
        t.mint(address(auction), TOKENS_IN);
    }

    function _settle(TT t, uint256 price) internal returns (address pool, uint256 h, uint256 tk, uint256 hypeBack, uint256 tokensBack) {
        uint256 hb = address(auction).balance;
        uint256 tb = t.balanceOf(address(auction));
        vm.recordLogs();
        auction.settle{value: HYPE_IN}(seeder, address(t), TOKENS_IN, price, address(auction));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(seeder) && logs[i].topics[0] == CloakRamsesSeeder.Listed.selector) {
                pool = address(uint160(uint256(logs[i].topics[2])));
                (,,,, h, tk) = abi.decode(logs[i].data, (uint256, address, uint160, uint128, uint256, uint256));
            }
        }
        hypeBack = address(auction).balance - hb;
        tokensBack = t.balanceOf(address(auction)) - (tb - TOKENS_IN); // what came back of the tokens sent
    }

    function _sqrtPrice(address pool) internal view returns (uint160 p) {
        (, bytes memory r) = pool.staticcall(abi.encodeWithSignature("slot0()"));
        p = uint160(uint256(bytes32(r)));
    }

    /// value at the clearing price, in wei of HYPE
    function _value(uint256 hype, uint256 tokens, uint256 price) internal pure returns (uint256) {
        return hype + mulDiv(tokens, price, 1e18);
    }

    // ───────── a fresh pool ─────────

    function _fresh(address at) internal {
        TT t = _token(at);
        (address pool, uint256 h, uint256 tk, uint256 hb, uint256 tb) = _settle(t, PRICE);
        assertTrue(pool != address(0), "listed");
        assertEq(pool, RF.getPool(address(t), address(WHYPE), 200), "the 2% pool");
        assertEq(_sqrtPrice(pool), seeder.sqrtPriceFor(PRICE, address(t) < address(WHYPE)), "opened at the clearing price");
        CloakRamsesSeeder.Launch memory l = seeder.launchOf(address(t));
        assertEq(IERC721T(address(NPM)).ownerOf(l.tokenId), address(seeder), "the seeder keeps the position");
        assertEq(l.feeTo, creator);
        assertGt(IPoolT(pool).liquidity(), 0);
        // in balance at the price: nearly all of both sides used, the rest back to the auction
        assertEq(h + hb, HYPE_IN, "hype accounted");
        assertEq(tk + tb, TOKENS_IN, "tokens accounted");
        assertGe(h, HYPE_IN * 999 / 1000);
        assertGe(tk, TOKENS_IN * 999 / 1000);
        assertEq(address(seeder).balance, 0, "holds no HYPE");
        assertEq(WHYPE.balanceOf(address(seeder)), 0, "holds no WHYPE");
        assertEq(t.balanceOf(address(seeder)), 0, "holds no tokens");
    }

    function test_freshPool_tokenFirst() public {
        _fresh(LOW);
    }

    function test_freshPool_whypeFirst() public {
        _fresh(HIGH);
    }

    // ───────── a pool someone made first ─────────

    function _premade(address at, uint256 makerPrice, bool withLiquidity) internal {
        TT t = _token(at);
        bool tokenIs0 = address(t) < address(WHYPE);
        vm.prank(maker);
        address pool = RF.createPool(address(t), address(WHYPE), 200, seeder.sqrtPriceFor(makerPrice, tokenIs0));
        if (withLiquidity) _makerLiquidity(t, makerPrice > PRICE);
        (address p, uint256 h, uint256 tk, uint256 hb, uint256 tb) = _settle(t, PRICE);
        assertEq(p, pool, "the pool made first");
        // moved to the clearing price (one tick of rounding at most)
        uint160 target = seeder.sqrtPriceFor(PRICE, tokenIs0);
        uint160 got = _sqrtPrice(pool);
        uint256 diff = got > target ? got - target : target - got;
        assertLe(diff, uint256(target) / 10_000, "at the clearing price");
        // never worse off than a fresh pool: what went into the position plus what came back is worth at least what
        // was sent, at the clearing price
        assertGe(_value(h + hb, tk + tb, PRICE), _value(HYPE_IN, TOKENS_IN, PRICE) - 1e6, "the launch lost nothing");
        assertEq(WHYPE.balanceOf(address(seeder)), 0);
        assertEq(t.balanceOf(address(seeder)), 0);
    }

    /// The maker's own liquidity, all on one side, between its price and the clearing price: WHYPE below a too-high
    /// price, or tokens (as if vested early) above a too-low one.
    function _makerLiquidity(TT t, bool tooExpensive) internal {
        _makerLiquidity(t, tooExpensive, 5 ether);
    }

    function _makerLiquidity(TT t, bool tooExpensive, uint256 whypeAmount) internal {
        bool tokenIs0 = address(t) < address(WHYPE);
        vm.startPrank(maker);
        vm.deal(maker, whypeAmount);
        WHYPE.deposit{value: whypeAmount}();
        t.mint(maker, 1_000_000e18);
        WHYPE.approve(address(NPM), type(uint256).max);
        t.approve(address(NPM), type(uint256).max);
        (address t0, address t1) = tokenIs0 ? (address(t), address(WHYPE)) : (address(WHYPE), address(t));
        // a wide range on the side that holds only one asset: below the price for token1, above it for token0
        int24 cur = _tickOf(t);
        bool give0 = tooExpensive ? !tokenIs0 : tokenIs0; // WHYPE if too expensive, else the token
        (int24 lo, int24 hi) = give0 ? (_floor(cur) + 200, _floor(cur) + 200 * 400) : (_floor(cur) - 200 * 400, _floor(cur));
        uint256 a0 = give0 ? (tokenIs0 ? 1_000_000e18 : whypeAmount) : 0;
        uint256 a1 = give0 ? 0 : (tokenIs0 ? whypeAmount : 1_000_000e18);
        NPM.mint(IRamsesPositionManager.MintParams(t0, t1, 200, lo, hi, a0, a1, 0, 0, maker, block.timestamp));
        vm.stopPrank();
    }

    function _tickOf(TT t) internal view returns (int24 tick) {
        address pool = RF.getPool(address(t), address(WHYPE), 200);
        (, bytes memory r) = pool.staticcall(abi.encodeWithSignature("slot0()"));
        (, tick) = abi.decode(r, (uint160, int24));
    }

    function _floor(int24 tick) internal pure returns (int24) {
        int24 f = (tick / 200) * 200;
        if (tick < 0 && tick % 200 != 0) f -= 200;
        return f;
    }

    function test_premade_tooCheap_empty() public {
        _premade(LOW, PRICE / 10, false);
        _premade(HIGH, PRICE / 10, false);
    }

    function test_premade_tooExpensive_empty() public {
        _premade(LOW, PRICE * 10, false);
        _premade(HIGH, PRICE * 10, false);
    }

    function test_premade_tooExpensive_withWhype() public {
        _premade(LOW, PRICE * 10, true);
        _premade(HIGH, PRICE * 10, true);
    }

    function test_premade_tooCheap_withTokens() public {
        _premade(LOW, PRICE / 10, true);
        _premade(HIGH, PRICE / 10, true);
    }

    /// So much WHYPE in a pool made too expensive that half the launch's tokens can't move it all the way. Since audit
    /// H-05 the launch no longer lists there, away from the clearing price: that attempt rolls back and the launch
    /// opens in the 1% tier at the clearing price, losing nothing.
    function test_premade_moveBudgetRunsOut_opensInTheNextTierAtTheClearingPrice() public {
        TT t = _token(LOW);
        bool tokenIs0 = address(t) < address(WHYPE);
        vm.prank(maker);
        address pool = RF.createPool(address(t), address(WHYPE), 200, seeder.sqrtPriceFor(PRICE * 10, tokenIs0));
        uint160 before = _sqrtPrice(pool);
        _makerLiquidity(t, true, 5_000 ether);
        (address p, uint256 h, uint256 tk, uint256 hb, uint256 tb) = _settle(t, PRICE);
        address onePercent = RF.getPool(address(t), address(WHYPE), 100);
        assertEq(p, onePercent, "opened in the 1% pool");
        assertEq(_sqrtPrice(onePercent), seeder.sqrtPriceFor(PRICE, tokenIs0), "at the clearing price");
        assertEq(_sqrtPrice(pool), before, "the 2% attempt rolled back: nothing of the launch's was sold there");
        assertGe(_value(h + hb, tk + tb, PRICE), _value(HYPE_IN, TOKENS_IN, PRICE) - 1e6, "the launch lost nothing");
    }

    /// Security review R-2: someone makes the 2% pool first, at 1000x the price, and puts a tiny position on every tick
    /// between there and the clearing price, so moving it would cross hundreds of initialized ticks and run out of the
    /// attempt's gas. The launch opens in the next tier (1%) instead, at the clearing price, and the 2% pool is left alone.
    function test_griefed2PercentPool_opensInTheNextTier() public {
        TT t = _token(LOW); // the token sorts first: its price in WHYPE is token1 per token0, so 1000x is a higher tick
        address griefed = RF.createPool(address(t), address(WHYPE), 200, seeder.sqrtPriceFor(PRICE * 1_000, true));
        int24 cur = _tickOf(t);
        // tiny WHYPE-only positions (below the price, token1) on every 200-tick step down towards the clearing price
        vm.deal(address(this), address(this).balance + 10 ether);
        WHYPE.deposit{value: 10 ether}();
        WHYPE.approve(address(NPM), type(uint256).max);
        int24 top = _floor(cur);
        uint256 n = 340;
        for (uint256 k; k < n; k++) {
            int24 hi = top - int24(int256(k)) * 200;
            NPM.mint(IRamsesPositionManager.MintParams(address(t), address(WHYPE), 200, hi - 200, hi, 0, 1e12, 0, 0, address(this), block.timestamp));
        }
        vm.recordLogs();
        auction.settle{value: HYPE_IN}(seeder, address(t), TOKENS_IN, PRICE, address(auction));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 failed;
        for (uint256 i; i < logs.length; i++) if (logs[i].emitter == address(seeder) && logs[i].topics[0] == CloakRamsesSeeder.SeedFailed.selector) failed++;
        CloakRamsesSeeder.Launch memory l = seeder.launchOf(address(t));
        address onePercent = RF.getPool(address(t), address(WHYPE), 100);
        assertEq(failed, 1, "the griefed 2% attempt failed, once");
        assertEq(l.pool, onePercent, "the launch opened in the 1% pool");
        assertEq(_sqrtPrice(onePercent), seeder.sqrtPriceFor(PRICE, true), "at the clearing price");
        assertEq(IERC721T(address(NPM)).ownerOf(l.tokenId), address(seeder));
        assertTrue(griefed != onePercent);
    }

    function test_tiersInOrder() public view {
        int24[2] memory ts = seeder.tiers();
        assertEq(ts[0], 200);
        assertEq(ts[1], 100);
    }

    // ───────── never reverts ─────────

    function test_aPriceRamsesCantTake_settlesWithoutAMarket() public {
        TT t = _token(LOW);
        uint256 price = 1e60; // past Ramses' highest price
        vm.expectEmit(true, false, false, false, address(seeder));
        emit CloakRamsesSeeder.SeedFailed(address(t), "");
        (address market,,,,) = auction.settle{value: HYPE_IN}(seeder, address(t), TOKENS_IN, price, address(auction));
        assertEq(market, address(0), "no market");
        assertEq(address(auction).balance, HYPE_IN, "every HYPE back");
        assertEq(t.balanceOf(address(auction)), TOKENS_IN, "every token back");
    }

    /// HYPE forced in (selfdestruct can push HYPE into any contract), WHYPE and launch tokens sent to the seeder before
    /// settlement: none of it may make the settlement revert (it would strand the auction), and the auction gets back
    /// only its own leftovers.
    function _strays(TT t) internal {
        vm.deal(address(seeder), 3 ether); // forced HYPE
        vm.deal(address(this), address(this).balance + 2 ether);
        WHYPE.deposit{value: 2 ether}();
        WHYPE.transfer(address(seeder), 2 ether);
        t.mint(address(seeder), 777e18);
    }

    function test_straysSentEarly_neverBlockAListing() public {
        TT t = _token(LOW);
        _strays(t);
        (address pool, uint256 h, uint256 tk, uint256 hb, uint256 tb) = _settle(t, PRICE);
        assertTrue(pool != address(0), "listed");
        assertLe(hb, HYPE_IN, "never more HYPE back than came in");
        assertLe(tb, TOKENS_IN, "never more tokens back than came in");
        assertGt(h + tk, 0);
        assertGe(address(seeder).balance, 3 ether, "the forced HYPE stays, it isn't paid to the auction");
    }

    function test_straysSentEarly_neverBlockTheNoMarketOutcome() public {
        TT t = _token(LOW);
        _strays(t);
        (address market,,,,) = auction.settle{value: HYPE_IN}(seeder, address(t), TOKENS_IN, 1e60, address(auction));
        assertEq(market, address(0), "no market");
        assertEq(address(auction).balance, HYPE_IN, "exactly its own HYPE back");
        assertEq(t.balanceOf(address(auction)), TOKENS_IN, "exactly its own tokens back");
    }

    /// forge-config: default.fuzz.runs = 32
    function testFuzz_straysNeverBlockSettlement(uint96 forced, uint96 whypeGift, uint96 tokenGift) public {
        TT t = _token(LOW);
        vm.deal(address(seeder), forced);
        vm.deal(address(this), address(this).balance + whypeGift);
        WHYPE.deposit{value: whypeGift}();
        WHYPE.transfer(address(seeder), whypeGift);
        t.mint(address(seeder), tokenGift);
        (,,, uint256 hb, uint256 tb) = _settle(t, PRICE);
        assertLe(hb, HYPE_IN);
        assertLe(tb, TOKENS_IN);
    }

    function test_onlyTheFactorysAuctions() public {
        TT t = _token(LOW);
        vm.prank(address(auction));
        t.approve(address(seeder), TOKENS_IN);
        vm.expectRevert("not a launch");
        seeder.seed{value: 1 ether}(address(t), TOKENS_IN, PRICE, creator);
    }

    function test_listsOnce() public {
        TT t = _token(LOW);
        _settle(t, PRICE);
        t.mint(address(auction), TOKENS_IN);
        vm.expectRevert("listed");
        auction.settle{value: HYPE_IN}(seeder, address(t), TOKENS_IN, PRICE, address(auction));
    }

    function test_factorySetOnce() public {
        vm.expectRevert("factory");
        seeder.setFactory(ICloakLaunchFactoryR(address(factory)));
        CloakRamsesSeeder s2 = new CloakRamsesSeeder(RF, NPM, WHYPE, address(this));
        vm.prank(maker);
        vm.expectRevert("factory");
        s2.setFactory(ICloakLaunchFactoryR(address(factory)));
    }

    // ───────── fees ─────────

    address _swapPool;

    function uniswapV3SwapCallback(int256 d0, int256 d1, bytes calldata data) external {
        require(msg.sender == _swapPool, "pool");
        (address t0, address t1) = abi.decode(data, (address, address));
        if (d0 > 0) TT(t0).transfer(msg.sender, uint256(d0));
        if (d1 > 0) TT(t1).transfer(msg.sender, uint256(d1));
    }

    function _trade(TT t, address pool, bool zeroForOne, uint256 amountIn) internal {
        (address t0, address t1) = address(t) < address(WHYPE) ? (address(t), address(WHYPE)) : (address(WHYPE), address(t));
        _swapPool = pool;
        IPoolT(pool).swap(address(this), zeroForOne, int256(amountIn), zeroForOne ? MIN_SQRT : MAX_SQRT, abi.encode(t0, t1));
    }

    function _feesSplit(address at, address feeTo) internal {
        TT t = _token(at);
        if (feeTo != creator) auction = new FakeAuction(feeTo);
        factory.add(address(auction));
        if (feeTo != creator) t.mint(address(auction), TOKENS_IN);
        (address pool,,,,) = _settle(t, PRICE);
        WHYPE.deposit{value: 20 ether}();
        t.mint(address(this), 2_000_000e18);
        bool tokenIs0 = address(t) < address(WHYPE);
        _trade(t, pool, !tokenIs0, 1 ether); // buy tokens with 1 WHYPE
        _trade(t, pool, tokenIs0, 400_000e18); // sell tokens
        uint256 tr0 = treasury.balance;
        uint256 trT = t.balanceOf(treasury);
        (uint256 hype, uint256 tokens) = seeder.collectFees(address(t));
        uint256 ph = treasury.balance - tr0;
        uint256 pt = t.balanceOf(treasury) - trT;
        assertGt(hype, 0, "hype fees");
        assertGt(tokens, 0, "token fees");
        // 20 / 80, both sides (to the wei, less rounding)
        assertApproxEqAbs(ph * 4, hype, 4, "treasury hype 20%");
        assertApproxEqAbs(pt * 4, tokens, 4, "treasury tokens 20%");
        assertEq(t.balanceOf(feeTo), tokens, "creator tokens");
        // fee at about 2%: 1 WHYPE in pays about 0.02
        assertApproxEqRel(hype + ph, 0.02 ether, 0.1e18, "the 2% tier");
        // collecting again pays nothing new
        (uint256 h2, uint256 t2) = seeder.collectFees(address(t));
        assertEq(h2 + t2, 0);
    }

    function test_feesSplit_tokenFirst() public {
        _feesSplit(LOW, creator);
        assertGt(creator.balance, 0, "creator hype");
    }

    function test_feesSplit_whypeFirst() public {
        _feesSplit(HIGH, creator);
        assertGt(creator.balance, 0, "creator hype");
    }

    function test_feesHeldForACreatorThatRefusesHype() public {
        address r = address(new Refuser());
        _feesSplit(LOW, r);
        uint256 held = seeder.heldFees(r);
        assertGt(held, 0, "held");
        address to = makeAddr("creator's other address");
        vm.prank(r);
        seeder.claimHeldFees(payable(to));
        assertEq(to.balance, held);
        assertEq(seeder.heldFees(r), 0);
    }

    function test_burnedLaunch_feesToDead() public {
        TT t = _token(LOW);
        auction.settle{value: HYPE_IN}(seeder, address(t), TOKENS_IN, PRICE, seeder.DEAD());
        assertEq(seeder.launchOf(address(t)).feeTo, seeder.DEAD());
    }

    function test_heldFeesNeverRefundedToTheNextLaunch() public {
        address r = address(new Refuser());
        _feesSplit(LOW, r);
        uint256 held = seeder.heldFees(r);
        // the next launch's refund must not include the held HYPE
        auction = new FakeAuction(creator);
        factory.add(address(auction));
        TT t2 = _token(HIGH);
        _settle(t2, PRICE);
        assertEq(address(seeder).balance, held, "held HYPE stays");
    }

    receive() external payable {}
}
