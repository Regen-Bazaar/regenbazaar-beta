CREATE TABLE "partner_wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"network" varchar(30) DEFAULT 'all' NOT NULL,
	"address" varchar(42) NOT NULL,
	"previous_address" varchar(42),
	"kind" varchar(10) NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"asked_by" varchar(42) NOT NULL,
	"asked_by_name" text NOT NULL,
	"signed" jsonb NOT NULL,
	"wallet_proof" jsonb,
	"confirmed_by" varchar(42),
	"confirmed_by_name" text,
	"confirmed_at" timestamp with time zone,
	"valid_from" timestamp with time zone,
	"closed_by" varchar(42),
	"closed_by_name" text,
	"closed_at" timestamp with time zone,
	"closed_reason" text,
	"applied_at" timestamp with time zone,
	"replaced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_wallets" ADD CONSTRAINT "partner_wallets_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_wallets_partner_idx" ON "partner_wallets" USING btree ("partner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_wallets_open_idx" ON "partner_wallets" USING btree ("partner_id","network") WHERE "partner_wallets"."status" in ('pending', 'confirmed');