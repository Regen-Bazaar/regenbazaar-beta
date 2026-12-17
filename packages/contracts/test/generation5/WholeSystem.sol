// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { ERC1967Proxy } from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import { SchemaRegistry } from "@ethereum-attestation-service/eas-contracts/SchemaRegistry.sol";
import { EAS } from "@ethereum-attestation-service/eas-contracts/EAS.sol";
import { ISchemaRegistry } from "@ethereum-attestation-service/eas-contracts/ISchemaRegistry.sol";
import { ISchemaResolver } from "@ethereum-attestation-service/eas-contracts/resolver/ISchemaResolver.sol";
import {
    IEAS,
    AttestationRequest,
    AttestationRequestData
} from "@ethereum-attestation-service/eas-contracts/IEAS.sol";
import { AuthorizedAttesterResolverV2 } from "../../src/generation5/AuthorizedAttesterResolverV2.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";
import { RegenMarketplaceV2 } from "../../src/revision4/RegenMarketplaceV2.sol";

interface Hevm {
    function warp(uint256) external;
    function prank(address) external;
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
    function addr(uint256) external returns (address);
}

contract Coin {
    uint8 public immutable decimals;
    mapping(address => uint256) public balanceOf;
    uint256 public totalSupply;

    constructor(uint8 d) {
        decimals = d;
    }

    function give(address to, uint256 a) external {
        require(a < 1e40 && totalSupply < 1e60);
        balanceOf[to] += a;
        totalSupply += a;
    }

    /// Everybody has approved everything: the worst case for a buyer.
    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        balanceOf[f] -= a;
        balanceOf[t] += a;
        return true;
    }
}

/// A holder that may call back into our contracts when editions arrive.
contract Actor {
    address public t;
    bytes public d;

    function arm(address t_, bytes calldata d_) external {
        (t, d) = (t_, d_);
    }

    function go(address to, bytes calldata data) external returns (bool ok, bytes memory out) {
        (ok, out) = to.call(data);
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external returns (bytes4) {
        if (t != address(0)) {
            address x = t;
            t = address(0);
            (bool ok,) = x.call(d);
            ok;
        }
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }
}

/// @dev The whole of generation 5 driven by random calls: records, sales, resales, escrow, retiring, transfers, marks,
///      pauses and calls from inside a delivery, with a model beside it. Every call says what must happen, so a failed
///      assertion is either a wrong contract or a wrong model. Runs in Foundry and, unchanged, in Medusa or Echidna.
contract WholeSystem {
    Hevm constant hevm = Hevm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    uint256 constant PK = 0xA11CE;
    EAS eas;
    AuthorizedAttesterResolverV2 resolver;
    bytes32 schema;
    TRWIV5 trwi;
    address impl;
    RegenPrimarySaleV4 sale;
    RegenMarketplaceV2 market;
    Coin[2] coins;
    Actor[3] actors;
    address constant FEE = address(0xFEE);
    address constant ATT = address(0xA77);
    address constant GUARD = address(0x6A);

    struct Ghost {
        bytes32 uid;
        uint256 at;
        bool out; // withdrawn
        uint256 sold;
        uint256 retired;
        uint256 ivRetired;
    }

    Ghost[] g;
    mapping(bytes32 => TRWIV5.Claim) claims;
    mapping(uint256 => uint256) nonces; // ghost of currentNonce
    uint256 public sales;
    uint256 public resales;

    constructor() {
        SchemaRegistry reg = new SchemaRegistry();
        eas = new EAS(ISchemaRegistry(address(reg)));
        resolver = new AuthorizedAttesterResolverV2(IEAS(address(eas)), address(this));
        schema = reg.register("x", ISchemaResolver(address(resolver)), false);
        impl = address(new TRWIV5());
        trwi = TRWIV5(
            address(
                new ERC1967Proxy(
                    impl, abi.encodeCall(TRWIV5.initialize, (address(this), address(eas), schema))
                )
            )
        );
        sale = new RegenPrimarySaleV4(address(this), address(trwi), FEE);
        market = new RegenMarketplaceV2(address(this), address(trwi), FEE);
        resolver.grantRole(resolver.ATTESTER_ROLE(), ATT);
        trwi.grantRole(trwi.MINTER_ROLE(), address(sale));
        trwi.grantRole(trwi.WITHDRAWER_ROLE(), address(this));
        trwi.grantRole(trwi.GUARDIAN_ROLE(), GUARD);
        sale.grantRole(sale.GUARDIAN_ROLE(), GUARD);
        market.grantRole(market.GUARDIAN_ROLE(), GUARD);
        sale.grantRole(sale.SIGNER_ROLE(), hevm.addr(PK));
        sale.grantRole(sale.SIGNER_ROLE(), address(this));
        coins[0] = new Coin(6);
        coins[1] = new Coin(18);
        for (uint256 i; i < 2; ++i) {
            sale.setCurrencyAllowed(address(coins[i]), true);
            market.setCurrencyAllowed(address(coins[i]), true);
        }
        for (uint256 i; i < 3; ++i) {
            actors[i] = new Actor();
            actors[i].go(address(trwi), abi.encodeCall(trwi.setApprovalForAll, (address(market), true)));
        }
        // start with three sellable impacts: with a partner, without one, not transferable
        uint256 ok = (1 << 32) + (1 << 16);
        attest(ok, 1e24 + 7, 10e6 + 1, 99, [uint16(1000), 500, 500, 500]);
        attest(ok + 1 + (1 << 8), 333, 1, 99, [uint16(0), 333, 77, 0]);
        attest((1 << 32) + 2, 5, 1e6, 9, [uint16(999), 0, 0, 0]);
        hevm.warp(block.timestamp + 25 hours);
    }

    // ---- actions ----

    function attest(uint256 s, uint128 iv, uint64 floor, uint8 eds, uint16[4] memory f) public {
        if (g.length >= 8) return;
        TRWIV5.Claim memory cl;
        cl.creator = address(uint160(0xC0 + s % 3));
        cl.impactValue = iv;
        cl.metadataURI = "ipfs://m";
        cl.proofLevel = uint8(s >> 8) % 6;
        cl.methodologyVersion = "v";
        cl.partner = s % 2 == 0 ? address(0) : address(uint160(0xB0 + (s >> 4) % 2));
        cl.transferable = (s >> 16) % 5 != 0;
        cl.maxEditions = eds % 110;
        cl.minPriceUsd = floor % 1e12;
        cl.partnerFeeBps = f[0] % 1100;
        cl.royaltyBps = f[1] % 1100;
        cl.resaleFeeBps = f[2] % 1100;
        cl.resalePartnerBps = f[3] % 1100;
        if (cl.partner == address(0) && (s >> 24) % 4 != 0) (cl.partnerFeeBps, cl.resalePartnerBps) = (0, 0);
        if ((s >> 32) % 4 != 0) _sane(cl);
        bytes memory full = abi.encode(cl);
        bytes memory flat = new bytes(full.length - 32);
        for (uint256 i; i < flat.length; ++i) {
            flat[i] = full[i + 32];
        }
        hevm.prank(ATT);
        bytes32 uid = eas.attest(
            AttestationRequest(schema, AttestationRequestData(cl.creator, 0, false, bytes32(0), flat, 0))
        );
        claims[uid] = cl;
        g.push(Ghost(uid, block.timestamp, false, 0, 0, 0));
    }

    /// Three of four claims are sellable, or nothing would ever be bought.
    function _sane(TRWIV5.Claim memory cl) internal pure {
        cl.proofLevel = cl.proofLevel % 5;
        if (cl.impactValue == 0) cl.impactValue = 1;
        if (cl.minPriceUsd == 0) cl.minPriceUsd = 1;
        cl.maxEditions = cl.maxEditions % 100 + 1;
        cl.partnerFeeBps = cl.partnerFeeBps % 1001;
        cl.royaltyBps = cl.royaltyBps % 501;
        cl.resaleFeeBps = cl.resaleFeeBps % 501;
        cl.resalePartnerBps = cl.resalePartnerBps % 501;
        if (cl.partner == address(0)) (cl.partnerFeeBps, cl.resalePartnerBps) = (0, 0);
    }

    function wait_(uint32 t) public {
        hevm.warp(block.timestamp + t % 60 hours);
    }

    struct B {
        uint256 payer;
        uint256 creator;
        uint256 fee;
        uint256 partner;
    }

    function _snap(Coin c, address payer, TRWIV5.Claim memory cl) internal view returns (B memory) {
        return B(c.balanceOf(payer), c.balanceOf(cl.creator), c.balanceOf(FEE), c.balanceOf(cl.partner));
    }

    /// A signed voucher, sometimes with one or two fields replaced by anything: the contracts must not trust the signer.
    function buy(uint256 s, uint96 price, uint8[3] memory b, uint256 x) public {
        if (g.length == 0) return;
        RegenPrimarySaleV4.Voucher memory v = _voucher(g[s % g.length], coins[(s >> 8) % 2], price);
        Actor who = actors[(s >> 16) % 3];
        v.recipient = address(who);
        _twist(v, b[0], x);
        _twist(v, b[1], x >> 7);
        (bool known, uint256 at) = _find(v.easUID);
        _redeem(known, g[known ? at : 0], claims[v.easUID], v, _small(b[2], 105), who);
    }

    /// Mostly a handful of editions, sometimes anything up to `max`.
    function _small(uint256 amt, uint256 max) internal pure returns (uint256) {
        return amt < 200 ? amt % 6 : (amt * 7) % max;
    }

    function _find(bytes32 uid) internal view returns (bool, uint256) {
        for (uint256 i; i < g.length; ++i) {
            if (g[i].uid == uid) return (true, i);
        }
        return (false, 0);
    }

    function _voucher(Ghost storage h, Coin coin, uint96 price)
        internal
        view
        returns (RegenPrimarySaleV4.Voucher memory v)
    {
        TRWIV5.Claim memory cl = claims[h.uid];
        v.tokenId = uint256(h.uid);
        v.creator = v.beneficiary = cl.creator;
        v.totalIV = cl.impactValue;
        v.maxEditions = cl.maxEditions;
        v.pricePerEdition = cl.minPriceUsd * 10 ** (coin.decimals() - 6) + price;
        v.currency = address(coin);
        v.easUID = h.uid;
        v.metadataURI = cl.metadataURI;
        v.royaltyBps = cl.royaltyBps;
        v.feeBps = 250;
        v.partner = cl.partner;
        v.partnerFeeBps = cl.partnerFeeBps;
        v.resaleFeeBps = cl.resaleFeeBps;
        v.resalePartnerBps = cl.resalePartnerBps;
        v.mintCap = 100;
        v.nonce = nonces[v.tokenId];
        v.deadline = block.timestamp;
    }

    function _twist(RegenPrimarySaleV4.Voucher memory v, uint8 f, uint256 x) internal view {
        f = (f % 100 + 50) % 100;
        if (f == 0) v.tokenId = x % 2 == 0 ? x : uint256(g[x % g.length].uid);
        if (f == 1) v.creator = address(uint160(x));
        if (f == 2) v.totalIV = x;
        if (f == 3) v.maxEditions = x % 120;
        if (f == 4) v.pricePerEdition = x % (v.pricePerEdition + 2);
        if (f == 5) v.currency = address(uint160(x));
        if (f == 6) v.beneficiary = address(uint160(x));
        if (f == 7) v.recipient = x % 2 == 0 ? address(uint160(x >> 1)) : address(actors[(x >> 1) % 3]);
        if (f == 8) v.easUID = x % 2 == 0 ? bytes32(x) : g[x % g.length].uid;
        if (f == 9) v.metadataURI = "other";
        if (f == 10) v.royaltyBps = uint96(x % 1100);
        if (f == 11) v.feeBps = uint96(x % 1100);
        if (f == 12) v.partner = address(uint160(x % 3 == 0 ? 0 : x));
        if (f == 13) v.partnerFeeBps = uint96(x % 1100);
        if (f == 14) v.resaleFeeBps = uint96(x % 1100);
        if (f == 15) v.resalePartnerBps = uint96(x % 1100);
        if (f == 16) v.mintCap = x % 120;
        if (f == 17) v.nonce = x % 4;
        if (f == 18) v.deadline = x % (2 * block.timestamp);
    }

    function _redeem(
        bool known,
        Ghost storage h,
        TRWIV5.Claim memory cl,
        RegenPrimarySaleV4.Voucher memory v,
        uint256 amount,
        Actor who
    ) internal {
        bytes memory sig;
        {
            (uint8 a, bytes32 b, bytes32 c) = hevm.sign(PK, sale.hashVoucher(v));
            sig = abi.encodePacked(b, c, a);
        }
        if (!known || (v.currency != address(coins[0]) && v.currency != address(coins[1]))) {
            (bool bad,) = who.go(address(sale), abi.encodeCall(sale.redeem, (v, amount, sig)));
            assert(!bad); // coin outside the list, or an attestation that does not exist
            return;
        }
        Coin coin = Coin(v.currency);
        if (v.pricePerEdition < 1e30) coin.give(address(who), amount * v.pricePerEdition);
        B memory b0 = _snap(coin, address(who), cl);
        bool armed = who.t() != address(0) || _armed(v.recipient); // a nested call moves money too
        (bool ok,) = who.go(address(sale), abi.encodeCall(sale.redeem, (v, amount, sig)));
        if (!ok) {
            // I4: an untouched voucher within the caps is refused only for a reason we know
            assert(
                h.out || block.timestamp < h.at + 24 hours || sale.paused() || trwi.paused()
                    || v.recipient != address(who) || !_good(h, cl, v, amount)
            );
            return;
        }
        assert(v.recipient == address(who)); // I16: nobody pays for a wallet other than its own
        ++sales;
        h.sold += amount;
        _terms(h, cl, v, amount);
        if (!armed) _money(cl, v, amount, b0, address(who));
    }

    function _armed(address a) internal view returns (bool) {
        for (uint256 i; i < 3; ++i) {
            if (address(actors[i]) == a) return actors[i].t() != address(0);
        }
        return false;
    }

    function _terms(
        Ghost storage h,
        TRWIV5.Claim memory cl,
        RegenPrimarySaleV4.Voucher memory v,
        uint256 amount
    ) internal view {
        uint256 unit = 10 ** (Coin(v.currency).decimals() - 6);
        assert(!sale.paused() && !trwi.paused());
        assert(amount != 0 && v.easUID == h.uid && v.tokenId == uint256(h.uid)); // I7
        assert(v.pricePerEdition >= cl.minPriceUsd * unit && cl.minPriceUsd != 0); // I1
        assert(block.timestamp >= h.at + 24 hours); // I2
        assert(!h.out); // I15
        assert(h.sold <= cl.maxEditions && h.sold <= 100 && h.sold <= v.mintCap); // I5 I13
        assert(v.nonce == nonces[v.tokenId] && block.timestamp <= v.deadline);
        _attested(cl, v);
    }

    /// What was sold is what was recorded, and no share is above its cap.
    function _attested(TRWIV5.Claim memory cl, RegenPrimarySaleV4.Voucher memory v) internal pure {
        assert(v.creator == cl.creator && v.beneficiary == cl.creator && v.totalIV == cl.impactValue);
        assert(
            v.maxEditions == cl.maxEditions
                && keccak256(bytes(v.metadataURI)) == keccak256(bytes(cl.metadataURI))
        );
        assert(
            v.partner == cl.partner && v.partnerFeeBps == cl.partnerFeeBps && v.royaltyBps == cl.royaltyBps
        );
        assert(v.resaleFeeBps == cl.resaleFeeBps && v.resalePartnerBps == cl.resalePartnerBps);
        assert(cl.proofLevel <= 4 && cl.impactValue != 0);
        assert(cl.royaltyBps <= 1000 && cl.resaleFeeBps <= 1000 && cl.resalePartnerBps <= 1000);
        assert(uint256(cl.royaltyBps) + cl.resaleFeeBps + cl.resalePartnerBps <= 1500);
        assert(v.feeBps <= 1000 && v.partnerFeeBps <= 1000 && uint256(v.feeBps) + v.partnerFeeBps <= 1500);
    }

    function _money(
        TRWIV5.Claim memory cl,
        RegenPrimarySaleV4.Voucher memory v,
        uint256 amount,
        B memory b0,
        address payer
    ) internal view {
        B memory b1 = _snap(Coin(v.currency), payer, cl);
        uint256 total = amount * v.pricePerEdition;
        uint256 p = cl.partner == address(0) ? 0 : b1.partner - b0.partner;
        assert(b0.payer - b1.payer == total);
        assert((b1.creator - b0.creator) + (b1.fee - b0.fee) + p == total); // I3
        assert((b1.creator - b0.creator) * 10_000 >= total * 8_500); // the creator keeps at least 85%
        assert(p == total * cl.partnerFeeBps / 10_000);
        assert(b1.fee - b0.fee == total * v.feeBps / 10_000);
    }

    function _good(Ghost storage h, TRWIV5.Claim memory c, RegenPrimarySaleV4.Voucher memory v, uint256 n)
        internal
        view
        returns (bool)
    {
        if (c.impactValue == 0 || c.maxEditions == 0 || c.maxEditions > 100 || c.minPriceUsd == 0) {
            return false;
        }
        if (c.proofLevel > 4 || c.royaltyBps > 1000 || c.partnerFeeBps > 1000) return false;
        if (c.resaleFeeBps > 1000 || c.resalePartnerBps > 1000) return false;
        if (uint256(c.royaltyBps) + c.resaleFeeBps + c.resalePartnerBps > 1500) return false;
        if (c.partner == address(0) && (c.partnerFeeBps != 0 || c.resalePartnerBps != 0)) return false;
        if (v.feeBps > 1000 || uint256(v.feeBps) + v.partnerFeeBps > 1500) return false;
        if (n == 0 || h.sold + n > c.maxEditions || h.sold + n > v.mintCap) {
            return false;
        }
        if (
            v.tokenId != uint256(h.uid) || v.easUID != h.uid || v.creator != c.creator
                || v.beneficiary != c.creator
        ) return false;
        if (v.totalIV != c.impactValue || v.maxEditions != c.maxEditions || v.royaltyBps != c.royaltyBps) {
            return false;
        }
        if (v.partner != c.partner || v.partnerFeeBps != c.partnerFeeBps || v.resaleFeeBps != c.resaleFeeBps) return false;
        if (
            v.resalePartnerBps != c.resalePartnerBps
                || keccak256(bytes(v.metadataURI)) != keccak256("ipfs://m")
        ) return false;
        if (v.nonce != nonces[v.tokenId] || v.deadline < block.timestamp) return false;
        return v.pricePerEdition >= c.minPriceUsd * 10 ** (Coin(v.currency).decimals() - 6);
    }

    function bump(uint256 s) public {
        if (g.length == 0) return;
        uint256 id = uint256(g[s % g.length].uid);
        sale.bumpNonce(id);
        ++nonces[id];
    }

    function withdraw(uint256 s) public {
        if (g.length == 0 || (s >> 100) % 6 != 0) return;
        Ghost storage h = g[s % g.length];
        if (h.out) return;
        trwi.withdraw(h.uid, "r");
        h.out = true;
    }

    function reinstate(uint256 s) public {
        if (g.length == 0) return;
        Ghost storage h = g[s % g.length];
        if (!h.out) return;
        trwi.reinstate(h.uid);
        h.out = false;
    }

    function pause(uint8 k) public {
        if (k % 32 > 2) return;
        hevm.prank(GUARD);
        if (k % 32 == 0) try trwi.pause() { } catch { }
        if (k % 32 == 1) try sale.pause() { } catch { }
        if (k % 32 == 2) try market.pause() { } catch { }
    }

    function unpause() public {
        if (trwi.paused()) trwi.unpause();
        if (sale.paused()) sale.unpause();
        if (market.paused()) market.unpause();
    }

    function retire(uint256 s, uint8 amt) public {
        if (g.length == 0) return;
        Ghost storage h = g[s % g.length];
        Actor who = actors[(s >> 8) % 3];
        uint256 id = uint256(h.uid);
        uint256 bal = trwi.balanceOf(address(who), id);
        uint256 n = uint256(amt) % (bal + 2);
        (bool ok, bytes memory out) = who.go(address(trwi), abi.encodeCall(trwi.retire, (id, n, "n")));
        assert(ok == (n != 0 && n <= bal && !h.out)); // also while paused
        if (!ok) return;
        uint256 no = abi.decode(out, (uint256));
        h.retired += n;
        h.ivRetired += trwi.statement(no).impactValue;
    }

    function move(uint256 s, uint8 amt) public {
        if (g.length == 0) return;
        Ghost storage h = g[s % g.length];
        Actor a = actors[(s >> 8) % 3];
        Actor b = actors[(s >> 16) % 3];
        uint256 bal = trwi.balanceOf(address(a), uint256(h.uid));
        if (bal == 0) return;
        uint256 n = uint256(amt) % bal + 1;
        (bool ok,) = a.go(
            address(trwi),
            abi.encodeCall(trwi.safeTransferFrom, (address(a), address(b), uint256(h.uid), n, ""))
        );
        assert(ok == claims[h.uid].transferable);
    }

    function steal(uint256 s) public {
        if (g.length == 0) return;
        Actor a = actors[(s >> 8) % 3];
        Actor b = actors[((s >> 8) + 1) % 3];
        uint256 id = uint256(g[s % g.length].uid);
        if (trwi.balanceOf(address(a), id) == 0) return;
        (bool ok,) =
            b.go(address(trwi), abi.encodeCall(trwi.safeTransferFrom, (address(a), address(b), id, 1, "")));
        assert(!ok);
    }

    function list(uint256 s, uint8 amt, uint96 price) public {
        if (g.length == 0) return;
        Ghost storage h = g[s % g.length];
        Actor a = actors[(s >> 8) % 3];
        uint256 bal = trwi.balanceOf(address(a), uint256(h.uid));
        uint256 n = uint256(amt) % (bal + 2);
        bool ok = _list(a, uint256(h.uid), n, price, address(coins[(s >> 16) % 2]));
        assert(
            ok
                == (n != 0 && n <= bal && price != 0 && !h.out && claims[h.uid].transferable
                        && !market.paused())
        );
    }

    function _list(Actor a, uint256 id, uint256 n, uint256 price, address coin) internal returns (bool ok) {
        (ok,) = a.go(address(market), abi.encodeCall(market.list, (id, n, price, coin)));
    }

    struct L {
        address seller;
        uint256 tok;
        uint256 rem;
        uint256 price;
        Coin coin;
        bool active;
    }

    function _listing(uint256 id) internal view returns (L memory l) {
        address cur;
        (l.seller, l.tok, l.rem, l.price, cur, l.active) = market.listings(id);
        l.coin = Coin(cur);
    }

    function buyListed(uint256 s, uint8 amt) public {
        if (market.nextListingId() == 1) return;
        uint256 id = 1 + s % (market.nextListingId() - 1);
        L memory l = _listing(id);
        Actor who = actors[(s >> 128) % 3];
        uint256 n = uint256(amt) % (l.rem + 2);
        l.coin.give(address(who), n * l.price);
        bool armed = who.t() != address(0);
        B memory b0 = _snap(l.coin, address(who), claims[bytes32(l.tok)]);
        uint256 s0 = l.coin.balanceOf(l.seller);
        (bool ok,) = who.go(address(market), abi.encodeCall(market.buy, (id, n)));
        assert(
            ok == (l.active && n != 0 && n <= l.rem && !trwi.withdrawnUID(bytes32(l.tok)) && !market.paused())
        );
        if (!ok) return;
        ++resales;
        if (!armed && l.seller != address(who)) _resaleMoney(l, n * l.price, s0, b0, address(who));
    }

    function _resaleMoney(L memory l, uint256 total, uint256 s0, B memory b0, address who) internal view {
        TRWIV5.Claim memory cl = claims[bytes32(l.tok)];
        B memory b1 = _snap(l.coin, who, cl);
        uint256 got = l.coin.balanceOf(l.seller) - s0;
        uint256 p = cl.partner == address(0) ? 0 : b1.partner - b0.partner;
        assert(b0.payer - b1.payer == total);
        assert(got + (b1.creator - b0.creator) + (b1.fee - b0.fee) + p == total);
        assert(got * 10_000 >= total * 8_500);
        assert(b1.creator - b0.creator == total * cl.royaltyBps / 10_000);
        assert(b1.fee - b0.fee == total * cl.resaleFeeBps / 10_000);
        assert(p == (cl.partner == address(0) ? 0 : total * cl.resalePartnerBps / 10_000));
    }

    function cancel(uint256 s, bool other) public {
        if (market.nextListingId() == 1) return;
        uint256 id = 1 + s % (market.nextListingId() - 1);
        L memory l = _listing(id);
        Actor who = other ? actors[(s >> 128) % 3] : Actor(l.seller);
        bool armed = Actor(l.seller).t() != address(0);
        uint256 b0 = trwi.balanceOf(l.seller, l.tok);
        (bool ok,) = who.go(address(market), abi.encodeCall(market.cancel, (id)));
        assert(ok == (l.active && address(who) == l.seller)); // I8: also paused, also withdrawn
        if (ok && !armed) assert(trwi.balanceOf(l.seller, l.tok) == b0 + l.rem);
    }

    /// Anybody tries every privileged function, with any arguments: none may go through.
    function usurp(uint8 k, uint256 s, address any, bytes32 role) public {
        address[4] memory ts = [address(trwi), address(sale), address(market), address(resolver)];
        Actor who = actors[s % 3];
        address to = ts[(s >> 8) % 4];
        bytes32 uid = g[(s >> 16) % g.length].uid;
        uint256 mine = (s >> 24) % 2; // half of the role calls are about the caller itself
        address whom = mine == 0 ? address(who) : any;
        role = s % 2 == 0
            ? role
            : [bytes32(0), keccak256("GUARDIAN_ROLE"), keccak256("SIGNER_ROLE")][(s >> 32) % 3];
        bytes memory data;
        k = k % 12;
        if (k == 0) data = abi.encodeCall(trwi.grantRole, (role, whom));
        if (k == 1) {
            data = abi.encodeCall(trwi.revokeRole, (role, (s >> 40) % 2 == 0 ? address(this) : GUARD));
        }
        if (k == 2) data = abi.encodeCall(trwi.pause, ());
        if (k == 3) data = abi.encodeCall(trwi.unpause, ());
        if (k == 4) data = abi.encodeCall(sale.setFeeRecipient, (whom));
        if (k == 5) data = abi.encodeCall(sale.setCurrencyAllowed, (address(coins[s % 2]), false));
        if (k == 6) (to, data) = (address(sale), abi.encodeCall(sale.bumpNonce, (uint256(uid))));
        if (k == 7) (to, data) = (address(trwi), abi.encodeCall(trwi.withdraw, (uid, "x")));
        if (k == 8) (to, data) = (address(trwi), abi.encodeCall(trwi.reinstate, (uid)));
        if (k == 9) (to, data) = (address(trwi), abi.encodeCall(trwi.upgradeToAndCall, (impl, "")));
        if (k == 10) (to, data) = (address(trwi), abi.encodeCall(trwi.mint, (_p(uid), address(who), 1)));
        if (k == 11) {
            (to, data) = (address(trwi), abi.encodeCall(trwi.initialize, (whom, address(eas), schema)));
        }
        (bool ok,) = who.go(to, data);
        assert(!ok);
    }

    /// Re-enter the marketplace or the sale during the next delivery.
    function armCallback(uint256 s) public {
        if (g.length == 0) return;
        Actor a = actors[s % 3];
        uint256 k = (s >> 8) % 3;
        uint256 id = 1 + (s >> 16) % market.nextListingId();
        if (k == 0) a.arm(address(market), abi.encodeCall(market.cancel, (id)));
        if (k == 1) a.arm(address(market), abi.encodeCall(market.buy, (id, 1)));
        if (k == 2) {
            a.arm(address(trwi), abi.encodeCall(trwi.mint, (_p(g[s % g.length].uid), address(a), 1)));
        }
    }

    function _p(bytes32 uid) internal view returns (TRWIV5.MintParams memory) {
        TRWIV5.Claim memory c = claims[uid];
        return TRWIV5.MintParams(
            uint256(uid),
            c.creator,
            c.impactValue,
            c.maxEditions,
            uid,
            c.metadataURI,
            c.partner,
            c.royaltyBps,
            c.resaleFeeBps,
            c.resalePartnerBps
        );
    }

    // ---- state checks ----

    function check() public view {
        for (uint256 i; i < g.length; ++i) {
            Ghost storage h = g[i];
            uint256 id = uint256(h.uid);
            TRWIV5.Claim memory cl = claims[h.uid];
            TRWIV5.Collection memory c = trwi.collection(id);
            assert(c.minted == h.sold); // nothing minted outside a paid sale
            assert(c.minted == trwi.totalSupply(id) + h.retired && trwi.retiredEditions(id) == h.retired); // I5
            uint256 sum = trwi.balanceOf(address(market), id);
            assert(h.ivRetired <= cl.impactValue); // I14
            assert(trwi.withdrawnUID(h.uid) == h.out);
            if (c.maxEditions != 0) {
                assert(
                    c.creator == cl.creator && c.totalIV == cl.impactValue && c.maxEditions == cl.maxEditions
                ); // I6
                assert(
                    c.partner == cl.partner && c.royaltyBps == cl.royaltyBps
                        && c.transferable == cl.transferable
                );
                assert(
                    c.resaleFeeBps == cl.resaleFeeBps && c.resalePartnerBps == cl.resalePartnerBps
                        && c.easUID == h.uid
                );
            }
            uint256 listed;
            for (uint256 l = 1; l < market.nextListingId(); ++l) {
                (, uint256 tok, uint256 rem,,, bool active) = market.listings(l);
                if (tok == id) listed += rem;
                assert(active == (rem != 0));
            }
            assert(listed == sum); // I8
        }
        for (uint256 k; k < 2; ++k) {
            assert(coins[k].balanceOf(address(sale)) == 0);
            assert(coins[k].balanceOf(address(market)) == 0);
            assert(coins[k].balanceOf(address(trwi)) == 0); // I3
        }
        // I10: nobody but us holds the rights, whatever was called
        for (uint256 i; i < 3; ++i) {
            address a = address(actors[i]);
            assert(
                !trwi.hasRole(0x00, a) && !trwi.hasRole(trwi.MINTER_ROLE(), a)
                    && !trwi.hasRole(trwi.UPGRADER_ROLE(), a)
            );
            assert(!sale.hasRole(0x00, a) && !sale.hasRole(sale.SIGNER_ROLE(), a) && !market.hasRole(0x00, a));
            assert(!resolver.hasRole(0x00, a) && !resolver.hasRole(resolver.ATTESTER_ROLE(), a));
        }
        assert(sale.feeRecipient() == FEE && market.feeRecipient() == FEE);
    }

    /// The same checks as a transaction, so the fuzzer puts them between other calls.
    function state() public {
        check();
        emit Seen(sales, resales);
    }

    event Seen(uint256 sales, uint256 resales);

    /// How many sales and resales went through, to show that a run was not empty.
    function reach() public view returns (uint256, uint256) {
        return (sales, resales);
    }
}
