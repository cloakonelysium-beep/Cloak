// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMarketSeeder, IFeeLocker} from "./CloakAuction.sol";
import {CloakAuctionPremium as CloakAuction} from "./CloakAuctionPremium.sol";
import {CloakPremiumConfig} from "./CloakPremiumConfig.sol";
import {CodeStore} from "./CodeStore.sol";
import {CloakToken} from "./CloakToken.sol";
import {CloakVesting, CloakVestingDeployer} from "./CloakVesting.sol";
import {CloakConfig} from "./CloakConfig.sol";
import {IERC20Min} from "./CloakPair.sol";

/// A seeder that can't hand LP back after a timed lock (Uniswap v4 liquidity is a position, not a token) says so.
interface ISeederLocks {
    function timedLocks() external view returns (bool);
}

/// @notice One call to launch a token through a sealed-bid auction. Launchpads integrate by calling `createLaunch`
/// from their own contracts (pass `params.creator` = the project) or through the Cloak SDK.
/// @dev A creator allocation is capped at 20% of the supply and always vests linearly (at least 30 days) from the end of
///      the auction, so a launch can't be dumped on its own buyers.
/// @title CloakPremiumFactory
/// @notice CloakFactory for premium launches (CloakAuctionPremium, with $CLOAK holders' premium from CloakPremiumConfig).
///         Everything else is CloakFactory's: diff the two files to review it.
contract CloakPremiumFactory {
    uint256 public constant MAX_CREATOR_BPS = 2_000;
    uint64 public constant MIN_VEST_SECS = 30 days;

    CloakConfig public immutable config;
    CloakVestingDeployer public immutable vestingDeployer;
    /// @notice Opens each settled launch's market: a Uniswap V2 pool where the chain has one (CloakSeeder).
    IMarketSeeder public immutable seeder;
    /// @notice Holds "locked forever" LP and pays its trading fees to the creator (CloakFeeLocker; 0 = none).
    IFeeLocker public immutable feeLocker;
    /// @notice Opens a launch's market when the main seeder can't (audit H-04): a Uniswap v4 pool behind Cloak's hook,
    ///         which nobody can set up in advance. 0 = none.
    IMarketSeeder public immutable backupSeeder;
    /// @notice Holders' premium settings, copied by each launch at birth.
    CloakPremiumConfig public immutable premium;
    /// @notice Where CloakAuctionPremium's creation code is kept (CodeStore): too large to carry in this contract's code.
    address[] internal _code;

    struct Launch {
        address auction;
        address token;
        address creator;
        address launchpad;
        uint256 creatorAlloc;
        address vesting;
    }

    Launch[] public launches;
    /// @notice The auctions this factory made (the v4 seeder only lists these).
    mapping(address => bool) public isAuction;
    /// @notice Whether launches may lock their LP until a date and then hand it to the creator. A seeder that can't
    ///         (CloakV4Hook) allows only "burned" and "locked forever, fees to the creator".
    bool public immutable timedLocks;

    event LaunchCreated(
        uint256 indexed index,
        address indexed auction,
        address indexed token,
        address creator,
        address launchpad,
        string name,
        string symbol,
        uint256 creatorAlloc,
        string metadataURI,
        address vesting,
        uint64 vestEnd
    );

    constructor(
        CloakConfig config_,
        CloakVestingDeployer vestingDeployer_,
        IMarketSeeder seeder_,
        IFeeLocker feeLocker_,
        CloakPremiumConfig premium_,
        IMarketSeeder backupSeeder_
    ) {
        require(address(premium_) != address(0), "premium");
        premium = premium_;
        _code = CodeStore.store(type(CloakAuction).creationCode);
        require(address(seeder_) != address(0), "seeder");
        config = config_;
        vestingDeployer = vestingDeployer_;
        seeder = seeder_;
        feeLocker = feeLocker_;
        bool timed = true;
        try ISeederLocks(address(seeder_)).timedLocks() returns (bool t) {
            timed = t;
        } catch {}
        timedLocks = timed;
        // Final sweep FS-C-1: a seeder that refuses timed locks (the v4 hook, Ramses) has no LP token, so locking its
        // "LP" with the fee locker would revert in settle, for good, freezing every deposit. No locker with those.
        require(timed || address(feeLocker_) == address(0), "fee locker");
        // audit H-04: a backup seeder (a Uniswap v4 pool behind Cloak's hook) for when the main one can't open a launch's
        // market. It must be another seeder that, like a Ramses or v4 main seeder, keeps no LP token.
        if (address(backupSeeder_) != address(0)) {
            bool backupTimed = true;
            try ISeederLocks(address(backupSeeder_)).timedLocks() returns (bool t) {
                backupTimed = t;
            } catch {}
            require(address(backupSeeder_) != address(seeder_) && !timed && !backupTimed, "backup");
        }
        backupSeeder = backupSeeder_;
    }

    function createLaunch(
        string calldata name,
        string calldata symbol,
        uint256 creatorAlloc,
        uint64 vestSecs,
        CloakAuction.Params memory params,
        string calldata metadataURI
    ) external returns (address auction, address token) {
        if (params.creator == address(0)) params.creator = msg.sender;
        require(timedLocks || params.lpLockUntil == 0 || params.lpLockUntil == type(uint64).max, "lock");
        uint256 sale = params.saleSupply + params.lpReserve;
        // the cap counts only what a sold-out sale leaves in circulation: the pool can never use more than lpBps of the
        // sale, and settle burns the rest of the reserve, so a bigger reserve can't raise the creator's share
        uint256 inUse = params.saleSupply + (params.saleSupply * params.lpBps) / 10_000;
        require(creatorAlloc * 10_000 <= (inUse + creatorAlloc) * MAX_CREATOR_BPS, "creator share");
        CloakAuction a = _newAuction(params);
        isAuction[address(a)] = true;

        (CloakToken t, CloakVesting v, uint64 vestEnd) = _token(a, name, symbol, sale, creatorAlloc, vestSecs, params);
        a.init(address(t));

        auction = address(a);
        token = address(t);
        launches.push(Launch(auction, token, params.creator, msg.sender, creatorAlloc, address(v)));
        emit LaunchCreated(
            launches.length - 1,
            auction,
            token,
            params.creator,
            msg.sender,
            name,
            symbol,
            creatorAlloc,
            metadataURI,
            address(v),
            vestEnd
        );
    }

    /// @dev The launch's token (the sale to the auction, the creator's share into vesting). CloakFactory's code, moved
    ///      into its own function to keep createLaunch's stack shallow.
    function _token(
        CloakAuction a,
        string calldata name,
        string calldata symbol,
        uint256 sale,
        uint256 creatorAlloc,
        uint64 vestSecs,
        CloakAuction.Params memory params
    ) internal returns (CloakToken t, CloakVesting v, uint64 vestEnd) {
        address[] memory to = new address[](2);
        uint256[] memory amounts = new uint256[](2);
        to[0] = address(a);
        amounts[0] = sale;
        if (creatorAlloc > 0) {
            require(vestSecs >= MIN_VEST_SECS, "vesting");
            vestEnd = params.revealEnd + vestSecs;
            to[1] = address(this); // minted here, then locked in the vesting contract below
            amounts[1] = creatorAlloc;
        }
        t = vestingDeployer.deployToken(name, symbol, to, amounts);
        if (creatorAlloc > 0) {
            v = vestingDeployer.deploy(IERC20Min(address(t)), params.creator, params.revealEnd, vestEnd, creatorAlloc);
            require(t.transfer(address(v), creatorAlloc), "vest");
        }
    }

    /// @dev `new CloakAuctionPremium(params, config, seeder, feeLocker, premium)`, from the stored creation code.
    function _newAuction(CloakAuction.Params memory params) internal returns (CloakAuction) {
        return CloakAuction(payable(CodeStore.create(_code, abi.encode(params, config, seeder, feeLocker, premium))));
    }

    /// @notice The data contracts holding CloakAuctionPremium's creation code.
    function codeChunks() external view returns (address[] memory) {
        return _code;
    }

    function launchesCount() external view returns (uint256) {
        return launches.length;
    }
}
