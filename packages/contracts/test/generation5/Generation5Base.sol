// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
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

contract MockCoin is ERC20 {
    uint8 private immutable _dec;

    constructor(uint8 dec) ERC20("Mock USD", "mUSD") {
        _dec = dec;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev Generation 5 against a REAL EAS + SchemaRegistry and the unchanged RegenMarketplaceV2. `admin` stands in
///      for the timelock (the timelock itself is exercised in DeployGeneration5.t.sol).
abstract contract Generation5Base is Test {
    string internal constant SCHEMA_V3 =
        "address creator,uint256 impactValue,string metadataURI,uint8 proofLevel,string methodologyVersion,address validator,address partner,bool transferable,uint256 maxEditions,uint256 minPriceUsd,uint96 partnerFeeBps,uint96 royaltyBps,uint96 resaleFeeBps,uint96 resalePartnerBps";

    SchemaRegistry internal registry;
    EAS internal eas;
    AuthorizedAttesterResolverV2 internal resolver;
    bytes32 internal schemaUID;
    TRWIV5 internal trwi;
    RegenPrimarySaleV4 internal sale;
    RegenMarketplaceV2 internal market;
    MockCoin internal usd;

    address internal admin = makeAddr("admin");
    address internal attester = makeAddr("attester");
    address internal withdrawer = makeAddr("withdrawer");
    address internal guardian = makeAddr("guardian");
    address internal feeRecipient = makeAddr("feeRecipient");
    address internal creator = makeAddr("creator");
    address internal partner = makeAddr("partner");
    address internal validator = makeAddr("validator");
    address internal buyer = makeAddr("buyer");
    address internal buyer2 = makeAddr("buyer2");
    address internal stranger = makeAddr("stranger");
    address internal signer;
    uint256 internal signerPk;

    uint256 internal constant IV = 1000 ether;
    uint256 internal constant EDITIONS = 100;
    uint256 internal constant PRICE = 10e6; // 10 USD
    uint256 internal constant FLOOR = 5e6; // 5 USD
    string internal constant URI = "ipfs://meta1";
    string internal constant METHOD = "v0.2";

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        (signer, signerPk) = makeAddrAndKey("signer");
        registry = new SchemaRegistry();
        eas = new EAS(ISchemaRegistry(address(registry)));
        resolver = new AuthorizedAttesterResolverV2(IEAS(address(eas)), admin);
        schemaUID = registry.register(SCHEMA_V3, ISchemaResolver(address(resolver)), false);
        usd = new MockCoin(6);

        trwi = TRWIV5(
            address(
                new ERC1967Proxy(
                    address(new TRWIV5()), abi.encodeCall(TRWIV5.initialize, (admin, address(eas), schemaUID))
                )
            )
        );
        sale = new RegenPrimarySaleV4(admin, address(trwi), feeRecipient);
        market = new RegenMarketplaceV2(admin, address(trwi), feeRecipient);

        vm.startPrank(admin);
        resolver.grantRole(resolver.ATTESTER_ROLE(), attester);
        trwi.grantRole(trwi.MINTER_ROLE(), address(sale));
        trwi.grantRole(trwi.WITHDRAWER_ROLE(), withdrawer);
        trwi.grantRole(trwi.GUARDIAN_ROLE(), guardian);
        trwi.grantRole(trwi.UPGRADER_ROLE(), admin);
        sale.grantRole(sale.SIGNER_ROLE(), signer);
        sale.grantRole(sale.GUARDIAN_ROLE(), guardian);
        market.grantRole(market.GUARDIAN_ROLE(), guardian);
        sale.setCurrencyAllowed(address(usd), true);
        market.setCurrencyAllowed(address(usd), true);
        vm.stopPrank();
    }

    // ---- attestations ----

    function _claim(address partner_) internal view returns (TRWIV5.Claim memory) {
        return TRWIV5.Claim({
            creator: creator,
            impactValue: IV,
            metadataURI: URI,
            proofLevel: 2,
            methodologyVersion: METHOD,
            validator: validator,
            partner: partner_,
            transferable: true,
            maxEditions: EDITIONS,
            minPriceUsd: FLOOR,
            partnerFeeBps: partner_ == address(0) ? 0 : 500,
            royaltyBps: 250,
            resaleFeeBps: 250,
            resalePartnerBps: partner_ == address(0) ? 0 : 250
        });
    }

    /// @dev The flat encoding EAS stores: the struct encoding without its leading offset word.
    function _encode(TRWIV5.Claim memory cl) internal pure returns (bytes memory data) {
        bytes memory full = abi.encode(cl);
        data = new bytes(full.length - 32);
        for (uint256 i = 0; i < data.length; ++i) {
            data[i] = full[i + 32];
        }
    }

    function _request(bytes32 schema, bytes memory data, uint64 expiration, bool revocable)
        internal
        view
        returns (AttestationRequest memory)
    {
        return AttestationRequest({
            schema: schema,
            data: AttestationRequestData({
                recipient: creator,
                expirationTime: expiration,
                revocable: revocable,
                refUID: bytes32(0),
                data: data,
                value: 0
            })
        });
    }

    /// @dev Attested now; on sale in 24 hours.
    function _attestNow(TRWIV5.Claim memory cl) internal returns (bytes32 uid) {
        vm.prank(attester);
        uid = eas.attest(_request(schemaUID, _encode(cl), 0, false));
    }

    /// @dev Attested and already on sale.
    function _attest(TRWIV5.Claim memory cl) internal returns (bytes32 uid) {
        uid = _attestNow(cl);
        vm.warp(block.timestamp + 24 hours);
    }

    function _attest(address partner_) internal returns (bytes32) {
        return _attest(_claim(partner_));
    }

    // ---- vouchers ----

    function _voucher(bytes32 uid, TRWIV5.Claim memory cl)
        internal
        view
        returns (RegenPrimarySaleV4.Voucher memory)
    {
        return RegenPrimarySaleV4.Voucher({
            tokenId: uint256(uid),
            creator: cl.creator,
            totalIV: cl.impactValue,
            maxEditions: cl.maxEditions,
            pricePerEdition: PRICE,
            currency: address(usd),
            beneficiary: cl.creator,
            recipient: address(0),
            easUID: uid,
            metadataURI: cl.metadataURI,
            royaltyBps: cl.royaltyBps,
            feeBps: 250,
            partner: cl.partner,
            partnerFeeBps: cl.partnerFeeBps,
            resaleFeeBps: cl.resaleFeeBps,
            resalePartnerBps: cl.resalePartnerBps,
            mintCap: cl.maxEditions,
            nonce: 0,
            deadline: block.timestamp + 10 minutes
        });
    }

    function _voucher(bytes32 uid, address partner_) internal view returns (RegenPrimarySaleV4.Voucher memory) {
        return _voucher(uid, _claim(partner_));
    }

    function _signWith(RegenPrimarySaleV4.Voucher memory v, uint256 pk) internal view returns (bytes memory) {
        (uint8 vv, bytes32 r, bytes32 s) = vm.sign(pk, sale.hashVoucher(v));
        return abi.encodePacked(r, s, vv);
    }

    function _fund(address payer, RegenPrimarySaleV4.Voucher memory v, uint256 amount) internal {
        uint256 total = amount * v.pricePerEdition;
        MockCoin(v.currency).mint(payer, total);
        vm.prank(payer);
        MockCoin(v.currency).approve(address(sale), total);
    }

    function _redeem(address payer, RegenPrimarySaleV4.Voucher memory v, uint256 amount) internal {
        bytes memory sig = _signWith(v, signerPk);
        _fund(payer, v, amount);
        vm.prank(payer);
        sale.redeem(v, amount, sig);
    }

    /// @dev A voucher correctly signed by the signer key must still be refused, and nothing moves.
    function _refused(RegenPrimarySaleV4.Voucher memory v, uint256 amount, bytes4 err) internal {
        bytes memory sig = _signWith(v, signerPk);
        _fund(buyer, v, amount);
        uint256 before = MockCoin(v.currency).balanceOf(buyer);
        uint256 minted = trwi.collection(v.tokenId).minted;
        vm.expectRevert(err);
        vm.prank(buyer);
        sale.redeem(v, amount, sig);
        assertEq(MockCoin(v.currency).balanceOf(buyer), before);
        assertEq(trwi.collection(v.tokenId).minted, minted);
    }

    /// @dev Attest + first sale of `amount` editions to `buyer`.
    function _issue(address partner_, uint256 amount) internal returns (bytes32 uid) {
        uid = _attest(partner_);
        _redeem(buyer, _voucher(uid, partner_), amount);
    }

    function _withdraw(bytes32 uid) internal {
        vm.prank(withdrawer);
        trwi.withdraw(uid, "ipfs://reason");
    }
}
