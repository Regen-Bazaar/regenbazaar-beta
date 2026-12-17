// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";

import { Generation5Base, MockCoin } from "./Generation5Base.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";

contract SaleMechanicsTest is Generation5Base {
    // ---- split ----

    function test_Split_WithPartner_ExactUnitsAndRecord() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        bytes memory sig = _signWith(v, signerPk);
        _fund(buyer, v, 2);
        vm.expectEmit(address(sale));
        emit RegenPrimarySaleV4.Sold(
            uint256(uid),
            buyer,
            buyer,
            2,
            address(usd),
            RegenPrimarySaleV4.Payout({
                total: 20e6,
                creatorPaid: 18_500_000,
                platformPaid: 500_000,
                partnerPaid: 1_000_000,
                beneficiary: creator,
                partner: partner
            })
        );
        vm.prank(buyer);
        sale.redeem(v, 2, sig);
        assertEq(usd.balanceOf(creator), 18_500_000);
        assertEq(usd.balanceOf(feeRecipient), 500_000);
        assertEq(usd.balanceOf(partner), 1_000_000);
        assertEq(usd.balanceOf(address(sale)), 0);
    }

    function test_Split_NoPartner() public {
        _issue(address(0), 1);
        assertEq(usd.balanceOf(creator), 9_750_000);
        assertEq(usd.balanceOf(feeRecipient), 250_000);
    }

    function testFuzz_Split_SumsToPayment(uint96 price, uint8 amount, uint16 fee, uint16 pfee) public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.minPriceUsd = 1;
        cl.partnerFeeBps = uint96(bound(pfee, 0, 1000));
        bytes32 uid = _attest(cl);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, cl);
        v.feeBps = uint96(bound(fee, 0, 1500 - cl.partnerFeeBps > 1000 ? 1000 : 1500 - cl.partnerFeeBps));
        v.pricePerEdition = bound(price, 1, type(uint96).max);
        uint256 n = bound(amount, 1, EDITIONS);
        _redeem(buyer, v, n);
        uint256 total = n * v.pricePerEdition;
        assertEq(usd.balanceOf(creator) + usd.balanceOf(partner) + usd.balanceOf(feeRecipient), total);
        assertGe(usd.balanceOf(creator), (total * 8500) / 10_000);
        assertEq(usd.balanceOf(buyer), 0);
    }

    function test_Caps_PlatformFee() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.feeBps = 1001;
        _refused(v, 1, RegenPrimarySaleV4.BadParams.selector);
        TRWIV5.Claim memory cl = _claim(partner);
        cl.partnerFeeBps = 1000;
        v = _voucher(_attest(cl), cl);
        v.feeBps = 501;
        _refused(v, 1, RegenPrimarySaleV4.BadParams.selector);
        v.feeBps = 500;
        _redeem(buyer, v, 1);
    }

    // ---- voucher ----

    function test_Voucher_RecipientIsSigned() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.recipient = buyer2;
        bytes memory sig = _signWith(v, signerPk);
        _fund(buyer2, v, 1);
        vm.prank(buyer2);
        sale.redeem(v, 1, sig);
        assertEq(trwi.balanceOf(buyer2, uint256(uid)), 1);
        v.recipient = buyer;
        vm.expectRevert(RegenPrimarySaleV4.BadSignature.selector);
        vm.prank(buyer);
        sale.redeem(v, 1, sig);
    }

    function test_Voucher_WrongSigner_Expired_StaleNonce_ZeroAmount() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        (, uint256 otherPk) = makeAddrAndKey("other");
        bytes memory bad = _signWith(v, otherPk);
        vm.expectRevert(RegenPrimarySaleV4.BadSignature.selector);
        sale.redeem(v, 1, bad);

        _refused(v, 0, RegenPrimarySaleV4.BadParams.selector);

        vm.expectRevert(_missing(stranger, sale.SIGNER_ROLE()));
        vm.prank(stranger);
        sale.bumpNonce(v.tokenId);
        vm.prank(signer);
        sale.bumpNonce(v.tokenId);
        _refused(v, 1, RegenPrimarySaleV4.StaleVoucher.selector);
        v.nonce = 1;
        _redeem(buyer, v, 1);

        vm.warp(v.deadline + 1);
        _refused(v, 1, RegenPrimarySaleV4.Expired.selector);
    }

    function testFuzz_MintCap_NeverExceeded(uint8 first, uint8 second, uint8 cap) public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.mintCap = bound(cap, 1, EDITIONS);
        uint256 a = bound(first, 1, v.mintCap);
        uint256 b = bound(second, 1, EDITIONS);
        _redeem(buyer, v, a);
        if (a + b > v.mintCap) _refused(v, b, RegenPrimarySaleV4.ExceedsMintCap.selector);
        else _redeem(buyer, v, b);
        assertLe(trwi.collection(uint256(uid)).minted, v.mintCap);
    }

    function test_MintCap_AboveTheAttestedEditions_StillStopsThere() public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.maxEditions = 10;
        bytes32 uid = _attest(cl);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, cl);
        v.mintCap = 100;
        _refused(v, 11, TRWIV5.ExceedsMax.selector);
        _redeem(buyer, v, 10);
        _refused(v, 1, TRWIV5.ExceedsMax.selector);
    }

    // ---- coins ----

    function test_Coin_OnlyAllowed_6To18Decimals_AdminOnly() public {
        bytes32 uid = _attest(partner);
        MockCoin other = new MockCoin(6);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.currency = address(other);
        _refused(v, 1, RegenPrimarySaleV4.BadCurrency.selector);
        vm.expectRevert(RegenPrimarySaleV4.BadCurrency.selector);
        sale.minPricePerEdition(uid, address(other));

        vm.expectRevert(_missing(stranger, 0x00));
        vm.prank(stranger);
        sale.setCurrencyAllowed(address(other), true);

        MockCoin low = new MockCoin(5);
        MockCoin high = new MockCoin(19);
        vm.startPrank(admin);
        vm.expectRevert(RegenPrimarySaleV4.BadCurrency.selector);
        sale.setCurrencyAllowed(address(low), true);
        vm.expectRevert(RegenPrimarySaleV4.BadCurrency.selector);
        sale.setCurrencyAllowed(address(high), true);
        vm.expectRevert(RegenPrimarySaleV4.BadCurrency.selector);
        sale.setCurrencyAllowed(address(0), true);
        vm.expectRevert(); // not a token
        sale.setCurrencyAllowed(stranger, true);
        sale.setCurrencyAllowed(address(usd), false);
        vm.stopPrank();
        _refused(_voucher(uid, partner), 1, RegenPrimarySaleV4.BadCurrency.selector);
    }

    // ---- roles and pause ----

    function test_Pause_GuardianPauses_OnlyAdminUnpauses() public {
        bytes32 uid = _attest(partner);
        vm.expectRevert(_missing(signer, sale.GUARDIAN_ROLE()));
        vm.prank(signer);
        sale.pause();
        vm.startPrank(guardian);
        sale.pause();
        vm.expectRevert(_missing(guardian, 0x00));
        sale.unpause();
        vm.stopPrank();
        _refused(_voucher(uid, partner), 1, Pausable.EnforcedPause.selector);
        vm.prank(admin);
        sale.unpause();
        _redeem(buyer, _voucher(uid, partner), 1);
    }

    function test_FeeRecipient_AdminOnly_NonZero() public {
        vm.expectRevert(_missing(signer, 0x00));
        vm.prank(signer);
        sale.setFeeRecipient(signer);
        vm.startPrank(admin);
        vm.expectRevert(RegenPrimarySaleV4.BadParams.selector);
        sale.setFeeRecipient(address(0));
        sale.setFeeRecipient(stranger);
        vm.stopPrank();
        assertEq(sale.feeRecipient(), stranger);
    }

    function test_Constructor_RejectsZero() public {
        vm.expectRevert(RegenPrimarySaleV4.BadParams.selector);
        new RegenPrimarySaleV4(address(0), address(trwi), feeRecipient);
        vm.expectRevert(RegenPrimarySaleV4.BadParams.selector);
        new RegenPrimarySaleV4(admin, address(0), feeRecipient);
        vm.expectRevert(RegenPrimarySaleV4.BadParams.selector);
        new RegenPrimarySaleV4(admin, address(trwi), address(0));
    }

    function _missing(address who, bytes32 role) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, who, role);
    }
}
