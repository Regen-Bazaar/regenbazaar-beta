ALTER TABLE "partners" ADD COLUMN "slug" varchar(80);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "kind" varchar(20) DEFAULT 'introducing' NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "status" varchar(20) DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "logo_path" varchar(200);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "countries" jsonb;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "checks_text" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "intro" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "empty_note" text;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "work_noun" varchar(40);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_slug_unique" UNIQUE("slug");--> statement-breakpoint
-- Old rows: the one flag becomes a status; nothing becomes public by itself.
UPDATE "partners" SET "status" = CASE WHEN "active" THEN 'active' ELSE 'suspended' END;--> statement-breakpoint
UPDATE "partners" SET "slug" = trim(both '-' from left(regexp_replace(lower("name"), '[^a-z0-9]+', '-', 'g'), 60)) || '-' || left("id"::text, 8) WHERE "id" <> '5452463c-6ab4-4ce3-b456-8ea212202fe0';--> statement-breakpoint
UPDATE "partners" SET
  "slug" = 'decleanup',
  "kind" = 'verifying',
  "public" = true,
  "description" = 'Volunteers photograph a place before and after they clean it.',
  "checks_text" = 'A DeCleanup verifier checks the photos.',
  "intro" = 'Volunteers photograph a place before and after they clean it, and a DeCleanup verifier checks the photos. We are connecting the two apps so these cleanups can be sold here.',
  "empty_note" = 'We are connecting the two apps so these cleanups can be sold here.',
  "work_noun" = 'cleanup',
  "website" = 'https://decleanup.net',
  "logo_path" = '/partners/decleanup.png'
WHERE "id" = '5452463c-6ab4-4ce3-b456-8ea212202fe0';
