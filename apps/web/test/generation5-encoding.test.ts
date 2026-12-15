// The site's generation 5 encoding must reproduce the vector in packages/contracts/test/generation5/SiteEncodingV3.t.sol
// (values computed with viem from the plain field lists). If this test and that Solidity test disagree, the site would
// sign vouchers or attest claims the contracts read differently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashTypedData, keccak256, zeroAddress } from "viem";
import { IMPACT_CLAIM_V3_SCHEMA, MINT_DELAY_SECONDS, encodeImpactClaimV3, minPriceFor, onSaleFromSeconds, saleTermsError, tokenIdFromUid } from "../src/lib/generation5";
import { VOUCHER_TYPES_V3 } from "../src/lib/onchain";

const SALE = "0x00000000000000000000000000000000000CA1e4" as const;
const UID = ("0x" + "44".repeat(32)) as `0x${string}`;
const URI = `ipfs://bafy-fisherman's "village"`;
const PARTNER = "0x5555555555555555555555555555555555555555" as const;
const terms = { maxEditions: 100, minPriceUsd: 5_000_000n, partnerFeeBps: 500, royaltyBps: 250, resaleFeeBps: 250, resalePartnerBps: 250 };

test("voucher digest matches the Solidity vector", () => {
  const digest = hashTypedData({
    domain: { name: "RegenPrimarySale", version: "4", chainId: 31337, verifyingContract: SALE },
    types: VOUCHER_TYPES_V3,
    primaryType: "Voucher",
    message: {
      tokenId: BigInt(UID),
      creator: "0x1111111111111111111111111111111111111111",
      totalIV: 1234n * 10n ** 18n,
      maxEditions: 100n,
      pricePerEdition: 10_000_000n,
      currency: "0x2222222222222222222222222222222222222222",
      beneficiary: "0x1111111111111111111111111111111111111111",
      recipient: "0x7777777777777777777777777777777777777777",
      easUID: UID,
      metadataURI: URI,
      royaltyBps: 250n,
      feeBps: 250n,
      partner: PARTNER,
      partnerFeeBps: 500n,
      resaleFeeBps: 250n,
      resalePartnerBps: 250n,
      mintCap: 25n,
      nonce: 3n,
      deadline: 1_900_000_000n,
    },
  });
  assert.equal(digest, "0xd35cc6f280693f16e62abd119c6cb3efc8dbfacf15724b975394be53f5350a9b");
});

test("claim encoding matches the Solidity vector", () => {
  const data = encodeImpactClaimV3("0x1111111111111111111111111111111111111111", 1234n * 10n ** 18n, URI, {
    proofLevel: 2,
    methodologyVersion: "v0.2",
    validator: "0x6666666666666666666666666666666666666666",
    partner: PARTNER,
    transferable: true,
    terms,
  });
  assert.equal(keccak256(data), "0xa55a9cd671982398432a00f8987ffc12273c31f437e9f99b2f942fb24f495c67");
});

test("schema text is the registered one", () => {
  assert.equal(
    IMPACT_CLAIM_V3_SCHEMA,
    "address creator,uint256 impactValue,string metadataURI,uint8 proofLevel,string methodologyVersion,address validator,address partner,bool transferable,uint256 maxEditions,uint256 minPriceUsd,uint96 partnerFeeBps,uint96 royaltyBps,uint96 resaleFeeBps,uint96 resalePartnerBps",
  );
});

test("token number is the UID as exact text, 78 digits survive", () => {
  const max = ("0x" + "ff".repeat(32)) as `0x${string}`;
  assert.equal(tokenIdFromUid(max), (2n ** 256n - 1n).toString());
  assert.equal(tokenIdFromUid(max).length, 78);
  assert.equal(BigInt(tokenIdFromUid(UID)), BigInt(UID));
  assert.throws(() => tokenIdFromUid("0x1234"));
  assert.throws(() => tokenIdFromUid("nope"));
});

test("terms the sale contract would refuse are refused before attesting", () => {
  assert.equal(saleTermsError(PARTNER, terms), null);
  assert.ok(saleTermsError(PARTNER, { ...terms, maxEditions: 0 }));
  assert.ok(saleTermsError(PARTNER, { ...terms, maxEditions: 101 }));
  assert.ok(saleTermsError(PARTNER, { ...terms, minPriceUsd: 0n }));
  assert.ok(saleTermsError(PARTNER, { ...terms, partnerFeeBps: 1001 }));
  assert.ok(saleTermsError(PARTNER, { ...terms, royaltyBps: 600, resaleFeeBps: 600, resalePartnerBps: 600 }));
  assert.ok(saleTermsError(zeroAddress, terms)); // partner share without a partner
  assert.equal(saleTermsError(zeroAddress, { ...terms, partnerFeeBps: 0, resalePartnerBps: 0 }), null);
  assert.ok(saleTermsError(PARTNER, { ...terms, maxEditions: 1.5 }));
  assert.throws(() => encodeImpactClaimV3("0x1111111111111111111111111111111111111111", 1n, "ipfs://x", { proofLevel: 1, methodologyVersion: "v0.2", validator: zeroAddress, partner: PARTNER, transferable: true, terms: { ...terms, minPriceUsd: 0n } }));
});

test("minimum price is half the listing price, never zero; sales open 24 hours after the record", () => {
  assert.equal(minPriceFor(10_000_000n), 5_000_000n);
  assert.equal(minPriceFor(1n), 1n);
  assert.equal(onSaleFromSeconds(1_000), 1_000 + MINT_DELAY_SECONDS);
  assert.equal(MINT_DELAY_SECONDS, 86_400);
});
