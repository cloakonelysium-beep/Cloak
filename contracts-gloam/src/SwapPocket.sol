// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title SwapPocket
 * @notice One private swap's holding address (CloakSwapBase). The vault pays the swap's notes here, one or many, and
 *         only the router that made it can collect, always to itself. It stays open for good: whatever lands, whenever
 *         it lands, can still be collected and owed to the swap's owner, so no note that names this address is lost.
 * @dev Deployed with CREATE2 from the swap's key, so its address is known (and paid) before it exists. No constructor
 *      arguments, so the creation code is one constant. It never holds an approval and never calls anything but the
 *      token it is asked for and its router.
 */
contract SwapPocket {
    address private immutable router = msg.sender;

    /// @notice HYPE notes, before or after this contract is deployed.
    receive() external payable {}

    /// @notice Hands this pocket's whole balance of `token` (address(0) for HYPE) to the router.
    function collect(address token) external {
        require(msg.sender == router, "router");
        bool ok;
        bytes memory ret;
        if (token == address(0)) {
            (ok,) = msg.sender.call{value: address(this).balance}("");
        } else {
            (ok, ret) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
            require(ok && ret.length >= 32, "balance");
            (ok, ret) = token.call(abi.encodeWithSelector(0xa9059cbb, msg.sender, abi.decode(ret, (uint256))));
            ok = ok && (ret.length == 0 || abi.decode(ret, (bool)));
        }
        require(ok, "collect");
    }
}
