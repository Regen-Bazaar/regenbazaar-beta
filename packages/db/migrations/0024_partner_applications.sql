CREATE TABLE "partner_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" varchar(42) NOT NULL,
	"name" text NOT NULL,
	"website" text NOT NULL,
	"contact" text NOT NULL,
	"domains" jsonb NOT NULL,
	"who_does" text NOT NULL,
	"countries" text NOT NULL,
	"volume" text NOT NULL,
	"record_url" text NOT NULL,
	"record_check" text NOT NULL,
	"status" varchar(10) DEFAULT 'new' NOT NULL,
	"decided_by" varchar(42),
	"decided_by_name" text,
	"decided_at" timestamp with time zone,
	"reason" text,
	"partner_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_applications" ADD CONSTRAINT "partner_applications_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_applications_wallet_idx" ON "partner_applications" USING btree ("wallet");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_applications_open_idx" ON "partner_applications" USING btree ("wallet") WHERE "partner_applications"."status" in ('new', 'in_review');