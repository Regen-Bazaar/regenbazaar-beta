// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import { Revision4Base } from "./Revision4Base.sol";
import { TRWIV4 } from "../../src/revision4/TRWIV4.sol";
import { RegenPrimarySaleV3 } from "../../src/revision4/RegenPrimarySaleV3.sol";
import { RegenMarketplaceV2 } from "../../src/revision4/RegenMarketplaceV2.sol";
import {
    RevocationRequest,
    RevocationRequestData
} from "@ethereum-attestation-service/eas-contracts/IEAS.sol";

/// @dev A USDC-like coin whose issuer can block an address (USDC, USDT and most regulated stablecoins can).
contract BlocklistUSD is ERC20 {
    mapping(address => bool) public blocked;

    constructor() ERC20("Blocklist USD", "bUSD") { }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function setBlocked(address who, bool b) external {
        blocked[who] = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blocked[from] && !blocked[to], "blocked");
        super._update(from, to, value);
    }
}

/// @notice Proofs for the internal audit of revision 4 (December 2026). Each test is named after its finding.
///         A test that asserts the SAFE behaviour failed before its fix; a test named `..._Demonstrated` asserts
///         the risky behaviour that is still possible (accepted or waiting for an owner decision), so a later
///         fix that closes it makes that test fail on purpose and it must then be rewritten.
contract AuditFindingsTest is Revision4Base {
    address internal thief = makeAddr("thief");

    // ---- H-1: a stolen voucher signer key ----

    /// @dev Fixed: the signer chose `maxEditions` freely, so a stolen key could register an attested impact with
    ///      any number of editions (here 1e24) and mint them all to itself for one token unit.
    function test_H1_SignerCannotRegisterMoreThan100Editions() public {
        bytes32 uid = _attest(address(0));
        RegenPrimarySaleV3.Voucher memory v = _voucher(1, uid, address(0), 0);
        v.maxEditions = 1e24;
        v.mintCap = 1e24;
        v.pricePerEdition = 1;
        bytes memory sig = _sign(v);
        usd.mint(thief, 1e24);
        vm.startPrank(thief);
        usd.approve(address(sale), 1e24);
        vm.expectRevert(TRWIV4.ExceedsMax.selector);
        sale.redeem(v, 1e24, sig);
        vm.stopPrank();
        assertEq(trwi.balanceOf(thief, 1), 0);
    }

    function test_H1_ExactlyTheEditionLimitStillRegisters() public {
        bytes32 uid = _attest(address(0));
        _redeem(buyer, _voucher(1, uid, address(0), 0), 100);
        assertEq(trwi.collection(1).maxEditions, trwi.MAX_EDITIONS());
        assertEq(trwi.balanceOf(buyer, 1), 100);
    }

    /// @dev Still possible (accepted for test networks by contract-revision.md section 6, "Hot operator keys"):
    ///      with the signer key a thief takes every unsold edition of an attested impact for 100 token units
    ///      (0.0001 USD), pays the creator nothing and fixes the creator's resale royalty at zero forever.
    function test_H1_StolenSignerTakesUnsoldImpact_Demonstrated() public {
        bytes32 uid = _attest(address(0));
        RegenPrimarySaleV3.Voucher memory v = _voucher(1, uid, address(0), 0);
        v.pricePerEdition = 1;
        v.feeBps = 0;
        v.beneficiary = thief;
        v.royaltyBps = 0;
        v.resaleFeeBps = 0;
        _redeem(thief, v, 100);
        assertEq(trwi.balanceOf(thief, 1), 100);
        assertEq(usd.balanceOf(creatorPayout), 0);
        assertEq(usd.balanceOf(creator), 0);
        TRWIV4.MarketTerms memory t = trwi.marketTerms(1);
        assertEq(t.royaltyBps, 0); // the creator's resale share is gone for good
        assertTrue(t.tradable);
    }

    // ---- M-1: the attester key could freeze honest holders where the admin could not undo it ----

    /// @dev Fixed (b): once ATTESTER_ROLE is taken from a leaked key, the resolver refuses its revocations.
    function test_M1_RotatedAttesterCannotRevoke() public {
        bytes32 uid = _issue(1, address(0), 10);
        vm.startPrank(admin);
        resolver.revokeRole(resolver.ATTESTER_ROLE(), attester); // key rotated after a suspected leak
        vm.stopPrank();
        vm.prank(attester);
        vm.expectRevert(); // EAS InvalidRevocation
        eas.revoke(
            RevocationRequest({ schema: schemaUID, data: RevocationRequestData({ uid: uid, value: 0 }) })
        );
        assertEq(eas.getAttestation(uid).revocationTime, 0);
    }

    /// @dev Fixed (a): a revocation by a key that still holds the role stops new sales only. Holders keep retire
    ///      and resale; only TRWIV4's own withdrawn mark freezes them, and the admin can always undo that mark.
    function test_M1_RevocationAloneNeverFreezesHolders() public {
        bytes32 uid = _issue(1, address(0), 10);
        _revoke(uid);
        vm.prank(buyer);
        trwi.retire(1, 1, "");
        assertTrue(trwi.marketTerms(1).tradable);
        RegenPrimarySaleV3.Voucher memory v = _voucher(1, uid, address(0), 0);
        bytes memory sig = _sign(v);
        usd.mint(buyer2, PRICE);
        vm.startPrank(buyer2);
        usd.approve(address(sale), PRICE);
        vm.expectRevert(TRWIV4.UID_Revoked.selector);
        sale.redeem(v, 1, sig);
        vm.stopPrank();

        vm.prank(withdrawer);
        trwi.withdraw(uid, "ipfs://reason");
        vm.prank(buyer);
        vm.expectRevert(TRWIV4.ImpactIsWithdrawn.selector);
        trwi.retire(1, 1, "");
        vm.prank(admin);
        trwi.reinstate(uid); // undoable even after the revocation
        vm.prank(buyer);
        trwi.retire(1, 1, "");
        assertEq(trwi.balanceOf(buyer, 1), 8);
    }

    // ---- L-1: a blocked payee stops sales of that impact ----

    function _blocklistSetup() internal returns (BlocklistUSD b) {
        b = new BlocklistUSD();
        vm.startPrank(admin);
        sale.setCurrencyAllowed(address(b), true);
        market.setCurrencyAllowed(address(b), true);
        vm.stopPrank();
    }

    /// @dev The creator (fixed forever at first sale) is blocked by the coin's issuer: every resale of the impact
    ///      in that coin reverts. The seller can only cancel; another allowed coin is the way out.
    function test_L1_BlockedCreatorStopsResale_Demonstrated() public {
        BlocklistUSD b = _blocklistSetup();
        _issue(1, address(0), 10);
        vm.startPrank(buyer);
        trwi.setApprovalForAll(address(market), true);
        uint256 id = market.list(1, 5, PRICE, address(b));
        vm.stopPrank();

        b.setBlocked(creator, true);
        b.mint(buyer2, 5 * PRICE);
        vm.startPrank(buyer2);
        b.approve(address(market), 5 * PRICE);
        vm.expectRevert(bytes("blocked"));
        market.buy(id, 5);
        vm.stopPrank();

        vm.prank(buyer);
        market.cancel(id); // the escrow is never trapped
        assertEq(trwi.balanceOf(buyer, 1), 10);
    }

    function test_L1_BlockedBeneficiaryStopsFirstSale_Demonstrated() public {
        BlocklistUSD b = _blocklistSetup();
        bytes32 uid = _attest(address(0));
        RegenPrimarySaleV3.Voucher memory v = _voucher(1, uid, address(0), 0);
        v.currency = address(b);
        bytes memory sig = _sign(v);
        b.setBlocked(creatorPayout, true);
        b.mint(buyer, PRICE);
        vm.startPrank(buyer);
        b.approve(address(sale), PRICE);
        vm.expectRevert(bytes("blocked"));
        sale.redeem(v, 1, sig);
        vm.stopPrank();
    }

    // ---- extra property checks for the audit ----

    /// @dev Resale split at the caps, any price, 6 or 18 decimals: shares never exceed their caps, the seller
    ///      always keeps at least 85%, and the parts add up exactly.
    function testFuzz_ResaleSplitAtCaps(uint128 total, uint16 r, uint16 f, uint16 p, bool withPartner) public view {
        uint96 royalty = uint96(bound(r, 0, 1000));
        uint96 fee = uint96(bound(f, 0, _min(1000, 1500 - royalty)));
        uint96 part = uint96(bound(p, 0, _min(1000, 1500 - royalty - fee)));
        TRWIV4.MarketTerms memory t = TRWIV4.MarketTerms({
            tradable: true,
            creator: creator,
            royaltyBps: royalty,
            resaleFeeBps: fee,
            partner: withPartner ? partner : address(0),
            resalePartnerBps: withPartner ? part : 0
        });
        RegenMarketplaceV2.Split memory s = market.splitOf(t, total);
        assertEq(s.creatorPaid + s.platformPaid + s.partnerPaid + s.sellerPaid, total);
        assertLe(s.creatorPaid, uint256(total) * 1000 / 10_000);
        assertLe(s.platformPaid, uint256(total) * 1000 / 10_000);
        assertLe(s.partnerPaid, uint256(total) * 1000 / 10_000);
        assertGe(s.sellerPaid * 10_000, uint256(total) * 8500);
        if (!withPartner) assertEq(s.partnerPaid, 0);
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }

    /// @dev Withdrawn state: once withdrawn, no mint, no listing, no resale and no retire, whatever the amount.
    function testFuzz_WithdrawnImpactNeverMovesThroughUs(uint8 sold, uint8 more) public {
        uint256 s = bound(sold, 2, 50);
        uint256 m = bound(more, 1, 50);
        bytes32 uid = _issue(1, address(0), s);
        vm.startPrank(buyer);
        trwi.setApprovalForAll(address(market), true);
        uint256 id = market.list(1, 1, PRICE, address(usd));
        vm.stopPrank();
        vm.prank(withdrawer);
        trwi.withdraw(uid, "ipfs://reason");

        RegenPrimarySaleV3.Voucher memory v = _voucher(1, uid, address(0), 0);
        bytes memory sig = _sign(v);
        usd.mint(buyer2, m * PRICE);
        vm.startPrank(buyer2);
        usd.approve(address(sale), m * PRICE);
        vm.expectRevert(TRWIV4.ImpactIsWithdrawn.selector);
        sale.redeem(v, m, sig);
        usd.approve(address(market), PRICE);
        vm.expectRevert(RegenMarketplaceV2.NotTradable.selector);
        market.buy(id, 1);
        vm.stopPrank();

        vm.startPrank(buyer);
        vm.expectRevert(RegenMarketplaceV2.NotTradable.selector);
        market.list(1, 1, PRICE, address(usd));
        vm.expectRevert(TRWIV4.ImpactIsWithdrawn.selector);
        trwi.retire(1, 1, "");
        market.cancel(id); // escrow still comes back
        vm.stopPrank();
        assertEq(trwi.collection(1).minted, s);
        assertEq(trwi.balanceOf(buyer, 1), s);
    }
}
