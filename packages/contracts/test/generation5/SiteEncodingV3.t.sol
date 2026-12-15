// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { DeployGeneration5 } from "../../script/DeployGeneration5.s.sol";

/// @dev Signing-format guard for generation 5. The expected values were computed with viem (the site's library)
///      from the plain field lists, not with these contracts. The site's generation 5 signer must reproduce them.
contract SiteEncodingV3Test is Test {
    address internal constant SALE = 0x00000000000000000000000000000000000CA1e4;
    bytes32 internal constant UID = 0x4444444444444444444444444444444444444444444444444444444444444444;
    bytes32 internal constant SITE_VOUCHER_DIGEST = 0xd35cc6f280693f16e62abd119c6cb3efc8dbfacf15724b975394be53f5350a9b;
    bytes32 internal constant SITE_CLAIM_HASH = 0xa55a9cd671982398432a00f8987ffc12273c31f437e9f99b2f942fb24f495c67;
    string internal constant URI = "ipfs://bafy-fisherman's \"village\"";

    function test_VoucherDigest_MatchesViem() public {
        vm.chainId(31337);
        deployCodeTo("RegenPrimarySaleV4.sol:RegenPrimarySaleV4", abi.encode(address(1), address(2), address(3)), SALE);
        RegenPrimarySaleV4.Voucher memory v = RegenPrimarySaleV4.Voucher({
            tokenId: uint256(UID),
            creator: 0x1111111111111111111111111111111111111111,
            totalIV: 1234 ether,
            maxEditions: 100,
            pricePerEdition: 10_000_000,
            currency: 0x2222222222222222222222222222222222222222,
            beneficiary: 0x1111111111111111111111111111111111111111,
            recipient: 0x7777777777777777777777777777777777777777,
            easUID: UID,
            metadataURI: URI,
            royaltyBps: 250,
            feeBps: 250,
            partner: 0x5555555555555555555555555555555555555555,
            partnerFeeBps: 500,
            resaleFeeBps: 250,
            resalePartnerBps: 250,
            mintCap: 25,
            nonce: 3,
            deadline: 1_900_000_000
        });
        assertEq(RegenPrimarySaleV4(SALE).hashVoucher(v), SITE_VOUCHER_DIGEST);
    }

    function test_ClaimEncoding_MatchesViemAndDecodes() public {
        bytes memory data = bytes.concat(
            abi.encode(
                0x1111111111111111111111111111111111111111,
                uint256(1234 ether),
                uint256(14 * 32), // offset of metadataURI
                uint8(2),
                uint256(14 * 32 + 96), // offset of methodologyVersion
                0x6666666666666666666666666666666666666666,
                0x5555555555555555555555555555555555555555,
                true
            ),
            abi.encode(uint256(100), uint256(5_000_000), uint96(500), uint96(250), uint96(250), uint96(250)),
            abi.encode(bytes(URI).length),
            bytes.concat(bytes(URI), new bytes(64 - bytes(URI).length)),
            abi.encode(uint256(4)),
            bytes32("v0.2")
        );
        assertEq(keccak256(data), SITE_CLAIM_HASH);
        TRWIV5.Claim memory cl = new TRWIV5().decodeClaim(data);
        assertEq(cl.metadataURI, URI);
        assertEq(cl.methodologyVersion, "v0.2");
        assertEq(cl.partner, 0x5555555555555555555555555555555555555555);
        assertEq(cl.maxEditions, 100);
        assertEq(cl.minPriceUsd, 5_000_000);
        assertEq(cl.partnerFeeBps, 500);
        assertEq(cl.royaltyBps, 250);
        assertEq(cl.resaleFeeBps, 250);
        assertEq(cl.resalePartnerBps, 250);
    }

    function test_SchemaText() public {
        assertEq(
            new DeployGeneration5().IMPACT_CLAIM_V3_SCHEMA(),
            "address creator,uint256 impactValue,string metadataURI,uint8 proofLevel,string methodologyVersion,address validator,address partner,bool transferable,uint256 maxEditions,uint256 minPriceUsd,uint96 partnerFeeBps,uint96 royaltyBps,uint96 resaleFeeBps,uint96 resalePartnerBps"
        );
    }
}
