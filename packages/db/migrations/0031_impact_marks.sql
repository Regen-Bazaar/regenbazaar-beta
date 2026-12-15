CREATE TABLE "impact_marks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chain_id" integer NOT NULL,
	"token_contract" varchar(42) NOT NULL,
	"eas_uid" varchar(66) NOT NULL,
	"kind" varchar(12) NOT NULL,
	"reason_uri" text,
	"by_address" varchar(42) NOT NULL,
	"block_number" bigint NOT NULL,
	"block_time" timestamp with time zone NOT NULL,
	"tx_hash" varchar(66) NOT NULL,
	"log_index" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "impact_marks_log_idx" ON "impact_marks" USING btree ("chain_id","tx_hash","log_index");--> statement-breakpoint
CREATE INDEX "impact_marks_uid_idx" ON "impact_marks" USING btree ("chain_id","eas_uid");