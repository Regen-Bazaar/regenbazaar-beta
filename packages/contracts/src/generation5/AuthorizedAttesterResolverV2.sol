// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { SchemaResolver } from "@ethereum-attestation-service/eas-contracts/resolver/SchemaResolver.sol";
import { IEAS } from "@ethereum-attestation-service/eas-contracts/IEAS.sol";
import { Attestation } from "@ethereum-attestation-service/eas-contracts/Common.sol";
import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title  AuthorizedAttesterResolver version 2 (contract generation 5)
/// @notice EAS schema resolver of ImpactClaim v3: only ATTESTER_ROLE writes attestations, and nobody revokes
///         them. A false claim is stopped by the withdrawn mark in TRWIV5, which the admin can undo.
contract AuthorizedAttesterResolverV2 is SchemaResolver, AccessControl {
    bytes32 public constant ATTESTER_ROLE = keccak256("ATTESTER_ROLE");

    error BadParams();

    constructor(IEAS eas, address admin) SchemaResolver(eas) {
        if (admin == address(0)) revert BadParams();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function onAttest(Attestation calldata attestation, uint256) internal view override returns (bool) {
        return hasRole(ATTESTER_ROLE, attestation.attester);
    }

    function onRevoke(Attestation calldata, uint256) internal pure override returns (bool) {
        return false;
    }
}
