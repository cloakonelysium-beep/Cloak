// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Plain ERC-20 for tests on anvil: anyone can mint. Stands in for test USDC, CLOAK and launch tokens.
contract TestToken {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint8 decimals_) {
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
    }

    function mint(address to, uint256 amount) external virtual {
        _mint(to, amount);
    }

    function _mint(address to, uint256 amount) internal {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= amount, "allowance");
            allowance[from][msg.sender] = a - amount;
        }
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) internal virtual {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}

/// @notice Test $CLOAK for anvil and testnet. Like mainnet's: 1,000,000,000 at most, and anyone can burn their own.
///         Half is minted to the deployer at birth (the test pool, the treasury); the rest comes from a faucet that
///         gives each address at most 100,000 a day, so nobody can mint enough to swing a vote or a burn total.
contract TestCloak is TestToken {
    uint256 public constant MAX_SUPPLY = 1_000_000_000e18;
    uint256 public constant FAUCET = 100_000e18;
    mapping(address => uint256) public lastDrip;

    constructor() TestToken("Test Cloak", "tCLOAK", 18) {
        _mint(msg.sender, MAX_SUPPLY / 2);
    }

    /// @notice The faucet: up to 100,000 a day, to the caller only. `to` and `amount` are kept for TestToken's shape.
    function mint(address to, uint256 amount) external override {
        require(to == msg.sender, "self only");
        require(amount <= FAUCET, "max 100,000 a day");
        require(block.timestamp >= lastDrip[msg.sender] + 1 days, "once a day");
        require(totalSupply + amount <= MAX_SUPPLY, "faucet empty");
        lastDrip[msg.sender] = block.timestamp;
        _mint(to, amount);
    }

    function burn(uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        emit Transfer(msg.sender, address(0), amount);
    }
}

/// @notice For tests on anvil only: anyone mints any amount, anyone burns their own. Never deployed to a network.
contract TestBurnable is TestToken {
    constructor() TestToken("Burnable", "BURN", 18) {}

    function burn(uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        emit Transfer(msg.sender, address(0), amount);
    }
}
