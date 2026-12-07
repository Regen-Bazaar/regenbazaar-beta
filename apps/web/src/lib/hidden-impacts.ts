// Test impacts kept off every public list and count (owner decisions 06.12 and 07.12.2026): exact copies of one test
// impact, and every impact whose title says it is a test. A title is fixed in the token's metadata, so it cannot be
// renamed. Their own pages, the purchase record and buyers'
// holdings are unchanged; only the marketplace, home, ranks, creator profiles and the public APIs skip them.
import { notInArray } from "drizzle-orm";
import { impactSubmissions } from "@rb/db/schema";

export const HIDDEN_FROM_LISTS: string[] = [
  // "Beach cleanup and mangrove planting, Da Nang" (1,500 mangroves, 420 kg): 8 copies; cf77de9a stays listed
  "616daf7e-f313-4898-bd20-270fd9371064",
  "63a54482-8b9b-40f9-a74a-ea7823ae78ba",
  "40081fdb-307b-48dd-b044-5f62174be449",
  "60b603e5-c745-4928-a8d8-7beed79c438b",
  "1e66756d-9e49-48db-b522-2c79272e4def",
  "f18c08bb-53e5-4fe9-ac12-955e64e22e31",
  "f0dc9453-d5bb-4c40-aa24-5a2adf30231c", // (rehearsal 2)
  "e0f08a6b-2556-4ab0-acbe-ef1d62c305ad", // (rehearsal 1)
  // "Beach reforestation & cleanup — Koh Phangan": second copy; cd0f793c stays listed
  "2c939b78-12ba-4157-9e22-3f9efe1113fe",
  // "TEST Org (partner share test)", one per network
  "f1171188-87e8-4988-9a50-f9192610c8b6",
  "c01be4d3-df14-4a4e-b244-a33489adb95d",
  "605c4aba-ef48-44e9-a5a4-c8b9ac03147e",
  // "(test data)" titles of September 2026
  "d8b67774-dec2-407e-b5ba-6a4a3a098e4e",
  "b39e2b89-74a9-41ec-807a-e29135cfb62f",
  "d64ceddb-be0e-42b1-848d-f092f2c876b0",
  "ce2497a0-f2da-459d-be3e-fab1d0a7bb93",
  "ab2e84cd-1040-4b27-a6ca-d681b7438370",
  "4b5a97bb-4612-4580-a995-ce98cb949f6e",
  "2fb63787-d853-49de-9275-1fcc95ad36be",
  "b86d784c-b5c3-4d74-8091-b5fd8ecb7ed7",
  "5ba3644c-f966-4764-8a58-53abc24a2ce7",
  "12d4ed94-0293-44ff-93a2-aaa8b53280bf",
  "3e42a06d-88fe-4c82-9f99-e69682306b51",
  "086f29e5-099a-4a64-b1aa-e7f40b25d3fe",
  "66880e14-9d84-45a6-800a-9d2d95842e11",
  // "TEST e2e ..." of the release checks, December 2026
  "c33a4fcb-0531-48c1-b801-c89e0aa84ea4",
  "81771aa4-ccf2-4d60-8418-39aa0f3d8936",
  "4f3770ab-b321-4329-bdfa-c3e3e7e56797",
  "b4117635-8ebb-4178-a9c7-35529a541cdb",
  "1a3aad30-9f7e-4f1f-b603-2b07ffdf1b58",
  "927ef720-6c2c-438c-8d06-2ddf7a46987c",
  "1292ea1a-a844-4bd7-9ee7-fbeef14a9d04",
  "7e54e876-ee0c-4716-85ea-e4f5fb7ec353",
  "639f50ef-876d-4912-9d41-308ca401993c",
  "d7ad1ad9-1b2e-4bd6-93c2-4c7a5930f0cf",
];

/** Where clause: the impact is not one of the hidden test copies. */
export const notHidden = () => notInArray(impactSubmissions.id, HIDDEN_FROM_LISTS);
