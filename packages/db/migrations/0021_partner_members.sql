CREATE TABLE "partner_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"wallet" varchar(42) NOT NULL,
	"role" varchar(10) NOT NULL,
	"name" text NOT NULL,
	"added_by" varchar(42),
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "edition_events" ADD COLUMN "partner_wallet" varchar(42);--> statement-breakpoint
ALTER TABLE "edition_events" ADD COLUMN "partner_paid" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "partner_members" ADD CONSTRAINT "partner_members_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_members_active_idx" ON "partner_members" USING btree ("partner_id","wallet") WHERE removed_at is null;--> statement-breakpoint
CREATE INDEX "partner_members_wallet_idx" ON "partner_members" USING btree ("wallet");