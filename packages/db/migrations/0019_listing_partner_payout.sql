ALTER TABLE "listings" ADD COLUMN "partner_payout" varchar(42);
--> statement-breakpoint
-- Back-fill: no route has ever edited a partner's payout address, so the current one is the one attested.
UPDATE "listings" SET "partner_payout" = "partners"."payout_address" FROM "partners" WHERE "listings"."partner_id" = "partners"."id" AND "listings"."partner_payout" IS NULL;
