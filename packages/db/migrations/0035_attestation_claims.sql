CREATE TABLE "attestation_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"chain_id" integer NOT NULL,
	"status" varchar(8) NOT NULL,
	"tx_hash" varchar(66),
	"raw_tx" text,
	"terms" jsonb NOT NULL,
	"lease_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attestation_claims" ADD CONSTRAINT "attestation_claims_submission_id_impact_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."impact_submissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attestation_claims_open_idx" ON "attestation_claims" USING btree ("submission_id","chain_id") WHERE "attestation_claims"."status" in ('intent', 'sent');