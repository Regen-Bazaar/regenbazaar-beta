CREATE TABLE "member_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" varchar(42) NOT NULL,
	"address" varchar(254),
	"confirmed_at" timestamp with time zone,
	"pending_address" varchar(254),
	"pending_hash" varchar(64),
	"pending_expires_at" timestamp with time zone,
	"pending_sent_at" timestamp with time zone,
	"notify_claims" boolean DEFAULT true NOT NULL,
	"notify_profile" boolean DEFAULT true NOT NULL,
	"notify_impacts" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_emails_wallet_unique" UNIQUE("wallet")
);
--> statement-breakpoint
CREATE TABLE "notification_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(40) NOT NULL,
	"partner_id" uuid,
	"recipient_wallet" varchar(42) NOT NULL,
	"payload" jsonb,
	"state" varchar(10) DEFAULT 'waiting' NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_try_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "notification_outbox_due_idx" ON "notification_outbox" USING btree ("state","next_try_at");--> statement-breakpoint
CREATE INDEX "notification_outbox_wallet_idx" ON "notification_outbox" USING btree ("recipient_wallet");