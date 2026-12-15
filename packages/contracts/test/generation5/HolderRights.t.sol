// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { Initializable } from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import { PausableUpgradeable } from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";

import { Generation5Base } from "./Generation5Base.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenMarketplaceV2 } from "../../src/revision4/RegenMarketplaceV2.sol";

/// @notice Retire, withdraw, reinstate, transfers, pause, upgrade, and resale through the unchanged marketplace.
contract HolderRightsTest is Generation5Base {
    // ---- retire ----

    function test_Retire_WritesNumberedStatement_AlsoWhilePaused() public {
        bytes32 uid = _issue(partner, 10);
        uint256 id = uint256(uid);
        vm.prank(guardian);
        trwi.pause();
        vm.expectEmit(address(trwi));
        emit TRWIV5.ContributionStatement(1, id, buyer, 4, 40 ether, "Acme");
        vm.prank(buyer);
        assertEq(trwi.retire(id, 4, "Acme"), 1);
        TRWIV5.Statement memory s = trwi.statement(1);
        assertEq(s.holder, buyer);
        assertEq(s.tokenId, id);
        assertEq(s.amount, 4);
        assertEq(s.impactValue, 40 ether);
        assertEq(s.inNameOf, "Acme");
        assertEq(trwi.retiredBy(id, buyer), 4);
        assertEq(trwi.retiredEditions(id), 4);
        assertEq(trwi.balanceOf(buyer, id), 6);
    }

    function test_Retire_Refusals() public {
        uint256 id = uint256(_issue(partner, 2));
        vm.startPrank(buyer);
        vm.expectRevert(TRWIV5.BadParams.selector);
        trwi.retire(id, 0, "");
        vm.expectRevert(TRWIV5.UnknownToken.selector);
        trwi.retire(1, 1, "");
        vm.expectRevert(TRWIV5.TextTooLong.selector);
        trwi.retire(id, 1, string(new bytes(65)));
        vm.expectRevert(); // ERC-1155 balance
        trwi.retire(id, 3, "");
        vm.stopPrank();
    }

    function test_Retired_EditionsAreNotSoldAgain() public {
        bytes32 uid = _issue(partner, EDITIONS);
        vm.prank(buyer);
        trwi.retire(uint256(uid), 50, "");
        // the cap counts minted editions, retired ones included
        vm.expectRevert(TRWIV5.ExceedsMax.selector);
        vm.prank(address(sale));
        trwi.mint(_mintParams(uid), buyer, 1);
    }

    // ---- withdraw and reinstate ----

    function test_Withdraw_StopsSaleRetireAndResale_ReinstateRestores() public {
        bytes32 uid = _issue(partner, 5);
        uint256 id = uint256(uid);
        vm.startPrank(buyer);
        trwi.setApprovalForAll(address(market), true);
        uint256 listing = market.list(id, 2, 20e6, address(usd));
        vm.stopPrank();

        vm.expectEmit(address(trwi));
        emit TRWIV5.ImpactWithdrawn(uid, id, withdrawer, "ipfs://reason");
        _withdraw(uid);
        assertTrue(trwi.isWithdrawn(id));
        _refused(_voucher(uid, partner), 1, TRWIV5.ImpactIsWithdrawn.selector);
        vm.expectRevert(TRWIV5.ImpactIsWithdrawn.selector);
        vm.prank(buyer);
        trwi.retire(id, 1, "");
        vm.expectRevert(RegenMarketplaceV2.NotTradable.selector);
        vm.prank(buyer2);
        market.buy(listing, 1);
        vm.expectRevert(TRWIV5.AlreadyWithdrawn.selector);
        _withdraw(uid);

        vm.expectRevert(_missing(withdrawer, 0x00));
        vm.prank(withdrawer);
        trwi.reinstate(uid);
        vm.startPrank(admin);
        trwi.reinstate(uid);
        vm.expectRevert(TRWIV5.NotWithdrawn.selector);
        trwi.reinstate(uid);
        vm.stopPrank();

        _redeem(buyer, _voucher(uid, partner), 1);
        vm.prank(buyer);
        trwi.retire(id, 1, "");
        usd.mint(buyer2, 20e6);
        vm.startPrank(buyer2);
        usd.approve(address(market), 20e6);
        market.buy(listing, 1);
        vm.stopPrank();
        assertEq(trwi.balanceOf(buyer2, id), 1);
    }

    function test_Withdraw_BeforeAnySale_EventCarriesTheTokenNumber() public {
        bytes32 uid = _attestNow(_claim(partner));
        vm.expectEmit(address(trwi));
        emit TRWIV5.ImpactWithdrawn(uid, uint256(uid), withdrawer, "ipfs://reason");
        _withdraw(uid);
        assertTrue(trwi.withdrawnUID(uid));
        vm.expectEmit(address(trwi));
        emit TRWIV5.ImpactReinstated(uid, uint256(uid), admin);
        vm.prank(admin);
        trwi.reinstate(uid);
    }

    function test_Withdraw_RoleAndReason() public {
        bytes32 uid = _attest(partner);
        vm.expectRevert(_missing(signer, trwi.WITHDRAWER_ROLE()));
        vm.prank(signer);
        trwi.withdraw(uid, "ipfs://reason");
        vm.startPrank(withdrawer);
        vm.expectRevert(TRWIV5.BadParams.selector);
        trwi.withdraw(uid, "");
        vm.expectRevert(TRWIV5.BadParams.selector);
        trwi.withdraw(bytes32(0), "ipfs://reason");
        vm.expectRevert(TRWIV5.TextTooLong.selector);
        trwi.withdraw(uid, string(new bytes(257)));
        vm.stopPrank();
    }

    // ---- resale through RegenMarketplaceV2 ----

    function test_Resale_PaysTheAttestedShares() public {
        uint256 id = uint256(_issue(partner, 5));
        uint256 creatorBefore = usd.balanceOf(creator);
        uint256 partnerBefore = usd.balanceOf(partner);
        uint256 platformBefore = usd.balanceOf(feeRecipient);
        vm.startPrank(buyer);
        trwi.setApprovalForAll(address(market), true);
        uint256 listing = market.list(id, 4, 25e6, address(usd));
        vm.stopPrank();
        usd.mint(buyer2, 100e6);
        vm.startPrank(buyer2);
        usd.approve(address(market), 100e6);
        market.buy(listing, 4);
        vm.stopPrank();
        assertEq(usd.balanceOf(buyer), 92_500_000);
        assertEq(usd.balanceOf(creator) - creatorBefore, 2_500_000);
        assertEq(usd.balanceOf(partner) - partnerBefore, 2_500_000);
        assertEq(usd.balanceOf(feeRecipient) - platformBefore, 2_500_000);
    }

    // ---- transfers ----

    function test_NonTransferable_OnlyMintAndRetire() public {
        TRWIV5.Claim memory cl = _claim(partner);
        cl.transferable = false;
        bytes32 uid = _attest(cl);
        _redeem(buyer, _voucher(uid, cl), 2);
        uint256 id = uint256(uid);
        vm.startPrank(buyer);
        vm.expectRevert(TRWIV5.NonTransferable.selector);
        trwi.safeTransferFrom(buyer, buyer2, id, 1, "");
        trwi.setApprovalForAll(address(market), true);
        vm.expectRevert(RegenMarketplaceV2.NotTradable.selector);
        market.list(id, 1, 1e6, address(usd));
        trwi.retire(id, 1, "");
        vm.stopPrank();
    }

    // ---- roles, pause, upgrade ----

    function test_Mint_OnlyTheSaleContract_NotWhilePaused() public {
        bytes32 uid = _attest(partner);
        TRWIV5.MintParams memory p = _mintParams(uid);
        bytes memory err = _missing(signer, trwi.MINTER_ROLE());
        vm.expectRevert(err);
        vm.prank(signer);
        trwi.mint(p, signer, 1);
        vm.startPrank(address(sale));
        vm.expectRevert(TRWIV5.BadParams.selector);
        trwi.mint(p, buyer, 0);
        vm.expectRevert(TRWIV5.BadParams.selector);
        trwi.mint(p, address(0), 1);
        vm.stopPrank();
        vm.prank(guardian);
        trwi.pause();
        _refused(_voucher(uid, partner), 1, PausableUpgradeable.EnforcedPause.selector);
        vm.expectRevert(_missing(guardian, 0x00));
        vm.prank(guardian);
        trwi.unpause();
        vm.prank(admin);
        trwi.unpause();
        _redeem(buyer, _voucher(uid, partner), 1);
    }

    function test_Upgrade_OnlyUpgrader_KeepsHoldings() public {
        bytes32 uid = _issue(partner, 3);
        address next = address(new TRWIV5());
        bytes memory err = _missing(guardian, trwi.UPGRADER_ROLE());
        vm.expectRevert(err);
        vm.prank(guardian);
        trwi.upgradeToAndCall(next, "");
        vm.prank(admin);
        trwi.upgradeToAndCall(next, "");
        assertEq(trwi.balanceOf(buyer, uint256(uid)), 3);
        assertEq(trwi.collection(uint256(uid)).minted, 3);
    }

    function test_Initialize_OnceAndComplete() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        trwi.initialize(stranger, address(eas), schemaUID);
        TRWIV5 impl = new TRWIV5();
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        impl.initialize(stranger, address(eas), schemaUID);
    }

    function _mintParams(bytes32 uid) internal view returns (TRWIV5.MintParams memory) {
        return TRWIV5.MintParams({
            tokenId: uint256(uid),
            creator: creator,
            totalIV: IV,
            maxEditions: EDITIONS,
            easUID: uid,
            metadataURI: URI,
            partner: partner,
            royaltyBps: 250,
            resaleFeeBps: 250,
            resalePartnerBps: 250
        });
    }

    function _missing(address who, bytes32 role) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, who, role);
    }
}
