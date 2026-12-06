// Test impacts kept off every public list and count (owner decision 06.12.2026): exact copies of one test impact
// and the impacts of the partner-share test organisation. Their own pages, the purchase record and buyers'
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
];

/** Where clause: the impact is not one of the hidden test copies. */
export const notHidden = () => notInArray(impactSubmissions.id, HIDDEN_FROM_LISTS);
