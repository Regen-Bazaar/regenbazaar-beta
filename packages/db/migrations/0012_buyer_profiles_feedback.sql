CREATE TABLE "buyer_profiles" (
	"wallet" varchar(42) PRIMARY KEY NOT NULL,
	"display_name" varchar(24) NOT NULL,
	"name_key" varchar(24) NOT NULL,
	"session_hash" varchar(64),
	"session_expires_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic" varchar(20) NOT NULL,
	"text" text NOT NULL,
	"page" varchar(200) NOT NULL,
	"network" varchar(40),
	"contact" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "buyer_profiles_name_key_idx" ON "buyer_profiles" USING btree ("name_key");--> statement-breakpoint
CREATE INDEX "feedback_created_idx" ON "feedback" USING btree ("created_at");