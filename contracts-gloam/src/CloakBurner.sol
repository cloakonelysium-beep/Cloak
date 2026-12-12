// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Burn {
    function balanceOf(address) external view returns (uint256);
    function totalSupply() external view returns (uint256);
}

/**
 * @title CloakBurner
 * @notice Where $CLOAK goes to be burned. It has no owner and no way out except burning.
 *
 * Any source just sends $CLOAK here: the buyback, the governor's burned deposits, anything added later. Adding a source
 * never needs a new contract. Anyone may call `burn()` (they pay the gas), and it burns everything this contract holds:
 * first with the token's own `burn(uint256)`, which lowers the total supply, and whatever that doesn't remove goes to
 * the dead address. Each burn is an event naming who called it and how much went each way, and the totals are kept on
 * chain for the token page.
 *
 * What it trusts: only the token it was made for. Nothing here can send $CLOAK, or any other token, anywhere else.
 */
contract CloakBurner {
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// @notice The token this contract burns.
    address public immutable token;

    /// @notice Burned with the token's own `burn()`: the total supply went down by this much.
    uint256 public burnedFromSupply;
    /// @notice Sent to the dead address because the token's `burn()` didn't take it.
    uint256 public sentToDead;
    /// @notice Times `burn()` has run.
    uint256 public rounds;

    uint256 private _entered;

    /// @param caller who called `burn()`
    /// @param fromSupply burned with the token's `burn()` (the supply fell by this much)
    /// @param toDead sent to the dead address
    event Burned(address indexed caller, uint256 fromSupply, uint256 toDead);

    error ZeroToken();
    error Nothing();
    error Reentrancy();
    error TransferFailed();

    constructor(address token_) {
        if (token_.code.length == 0) revert ZeroToken();
        token = token_;
    }

    /// @notice Everything ever burned through this contract, both ways.
    function totalBurned() external view returns (uint256) {
        return burnedFromSupply + sentToDead;
    }

    /// @notice What `burn()` would burn now.
    function pending() external view returns (uint256) {
        return IERC20Burn(token).balanceOf(address(this));
    }

    /// @notice Burn everything this contract holds. Anyone may call it.
    /// @return fromSupply burned with the token's `burn()`
    /// @return toDead sent to the dead address
    function burn() external returns (uint256 fromSupply, uint256 toDead) {
        if (_entered == 1) revert Reentrancy();
        _entered = 1;

        IERC20Burn t = IERC20Burn(token);
        uint256 bal = t.balanceOf(address(this));
        if (bal == 0) revert Nothing();

        // 1. The token's own burn. Counted only for what the supply and our balance both show went away, so a token
        //    without `burn`, or one whose `burn` does something else, never inflates the record.
        uint256 supply0 = t.totalSupply();
        (bool ok,) = token.call(abi.encodeWithSignature("burn(uint256)", bal));
        if (ok) {
            uint256 bal1 = t.balanceOf(address(this));
            uint256 supply1 = t.totalSupply();
            uint256 gone = bal1 < bal ? bal - bal1 : 0;
            uint256 fell = supply1 < supply0 ? supply0 - supply1 : 0;
            fromSupply = fell < gone ? fell : gone;
            bal = bal1;
        }

        // 2. Whatever is left goes to the dead address.
        if (bal > 0) {
            uint256 dead0 = t.balanceOf(DEAD);
            (bool sent, bytes memory ret) = token.call(abi.encodeWithSignature("transfer(address,uint256)", DEAD, bal));
            if (!sent || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
            uint256 dead1 = t.balanceOf(DEAD);
            toDead = dead1 > dead0 ? dead1 - dead0 : 0;
        }

        burnedFromSupply += fromSupply;
        sentToDead += toDead;
        rounds += 1;
        emit Burned(msg.sender, fromSupply, toDead);
        _entered = 0;
    }
}
