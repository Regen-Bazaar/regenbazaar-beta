CREATE TABLE "sanctioned_addresses" (
	"address" varchar(42) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sanctions_meta" (
	"id" integer PRIMARY KEY NOT NULL,
	"loaded_at" timestamp with time zone,
	"address_count" integer,
	"list_bytes" integer,
	"last_attempt_at" timestamp with time zone,
	"last_error" text
);