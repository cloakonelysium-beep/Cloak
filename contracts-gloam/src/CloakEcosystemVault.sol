// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ShieldPoolCore} from "gloam/ShieldPoolCore.sol";

interface IErc20Info2 {
    function decimals() external view returns (uint8);
    function totalSupply() external view returns (uint256);
}

interface ILaunchTokens2 {
    function isLaunchToken(address token) external view returns (bool);
}

interface IEcosystemTokens2 {
    function isEcosystemToken(address token) external view returns (bool);
}

interface IDepositLimits2 {
    function depositLimit(address asset) external view returns (uint128 perDeposit, uint128 total);
    function deposited(address asset) external view returns (uint256);
}

/**
 * @title CloakEcosystemVault
 * @notice Cloak's vault for outside tokens Gloam won't list, listing them the way Gloam's vault does: Gloam's
 *         ShieldPoolCore unchanged, owned by Gloam's VaultOwnerGuard, and a token is in once its deposit limits are set.
 *
 *         How a token gets in. After setup, the only way to set a deposit limit is the vault's own public 3-day timelock
 *         (queueChange, wait, executeChange), exactly as in Gloam's vault. When the first limit for a token is applied,
 *         this vault checks the token and records it as an ecosystem token (never cleared), so the router knows its
 *         home. Raising its caps later waits the same 3 days; lowering or zeroing them is instant (lowerDepositLimit).
 *
 *         No liquidity, market-cap or pool rules: whether a token trades is the router's job, and the vetting before
 *         queueing is Cloak's (docs/specs/VAULTS-AND-ROUTER.md section 2). The checks here are the fixed ones:
 *          - real code, 6 to 18 decimals, a supply above 0 and under 2^128;
 *          - not a Cloak launch token (either launch vault), not in the first ecosystem vault;
 *          - not listed in Gloam's vault (Gloam first: one home per token);
 *          - listings not paused (the pauser's stop).
 *
 * @dev A limit set directly during setup is not a listing (the deploy script lists nothing before endSetup). The
 *      checks only read (static calls) and run after the queue entry is deleted, as ChangeTimelock requires.
 */
contract CloakEcosystemVault is ShieldPoolCore {
    /// @notice Cloak's launch vaults and first ecosystem vault (address(0) for none): their tokens never come here.
    address public immutable launchVault;
    address public immutable launchVault2;
    address public immutable ecosystemVault1;
    /// @notice Gloam's vault: a token it lists lives there, not here.
    address public immutable gloamVault;
    /// @notice Can stop new listings. Can't touch funds, caps or the fee.
    address public immutable pauser;

    mapping(address => bool) public isEcosystemToken;
    address[] public ecosystemTokens;
    bool public listingsPaused;

    event TokenListed(address indexed token, uint128 perDeposit, uint128 total);
    event ListingsPaused(bool paused);

    error NotPauser();
    error ListingsStopped();
    error BadToken();
    error HomeElsewhere();

    constructor(
        address poseidon2_,
        address verifier_,
        address launchVault_,
        address launchVault2_,
        address ecosystemVault1_,
        address gloamVault_,
        address pauser_
    ) ShieldPoolCore(poseidon2_, verifier_) {
        if (pauser_ == address(0)) revert ZeroAddress();
        launchVault = launchVault_;
        launchVault2 = launchVault2_;
        ecosystemVault1 = ecosystemVault1_;
        gloamVault = gloamVault_;
        pauser = pauser_;
    }

    function pauseListings(bool paused) external {
        if (msg.sender != pauser) revert NotPauser();
        listingsPaused = paused;
        emit ListingsPaused(paused);
    }

    function ecosystemTokensCount() external view returns (uint256) {
        return ecosystemTokens.length;
    }

    /// @notice Whether `token` could be listed now (what executeChange will check). Reverts with the reason if not.
    function checkListable(address token) public view {
        if (listingsPaused) revert ListingsStopped();
        if (token == address(0) || token.code.length == 0) revert BadToken();
        uint8 dec = IErc20Info2(token).decimals();
        uint256 supply = IErc20Info2(token).totalSupply();
        if (dec < 6 || dec > 18 || supply == 0 || supply >= 2 ** 128) revert BadToken();
        if (launchVault != address(0) && ILaunchTokens2(launchVault).isLaunchToken(token)) revert HomeElsewhere();
        if (launchVault2 != address(0) && ILaunchTokens2(launchVault2).isLaunchToken(token)) revert HomeElsewhere();
        if (ecosystemVault1 != address(0) && IEcosystemTokens2(ecosystemVault1).isEcosystemToken(token)) revert HomeElsewhere();
        if (gloamVault != address(0)) {
            // Gloam may lower a limit to zero while notes of the token are still in its vault (audit M-07): the token
            // still lives there, so a live balance counts as a listing too.
            (, uint128 total) = IDepositLimits2(gloamVault).depositLimit(token);
            if (total != 0 || IDepositLimits2(gloamVault).deposited(token) != 0) revert HomeElsewhere();
        }
    }

    /// @dev Gloam's dispatch, with a listing recorded the first time a token gets a limit through the timelock.
    function _applyChange(bytes4 selector, bytes calldata args) internal override {
        if (selector == ShieldPoolCore.setDepositLimit.selector) {
            (address asset, uint128 per, uint128 total) = abi.decode(args, (address, uint128, uint128));
            if (!isEcosystemToken[asset]) {
                checkListable(asset);
                if (per == 0 || per > total) revert InvalidAmount();
                isEcosystemToken[asset] = true;
                ecosystemTokens.push(asset);
                emit TokenListed(asset, per, total);
            }
        }
        super._applyChange(selector, args);
    }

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
