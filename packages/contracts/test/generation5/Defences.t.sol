// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Generation5Base, MockCoin } from "./Generation5Base.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";
import { RegenMarketplaceV2 } from "../../src/revision4/RegenMarketplaceV2.sol";
import { TRWIV4 } from "../../src/revision4/TRWIV4.sol";
import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Initializable } from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {
    Attestation,
    AccessDenied,
    NO_EXPIRATION_TIME
} from "@ethereum-attestation-service/eas-contracts/Common.sol";
import {
    IEAS,
    AttestationRequest,
    AttestationRequestData,
    MultiAttestationRequest
} from "@ethereum-attestation-service/eas-contracts/IEAS.sol";

/// @dev A buyer contract that runs a prepared call from inside the ERC-1155 callback and keeps the answer.
contract HostileReceiver {
    address public target;
    bytes public data;
    bool public called;
    bool public ok;
    bytes public answer;

    function prepare(address target_, bytes calldata data_) external {
        target = target_;
        data = data_;
        called = false;
    }

    function run(address to, bytes calldata callData) external {
        (bool done, bytes memory why) = to.call(callData);
        if (!done) {
            assembly {
                revert(add(why, 32), mload(why))
            }
        }
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external returns (bytes4) {
        if (target != address(0) && !called) {
            called = true;
            (ok, answer) = target.call(data);
        }
        return this.onERC1155Received.selector;
    }
}

/// @dev What must stay impossible whoever calls, and what each role cannot do.
contract DefencesTest is Generation5Base {
    uint256 internal constant RESALE = 20e6;

    function _list(bytes32 uid, uint256 amount) internal returns (uint256 id) {
        vm.startPrank(buyer);
        trwi.setApprovalForAll(address(market), true);
        id = market.list(uint256(uid), amount, RESALE, address(usd));
        vm.stopPrank();
    }

    // ---- callbacks ----

    /// A buyer contract that calls back into the sale during delivery gets nothing more than it paid for.
    function test_Callback_CannotRedeemAgain() public {
        bytes32 uid = _attest(partner);
        HostileReceiver h = new HostileReceiver();
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.recipient = address(h);
        bytes memory sig = _signWith(v, signerPk);
        usd.mint(address(h), 10 * PRICE);
        h.run(address(usd), abi.encodeCall(usd.approve, (address(sale), type(uint256).max)));
        h.prepare(address(sale), abi.encodeCall(sale.redeem, (v, 1, sig)));
        h.run(address(sale), abi.encodeCall(sale.redeem, (v, 1, sig)));
        assertTrue(h.called());
        assertFalse(h.ok());
        assertEq(bytes4(h.answer()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(trwi.balanceOf(address(h), uint256(uid)), 1);
        assertEq(usd.balanceOf(address(h)), 9 * PRICE);
    }

    /// Retiring inside the delivery callback keeps the counts right.
    function test_Callback_RetireDuringDelivery_CountsStayRight() public {
        bytes32 uid = _attest(partner);
        uint256 id = uint256(uid);
        HostileReceiver h = new HostileReceiver();
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.recipient = address(h);
        h.prepare(address(trwi), abi.encodeCall(trwi.retire, (id, 2, "")));
        bytes memory sig = _signWith(v, signerPk);
        usd.mint(address(h), 3 * PRICE);
        h.run(address(usd), abi.encodeCall(usd.approve, (address(sale), type(uint256).max)));
        h.run(address(sale), abi.encodeCall(sale.redeem, (v, 3, sig)));
        assertTrue(h.ok());
        assertEq(trwi.balanceOf(address(h), id), 1);
        assertEq(trwi.totalSupply(id), 1);
        assertEq(trwi.collection(id).minted, 3);
        assertEq(trwi.retiredEditions(id), 2);
        assertEq(trwi.retiredBy(id, address(h)), 2);
    }

    /// The marketplace cannot be entered twice while it delivers or returns editions.
    function test_Callback_MarketplaceCannotBeReentered() public {
        bytes32 uid = _issue(partner, 6);
        uint256 listing = _list(uid, 6);
        HostileReceiver h = new HostileReceiver();
        usd.mint(address(h), 100 * RESALE);
        h.run(address(usd), abi.encodeCall(usd.approve, (address(market), type(uint256).max)));
        h.prepare(address(market), abi.encodeCall(market.buy, (listing, 1)));
        h.run(address(market), abi.encodeCall(market.buy, (listing, 2)));
        assertFalse(h.ok());
        assertEq(bytes4(h.answer()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(trwi.balanceOf(address(h), uint256(uid)), 2);

        h.run(address(trwi), abi.encodeCall(trwi.setApprovalForAll, (address(market), true)));
        h.run(address(market), abi.encodeCall(market.list, (uint256(uid), 2, RESALE, address(usd))));
        uint256 own = market.nextListingId() - 1;
        h.prepare(address(market), abi.encodeCall(market.cancel, (own)));
        h.run(address(market), abi.encodeCall(market.cancel, (own)));
        assertTrue(h.called());
        assertFalse(h.ok());
        assertEq(bytes4(h.answer()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(trwi.balanceOf(address(h), uint256(uid)), 2, "returned once");
        assertEq(trwi.balanceOf(address(market), uint256(uid)), 4, "the other listing is untouched");
    }

    // ---- vouchers ----

    function test_Voucher_WorksOnlyOnItsChainAndContract() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        bytes memory sig = _signWith(v, signerPk);
        _fund(buyer, v, 1);
        uint256 home = block.chainid;
        vm.chainId(42161);
        vm.prank(buyer);
        vm.expectRevert(RegenPrimarySaleV4.BadSignature.selector);
        sale.redeem(v, 1, sig);
        vm.chainId(home);

        RegenPrimarySaleV4 twin = new RegenPrimarySaleV4(admin, address(trwi), feeRecipient);
        vm.startPrank(admin);
        twin.grantRole(twin.SIGNER_ROLE(), signer);
        twin.setCurrencyAllowed(address(usd), true);
        trwi.grantRole(trwi.MINTER_ROLE(), address(twin));
        vm.stopPrank();
        vm.prank(buyer);
        vm.expectRevert(RegenPrimarySaleV4.BadSignature.selector);
        twin.redeem(v, 1, sig);
    }

    /// Whatever field a buyer changes, the signature no longer fits.
    function test_Voucher_EveryFieldIsSigned() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory good = _voucher(uid, partner);
        bytes memory sig = _signWith(good, signerPk);
        bytes32 digest = sale.hashVoucher(good);
        _fund(buyer, good, 100);
        for (uint256 i = 0; i < 19; ++i) {
            RegenPrimarySaleV4.Voucher memory v = abi.decode(abi.encode(good), (RegenPrimarySaleV4.Voucher));
            if (i == 0) v.tokenId ^= 1;
            if (i == 1) v.creator = stranger;
            if (i == 2) v.totalIV += 1;
            if (i == 3) v.maxEditions -= 1;
            if (i == 4) v.pricePerEdition -= 1;
            if (i == 5) v.currency = stranger;
            if (i == 6) v.beneficiary = stranger;
            if (i == 7) v.recipient = stranger;
            if (i == 8) v.easUID ^= bytes32(uint256(1));
            if (i == 9) v.metadataURI = "ipfs://other";
            if (i == 10) v.royaltyBps += 1;
            if (i == 11) v.feeBps -= 1;
            if (i == 12) v.partner = stranger;
            if (i == 13) v.partnerFeeBps -= 1;
            if (i == 14) v.resaleFeeBps += 1;
            if (i == 15) v.resalePartnerBps += 1;
            if (i == 16) v.mintCap -= 1;
            if (i == 17) v.nonce += 1;
            if (i == 18) v.deadline += 1;
            assertTrue(sale.hashVoucher(v) != digest, "field is not in the digest");
            vm.prank(buyer);
            vm.expectRevert();
            sale.redeem(v, 1, sig);
        }
        vm.prank(buyer);
        sale.redeem(good, 1, sig);
    }

    function test_Voucher_DiesWithTheSignersRole() public {
        bytes32 uid = _attest(partner);
        bytes32 role = sale.SIGNER_ROLE();
        vm.prank(admin);
        sale.revokeRole(role, signer);
        _refused(_voucher(uid, partner), 1, RegenPrimarySaleV4.BadSignature.selector);
    }

    function test_Voucher_HighHalfSignatureRefused() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        (uint8 vv, bytes32 r, bytes32 s) = vm.sign(signerPk, sale.hashVoucher(v));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory twin = abi.encodePacked(r, bytes32(n - uint256(s)), vv == 27 ? uint8(28) : uint8(27));
        _fund(buyer, v, 1);
        vm.prank(buyer);
        vm.expectRevert();
        sale.redeem(v, 1, twin);
    }

    /// Somebody else's allowance is never used: the payer is always the caller.
    function test_Allowance_OfAnotherWalletIsNeverSpent() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.recipient = stranger;
        bytes memory sig = _signWith(v, signerPk);
        usd.mint(buyer, 100 * PRICE);
        vm.startPrank(buyer);
        usd.approve(address(sale), type(uint256).max);
        usd.approve(address(market), type(uint256).max);
        vm.stopPrank();
        vm.prank(stranger);
        vm.expectRevert();
        sale.redeem(v, 1, sig);
        assertEq(usd.balanceOf(buyer), 100 * PRICE);
    }

    /// A voucher made out to one wallet is paid for by that wallet, so the site's check of the buyer covers the payer.
    function test_Voucher_IsPaidOnlyByTheWalletItNames() public {
        bytes32 uid = _attest(partner);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        v.recipient = stranger;
        vm.warp(block.timestamp + 1 days + 1);
        v.deadline = block.timestamp + 600;
        bytes memory sig = _signWith(v, signerPk);
        _fund(buyer, v, 1);
        vm.prank(buyer);
        vm.expectRevert(bytes4(keccak256("PayerNotAllowed()")));
        sale.redeem(v, 1, sig);
        _fund(stranger, v, 1);
        vm.prank(stranger);
        sale.redeem(v, 1, sig);
        assertEq(trwi.balanceOf(stranger, v.tokenId), 1);
    }

    /// A payment provider may pay for a named wallet once the timelock gave it the role, and not a moment longer.
    function test_Payer_RoleMayPayForAnotherWallet_OnlyWhileItHoldsIt() public {
        bytes32 uid = _attest(partner);
        vm.warp(block.timestamp + 1 days + 1);
        RegenPrimarySaleV4.Voucher memory v = _voucher(uid, partner);
        address provider = makeAddr("card provider");
        bytes32 role = sale.PAYER_ROLE();
        address[6] memory others = [signer, attester, withdrawer, guardian, creator, provider];
        bytes memory sig = _signWith(v, signerPk);
        for (uint256 i = 0; i < others.length; ++i) {
            assertFalse(sale.hasRole(role, others[i]));
            vm.prank(others[i]);
            vm.expectRevert(RegenPrimarySaleV4.PayerNotAllowed.selector);
            sale.redeem(v, 1, sig);
        }
        vm.prank(admin);
        sale.grantRole(role, provider);
        _fund(provider, v, 2);
        vm.prank(provider);
        sale.redeem(v, 1, sig);
        assertEq(trwi.balanceOf(buyer, uint256(uid)), 1);
        assertEq(trwi.balanceOf(provider, uint256(uid)), 0);

        RegenPrimarySaleV4.Voucher memory z = _voucher(uid, partner);
        z.recipient = address(0);
        bytes memory zsig = _signWith(z, signerPk);
        vm.prank(provider);
        vm.expectRevert(RegenPrimarySaleV4.BadParams.selector); // nobody named: refused for the provider as well
        sale.redeem(z, 1, zsig);

        vm.prank(admin);
        sale.revokeRole(role, provider);
        vm.prank(provider);
        vm.expectRevert(RegenPrimarySaleV4.PayerNotAllowed.selector);
        sale.redeem(v, 1, sig);
    }

    // ---- what every role cannot do ----

    /// Each privileged call is tried by every other role: only its own holder passes.
    function test_Roles_NobodyElsePasses() public {
        bytes32 uid = _issue(partner, 1);
        address[8] memory who =
            [signer, attester, withdrawer, guardian, buyer, creator, validator, address(sale)];
        for (uint256 i = 0; i < who.length; ++i) {
            address w = who[i];
            _deny(w, address(trwi), abi.encodeCall(trwi.unpause, ()));
            _deny(w, address(trwi), abi.encodeCall(trwi.reinstate, (uid)));
            _deny(w, address(trwi), abi.encodeCall(trwi.upgradeToAndCall, (address(trwi), "")));
            _deny(w, address(trwi), abi.encodeCall(trwi.grantRole, (trwi.MINTER_ROLE(), w)));
            _deny(w, address(trwi), abi.encodeCall(trwi.grantRole, (bytes32(0), w)));
            _deny(w, address(trwi), abi.encodeCall(trwi.revokeRole, (trwi.GUARDIAN_ROLE(), guardian)));
            _deny(w, address(sale), abi.encodeCall(sale.unpause, ()));
            _deny(w, address(sale), abi.encodeCall(sale.setFeeRecipient, (w)));
            _deny(w, address(sale), abi.encodeCall(sale.setCurrencyAllowed, (address(usd), false)));
            _deny(w, address(sale), abi.encodeCall(sale.grantRole, (sale.SIGNER_ROLE(), w)));
            _deny(w, address(market), abi.encodeCall(market.unpause, ()));
            _deny(w, address(market), abi.encodeCall(market.setFeeRecipient, (w)));
            _deny(w, address(market), abi.encodeCall(market.setCurrencyAllowed, (address(usd), false)));
            _deny(w, address(market), abi.encodeCall(market.grantRole, (market.GUARDIAN_ROLE(), w)));
            _deny(w, address(resolver), abi.encodeCall(resolver.grantRole, (resolver.ATTESTER_ROLE(), w)));
            if (w != guardian) {
                _deny(w, address(trwi), abi.encodeCall(trwi.pause, ()));
                _deny(w, address(sale), abi.encodeCall(sale.pause, ()));
                _deny(w, address(market), abi.encodeCall(market.pause, ()));
            }
            if (w != withdrawer) _deny(w, address(trwi), abi.encodeCall(trwi.withdraw, (uid, "x")));
            if (w != signer) _deny(w, address(sale), abi.encodeCall(sale.bumpNonce, (uint256(uid))));
        }
        // The admin itself holds no operational role: it has to grant one first, in public.
        _deny(admin, address(trwi), abi.encodeCall(trwi.pause, ()));
        _deny(admin, address(trwi), abi.encodeCall(trwi.withdraw, (uid, "x")));
        _deny(admin, address(sale), abi.encodeCall(sale.bumpNonce, (uint256(uid))));
    }

    function _deny(address who, address target, bytes memory data) internal {
        vm.prank(who);
        (bool ok, bytes memory why) = target.call(data);
        assertFalse(ok, "a role passed where it must not");
        assertEq(bytes4(why), IAccessControl.AccessControlUnauthorizedAccount.selector);
    }

    function test_Initialize_LockedOnProxyAndImplementation() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        trwi.initialize(stranger, address(eas), schemaUID);
        TRWIV5 impl = new TRWIV5();
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        impl.initialize(stranger, address(eas), schemaUID);
        vm.prank(admin);
        vm.expectRevert(); // not a UUPS implementation
        trwi.upgradeToAndCall(address(usd), "");
    }

    // ---- records ----

    /// Every other way into EAS is closed too: in bulk, straight to the resolver, or with money attached.
    function test_Records_OnlyTheAttesterByAnyPath() public {
        AttestationRequestData[] memory items = new AttestationRequestData[](1);
        items[0] = _request(schemaUID, _encode(_claim(partner)), 0, false).data;
        MultiAttestationRequest[] memory many = new MultiAttestationRequest[](1);
        many[0] = MultiAttestationRequest({ schema: schemaUID, data: items });
        vm.prank(stranger);
        vm.expectRevert();
        eas.multiAttest(many);
        vm.prank(attester);
        assertEq(eas.multiAttest(many).length, 1);

        Attestation memory a;
        a.attester = attester;
        a.expirationTime = NO_EXPIRATION_TIME;
        vm.prank(attester);
        vm.expectRevert(AccessDenied.selector);
        resolver.attest(a);
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(resolver).call{ value: 1 }("");
        assertFalse(ok);
    }

    /// Bytes that are not a full claim never reach a sale.
    function testFuzz_Records_BrokenBytesNeverSell(bytes calldata junk, uint256 cut) public {
        bytes memory whole = _encode(_claim(partner));
        bytes memory data = junk;
        if (cut % 2 == 0) {
            data = new bytes(cut % (whole.length - 28)); // cut short; the last 28 bytes are only zero padding
            for (uint256 i = 0; i < data.length; ++i) {
                data[i] = whole[i];
            }
        }
        vm.prank(attester);
        bytes32 uid = eas.attest(_request(schemaUID, data, 0, false));
        vm.warp(block.timestamp + 24 hours);
        vm.expectRevert();
        trwi.saleTerms(uid);
        vm.prank(address(sale));
        vm.expectRevert();
        trwi.mint(_params(uid, _claim(partner)), buyer, 1);
    }

    function _params(bytes32 uid, TRWIV5.Claim memory c) internal pure returns (TRWIV5.MintParams memory) {
        return TRWIV5.MintParams({
            tokenId: uint256(uid),
            creator: c.creator,
            totalIV: c.impactValue,
            maxEditions: c.maxEditions,
            easUID: uid,
            metadataURI: c.metadataURI,
            partner: c.partner,
            royaltyBps: c.royaltyBps,
            resaleFeeBps: c.resaleFeeBps,
            resalePartnerBps: c.resalePartnerBps
        });
    }

    /// Each share of a resale has its own cap, also when the others are zero and the total is far from its cap.
    function test_EachResaleShareHasItsOwnCap() public {
        for (uint256 i = 0; i < 3; ++i) {
            for (uint96 over = 0; over < 2; ++over) {
                TRWIV5.Claim memory cl = _claim(partner);
                (cl.royaltyBps, cl.resaleFeeBps, cl.resalePartnerBps) = (0, 0, 0);
                uint96 bps = 1000 + over;
                if (i == 0) cl.royaltyBps = bps;
                if (i == 1) cl.resaleFeeBps = bps;
                if (i == 2) cl.resalePartnerBps = bps;
                bytes32 uid = _attest(cl);
                if (over == 1) {
                    vm.expectRevert(i == 0 ? TRWIV5.RoyaltyTooHigh.selector : TRWIV5.SharesTooHigh.selector);
                }
                trwi.saleTerms(uid);
            }
        }
    }

    // ---- statements ----

    /// However a holder splits the retirement, the statements never add up to more than the Impact Value.
    function testFuzz_Statements_NeverExceedTheImpactValue(uint128 iv, uint8 editions, uint256 seed) public {
        TRWIV5.Claim memory c = _claim(partner);
        c.impactValue = bound(iv, 1, type(uint128).max);
        c.maxEditions = bound(editions, 1, 100);
        bytes32 uid = _attest(c);
        _redeem(buyer, _voucher(uid, c), c.maxEditions);
        uint256 left = c.maxEditions;
        uint256 sum;
        uint256 count;
        while (left != 0) {
            uint256 part = bound(uint256(keccak256(abi.encode(seed, left))), 1, left);
            vm.prank(buyer);
            uint256 number = trwi.retire(uint256(uid), part, "");
            assertEq(number, ++count, "statement numbers have no gaps");
            sum += trwi.statement(number).impactValue;
            left -= part;
        }
        assertLe(sum, c.impactValue);
        assertGe(sum + count, c.impactValue, "rounding loses less than one unit per statement");
        assertEq(trwi.impactValueOf(uint256(uid), c.maxEditions), c.impactValue);
    }

    // ---- marketplace on generation 5 ----

    /// Escrowed editions come back to the seller while everything is paused and the impact is withdrawn.
    function test_Escrow_AlwaysComesBack() public {
        bytes32 uid = _issue(partner, 5);
        uint256 id = _list(uid, 5);
        _withdraw(uid);
        vm.startPrank(guardian);
        trwi.pause();
        sale.pause();
        market.pause();
        vm.stopPrank();
        vm.prank(buyer);
        market.cancel(id);
        assertEq(trwi.balanceOf(buyer, uint256(uid)), 5);
        vm.prank(buyer);
        vm.expectRevert(RegenMarketplaceV2.NotAvailable.selector);
        market.cancel(id);
    }

    /// Sent back to the marketplace itself, the editions would belong to no listing and stay there for good.
    function test_Escrow_CannotBeReturnedToTheMarketplaceItself() public {
        bytes32 uid = _issue(partner, 2);
        uint256 id = _list(uid, 2);
        vm.startPrank(buyer);
        vm.expectRevert(RegenMarketplaceV2.UnexpectedTransfer.selector);
        market.cancelTo(id, address(market));
        market.cancelTo(id, address(0xB0B));
        vm.stopPrank();
        assertEq(trwi.balanceOf(address(0xB0B), uint256(uid)), 2);
    }

    function test_Escrow_AcceptsOnlyListings() public {
        bytes32 uid = _issue(partner, 2);
        uint256 id = uint256(uid);
        uint256[] memory ids = new uint256[](1);
        uint256[] memory amounts = new uint256[](1);
        ids[0] = id;
        amounts[0] = 1;
        vm.startPrank(buyer);
        vm.expectRevert(RegenMarketplaceV2.UnexpectedTransfer.selector);
        trwi.safeTransferFrom(buyer, address(market), id, 1, "");
        vm.expectRevert(RegenMarketplaceV2.UnexpectedTransfer.selector);
        trwi.safeBatchTransferFrom(buyer, address(market), ids, amounts, "");
        vm.stopPrank();
        // A listing number that does not exist belongs to nobody.
        vm.prank(admin);
        vm.expectRevert(RegenMarketplaceV2.NotAvailable.selector);
        market.cancel(999);
        vm.prank(address(0));
        vm.expectRevert(RegenMarketplaceV2.BadParams.selector);
        market.cancelTo(999, address(0));
    }

    // ---- views ----

    function test_Views_OfAnUnknownNumber() public view {
        TRWIV5.MarketTerms memory t = trwi.marketTerms(7);
        assertFalse(t.tradable);
        assertEq(t.creator, address(0));
        assertEq(trwi.impactValueOf(7, 100), 0);
        assertEq(trwi.retiredEditions(7), 0);
        assertFalse(trwi.isWithdrawn(7));
        assertEq(bytes(trwi.uri(7)).length, 0);
        assertFalse(sale.paused() || trwi.paused() || market.paused());
    }

    /// The marketplace was written for TRWIV4: both tokens answer `marketTerms` in the same shape.
    function test_MarketTerms_SameShapeInBothGenerations() public {
        bytes32 uid = _issue(partner, 1);
        assertEq(TRWIV5.marketTerms.selector, TRWIV4.marketTerms.selector);
        TRWIV4.MarketTerms memory t = TRWIV4(address(trwi)).marketTerms(uint256(uid));
        assertTrue(t.tradable);
        assertEq(t.creator, creator);
        assertEq(t.royaltyBps, 250);
        assertEq(t.resaleFeeBps, 250);
        assertEq(t.partner, partner);
        assertEq(t.resalePartnerBps, 250);
        (address to, uint256 share) = trwi.royaltyInfo(uint256(uid), 10_000);
        assertEq(to, creator);
        assertEq(share, 250);
        assertTrue(trwi.supportsInterface(0xd9b67a26)); // ERC-1155
        assertTrue(trwi.supportsInterface(0x2a55205a)); // ERC-2981
        assertTrue(market.supportsInterface(0x4e2312e0)); // ERC-1155 receiver
    }
}
