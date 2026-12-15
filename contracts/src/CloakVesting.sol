// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CloakToken} from "./CloakToken.sol";
import {IERC20Min} from "./CloakPair.sol";

/// @notice Holds a creator's allocation and releases it linearly from `start` to `end`. No owner; anyone can call
///         `release()`, which always pays the beneficiary.
contract CloakVesting {
    IERC20Min public immutable token;
    address public immutable beneficiary;
    uint64 public immutable start;
    uint64 public immutable end;
    uint256 public immutable total;
    uint256 public released;

    event Released(uint256 amount);

    constructor(IERC20Min token_, address beneficiary_, uint64 start_, uint64 end_, uint256 total_) {
        require(end_ > start_, "schedule");
        token = token_;
        beneficiary = beneficiary_;
        start = start_;
        end = end_;
        total = total_;
    }

    function vestedAt(uint256 t) public view returns (uint256) {
        if (t <= start) return 0;
        if (t >= end) return total;
        return (total * (t - start)) / (end - start);
    }

    function releasable() public view returns (uint256) {
        return vestedAt(block.timestamp) - released;
    }

    function release() external returns (uint256 amount) {
        amount = releasable();
        require(amount > 0, "nothing");
        released += amount;
        require(token.transfer(beneficiary, amount), "t");
        emit Released(amount);
    }
}

/// @notice Makes the door's one token (GloakMaker): mints `amounts` to `to`, exactly as CloakToken would.
interface IDoorMaker {
    function make(string calldata name, string calldata symbol, address[] calldata to, uint256[] calldata amounts)
        external
        returns (address token);
    /// @notice The token deployer the maker answers to (it refuses any other caller).
    function door() external view returns (address);
}

/// The launch factory, as far as the door checks it: which token deployer it uses.
interface IDoorFactory {
    function vestingDeployer() external view returns (address);
}

/// @notice Deploys launch tokens and vesting contracts for CloakFactory (kept separate so the factory stays under the
/// contract size limit). A token has no owner and mints its whole supply in its constructor, so which contract deploys
/// it changes nothing; only launches registered in CloakFactory count as Cloak launches.
///
/// The one-time door (the GLOAK experiment, docs/GLOAK-EXPERIMENT.md). `doorAdmin` may, once ever, run one launch whose
/// token comes from a maker it names instead of CloakToken. `useDoor` arms the door, creates that launch in the same
/// call, and checks the door was consumed by it, so no other launch can ever get the maker's token. After that call the
/// door is closed for good (`doorUsed`), and every launch gets a plain CloakToken as before. `doorToken` records the
/// one token it made; the v4 hook reads it to know which pool is private-only.
contract CloakVestingDeployer {
    /// @notice Who may use the door, once (Cloak's owner wallet), or address(0) for a deployer with no door.
    address public immutable doorAdmin;
    /// @notice True once the door has been used. It never reopens.
    bool public doorUsed;
    /// @notice The one token the door made, or address(0).
    address public doorToken;
    /// @dev Set only for the length of useDoor.
    address private _armedMaker;
    address private _armedFactory;

    /// @notice Who deployed this, and may bind it to its factory once.
    address public immutable binder;
    /// @notice The one launch factory that may deploy tokens and vesting here (audit H-04: anyone could make
    ///         tokens from Cloak's own deployer before).
    address public factory;

    event DoorUsed(address indexed factory, address indexed maker, address indexed token);
    event FactorySet(address indexed factory);

    constructor(address doorAdmin_) {
        doorAdmin = doorAdmin_;
        binder = msg.sender;
    }

    /// @notice Bind this deployer to its launch factory, once (the deploy script does it right after the factory).
    function setFactory(address factory_) external {
        require(msg.sender == binder, "binder");
        require(factory == address(0) && factory_ != address(0), "factory set");
        factory = factory_;
        emit FactorySet(factory_);
    }

    function deployToken(
        string calldata name,
        string calldata symbol,
        address[] calldata to,
        uint256[] calldata amounts
    ) external returns (CloakToken) {
        require(msg.sender == factory, "factory");
        address maker = _armedMaker;
        if (maker != address(0)) {
            require(msg.sender == _armedFactory, "door");
            _armedMaker = address(0);
            address t = IDoorMaker(maker).make(name, symbol, to, amounts);
            require(t.code.length != 0, "door token");
            doorToken = t;
            emit DoorUsed(msg.sender, maker, t);
            return CloakToken(t);
        }
        return new CloakToken(name, symbol, to, amounts);
    }

    /**
     * @notice The one-time door: create one launch on `onFactory` (this deployer's bound factory, whose deployer must be this contract) with
     *         `createLaunchCall` (abi-encoded CloakFactory.createLaunch), its token made by `maker`. Only the door
     *         admin, only once ever. Reverts whole unless that launch took the door's token.
     */
    function useDoor(address maker, address onFactory, bytes calldata createLaunchCall) external returns (bytes memory ret) {
        require(doorAdmin != address(0) && msg.sender == doorAdmin, "door admin");
        require(!doorUsed, "door used");
        require(maker != address(0) && onFactory != address(0), "zero");
        // a factory and a maker built for this deployer: a wrong address (a typo, an old deploy, a fake factory that
        // doesn't use this deployer) fails here instead of spending the one-time door on it
        require(onFactory.code.length != 0 && IDoorFactory(onFactory).vestingDeployer() == address(this), "door factory");
        require(onFactory == factory, "door factory");
        require(maker.code.length != 0 && IDoorMaker(maker).door() == address(this), "door maker");
        doorUsed = true;
        _armedMaker = maker;
        _armedFactory = onFactory;
        bool ok;
        (ok, ret) = onFactory.call(createLaunchCall);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        require(_armedMaker == address(0) && doorToken != address(0), "door not taken");
        _armedFactory = address(0);
    }

    function deploy(IERC20Min token, address beneficiary, uint64 start, uint64 end, uint256 total)
        external
        returns (CloakVesting)
    {
        require(msg.sender == factory, "factory");
        return new CloakVesting(token, beneficiary, start, end, total);
    }
}
