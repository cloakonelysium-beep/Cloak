// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ShieldPoolCore} from "gloam/ShieldPoolCore.sol";
import {CloakDelayed} from "./CloakDelayed.sol";

interface ILaunchFactoryV2 {
    function launches(uint256 i)
        external
        view
        returns (address auction, address token, address creator, address launchpad, uint256 creatorAlloc, address vesting);
}

interface ILaunchAuctionV2 {
    function settled() external view returns (bool);
}

/**
 * @title CloakLaunchVault
 * @notice CloakLaunchVault, admitting launches from a list of factories instead of one fixed forever, so premium
 *         launches (CloakPremiumFactory) go private the moment they settle. Gloam's ShieldPoolCore unchanged, run with
 *         Gloam's circuits and final keys, owned by Gloam's VaultOwnerGuard as the first launch vault is.
 *
 *         Settings (D-16), held by `admin` (Cloak's owner wallet, later a Safe or governance), not by the vault owner:
 *          - adding a factory, or raising the caps new launches get, waits 3 days in public (CloakDelayed);
 *          - removing a factory (no new admissions from it) or lowering the caps is instant;
 *          - the caps can never pass their hard bounds, fixed at deploy.
 *         Tokens already admitted keep their caps; the vault owner lowers those at once, and raises them through the
 *         vault's own 3-day timelock, as in Gloam's vault.
 *
 *         Admission is permissionless and one-shot, as in the first vault: anyone may call admitLaunch for a settled
 *         launch of a listed factory. A second call does nothing, so a cap the owner lowered can't be raised back.
 *
 * @dev The admin can't move funds, can't touch an admitted token's caps, and can't unlist a token (isLaunchToken is
 *      never cleared, so the router always knows a token's vault).
 */
contract CloakLaunchVault is ShieldPoolCore, CloakDelayed {
    /// @notice Highest caps a launch can ever be given here (fixed at deploy).
    uint128 public immutable maxPerDeposit;
    uint128 public immutable maxTotal;
    /// @notice Can stop admissions (one token, one factory, or all). Can't touch funds, caps or the fee.
    address public immutable launchPauser;

    /// @notice The caps the next admitted launch token gets.
    uint128 public launchPerDeposit;
    uint128 public launchTotal;

    /// @notice Factories whose settled launches are admitted.
    mapping(address => bool) public isFactory;
    address[] public factories;

    mapping(address => bool) public isLaunchToken;
    /// @notice The factory an admitted token came from.
    mapping(address => address) public factoryOf;
    address[] public launchTokens;

    bool public admissionsPaused;
    mapping(address => bool) public launchBlocked;

    event FactoryAdded(address indexed factory);
    event FactoryRemoved(address indexed factory);
    event LaunchCapsSet(uint128 perDeposit, uint128 total);
    event LaunchAdmitted(address indexed factory, uint256 indexed launchIndex, address indexed token);
    event AdmissionsPaused(bool paused);
    event LaunchBlocked(address indexed token, bool blocked);

    error NotSettled();
    error AlreadyLimited();
    error BadLaunchCaps();
    error NotPauser();
    error AdmissionStopped();
    error NotFactory();
    error BadFactory();

    /**
     * @param factories_ the factories admitted from the start (CloakFactory, CloakPremiumFactory); more wait 3 days
     */
    constructor(
        address poseidon2_,
        address verifier_,
        address admin_,
        address launchPauser_,
        address[] memory factories_,
        uint128 perDeposit_,
        uint128 total_,
        uint128 maxPerDeposit_,
        uint128 maxTotal_
    ) ShieldPoolCore(poseidon2_, verifier_) CloakDelayed(admin_) {
        if (maxPerDeposit_ == 0 || maxPerDeposit_ > maxTotal_) revert BadLaunchCaps();
        maxPerDeposit = maxPerDeposit_;
        maxTotal = maxTotal_;
        launchPauser = launchPauser_;
        _setCaps(perDeposit_, total_);
        for (uint256 i = 0; i < factories_.length; i++) {
            _addFactory(factories_[i]);
        }
    }

    // ── admission ──────────────────────────────────────────────────────

    /// @notice Open deposits for a settled launch's token. Anyone. Does nothing for a token already admitted.
    function admitLaunch(address factory, uint256 launchIndex) external returns (address token) {
        if (!isFactory[factory]) revert NotFactory();
        address auction;
        (auction, token,,,,) = ILaunchFactoryV2(factory).launches(launchIndex);
        if (!ILaunchAuctionV2(auction).settled()) revert NotSettled();
        if (isLaunchToken[token]) return token;
        if (admissionsPaused || launchBlocked[token]) revert AdmissionStopped();
        DepositLimit memory cur = depositLimit[token];
        if (cur.perDeposit != 0 || cur.total != 0) revert AlreadyLimited();
        isLaunchToken[token] = true;
        factoryOf[token] = factory;
        launchTokens.push(token);
        _setDepositLimit(token, launchPerDeposit, launchTotal);
        emit LaunchAdmitted(factory, launchIndex, token);
    }

    function pauseAdmissions(bool paused) external {
        if (msg.sender != launchPauser) revert NotPauser();
        admissionsPaused = paused;
        emit AdmissionsPaused(paused);
    }

    function blockLaunch(address token, bool blocked) external {
        if (msg.sender != launchPauser) revert NotPauser();
        launchBlocked[token] = blocked;
        emit LaunchBlocked(token, blocked);
    }

    // ── settings (D-16) ────────────────────────────────────────────────

    /// @notice Queued through queueSetting (3 days). Here only so its selector exists; calling it directly reverts.
    function addFactory(address) external pure {
        revert UnknownSetting();
    }

    /// @notice Queued through queueSetting (3 days). Here only so its selector exists; calling it directly reverts.
    function setLaunchCaps(uint128, uint128) external pure {
        revert UnknownSetting();
    }

    /// @notice Stop new admissions from a factory at once. The admin or the pauser.
    function removeFactory(address factory) external {
        if (msg.sender != admin && msg.sender != launchPauser) revert NotPauser();
        if (!isFactory[factory]) revert NotFactory();
        isFactory[factory] = false;
        _clearQueuedSettings();
        emit FactoryRemoved(factory);
    }

    /// @notice Lower the caps new launches get, at once. The admin.
    function lowerLaunchCaps(uint128 perDeposit_, uint128 total_) external onlyAdmin {
        if (perDeposit_ > launchPerDeposit || total_ > launchTotal) revert BadLaunchCaps();
        _clearQueuedSettings();
        _setCaps(perDeposit_, total_);
    }

    function factoriesCount() external view returns (uint256) {
        return factories.length;
    }

    function launchTokensCount() external view returns (uint256) {
        return launchTokens.length;
    }

    /// @dev CloakDelayed's whitelist: the admin's settings, kept apart from the vault owner's timelock.
    function _settingArgWords(bytes4 s) internal pure override returns (uint256) {
        if (s == this.addFactory.selector) return 1;
        if (s == this.setLaunchCaps.selector) return 2;
        return 0;
    }

    function _checkSetting(bytes4 s, bytes calldata args) internal view override {
        if (s == this.addFactory.selector) {
            address f = abi.decode(args, (address));
            if (f.code.length == 0 || isFactory[f]) revert BadFactory();
        } else {
            (uint128 p, uint128 t) = abi.decode(args, (uint128, uint128));
            _checkCaps(p, t);
        }
    }

    function _applySetting(bytes4 s, bytes calldata args) internal override {
        if (s == this.addFactory.selector) {
            _addFactory(abi.decode(args, (address)));
        } else if (s == this.setLaunchCaps.selector) {
            (uint128 p, uint128 t) = abi.decode(args, (uint128, uint128));
            _setCaps(p, t);
        } else {
            revert UnknownSetting();
        }
    }

    function _addFactory(address f) private {
        if (f.code.length == 0) revert BadFactory();
        if (isFactory[f]) return;
        isFactory[f] = true;
        factories.push(f);
        emit FactoryAdded(f);
    }

    function _checkCaps(uint128 p, uint128 t) private view {
        if (p == 0 || p > t || p > maxPerDeposit || t > maxTotal) revert BadLaunchCaps();
    }

    function _setCaps(uint128 p, uint128 t) private {
        if (p > t || p > maxPerDeposit || t > maxTotal) revert BadLaunchCaps();
        launchPerDeposit = p;
        launchTotal = t;
        emit LaunchCapsSet(p, t);
    }

    // ── vault ──────────────────────────────────────────────────────────

    function shield(address, uint256, bytes32) external payable override {
        revert ShieldProofRequired();
    }

    function _checkReadyToEndSetup() internal view override {
        if (address(verifier) == address(0) || address(shieldVerifier) == address(0)) revert VerifierNotSet();
        if (!depositLimitsOn) revert DepositLimitsOff();
    }

    function sealedSwapVerifier() external pure returns (address) {
        return address(0);
    }
}
