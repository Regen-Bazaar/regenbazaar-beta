CREATE TABLE "partner_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"kind" varchar(10) NOT NULL,
	"answer" varchar(10) NOT NULL,
	"source_ref" jsonb,
	"member_wallet" varchar(42),
	"member_name" text,
	"reason" text,
	"signed_text" text,
	"signature" varchar(132),
	"report_signature" varchar(132),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "impact_submissions" ADD COLUMN "claimed_partner_id" uuid;--> statement-breakpoint
ALTER TABLE "partner_confirmations" ADD CONSTRAINT "partner_confirmations_submission_id_impact_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."impact_submissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_confirmations" ADD CONSTRAINT "partner_confirmations_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_confirmations_submission_idx" ON "partner_confirmations" USING btree ("submission_id");--> statement-breakpoint
ALTER TABLE "impact_submissions" ADD CONSTRAINT "impact_submissions_claimed_partner_id_partners_id_fk" FOREIGN KEY ("claimed_partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;