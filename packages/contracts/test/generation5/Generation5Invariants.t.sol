// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";

import { Generation5Base, MockCoin } from "./Generation5Base.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";

/// @dev Random attestations, sales at random prices, coins, fees and times, retires, withdrawals and
///      reinstatements. Every sale is predicted from the rules, so a wrong refusal is counted as well as a
///      wrong acceptance.
contract Generation5Handler is Generation5Base {
    struct Impact {
        bytes32 uid;
        uint256 attestedAt;
        uint256 retired;
        bool withdrawn;
    }

    Impact[] internal impacts;
    mapping(bytes32 => TRWIV5.Claim) internal claims;
    MockCoin[2] public coins;
    uint256 public sales;
    uint256 public refusals;
    uint256 public missed; // should have gone through
    uint256 public belowFloor;
    uint256 public tooEarly;
    uint256 public afterWithdrawal;
    uint256 public overCap;
    uint256 public splitErrors;

    constructor() {
        setUp();
        coins = [usd, new MockCoin(18)];
        vm.prank(admin);
        sale.setCurrencyAllowed(address(coins[1]), true);
        for (uint256 i = 0; i < 3; ++i) {
            attest(i * 7919, uint64(i), uint16(i * 333));
        }
    }

    function token() external view returns (TRWIV5) {
        return trwi;
    }

    function saleContract() external view returns (RegenPrimarySaleV4) {
        return sale;
    }

    function count() external view returns (uint256) {
        return impacts.length;
    }

    function impact(uint256 i) external view returns (Impact memory) {
        return impacts[i];
    }

    function claim(bytes32 uid) external view returns (TRWIV5.Claim memory) {
        return claims[uid];
    }

    function attest(uint256 seed, uint64 floor, uint16 fee) public {
        if (impacts.length >= 8) return;
        TRWIV5.Claim memory cl = _claim(seed % 3 == 0 ? address(0) : partner);
        cl.maxEditions = bound(seed, 1, EDITIONS);
        cl.minPriceUsd = bound(floor, 1, 1_000e6);
        if (cl.partner != address(0)) cl.partnerFeeBps = uint96(bound(fee, 0, 1000));
        bytes32 uid = _attestNow(cl);
        claims[uid] = cl;
        impacts.push(Impact(uid, block.timestamp, 0, false));
    }

    struct Expected {
        bool low;
        bool early;
        bool over;
        uint256 total;
        uint256 partnerShare;
    }

    function buy(uint256 seed, uint256 price, uint256 amount, uint256 cap, uint16 fee) external {
        Impact storage im = impacts[seed % impacts.length];
        amount = bound(amount, 1, 12);
        RegenPrimarySaleV4.Voucher memory v = _randomVoucher(im.uid, seed, price, cap, fee);
        Expected memory e = _expect(im, v, amount);

        bytes memory sig = _signWith(v, signerPk);
        _fund(buyer, v, amount);
        uint256[3] memory before = _balances(v.currency);
        vm.prank(buyer);
        try sale.redeem(v, amount, sig) {
            ++sales;
            if (e.low) ++belowFloor;
            if (e.early) ++tooEarly;
            if (im.withdrawn) ++afterWithdrawal;
            if (e.over) ++overCap;
            uint256[3] memory got = _balances(v.currency);
            for (uint256 i = 0; i < 3; ++i) {
                got[i] -= before[i];
            }
            if (got[0] + got[1] + got[2] != e.total || got[2] != e.partnerShare) ++splitErrors;
        } catch {
            ++refusals;
            if (!e.low && !e.early && !im.withdrawn && !e.over) ++missed;
        }
    }

    function _randomVoucher(bytes32 uid, uint256 seed, uint256 price, uint256 cap, uint16 fee)
        internal
        view
        returns (RegenPrimarySaleV4.Voucher memory v)
    {
        v = _voucher(uid, claims[uid]);
        v.currency = address(coins[(seed >> 8) % 2]);
        uint256 floor = _floor(uid, v.currency);
        v.pricePerEdition = (seed >> 16) % 4 == 0 ? bound(price, 0, floor) : bound(price, floor, floor * 3);
        v.mintCap = bound(cap, 1, EDITIONS);
        v.feeBps = uint96(bound(fee, 0, 500));
    }

    /// @dev Computed here from the attested terms, not asked from the contract under test.
    function _floor(bytes32 uid, address coin) internal view returns (uint256) {
        return claims[uid].minPriceUsd * 10 ** (MockCoin(coin).decimals() - 6);
    }

    function _expect(Impact storage im, RegenPrimarySaleV4.Voucher memory v, uint256 amount)
        internal
        view
        returns (Expected memory e)
    {
        uint256 after_ = trwi.collection(uint256(im.uid)).minted + amount;
        e.low = v.pricePerEdition < _floor(im.uid, v.currency);
        e.early = block.timestamp < im.attestedAt + 24 hours;
        e.over = after_ > v.mintCap || after_ > claims[im.uid].maxEditions;
        e.total = amount * v.pricePerEdition;
        e.partnerShare = (e.total * claims[im.uid].partnerFeeBps) / 10_000;
    }

    function _balances(address coin_) internal view returns (uint256[3] memory) {
        MockCoin coin = MockCoin(coin_);
        return [coin.balanceOf(creator), coin.balanceOf(feeRecipient), coin.balanceOf(partner)];
    }

    function wait_(uint256 time) external {
        vm.warp(block.timestamp + bound(time, 1 minutes, 20 hours));
    }

    function withdraw(uint256 seed) external {
        Impact storage im = impacts[seed % impacts.length];
        if (im.withdrawn || seed % 3 != 0) return;
        _withdraw(im.uid);
        im.withdrawn = true;
    }

    function reinstate(uint256 seed) external {
        Impact storage im = impacts[seed % impacts.length];
        if (!im.withdrawn) return;
        vm.prank(admin);
        trwi.reinstate(im.uid);
        im.withdrawn = false;
    }

    function retire(uint256 seed, uint256 amount) external {
        Impact storage im = impacts[seed % impacts.length];
        uint256 bal = trwi.balanceOf(buyer, uint256(im.uid));
        if (bal == 0 || im.withdrawn) return;
        amount = bound(amount, 1, bal);
        vm.prank(buyer);
        trwi.retire(uint256(im.uid), amount, "");
        im.retired += amount;
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 80
/// forge-config: default.invariant.fail-on-revert = true
contract Generation5InvariantsTest is Test {
    Generation5Handler internal h;
    uint256 internal constant EDITION_CAP = 100;

    function setUp() public {
        h = new Generation5Handler();
        bytes4[] memory s = new bytes4[](6);
        s[0] = h.attest.selector;
        s[1] = h.buy.selector;
        s[2] = h.wait_.selector;
        s[3] = h.withdraw.selector;
        s[4] = h.reinstate.selector;
        s[5] = h.retire.selector;
        targetSelector(FuzzSelector({ addr: address(h), selectors: s }));
        targetContract(address(h));
    }

    /// The handler really sells and really is refused, so the counters below mean something.
    function test_HandlerSellsAndIsRefused() public {
        uint256 atFloor = 1 << 16; // picks a price at or above the minimum
        h.buy(atFloor, 0, 1, EDITION_CAP, 0);
        assertEq(h.sales(), 0);
        assertEq(h.refusals(), 1, "before 24 hours");
        h.wait_(20 hours);
        h.wait_(20 hours);
        h.buy(atFloor, 0, 1, EDITION_CAP, 0);
        assertEq(h.sales(), 1);
        h.buy(0, 0, 1, EDITION_CAP, 0);
        assertEq(h.refusals(), 2, "below the minimum");
        assertEq(h.missed() + h.belowFloor() + h.tooEarly() + h.overCap() + h.splitErrors(), 0);
    }

    function invariant_NoSaleBelowTheMinimumPrice() public view {
        assertEq(h.belowFloor(), 0);
    }

    function invariant_NoMintBefore24Hours() public view {
        assertEq(h.tooEarly(), 0);
    }

    function invariant_PayoutsSumToThePayment() public view {
        assertEq(h.splitErrors(), 0);
        for (uint256 i = 0; i < 2; ++i) {
            assertEq(h.coins(i).balanceOf(address(h.saleContract())), 0);
            assertEq(h.coins(i).balanceOf(address(h.token())), 0);
        }
    }

    /// After 24 hours, at or above the minimum and within the caps, only the withdrawn mark stops a sale.
    function invariant_WithdrawnIsTheOnlyStop() public view {
        assertEq(h.afterWithdrawal(), 0);
        assertEq(h.missed(), 0);
    }

    /// Editions never pass the attested count, and the registered terms stay equal to the attestation.
    function invariant_TermsAndEditionsFollowTheAttestation() public view {
        assertEq(h.overCap(), 0);
        for (uint256 i = 0; i < h.count(); ++i) {
            Generation5Handler.Impact memory im = h.impact(i);
            TRWIV5.Claim memory cl = h.claim(im.uid);
            TRWIV5.Collection memory c = h.token().collection(uint256(im.uid));
            assertEq(c.minted, h.token().totalSupply(uint256(im.uid)) + im.retired);
            if (c.minted == 0) continue;
            assertLe(c.minted, cl.maxEditions);
            assertEq(c.maxEditions, cl.maxEditions);
            assertEq(c.creator, cl.creator);
            assertEq(c.partner, cl.partner);
        }
    }
}
