// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title CloakDelayed
 * @notice The settings rule for Cloak's new contracts (D-16): a setting that loosens anything is queued in public and
 *         waits SETTING_DELAY (3 days) before anyone can apply it, within SETTING_GRACE after that; a setting that tightens anything is
 *         instant. Hard bounds stay in each contract's code, so no setting can ever go past them.
 *
 *         Modelled on Gloam's ChangeTimelock, with two differences: anyone applies a matured change (the admin
 *         only queues and cancels), and the admin moves in two steps so a Safe or governance can
 *         take it over later.
 *
 * @dev A change is the exact ABI-encoded setter call, whitelisted per contract by _settingArgWords(), applied through
 *      the contract's internal _applySetting() dispatch (no external self-call). Its id is keccak256(settingGen, call).
 *
 *      Every instant tightening and every admin handover moves settingGen on, which drops every loosening queued before
 *      it (final sweep FS-C-2, the same mistake as Phage M-06): otherwise a loosening queued earlier could still be
 *      applied by anyone after the admin tightened, or after a new admin took over, undoing the tightening.
 */
abstract contract CloakDelayed {
    uint256 public constant SETTING_DELAY = 3 days;
    uint256 public constant SETTING_GRACE = 14 days;

    address public admin;
    address public pendingAdmin;

    /// @notice keccak256(call) => eta (0: not queued).
    mapping(bytes32 => uint256) public settingEta;
    /// @notice Bumped by every tightening and admin handover; changes queued under an older value can't apply.
    uint256 public settingGen;

    event SettingQueued(bytes32 indexed id, bytes call, uint256 eta);
    event SettingApplied(bytes32 indexed id);
    event SettingCancelled(bytes32 indexed id);
    event AdminOffered(address indexed to);
    event AdminTaken(address indexed admin);
    event SettingsCleared(uint256 gen);

    error NotAdmin();
    error UnknownSetting();
    error BadSettingLength();
    error SettingAlreadyQueued();
    error SettingNotQueued();
    error SettingNotReady();
    error SettingExpired();
    error ZeroAdmin();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    constructor(address admin_) {
        if (admin_ == address(0)) revert ZeroAdmin();
        admin = admin_;
        emit AdminTaken(admin_);
    }

    /// @notice Announce a setter call. It can be applied by anyone between eta and eta + SETTING_GRACE. The admin.
    function queueSetting(bytes calldata call) external onlyAdmin returns (bytes32 id, uint256 eta) {
        if (call.length < 4) revert UnknownSetting();
        uint256 words = _settingArgWords(bytes4(call[:4]));
        if (words == 0) revert UnknownSetting();
        if (call.length != 4 + 32 * words) revert BadSettingLength();
        _checkSetting(bytes4(call[:4]), call[4:]);
        id = settingId(call);
        uint256 cur = settingEta[id];
        if (cur != 0 && block.timestamp <= cur + SETTING_GRACE) revert SettingAlreadyQueued();
        eta = block.timestamp + SETTING_DELAY;
        settingEta[id] = eta;
        emit SettingQueued(id, call, eta);
    }

    /// @notice Apply a matured change. Anyone. Runs at most once.
    function applySetting(bytes calldata call) external {
        bytes32 id = settingId(call);
        uint256 eta = settingEta[id];
        if (eta == 0) revert SettingNotQueued();
        if (block.timestamp < eta) revert SettingNotReady();
        if (block.timestamp > eta + SETTING_GRACE) revert SettingExpired();
        delete settingEta[id];
        _applySetting(bytes4(call[:4]), call[4:]);
        emit SettingApplied(id);
    }

    /// @notice Drop a queued change. The admin.
    function cancelSetting(bytes calldata call) external onlyAdmin {
        bytes32 id = settingId(call);
        if (settingEta[id] == 0) revert SettingNotQueued();
        delete settingEta[id];
        emit SettingCancelled(id);
    }

    /// @notice The id a change has now (settingEta key).
    function settingId(bytes calldata call) public view returns (bytes32) {
        return keccak256(abi.encode(settingGen, call));
    }

    /// @dev Call from every instant tightening: drops every loosening queued before it.
    function _clearQueuedSettings() internal {
        uint256 g = settingGen + 1;
        settingGen = g;
        emit SettingsCleared(g);
    }

    function transferAdmin(address to) external onlyAdmin {
        pendingAdmin = to;
        emit AdminOffered(to);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin || msg.sender == address(0)) revert NotAdmin();
        admin = msg.sender;
        pendingAdmin = address(0);
        _clearQueuedSettings();
        emit AdminTaken(msg.sender);
    }

    /// @dev Static-arg word count of a queueable setter, 0 if not allowed.
    function _settingArgWords(bytes4 selector) internal pure virtual returns (uint256);

    /// @dev Bounds check at queue time, so a change that could never apply is refused up front. Reverts if out of bounds.
    function _checkSetting(bytes4 selector, bytes calldata args) internal view virtual;

    /// @dev Apply a matured change (bounds are checked again here).
    function _applySetting(bytes4 selector, bytes calldata args) internal virtual;
}
