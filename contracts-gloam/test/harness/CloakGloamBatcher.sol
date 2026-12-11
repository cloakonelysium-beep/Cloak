// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// The retired V2 batcher (CloakGloamBatcher), kept as a test harness for CloakBatcherBase: never deployed.
import "../../src/CloakBatcherBase.sol";

/**
 * @title CloakGloamBatcher
 * @notice The Uniswap V2 venue for CloakBatcherBase: a token's market is its V2 pair with WHYPE.
 */
contract CloakGloamBatcher is CloakBatcherBase {
    IV2Factory public immutable factory;
    IWHYPE public immutable whype;

    constructor(address vault_, address factory_, address whype_, uint256 roundSecs_, uint256 maxSlippageBps_, uint256 refundAfter_)
        CloakBatcherBase(vault_, roundSecs_, maxSlippageBps_, refundAfter_)
    {
        factory = IV2Factory(factory_);
        whype = IWHYPE(whype_);
    }

    function _hasMarket(address token) internal view override returns (bool) {
        return factory.getPair(address(whype), token) != address(0);
    }

    function _venueMayPay(address from) internal view override returns (bool) {
        return from == address(whype);
    }

    function _reserves(address token) internal view override returns (uint256 rH, uint256 rT) {
        address pair = factory.getPair(address(whype), token);
        if (pair == address(0)) revert NoPair();
        (uint112 r0, uint112 r1, ) = IV2Pair(pair).getReserves();
        (rH, rT) = IV2Pair(pair).token0() == address(whype) ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
    }

    /// @dev The pair's cumulative HYPE-per-token price now (UQ112x112 × seconds), as Uniswap's oracle library computes it.
    function _cumulative(address token) internal view override returns (uint256 c) {
        address pair = factory.getPair(address(whype), token);
        if (pair == address(0)) revert NoPair();
        bool hypeIs0 = IV2Pair(pair).token0() == address(whype);
        c = hypeIs0 ? IV2Pair(pair).price1CumulativeLast() : IV2Pair(pair).price0CumulativeLast();
        (uint112 r0, uint112 r1, uint32 tLast) = IV2Pair(pair).getReserves();
        uint32 t = uint32(block.timestamp);
        if (tLast != t && r0 != 0 && r1 != 0) {
            (uint256 rH, uint256 rT) = hypeIs0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
            unchecked {
                c += ((rH << 112) / rT) * (t - tLast);
            }
        }
    }

    function _averagePrice(uint256 dCum, uint256 dt) internal pure override returns (uint256) {
        if (dt == 0) return 0;
        return ((dCum / dt) * 1e18) >> 112;
    }

    function _out(uint256 amountIn, uint256 rIn, uint256 rOut) private pure returns (uint256) {
        uint256 x = amountIn * 997;
        return (x * rOut) / (rIn * 1000 + x);
    }

    function _swapHypeForTokens(address token, uint256 hypeIn) internal override returns (uint256 out) {
        address pair = factory.getPair(address(whype), token);
        (uint256 rH, uint256 rT) = _reserves(token);
        out = _out(hypeIn, rH, rT);
        whype.deposit{value: hypeIn}();
        whype.transfer(pair, hypeIn);
        bool hypeIs0 = IV2Pair(pair).token0() == address(whype);
        uint256 before = IERC20B(token).balanceOf(address(this));
        IV2Pair(pair).swap(hypeIs0 ? 0 : out, hypeIs0 ? out : 0, address(this), "");
        out = IERC20B(token).balanceOf(address(this)) - before; // what arrived, for a token that skims
    }

    function _swapTokensForHype(address token, uint256 tokensIn) internal override returns (uint256 out) {
        address pair = factory.getPair(address(whype), token);
        uint256 b0 = IERC20B(token).balanceOf(pair);
        require(IERC20B(token).transfer(pair, tokensIn), "t");
        (uint256 rH, uint256 rT) = _reserves(token);
        uint256 arrived = IERC20B(token).balanceOf(pair) - b0;
        out = _out(arrived, rT, rH);
        bool hypeIs0 = IV2Pair(pair).token0() == address(whype);
        IV2Pair(pair).swap(hypeIs0 ? out : 0, hypeIs0 ? 0 : out, address(this), "");
        whype.withdraw(out);
    }
}
