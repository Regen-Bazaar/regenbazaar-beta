ALTER TABLE "listings" ADD COLUMN "min_price_usd" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "partner_fee_bps" integer;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "royalty_bps" integer;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "resale_fee_bps" integer;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "resale_partner_bps" integer;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "on_sale_from" timestamp with time zone;--> statement-breakpoint
CREATE TABLE "impact_attestations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"chain_id" integer NOT NULL,
	"eas_uid" varchar(66) NOT NULL,
	"tx_hash" varchar(66) NOT NULL,
	"attested_at" timestamp with time zone NOT NULL,
	"terms" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "impact_attestations" ADD CONSTRAINT "impact_attestations_submission_id_impact_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."impact_submissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "impact_attestations_uid_idx" ON "impact_attestations" USING btree ("chain_id","eas_uid");--> statement-breakpoint
CREATE INDEX "impact_attestations_submission_idx" ON "impact_attestations" USING btree ("submission_id","chain_id");