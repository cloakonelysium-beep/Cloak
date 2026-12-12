// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title CodeStore
 * @notice Keeps a contract's creation code in data contracts (SSTORE2), so a factory can create it without carrying it in
 *         its own runtime code: a premium sale's creation code is larger than a contract's code may be (24,576 bytes).
 *
 *         `store` runs in a factory's constructor (creation code may be twice that size), splitting the code into chunks
 *         of at most 24,000 bytes, each the runtime code of a new contract that begins with STOP, so calling one does
 *         nothing. Nobody can change a chunk afterwards: it's code. `create` rebuilds the creation code from the chunks,
 *         appends the constructor's arguments and deploys it, exactly as `new` would (the factory is msg.sender).
 */
library CodeStore {
    uint256 internal constant CHUNK = 24_000;

    error StoreFailed();
    error CreateFailed();

    function store(bytes memory code) internal returns (address[] memory chunks) {
        uint256 n = (code.length + CHUNK - 1) / CHUNK;
        chunks = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            uint256 from = i * CHUNK;
            uint256 len = code.length - from < CHUNK ? code.length - from : CHUNK;
            bytes memory part = new bytes(len);
            for (uint256 k = 0; k < len; k++) part[k] = code[from + k];
            // creation code: copy everything after these 14 bytes into memory and return it as the runtime code
            bytes memory runtime = abi.encodePacked(hex"00", part);
            bytes memory init = abi.encodePacked(hex"63", uint32(runtime.length), hex"80600e6000396000f3", runtime);
            address p;
            assembly {
                p := create(0, add(init, 0x20), mload(init))
            }
            if (p == address(0)) revert StoreFailed();
            chunks[i] = p;
        }
    }

    function load(address[] memory chunks) internal view returns (bytes memory code) {
        uint256 total;
        for (uint256 i = 0; i < chunks.length; i++) total += chunks[i].code.length - 1;
        code = new bytes(total);
        uint256 at;
        for (uint256 i = 0; i < chunks.length; i++) {
            address p = chunks[i];
            uint256 len = p.code.length - 1;
            assembly {
                extcodecopy(p, add(add(code, 0x20), at), 1, len)
            }
            at += len;
        }
    }

    /// @notice Deploy the stored creation code with `args` (abi-encoded constructor arguments).
    function create(address[] memory chunks, bytes memory args) internal returns (address a) {
        bytes memory init = abi.encodePacked(load(chunks), args);
        assembly {
            a := create(0, add(init, 0x20), mload(init))
        }
        if (a == address(0)) revert CreateFailed();
    }
}
