CREATE TABLE "partner_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"kind" varchar(10) NOT NULL,
	"asked_by" varchar(42) NOT NULL,
	"asked_by_name" text NOT NULL,
	"reason" text,
	"signed_text" text NOT NULL,
	"signature" text NOT NULL,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"decided_by" varchar(42),
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "state_by" varchar(42);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "state_by_name" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "state_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "state_reason" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "state_source" varchar(10);--> statement-breakpoint
ALTER TABLE "partner_requests" ADD CONSTRAINT "partner_requests_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_requests_partner_idx" ON "partner_requests" USING btree ("partner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_requests_open_idx" ON "partner_requests" USING btree ("partner_id","kind") WHERE "partner_requests"."status" = 'open';--> statement-breakpoint
UPDATE "partners" p SET
  "state_at" = l."created_at", "state_by" = l."actor_wallet", "state_by_name" = l."actor_name", "state_source" = 'admin'
FROM (
  SELECT DISTINCT ON ("object_id") "object_id", "created_at", "actor_wallet", "actor_name"
  FROM "action_log" WHERE "action" = 'partner_pause' AND "result" = 'done' AND "object_type" = 'partner'
  ORDER BY "object_id", "created_at" DESC
) l
WHERE l."object_id" = p."id"::text AND p."status" = 'suspended' AND p."state_at" IS NULL;
