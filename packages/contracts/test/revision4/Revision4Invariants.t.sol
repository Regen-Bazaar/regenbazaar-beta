// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";

import { Revision4Base } from "./Revision4Base.sol";
import { TRWIV4 } from "../../src/revision4/TRWIV4.sol";
import { RegenPrimarySaleV3 } from "../../src/revision4/RegenPrimarySaleV3.sol";
import { RegenMarketplaceV2 } from "../../src/revision4/RegenMarketplaceV2.sol";
import { MockERC20 } from "../mocks/MockERC20.sol";

/// @dev Random sequences of first sales, listings, resales, cancels, retires and one withdrawal on one impact
///      sold under an edition cap of 25.
contract Revision4Handler is Test {
    TRWIV4 internal trwi;
    RegenPrimarySaleV3 internal sale;
    RegenMarketplaceV2 internal market;
    MockERC20 internal usd;
    uint256 internal signerPk;
    address internal withdrawer;
    bytes32 public uid;
    RegenPrimarySaleV3.Voucher internal v;

    address[3] internal actors = [address(0xA11CE), address(0xB0B), address(0xCA7)];
    uint256[] public listingIds;
    bool public withdrawn;
    uint256 public mintedAtWithdraw;
    uint256 public retiredAtWithdraw;
    uint256 public retired;
    uint256 public sales; // first sales that went through
    uint256 public missed; // first sales that should have gone through and did not
    uint256 public unexpected; // first sales that went through and should not have

    uint256 public constant CAP = 25;

    constructor(
        TRWIV4 trwi_,
        RegenPrimarySaleV3 sale_,
        RegenMarketplaceV2 market_,
        MockERC20 usd_,
        uint256 signerPk_,
        address withdrawer_,
        RegenPrimarySaleV3.Voucher memory v_
    ) {
        trwi = trwi_;
        sale = sale_;
        market = market_;
        usd = usd_;
        signerPk = signerPk_;
        withdrawer = withdrawer_;
        v = v_;
        uid = v_.easUID;
        v.mintCap = CAP;
        v.deadline = type(uint64).max;
        for (uint256 i = 0; i < actors.length; ++i) {
            vm.prank(actors[i]);
            trwi.setApprovalForAll(address(market), true);
        }
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function buyFirst(uint256 seed, uint256 amount) external {
        amount = bound(amount, 1, 30);
        address who = _actor(seed);
        (uint8 vv, bytes32 r, bytes32 s) = vm.sign(signerPk, sale.hashVoucher(v));
        usd.mint(who, amount * v.pricePerEdition);
        vm.startPrank(who);
        usd.approve(address(sale), amount * v.pricePerEdition);
        bool should = !withdrawn && trwi.collection(v.tokenId).minted + amount <= CAP;
        try sale.redeem(v, amount, abi.encodePacked(r, s, vv)) {
            if (should) ++sales;
            else ++unexpected;
        } catch {
            if (should) ++missed;
        }
        vm.stopPrank();
    }

    function list(uint256 seed, uint256 amount, uint256 price) external {
        address who = _actor(seed);
        uint256 bal = trwi.balanceOf(who, v.tokenId);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        price = bound(price, 1, 1e12);
        vm.prank(who);
        try market.list(v.tokenId, amount, price, address(usd)) returns (uint256 id) {
            listingIds.push(id);
        } catch { }
    }

    function buyResale(uint256 seed, uint256 idx, uint256 amount) external {
        if (listingIds.length == 0) return;
        uint256 id = listingIds[idx % listingIds.length];
        (,, uint256 remaining, uint256 price,, bool active) = market.listings(id);
        if (!active) return;
        amount = bound(amount, 1, remaining);
        address who = _actor(seed);
        usd.mint(who, amount * price);
        vm.startPrank(who);
        usd.approve(address(market), amount * price);
        try market.buy(id, amount) { } catch { }
        vm.stopPrank();
    }

    function cancel(uint256 idx) external {
        if (listingIds.length == 0) return;
        uint256 id = listingIds[idx % listingIds.length];
        (address seller,,,,, bool active) = market.listings(id);
        if (!active) return;
        vm.prank(seller);
        market.cancel(id);
    }

    function retire(uint256 seed, uint256 amount) external {
        address who = _actor(seed);
        uint256 bal = trwi.balanceOf(who, v.tokenId);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(who);
        try trwi.retire(v.tokenId, amount, "") {
            retired += amount;
        } catch { }
    }

    function withdraw() external {
        if (withdrawn) return;
        vm.prank(withdrawer);
        trwi.withdraw(uid, "ipfs://reason");
        withdrawn = true;
        mintedAtWithdraw = trwi.collection(v.tokenId).minted;
        retiredAtWithdraw = retired;
    }

    function escrowed() external view returns (uint256 sum) {
        for (uint256 i = 0; i < listingIds.length; ++i) {
            (,, uint256 remaining,,, bool active) = market.listings(listingIds[i]);
            if (active) sum += remaining;
        }
    }

    function holders() external view returns (address[3] memory) {
        return actors;
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 60
contract Revision4InvariantsTest is Revision4Base {
    Revision4Handler internal h;
    uint256 internal constant TOKEN = 7;

    function setUp() public override {
        super.setUp();
        bytes32 uid = _attest(address(0));
        h = new Revision4Handler(trwi, sale, market, usd, signerPk, withdrawer, _voucher(TOKEN, uid, address(0), 0));
        targetContract(address(h));
    }

    /// The handler swallows reverts, so check that exactly the first sales allowed by the cap and the withdrawn
    /// state went through.
    function afterInvariant() public view {
        assertEq(h.missed(), 0);
        assertEq(h.unexpected(), 0);
    }

    /// Editions minted never pass the signed cap nor the impact's editions.
    function invariant_MintedWithinCap() public view {
        assertLe(trwi.collection(TOKEN).minted, h.CAP());
    }

    /// Every minted edition is held, escrowed or retired: minted == supply + retired.
    function invariant_SupplyAccountsForEveryEdition() public view {
        assertEq(trwi.collection(TOKEN).minted, trwi.totalSupply(TOKEN) + h.retired());
        assertEq(trwi.retiredEditions(TOKEN), h.retired());
    }

    /// The marketplace holds exactly the editions of its active listings.
    function invariant_EscrowMatchesListings() public view {
        assertEq(trwi.balanceOf(address(market), TOKEN), h.escrowed());
    }

    /// The contracts never hold money.
    function invariant_NoMoneyStays() public view {
        assertEq(usd.balanceOf(address(sale)), 0);
        assertEq(usd.balanceOf(address(market)), 0);
        assertEq(usd.balanceOf(address(trwi)), 0);
    }

    /// After withdrawal nothing more is minted or retired.
    function invariant_WithdrawnIsFrozen() public view {
        if (!h.withdrawn()) return;
        assertEq(trwi.collection(TOKEN).minted, h.mintedAtWithdraw());
        assertEq(h.retired(), h.retiredAtWithdraw());
    }
}
