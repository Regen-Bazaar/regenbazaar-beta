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
