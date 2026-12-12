// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Test stand-ins shared by the tests (verifiers that accept, fake launch factories and auctions, WETH, V2 pairs,
// tokens with a fee or a freeze).
import {IVerifier} from "gloam/interfaces/IVerifier.sol";
import {TestToken} from "../../src/TestToken.sol";

contract YesVerifier is IVerifier {
    function verify(bytes calldata, uint256[] calldata) external pure returns (bool) {
        return true;
    }
}

/// The unshield "proof" names the `to` it was made for, as a real proof binds it.
contract ToVerifier is IVerifier {
    function verify(bytes calldata proof, uint256[] calldata inputs) external pure returns (bool) {
        if (inputs.length != 5) return true;
        return abi.decode(proof, (address)) == address(uint160(inputs[4]));
    }
}

contract FakeAuction {
    bool public settled;

    function settle() external {
        settled = true;
    }
}

/// Stands in for CloakFactory: the same launches() shape.
contract FakeFactory {
    struct Launch {
        address auction;
        address token;
        address creator;
        address launchpad;
        uint256 creatorAlloc;
        address vesting;
    }

    Launch[] public launches;

    function add(address auction, address token) external returns (uint256) {
        launches.push(Launch(auction, token, address(0xC0), address(0xC1), 0, address(0)));
        return launches.length - 1;
    }

    function launchesCount() external view returns (uint256) {
        return launches.length;
    }
}

contract AcceptVerifier is IVerifier {
    function verify(bytes calldata, uint256[] calldata) external pure returns (bool) {
        return true;
    }
}

/// The unshield "proof" names the `to` it was made for; any other `to` fails, as a real Groth16 proof would.
contract ToBindingVerifier is IVerifier {
    function verify(bytes calldata proof, uint256[] calldata inputs) external pure returns (bool) {
        if (inputs.length != 5) return true;
        return abi.decode(proof, (address)) == address(uint160(inputs[4]));
    }
}

contract WETH9 is TestToken {
    constructor() TestToken("Wrapped HYPE", "WHYPE", 18) {}

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
        totalSupply += msg.value;
    }

    function withdraw(uint256 a) external {
        balanceOf[msg.sender] -= a;
        totalSupply -= a;
        (bool ok, ) = msg.sender.call{value: a}("");
        require(ok, "weth send");
    }
}

/// Uniswap V2's pair, cut to the swap: constant product, 0.3% fee, the k check after optimistic transfers.
contract V2Pair {
    address public token0;
    address public token1;
    uint112 r0;
    uint112 r1;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    uint32 tLast;
    uint256 public price0CumulativeLast; // Uniswap V2's: token1 per token0, UQ112x112 × seconds
    uint256 public price1CumulativeLast;

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (r0, r1, tLast);
    }

    function sync() public {
        uint32 t = uint32(block.timestamp);
        unchecked {
            if (t != tLast && r0 != 0 && r1 != 0) {
                price0CumulativeLast += ((uint256(r1) << 112) / r0) * (t - tLast);
                price1CumulativeLast += ((uint256(r0) << 112) / r1) * (t - tLast);
            }
        }
        r0 = uint112(TestToken(token0).balanceOf(address(this)));
        r1 = uint112(TestToken(token1).balanceOf(address(this)));
        tLast = t;
    }

    function swap(uint256 out0, uint256 out1, address to, bytes calldata) external {
        require(out0 < r0 && out1 < r1, "liquidity");
        if (out0 > 0) TestToken(token0).transfer(to, out0);
        if (out1 > 0) TestToken(token1).transfer(to, out1);
        uint256 b0 = TestToken(token0).balanceOf(address(this));
        uint256 b1 = TestToken(token1).balanceOf(address(this));
        uint256 in0 = b0 > r0 - out0 ? b0 - (r0 - out0) : 0;
        uint256 in1 = b1 > r1 - out1 ? b1 - (r1 - out1) : 0;
        require(in0 > 0 || in1 > 0, "input");
        require((b0 * 1000 - in0 * 3) * (b1 * 1000 - in1 * 3) >= uint256(r0) * r1 * 1e6, "K");
        sync();
    }
}

contract V2Factory {
    mapping(address => mapping(address => address)) public getPair;

    function create(address a, address b) external returns (V2Pair p) {
        p = new V2Pair(a, b);
        getPair[a][b] = address(p);
        getPair[b][a] = address(p);
    }
}

/// Takes 1% of every transfer (the vault refuses it as a deposit; as a swap output it arrives short).
contract FeeToken is TestToken {
    constructor() TestToken("Fee", "FEE", 18) {}

    function _move(address from, address to, uint256 amount) internal override {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount - amount / 100;
        totalSupply -= amount / 100;
    }
}

/// An issuer that can freeze any address, including the router or the vault.
contract FreezeToken is TestToken {
    mapping(address => bool) public frozen;

    constructor() TestToken("Freeze", "FRZ", 18) {}

    function freeze(address who, bool on) external {
        frozen[who] = on;
    }

    function _move(address from, address to, uint256 amount) internal override {
        require(!frozen[from] && !frozen[to], "frozen");
        super._move(from, to, amount);
    }
}

/// Stands in for a settled launch auction whose market is `pair` (what CloakBatcher.register reads).
contract MarketAuction {
    bool public constant settled = true;
    address public immutable pair;

    constructor(address pair_) {
        pair = pair_;
    }
}

interface IMoveToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// Stands in for a launch's CloakV4Market: a constant-product pool of native HYPE and one token with a 0.3% fee, and
/// CloakV4Hook's price record (Σ price × seconds, in wei of HYPE per 1e18 token units, where only a price held counts).
/// Like a V2 pair, money sent to it counts once sync() is called, so a test can move the price.
contract V4MarketMock {
    IMoveToken public immutable token;
    uint256 internal rH;
    uint256 internal rT;
    uint256 internal cum;
    uint32 internal lastAt;

    constructor(address token_) {
        token = IMoveToken(token_);
        lastAt = uint32(block.timestamp);
    }

    receive() external payable {}

    function _price() internal view returns (uint256) {
        return rT == 0 ? 0 : (rH * 1e18) / rT;
    }

    function sync() public {
        unchecked {
            cum += _price() * (block.timestamp - lastAt);
        }
        lastAt = uint32(block.timestamp);
        rH = address(this).balance;
        rT = token.balanceOf(address(this));
    }

    function reserves() external view returns (uint256, uint256, uint32) {
        return (rH, rT, lastAt);
    }

    function cumulativeNow() external view returns (uint256 c, uint64 at) {
        c = cum;
        unchecked {
            c += _price() * (block.timestamp - lastAt);
        }
        at = uint64(block.timestamp);
    }

    function _out(uint256 amountIn, uint256 rIn, uint256 rOut) internal pure returns (uint256) {
        uint256 x = amountIn * 997;
        return (x * rOut) / (rIn * 1000 + x);
    }

    function swapExactHypeForTokens(uint256 minOut, address to) external payable returns (uint256 out) {
        out = _out(msg.value, rH, rT);
        require(out >= minOut, "min");
        require(token.transfer(to, out), "t");
        sync();
    }

    function swapExactTokensForHype(uint256 amountIn, uint256 minOut, address to) external returns (uint256 out) {
        uint256 b0 = token.balanceOf(address(this));
        require(token.transferFrom(msg.sender, address(this), amountIn), "tf");
        out = _out(token.balanceOf(address(this)) - b0, rT, rH);
        require(out >= minOut, "min");
        (bool ok, ) = to.call{value: out}("");
        require(ok, "hype");
        sync();
    }
}

