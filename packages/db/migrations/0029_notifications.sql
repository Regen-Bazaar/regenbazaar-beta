CREATE TABLE "notification_cursor" (
	"id" varchar(20) PRIMARY KEY NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	"last_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_seen" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "member_emails" ADD COLUMN "hard_bounces" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "member_emails" ADD COLUMN "failing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "event_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_outbox_event_idx" ON "notification_outbox" USING btree ("event_id","recipient_wallet") WHERE event_id is not null;