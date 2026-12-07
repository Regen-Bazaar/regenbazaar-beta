CREATE TABLE "external_cleanup_photos" (
	"cid" varchar(128) PRIMARY KEY NOT NULL,
	"cleanup_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_cleanups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" varchar(40) NOT NULL,
	"chain_id" integer NOT NULL,
	"contract" varchar(42) NOT NULL,
	"submission_id" numeric(78, 0) NOT NULL,
	"state" varchar(12) DEFAULT 'reserved' NOT NULL,
	"impact_id" uuid,
	"submitter" varchar(42) NOT NULL,
	"owner_wallet" varchar(42),
	"photo_cids" jsonb NOT NULL,
	"snapshot" jsonb NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"duplicate_of" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "external_cleanup_photos" ADD CONSTRAINT "external_cleanup_photos_cleanup_id_external_cleanups_id_fk" FOREIGN KEY ("cleanup_id") REFERENCES "public"."external_cleanups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_cleanups" ADD CONSTRAINT "external_cleanups_impact_id_impact_submissions_id_fk" FOREIGN KEY ("impact_id") REFERENCES "public"."impact_submissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_cleanups_key_idx" ON "external_cleanups" USING btree ("source","chain_id","contract","submission_id");--> statement-breakpoint
CREATE INDEX "external_cleanups_impact_idx" ON "external_cleanups" USING btree ("impact_id");