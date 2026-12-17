// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {
    AttestationRequest,
    RevocationRequest,
    RevocationRequestData,
    MultiRevocationRequest
} from "@ethereum-attestation-service/eas-contracts/IEAS.sol";
import { IEAS } from "@ethereum-attestation-service/eas-contracts/IEAS.sol";
import { Attestation } from "@ethereum-attestation-service/eas-contracts/Common.sol";
import { ISchemaResolver } from "@ethereum-attestation-service/eas-contracts/resolver/ISchemaResolver.sol";

import { Generation5Base, MockCoin } from "./Generation5Base.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";

/// @notice The terms of an impact come from its attestation. In every refusal here the voucher carries a valid
///         signature of the signer key, so only the attestation stands in the way.
contract AttestedTermsTest is Generation5Base {
    // ---- minimum price ----

    function test_Price_AtTheMinimumSells_OneUnitBelowRefused() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.pricePerEdition = FLOOR - 1;
        _refused(v, 1, RegenPrimarySaleV4.BelowMinPrice.selector);
        v.pricePerEdition = 1;
        _refused(v, EDITIONS, RegenPrimarySaleV4.BelowMinPrice.selector);
        v.pricePerEdition = 0;
        _refused(v, 1, RegenPrimarySaleV4.BelowMinPrice.selector);
        v.pricePerEdition = FLOOR;
        _redeem(buyer, v, 1);
        assertEq(trwi.balanceOf(buyer, uint256(uid)), 1);
        v.pricePerEdition = FLOOR - 1; // later sales too
        _refused(v, 1, RegenPrimarySaleV4.BelowMinPrice.selector);
    }

    function test_Price_MinimumFollowsTheDecimalsOfTheCoin() public {
        MockCoin coin18 = new MockCoin(18);
        vm.prank(admin);
        sale.setCurrencyAllowed(address(coin18), true);
        bytes32 uid = _attest(partner);
        assertEq(sale.minPricePerEdition(uid, address(usd)), 5e6);
        assertEq(sale.minPricePerEdition(uid, address(coin18)), 5e18);

        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.currency = address(coin18);
        v.pricePerEdition = FLOOR; // right for 6 decimals, dust in 18
        _refused(v, 1, RegenPrimarySaleV4.BelowMinPrice.selector);
        v.pricePerEdition = 5e18 - 1;
        _refused(v, 1, RegenPrimarySaleV4.BelowMinPrice.selector);
        v.pricePerEdition = 5e18;
        _redeem(buyer, v, 1);
        assertEq(coin18.balanceOf(partner), 25e16);
    }

    function testFuzz_Price_NeverBelowTheMinimum(uint64 floor, uint96 price, uint8 decSeed) public {
        uint8 dec = uint8(bound(decSeed, 6, 18));
        MockCoin coin = new MockCoin(dec);
        vm.prank(admin);
        sale.setCurrencyAllowed(address(coin), true);
        TRWIV5.Claim memory cl = _claim(address(0));
        cl.minPriceUsd = bound(floor, 1, type(uint64).max);
        bytes32 uid = _attest(cl);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, cl);
        v.currency = address(coin);
        v.pricePerEdition = price;
        if (uint256(price) * 1e6 < cl.minPriceUsd * 10 ** dec) {
            _refused(v, 1, RegenPrimarySaleV4.BelowMinPrice.selector);
        } else {
            _redeem(buyer, v, 1);
            assertEq(coin.balanceOf(creator), price - (uint256(price) * 250) / 10_000);
        }
    }

    function test_ZeroMinimum_CannotBeSold() public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.minPriceUsd = 0;
        bytes32 uid = _attest(cl);
        _refused(_voucher(uid, cl), 1, TRWIV5.ZeroMinPrice.selector);
        vm.expectRevert(TRWIV5.ZeroMinPrice.selector);
        trwi.saleTerms(uid);
    }

    function test_ZeroMinimum_RefusedByTheTokenItself() public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.minPriceUsd = 0;
        bytes32 uid = _attest(cl);
        _mintDirectlyRefused(_params(uid, cl), TRWIV5.ZeroMinPrice.selector);
    }

    // ---- token number ----

    function test_TokenId_MustBeTheUID() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.tokenId = 1;
        _refused(v, 1, TRWIV5.TokenIdNotUID.selector);
        v.tokenId = uint256(uid) + 1;
        _refused(v, 1, TRWIV5.TokenIdNotUID.selector);
        _redeem(buyer, _voucher(uid, partner), 1);
        _refused(v, 1, TRWIV5.TokenIdNotUID.selector); // after the first sale too
    }

    /// A second record that copies a real impact in every field, written before the real impact first sells, and
    /// even sold first, leaves the real impact untouched.
    function test_CopiedRecord_CannotBlockTheRealImpact() public {
        bytes32 realUid = _attestNow(_claim(partner));
        TRWIV5.Claim memory copy = _claim(partner);
        bytes32 copyUid = _attestNow(copy); // the same block and the same content: still another UID
        TRWIV5.Claim memory changed = _claim(address(0));
        changed.creator = stranger;
        changed.maxEditions = 1;
        bytes32 changedUid = _attestNow(changed);
        assertTrue(realUid != copyUid && realUid != changedUid && copyUid != changedUid);
        vm.warp(block.timestamp + 24 hours);

        // neither record can be sold under the real impact's number
        RegenPrimarySaleV4.Voucher memory v = _voucher(changedUid, changed);
        v.tokenId = uint256(realUid);
        _refused(v, 1, TRWIV5.TokenIdNotUID.selector);
        _redeem(buyer, _voucher(changedUid, changed), 1);
        _redeem(buyer, _voucher(copyUid, copy), EDITIONS);

        // withdrawing the copies does not touch the real one, which still sells out on its own terms
        _withdraw(copyUid);
        _withdraw(changedUid);
        v = _voucher(realUid, partner);
        v.recipient = buyer2;
        _redeem(buyer2, v, EDITIONS);
        TRWIV5.Collection memory c = trwi.collection(uint256(realUid));
        assertEq(c.creator, creator);
        assertEq(c.maxEditions, EDITIONS);
        assertEq(c.minted, EDITIONS);
        assertEq(trwi.balanceOf(buyer2, uint256(realUid)), EDITIONS);
        assertFalse(trwi.isWithdrawn(uint256(realUid)));
    }

    // ---- editions, payee, shares, metadata: at the first sale and at later ones ----

    function _eachDeviationRefused(bytes32 uid) internal {
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.maxEditions = 1;
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v.maxEditions = EDITIONS - 1;
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v = _voucher(uid, partner);
        v.beneficiary = stranger;
        _refused(v, 1, RegenPrimarySaleV4.PayeeNotCreator.selector);
        v.creator = stranger;
        _refused(v, 1, RegenPrimarySaleV4.PayeeNotCreator.selector);
        v.beneficiary = creator;
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v = _voucher(uid, partner);
        v.beneficiary = address(0);
        _refused(v, 1, RegenPrimarySaleV4.PayeeNotCreator.selector);
        v = _voucher(uid, partner);
        v.partnerFeeBps = 0;
        _refused(v, 1, RegenPrimarySaleV4.PartnerTermsMismatch.selector);
        v.partnerFeeBps = 1000;
        _refused(v, 1, RegenPrimarySaleV4.PartnerTermsMismatch.selector);
        v = _voucher(uid, partner);
        v.partner = stranger;
        _refused(v, 1, RegenPrimarySaleV4.PartnerTermsMismatch.selector);
        v.partner = address(0);
        v.partnerFeeBps = 0;
        _refused(v, 1, RegenPrimarySaleV4.PartnerTermsMismatch.selector);
        v = _voucher(uid, partner);
        v.royaltyBps = 0;
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v = _voucher(uid, partner);
        v.resaleFeeBps = 0;
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v = _voucher(uid, partner);
        v.resalePartnerBps = 0;
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v = _voucher(uid, partner);
        v.metadataURI = "ipfs://other";
        _refused(v, 1, TRWIV5.Mismatch.selector);
        v = _voucher(uid, partner);
        v.totalIV = IV + 1;
        _refused(v, 1, TRWIV5.Mismatch.selector);
    }

    function test_FirstSale_EveryDeviationRefused() public {
        _eachDeviationRefused(_attest(partner));
    }

    function test_LaterSale_EveryDeviationRefused() public {
        _eachDeviationRefused(_issue(partner, 1));
    }

    function test_FirstSale_CopiesTheAttestedTerms() public {
        bytes32 uid = _issue(partner, 3);
        TRWIV5.Collection memory c = trwi.collection(uint256(uid));
        assertEq(c.creator, creator);
        assertEq(c.totalIV, IV);
        assertEq(c.maxEditions, EDITIONS);
        assertEq(c.minted, 3);
        assertEq(c.easUID, uid);
        assertEq(c.partner, partner);
        assertEq(c.validator, validator);
        assertEq(c.proofLevel, 2);
        assertTrue(c.transferable);
        assertEq(c.royaltyBps, 250);
        assertEq(c.resaleFeeBps, 250);
        assertEq(c.resalePartnerBps, 250);
        assertEq(c.methodologyVersion, METHOD);
        assertEq(trwi.uri(uint256(uid)), URI);
        (address to, uint256 royalty) = trwi.royaltyInfo(uint256(uid), 10_000);
        assertEq(to, creator);
        assertEq(royalty, 250);
        TRWIV5.SaleTerms memory t = trwi.saleTerms(uid);
        assertEq(t.creator, creator);
        assertEq(t.partner, partner);
        assertEq(t.partnerFeeBps, 500);
        assertEq(t.minPriceUsd, FLOOR);
        assertEq(t.maxEditions, EDITIONS);
        assertEq(t.minted, 3);
        assertEq(t.onSaleFrom, block.timestamp);
        assertFalse(t.withdrawn);
    }

    // ---- 24 hours ----

    function test_Delay_RefusedUntilExactly24Hours() public {
        uint256 at = block.timestamp;
        bytes32 uid = _attestNow(_claim(partner));
        assertEq(trwi.saleTerms(uid).onSaleFrom, at + 24 hours);
        _refused(_voucher(uid, partner), 1, TRWIV5.NotOnSaleYet.selector);
        vm.warp(at + 23 hours + 59 minutes);
        _refused(_voucher(uid, partner), 1, TRWIV5.NotOnSaleYet.selector);
        vm.warp(at + 24 hours - 1);
        _refused(_voucher(uid, partner), 1, TRWIV5.NotOnSaleYet.selector);
        vm.warp(at + 24 hours);
        _redeem(buyer, _voucher(uid, partner), 1);
        assertEq(trwi.balanceOf(buyer, uint256(uid)), 1);
    }

    function test_Delay_StoppedDuringIt_NeverSells() public {
        bytes32 uid = _attestNow(_claim(partner));
        _withdraw(uid);
        vm.warp(block.timestamp + 30 days);
        assertTrue(trwi.saleTerms(uid).withdrawn);
        _refused(_voucher(uid, partner), 1, TRWIV5.ImpactIsWithdrawn.selector);
    }

    // ---- no revocation ----

    function test_Revoke_RefusedByEAS() public {
        bytes32 uid = _issue(partner, 1);
        vm.expectRevert(bytes4(keccak256("Irrevocable()")));
        vm.prank(attester);
        eas.revoke(RevocationRequest({ schema: schemaUID, data: RevocationRequestData({ uid: uid, value: 0 }) }));
        // a revocable attestation cannot even be written
        vm.expectRevert(bytes4(keccak256("Irrevocable()")));
        vm.prank(attester);
        eas.attest(_request(schemaUID, _encode(_claim(partner)), 0, true));
    }

    /// The resolver refuses on its own, also under a schema registered as revocable, one by one and in a batch,
    /// for a current and for a removed attester.
    function test_Revoke_RefusedByTheResolver() public {
        bytes32 schema = registry.register(SCHEMA_V3, ISchemaResolver(address(resolver)), true);
        vm.prank(attester);
        bytes32 uid = eas.attest(_request(schema, _encode(_claim(partner)), 0, true));
        RevocationRequestData memory one = RevocationRequestData({ uid: uid, value: 0 });
        vm.expectRevert(bytes4(keccak256("InvalidRevocation()")));
        vm.prank(attester);
        eas.revoke(RevocationRequest({ schema: schema, data: one }));

        MultiRevocationRequest[] memory many = new MultiRevocationRequest[](1);
        many[0].schema = schema;
        many[0].data = new RevocationRequestData[](1);
        many[0].data[0] = one;
        vm.expectRevert(bytes4(keccak256("InvalidRevocation()")));
        vm.prank(attester);
        eas.multiRevoke(many);

        bytes32 role = resolver.ATTESTER_ROLE();
        vm.prank(admin);
        resolver.revokeRole(role, attester);
        vm.expectRevert(bytes4(keccak256("InvalidRevocation()")));
        vm.prank(attester);
        eas.revoke(RevocationRequest({ schema: schema, data: one }));
        assertEq(eas.getAttestation(uid).revocationTime, 0);
    }

    /// Unreachable with this resolver; if an attestation ever did carry a revocation, it would not sell.
    function test_Revoked_WouldNotSell() public {
        bytes32 uid = _attest(partner);
        Attestation memory att = eas.getAttestation(uid);
        att.revocationTime = uint64(block.timestamp);
        vm.mockCall(address(eas), abi.encodeCall(IEAS.getAttestation, (uid)), abi.encode(att));
        _refused(_voucher(uid, partner), 1, TRWIV5.UID_Revoked.selector);
    }

    // ---- who attests, what is accepted ----

    function test_Attest_OnlyTheAttester() public {
        AttestationRequest memory req = _request(schemaUID, _encode(_claim(partner)), 0, false);
        vm.expectRevert(bytes4(keccak256("InvalidAttestation()")));
        vm.prank(signer);
        eas.attest(req);
        bytes32 role = resolver.ATTESTER_ROLE();
        vm.prank(admin);
        resolver.revokeRole(role, attester);
        vm.expectRevert(bytes4(keccak256("InvalidAttestation()")));
        vm.prank(attester);
        eas.attest(req);
    }

    function test_UnknownRecordAndOtherSchema_Refused() public {
        _refused(_voucher(bytes32(uint256(7)), partner), 1, TRWIV5.UID_Unknown.selector);
        _refused(_voucher(bytes32(0), partner), 1, TRWIV5.UID_Unknown.selector);
        // anyone can register the same text without our resolver and write to it
        bytes32 foreign = registry.register(SCHEMA_V3, ISchemaResolver(address(0)), false);
        vm.prank(stranger);
        bytes32 uid = eas.attest(_request(foreign, _encode(_claim(partner)), 0, false));
        vm.warp(block.timestamp + 24 hours);
        _refused(_voucher(uid, partner), 1, TRWIV5.UID_WrongSchema.selector);
    }

    function test_RecordWithAnExpiry_CannotBeWritten() public {
        AttestationRequest memory req =
            _request(schemaUID, _encode(_claim(partner)), uint64(block.timestamp + 365 days), false);
        vm.expectRevert(bytes4(keccak256("InvalidAttestation()")));
        vm.prank(attester);
        eas.attest(req);
    }

    /// Unreachable with this resolver; if an attestation ever did expire, it would not sell and holders keep
    /// their rights.
    function test_Expired_WouldNotSell() public {
        bytes32 uid = _issue(partner, 1);
        Attestation memory att = eas.getAttestation(uid);
        att.expirationTime = uint64(block.timestamp);
        vm.mockCall(address(eas), abi.encodeCall(IEAS.getAttestation, (uid)), abi.encode(att));
        _refused(_voucher(uid, partner), 1, TRWIV5.UID_Expired.selector);
        vm.prank(buyer);
        trwi.retire(uint256(uid), 1, "");
    }

    function test_RecordOutsideTheCaps_Refused() public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.maxEditions = 101;
        _claimRefused(cl, TRWIV5.ExceedsMax.selector);
        cl.maxEditions = 0;
        _claimRefused(cl, TRWIV5.BadParams.selector);
        cl = _claim(partner);
        cl.creator = address(0);
        _claimRefused(cl, TRWIV5.BadParams.selector);
        cl = _claim(partner);
        cl.impactValue = 0;
        _claimRefused(cl, TRWIV5.BadParams.selector);
        cl = _claim(partner);
        cl.proofLevel = 5;
        _claimRefused(cl, TRWIV5.BadParams.selector);
        cl = _claim(partner);
        cl.royaltyBps = 1001;
        _claimRefused(cl, TRWIV5.RoyaltyTooHigh.selector);
        cl = _claim(partner);
        cl.partnerFeeBps = 1001;
        _claimRefused(cl, TRWIV5.SharesTooHigh.selector);
        cl = _claim(partner);
        cl.resaleFeeBps = 1001;
        _claimRefused(cl, TRWIV5.SharesTooHigh.selector);
        cl = _claim(partner);
        cl.resalePartnerBps = 1001;
        _claimRefused(cl, TRWIV5.SharesTooHigh.selector);
        cl = _claim(partner);
        (cl.royaltyBps, cl.resaleFeeBps, cl.resalePartnerBps) = (500, 500, 501);
        _claimRefused(cl, TRWIV5.SharesTooHigh.selector);
        cl = _claim(address(0));
        cl.partnerFeeBps = 1;
        _claimRefused(cl, TRWIV5.BadParams.selector);
        cl = _claim(address(0));
        cl.resalePartnerBps = 1;
        _claimRefused(cl, TRWIV5.BadParams.selector);
    }

    function test_RecordAtTheCaps_Sells() public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.partnerFeeBps = 1000;
        (cl.royaltyBps, cl.resaleFeeBps, cl.resalePartnerBps) = (500, 500, 500);
        bytes32 uid = _attest(cl);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, cl);
        v.feeBps = 500;
        _redeem(buyer, v, EDITIONS);
        assertEq(usd.balanceOf(creator), 850e6);
    }

    function testFuzz_DecodeClaim_RoundTrip(TRWIV5.Claim memory cl) public view {
        assertEq(keccak256(abi.encode(trwi.decodeClaim(_encode(cl)))), keccak256(abi.encode(cl)));
    }

    // ---- helpers ----

    function _claimRefused(TRWIV5.Claim memory cl, bytes4 err) internal {
        uint256 snap = vm.snapshotState();
        bytes32 uid = _attest(cl);
        vm.expectRevert(err);
        trwi.saleTerms(uid);
        _mintDirectlyRefused(_params(uid, cl), err);
        vm.revertToState(snap);
    }

    function _params(bytes32 uid, TRWIV5.Claim memory cl) internal pure returns (TRWIV5.MintParams memory) {
        return TRWIV5.MintParams({
            tokenId: uint256(uid),
            creator: cl.creator,
            totalIV: cl.impactValue,
            maxEditions: cl.maxEditions,
            easUID: uid,
            metadataURI: cl.metadataURI,
            partner: cl.partner,
            royaltyBps: cl.royaltyBps,
            resaleFeeBps: cl.resaleFeeBps,
            resalePartnerBps: cl.resalePartnerBps
        });
    }

    /// @dev As the sale contract itself would call it.
    function _mintDirectlyRefused(TRWIV5.MintParams memory p, bytes4 err) internal {
        vm.expectRevert(err);
        vm.prank(address(sale));
        trwi.mint(p, buyer, 1);
    }
}
