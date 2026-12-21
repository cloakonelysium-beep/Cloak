// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CloakGovernorTest} from "./CloakGovernor.t.sol";
import {CloakGovernor, GovAccount} from "../src/CloakGovernor.sol";

/// Dec 21: each action's account is an EIP-1167 proxy to one GovAccount the governor makes in its constructor (keeping
/// the governor under Elysium's 24,576-byte limit). It must behave as the full GovAccount did: made at accountFor's
/// address, answering only the governor, holding what it receives.
contract GovAccountProxy is CloakGovernorTest {
    function test_the_governor_fits_elysium_and_its_account_code_is_the_proxy() public view {
        assertLe(address(gov).code.length, 24_576, "under Elysium's code size limit");
        GovAccount impl = GovAccount(gov.accountImpl());
        assertEq(impl.factory(), address(gov), "the shared GovAccount answers only this governor");
        bytes memory proxy = abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", address(impl), hex"5af43d82803e903d91602b57fd5bf3");
        assertEq(gov.ACCOUNT_CODE_HASH(), keccak256(proxy), "accountFor predicts the proxy's address");
    }

    function test_an_actions_account_is_made_where_predicted_and_answers_only_the_governor() public {
        (, CloakGovernor.Key memory k) = _propose(11, keccak256("proxy"));
        address account = gov.accountFor(k);
        assertGt(account.code.length, 0, "the account was made at accountFor's address");
        assertEq(account.code.length, 45, "as an EIP-1167 proxy");
        assertEq(GovAccount(account).factory(), address(gov), "its factory reads as this governor through the proxy");
        vm.expectRevert(bytes("factory"));
        GovAccount(account).run(address(cloak), abi.encodeWithSignature("transfer(address,uint256)", address(this), 1));
        GovAccount impl = GovAccount(gov.accountImpl());
        vm.expectRevert(bytes("factory"));
        impl.run(address(cloak), abi.encodeWithSignature("transfer(address,uint256)", address(this), 1));
    }
}
