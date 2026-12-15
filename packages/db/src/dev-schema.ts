// Schema snapshot applied to the in-process PGlite dev DB (no Docker). Mirrors
// packages/db/migrations/0000_*.sql. The `dev-schema-drift` test asserts this stays structurally
// identical to the migrations, so it cannot silently diverge. `--> statement-breakpoint` lines are
// SQL comments ignored by PGlite.exec(). CREATE TYPE is wrapped to be idempotent on a persistent dev DB.

export const DEV_SCHEMA_SQL = `
DO $$ BEGIN CREATE TYPE "public"."impact_domain" AS ENUM('environment','animal_welfare','education','poverty','social','health'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "public"."submission_status" AS ENUM('draft','scored','pending_verification','verified','rejected','tokenized'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "public"."user_role" AS ENUM('buyer','validator','admin'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "public"."verification_decision" AS ENUM('approve','reject','request_info'); EXCEPTION WHEN duplicate_object THEN null; END $$;
CREATE TABLE IF NOT EXISTS "action_weights" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "version" varchar(40) NOT NULL,
  "action_type" varchar(60) NOT NULL,
  "aw" numeric(12, 4) NOT NULL,
  "domain" "impact_domain" NOT NULL,
  "unit" varchar(30) NOT NULL,
  "sdg" jsonb NOT NULL,
  "ebf" jsonb,
  "active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS "organizations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "wallet_address" varchar(42) NOT NULL,
  "name" text NOT NULL,
  "slug" varchar(80) NOT NULL,
  "mission" text,
  "country" varchar(2),
  "region" text,
  "website" text,
  "verified" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "organizations_wallet_address_unique" UNIQUE("wallet_address"),
  CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "wallet_address" varchar(42) NOT NULL,
  "display_name" text,
  "role" "user_role" DEFAULT 'buyer' NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "removed_at" timestamp with time zone,
  "added_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "users_wallet_address_unique" UNIQUE("wallet_address")
);
CREATE TABLE IF NOT EXISTS "impact_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "title" text NOT NULL,
  "description" text NOT NULL,
  "domain" "impact_domain",
  "status" "submission_status" DEFAULT 'draft' NOT NULL,
  "extracted_actions" jsonb,
  "context" jsonb,
  "iv_result" jsonb,
  "iv_value" numeric(30, 4),
  "tables_version" varchar(40),
  "framework_tags" jsonb,
  "media_uris" jsonb,
  "chain_id" integer,
  "methodology_version" varchar(10),
  "location" jsonb,
  "proof_links" jsonb,
  "proof_checks" jsonb,
  "proof_level" varchar(2),
  "domain_scores" jsonb,
  "registry_declaration" jsonb,
  "submitted_by" varchar(42),
  "submit_report" text,
  "submit_message" text,
  "submit_signature" varchar(132),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "verifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "validator_id" uuid REFERENCES "users"("id"),
  "decision" "verification_decision" NOT NULL,
  "note" text,
  "signed_decision" text,
  "signed_by" varchar(42),
  "sign_message" text,
  "signature" varchar(132),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "attestations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "eas_uid" varchar(66) NOT NULL,
  "schema_uid" varchar(66),
  "attester" varchar(42),
  "tx_hash" varchar(66),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "attestations_eas_uid_unique" UNIQUE("eas_uid")
);
CREATE TABLE IF NOT EXISTS "tokenizations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "eas_uid" varchar(66),
  "token_id" numeric(78, 0),
  "editions" integer,
  "tx_hash" varchar(66),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "partners" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(120) NOT NULL,
  "payout_address" varchar(42) NOT NULL,
  "fee_bps" integer NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "listings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "chain_id" integer DEFAULT 11142220 NOT NULL,
  "token_id" numeric(78, 0) NOT NULL,
  "total_iv_wei" numeric(78, 0) NOT NULL,
  "max_editions" integer NOT NULL,
  "price_per_edition" numeric(78, 0) NOT NULL,
  "currency" varchar(42) NOT NULL,
  "beneficiary" varchar(42) NOT NULL,
  "eas_uid" varchar(66) NOT NULL,
  "metadata_uri" text NOT NULL,
  "price_usd" numeric(30, 4),
  "price_model_version" varchar(40),
  "partner_id" uuid REFERENCES "partners"("id"),
  "nonce" integer DEFAULT 0 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "listings_chain_token_idx" ON "listings" USING btree ("chain_id","token_id");
CREATE UNIQUE INDEX IF NOT EXISTS "aw_version_type_idx" ON "action_weights" USING btree ("version","action_type");
CREATE INDEX IF NOT EXISTS "submission_org_idx" ON "impact_submissions" USING btree ("org_id");
CREATE INDEX IF NOT EXISTS "submission_status_idx" ON "impact_submissions" USING btree ("status");
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "active" boolean DEFAULT true NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "removed_at" timestamp with time zone;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "added_by" uuid;
CREATE TABLE IF NOT EXISTS "validator_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" varchar(64) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "validator_sessions_token_hash_unique" UNIQUE("token_hash")
);
CREATE INDEX IF NOT EXISTS "validator_sessions_user_idx" ON "validator_sessions" ("user_id");
CREATE TABLE IF NOT EXISTS "creator_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" varchar(64) NOT NULL,
  "wallet" varchar(42) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "creator_sessions_token_hash_unique" UNIQUE("token_hash")
);
CREATE INDEX IF NOT EXISTS "creator_sessions_wallet_idx" ON "creator_sessions" ("wallet");
CREATE TABLE IF NOT EXISTS "auth_nonces" (
  "nonce" varchar(64) PRIMARY KEY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "used_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS "action_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "actor_id" uuid REFERENCES "users"("id"),
  "actor_wallet" varchar(42),
  "actor_name" text,
  "action" varchar(40) NOT NULL,
  "object_type" varchar(20),
  "object_id" text,
  "before" jsonb,
  "after" jsonb,
  "note" text,
  "result" varchar(10) DEFAULT 'done' NOT NULL,
  "error" text,
  "signed" jsonb
);
CREATE INDEX IF NOT EXISTS "action_log_created_idx" ON "action_log" ("created_at");
CREATE INDEX IF NOT EXISTS "action_log_actor_idx" ON "action_log" ("actor_id");
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "contract_generation" integer DEFAULT 3 NOT NULL;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "withdrawn_at" timestamp with time zone;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "withdrawn_reason" text;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "first_sale_at" timestamp with time zone;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "edition_limit_lifted_at" timestamp with time zone;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "edition_limit_lifted_by" uuid REFERENCES "users"("id");
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "paused_by_creator_at" timestamp with time zone;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "paused_by_request_at" timestamp with time zone;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "min_price_usd" numeric(78, 0);
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "partner_fee_bps" integer;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "royalty_bps" integer;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "resale_fee_bps" integer;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "resale_partner_bps" integer;
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "on_sale_from" timestamp with time zone;
CREATE TABLE IF NOT EXISTS "impact_attestations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "chain_id" integer NOT NULL,
  "eas_uid" varchar(66) NOT NULL,
  "tx_hash" varchar(66) NOT NULL,
  "attested_at" timestamp with time zone NOT NULL,
  "terms" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "impact_attestations_uid_idx" ON "impact_attestations" USING btree ("chain_id","eas_uid");
CREATE INDEX IF NOT EXISTS "impact_attestations_submission_idx" ON "impact_attestations" USING btree ("submission_id","chain_id");
CREATE TABLE IF NOT EXISTS "impact_marks" (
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
CREATE UNIQUE INDEX IF NOT EXISTS "impact_marks_log_idx" ON "impact_marks" USING btree ("chain_id","tx_hash","log_index");
CREATE INDEX IF NOT EXISTS "impact_marks_uid_idx" ON "impact_marks" USING btree ("chain_id","eas_uid");
CREATE TABLE IF NOT EXISTS "attestation_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "chain_id" integer NOT NULL,
  "status" varchar(8) NOT NULL,
  "tx_hash" varchar(66),
  "raw_tx" text,
  "terms" jsonb NOT NULL,
  "lease_until" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "attestation_claims_open_idx" ON "attestation_claims" USING btree ("submission_id","chain_id") WHERE "status" in ('intent', 'sent');
CREATE TABLE IF NOT EXISTS "sanctioned_addresses" (
  "address" varchar(42) PRIMARY KEY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "sanctions_meta" (
  "id" integer PRIMARY KEY NOT NULL,
  "loaded_at" timestamp with time zone,
  "address_count" integer,
  "list_bytes" integer,
  "last_attempt_at" timestamp with time zone,
  "last_error" text
);
CREATE TABLE IF NOT EXISTS "rate_hits" (
  "key" varchar(200) NOT NULL,
  "window_start" bigint NOT NULL,
  "hits" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "rate_hits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
CREATE TABLE IF NOT EXISTS "network_sales" (
  "chain_id" integer PRIMARY KEY NOT NULL,
  "state" varchar(8) NOT NULL,
  "note" text,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "impact_submissions" ADD COLUMN IF NOT EXISTS "submitted_by" varchar(42);
ALTER TABLE "impact_submissions" ADD COLUMN IF NOT EXISTS "submit_report" text;
ALTER TABLE "impact_submissions" ADD COLUMN IF NOT EXISTS "submit_message" text;
ALTER TABLE "impact_submissions" ADD COLUMN IF NOT EXISTS "submit_signature" varchar(132);
ALTER TABLE "verifications" ADD COLUMN IF NOT EXISTS "signed_decision" text;
ALTER TABLE "verifications" ADD COLUMN IF NOT EXISTS "signed_by" varchar(42);
ALTER TABLE "verifications" ADD COLUMN IF NOT EXISTS "sign_message" text;
ALTER TABLE "verifications" ADD COLUMN IF NOT EXISTS "signature" varchar(132);
ALTER TABLE "action_log" ADD COLUMN IF NOT EXISTS "signed" jsonb;
CREATE TABLE IF NOT EXISTS "withdrawal_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "listing_id" uuid NOT NULL REFERENCES "listings"("id"),
  "requested_by" uuid REFERENCES "users"("id"),
  "requested_wallet" varchar(42),
  "reason" text NOT NULL,
  "status" varchar(10) DEFAULT 'open' NOT NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "withdraw_tx" varchar(66),
  "revoke_tx" varchar(66),
  "claim_token" uuid,
  "claimed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "withdrawal_requests_listing_idx" ON "withdrawal_requests" ("listing_id");
CREATE UNIQUE INDEX IF NOT EXISTS "withdrawal_requests_one_open_idx" ON "withdrawal_requests" ("listing_id") WHERE status in ('open', 'approving');
CREATE TABLE IF NOT EXISTS "ai_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "submission_id" uuid REFERENCES "impact_submissions"("id"),
  "job" varchar(30) NOT NULL,
  "provider" varchar(20) NOT NULL,
  "model" varchar(120) NOT NULL,
  "instruction_version" varchar(30) NOT NULL,
  "input_tokens" integer,
  "output_tokens" integer,
  "duration_ms" integer NOT NULL,
  "ok" boolean NOT NULL,
  "error" text,
  "output" jsonb
);
CREATE INDEX IF NOT EXISTS "ai_runs_submission_idx" ON "ai_runs" ("submission_id");
CREATE INDEX IF NOT EXISTS "ai_runs_created_idx" ON "ai_runs" ("created_at");
CREATE TABLE IF NOT EXISTS "proof_pages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "kind" varchar(10) NOT NULL,
  "url" text NOT NULL,
  "final_url" text,
  "fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
  "http_status" integer,
  "content_type" varchar(100),
  "sha256" varchar(64),
  "bytes" integer,
  "truncated" boolean DEFAULT false NOT NULL,
  "page_text" text,
  "facts" jsonb,
  "reader" varchar(10) DEFAULT 'none' NOT NULL,
  "error" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "proof_pages_submission_url_idx" ON "proof_pages" ("submission_id", "url");
CREATE TABLE IF NOT EXISTS "review_state" (
  "submission_id" uuid PRIMARY KEY NOT NULL REFERENCES "impact_submissions"("id"),
  "state" varchar(20) DEFAULT 'waiting' NOT NULL,
  "opened_by" uuid REFERENCES "users"("id"),
  "opened_by_name" text,
  "opened_at" timestamp with time zone,
  "place_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "proof_status" varchar(10) DEFAULT 'none' NOT NULL,
  "proof_started_at" timestamp with time zone,
  "proof_finished_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "review_notes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "author_id" uuid REFERENCES "users"("id"),
  "author_name" text,
  "author_wallet" varchar(42),
  "body" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "review_notes_submission_idx" ON "review_notes" ("submission_id");
CREATE TABLE IF NOT EXISTS "edition_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "chain_id" integer NOT NULL,
  "contract" varchar(42) NOT NULL,
  "token_contract" varchar(42) NOT NULL,
  "kind" varchar(12) NOT NULL,
  "token_id" numeric(78, 0) NOT NULL,
  "amount" numeric(78, 0) NOT NULL,
  "wallet" varchar(42),
  "from_address" varchar(42),
  "to_address" varchar(42),
  "payer" varchar(42),
  "currency" varchar(42),
  "total_paid" numeric(78, 0),
  "statement_id" numeric(78, 0),
  "in_name_of" text,
  "block_number" bigint NOT NULL,
  "block_time" timestamp with time zone NOT NULL,
  "tx_hash" varchar(66) NOT NULL,
  "log_index" integer NOT NULL,
  "batch_index" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "holdings" (
  "chain_id" integer NOT NULL,
  "token_contract" varchar(42) NOT NULL,
  "token_id" numeric(78, 0) NOT NULL,
  "wallet" varchar(42) NOT NULL,
  "editions_held" numeric(78, 0) DEFAULT '0' NOT NULL,
  "editions_retired" numeric(78, 0) DEFAULT '0' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "holdings_chain_id_token_contract_token_id_wallet_pk" PRIMARY KEY("chain_id","token_contract","token_id","wallet")
);
CREATE TABLE IF NOT EXISTS "record_cursors" (
  "chain_id" integer NOT NULL,
  "contract" varchar(42) NOT NULL,
  "last_block" bigint NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "record_cursors_chain_id_contract_pk" PRIMARY KEY("chain_id","contract")
);
CREATE UNIQUE INDEX IF NOT EXISTS "edition_events_log_idx" ON "edition_events" USING btree ("chain_id","tx_hash","log_index","batch_index");
CREATE INDEX IF NOT EXISTS "edition_events_wallet_idx" ON "edition_events" USING btree ("wallet");
CREATE INDEX IF NOT EXISTS "edition_events_token_idx" ON "edition_events" USING btree ("chain_id","token_contract","token_id");
CREATE INDEX IF NOT EXISTS "holdings_wallet_idx" ON "holdings" USING btree ("wallet");
CREATE TABLE IF NOT EXISTS "media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid REFERENCES "impact_submissions"("id"),
  "holding_id" varchar(64),
  "original_file" text NOT NULL,
  "public_file" text NOT NULL,
  "mime" varchar(40) NOT NULL,
  "bytes" integer NOT NULL,
  "width" integer,
  "height" integer,
  "taken_at" timestamp with time zone,
  "lat" numeric(9, 6),
  "lon" numeric(9, 6),
  "device" text,
  "is_cover" boolean DEFAULT false NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "consent" boolean DEFAULT false NOT NULL,
  "hidden" boolean DEFAULT false NOT NULL,
  "hidden_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "media_submission_idx" ON "media" USING btree ("submission_id");
CREATE INDEX IF NOT EXISTS "media_holding_idx" ON "media" USING btree ("holding_id");
CREATE TABLE IF NOT EXISTS "review_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "validator_id" uuid NOT NULL REFERENCES "users"("id"),
  "content" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "review_drafts_submission_validator_idx" ON "review_drafts" USING btree ("submission_id","validator_id");
CREATE TABLE IF NOT EXISTS "buyer_profiles" (
  "wallet" varchar(42) PRIMARY KEY NOT NULL,
  "display_name" varchar(24) NOT NULL,
  "name_key" varchar(24) NOT NULL,
  "session_hash" varchar(64),
  "session_expires_at" timestamp with time zone,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "buyer_profiles_name_key_idx" ON "buyer_profiles" USING btree ("name_key");
CREATE TABLE IF NOT EXISTS "feedback" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "topic" varchar(20) NOT NULL,
  "text" text NOT NULL,
  "page" varchar(200) NOT NULL,
  "network" varchar(40),
  "contact" varchar(200),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "feedback_created_idx" ON "feedback" USING btree ("created_at");
CREATE TABLE IF NOT EXISTS "external_cleanups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "source" varchar(40) NOT NULL,
  "chain_id" integer NOT NULL,
  "contract" varchar(42) NOT NULL,
  "submission_id" numeric(78, 0) NOT NULL,
  "state" varchar(12) DEFAULT 'reserved' NOT NULL,
  "impact_id" uuid REFERENCES "impact_submissions"("id"),
  "submitter" varchar(42) NOT NULL,
  "owner_wallet" varchar(42),
  "photo_cids" jsonb NOT NULL,
  "snapshot" jsonb NOT NULL,
  "read_at" timestamp with time zone NOT NULL,
  "duplicate_of" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "external_cleanups_key_idx" ON "external_cleanups" ("source","chain_id","contract","submission_id");
CREATE INDEX IF NOT EXISTS "external_cleanups_impact_idx" ON "external_cleanups" ("impact_id");
CREATE TABLE IF NOT EXISTS "external_cleanup_photos" (
  "cid" varchar(128) PRIMARY KEY NOT NULL,
  "cleanup_id" uuid NOT NULL REFERENCES "external_cleanups"("id")
);
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "partner_payout" varchar(42);
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "slug" varchar(80);
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "kind" varchar(20) DEFAULT 'introducing' NOT NULL;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "status" varchar(20) DEFAULT 'active' NOT NULL;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "public" boolean DEFAULT false NOT NULL;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "description" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "website" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "logo_path" varchar(200);
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "countries" jsonb;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "checks_text" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "intro" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "empty_note" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "work_noun" varchar(40);
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "ended_at" timestamp with time zone;
CREATE UNIQUE INDEX IF NOT EXISTS "partners_slug_unique" ON "partners" ("slug");
CREATE TABLE IF NOT EXISTS "partner_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
  "wallet" varchar(42) NOT NULL,
  "role" varchar(10) NOT NULL,
  "name" text NOT NULL,
  "added_by" varchar(42),
  "added_at" timestamp with time zone DEFAULT now() NOT NULL,
  "removed_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "partner_members_active_idx" ON "partner_members" ("partner_id","wallet") WHERE removed_at is null;
CREATE INDEX IF NOT EXISTS "partner_members_wallet_idx" ON "partner_members" ("wallet");
ALTER TABLE "edition_events" ADD COLUMN IF NOT EXISTS "partner_wallet" varchar(42);
ALTER TABLE "edition_events" ADD COLUMN IF NOT EXISTS "partner_paid" numeric(78, 0);
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "terms_version" integer;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "accepted" jsonb;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "activated_by" varchar(42);
CREATE TABLE IF NOT EXISTS "partner_invites" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
  "token_hash" varchar(64) NOT NULL CONSTRAINT "partner_invites_token_hash_unique" UNIQUE,
  "created_by" varchar(42) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "used_by" varchar(42),
  "revoked_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "partner_invites_partner_idx" ON "partner_invites" ("partner_id");
ALTER TABLE "impact_submissions" ADD COLUMN IF NOT EXISTS "claimed_partner_id" uuid REFERENCES "partners"("id");
CREATE TABLE IF NOT EXISTS "partner_confirmations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "impact_submissions"("id"),
  "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
  "kind" varchar(10) NOT NULL,
  "answer" varchar(10) NOT NULL,
  "source_ref" jsonb,
  "member_wallet" varchar(42),
  "member_name" text,
  "reason" text,
  "signed_text" text,
  "signature" varchar(132),
  "report_signature" varchar(132),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "partner_confirmations_submission_idx" ON "partner_confirmations" ("submission_id");
CREATE TABLE IF NOT EXISTS "partner_applications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "wallet" varchar(42) NOT NULL,
  "name" text NOT NULL,
  "website" text NOT NULL,
  "contact" text NOT NULL,
  "domains" jsonb NOT NULL,
  "who_does" text NOT NULL,
  "countries" text NOT NULL,
  "volume" text NOT NULL,
  "record_url" text NOT NULL,
  "record_check" text NOT NULL,
  "status" varchar(10) DEFAULT 'new' NOT NULL,
  "decided_by" varchar(42),
  "decided_by_name" text,
  "decided_at" timestamp with time zone,
  "reason" text,
  "partner_id" uuid REFERENCES "partners"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "partner_applications_wallet_idx" ON "partner_applications" ("wallet");
CREATE UNIQUE INDEX IF NOT EXISTS "partner_applications_open_idx" ON "partner_applications" ("wallet") WHERE "status" in ('new', 'in_review');
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "state_by" varchar(42);
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "state_by_name" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "state_at" timestamp with time zone;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "state_reason" text;
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "state_source" varchar(10);
CREATE TABLE IF NOT EXISTS "partner_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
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
CREATE INDEX IF NOT EXISTS "partner_requests_partner_idx" ON "partner_requests" ("partner_id");
CREATE UNIQUE INDEX IF NOT EXISTS "partner_requests_open_idx" ON "partner_requests" ("partner_id", "kind") WHERE "status" = 'open';
CREATE TABLE IF NOT EXISTS "partner_wallets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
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
ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "pending_profile" jsonb;
CREATE INDEX IF NOT EXISTS "partner_wallets_partner_idx" ON "partner_wallets" ("partner_id");
CREATE UNIQUE INDEX IF NOT EXISTS "partner_wallets_open_idx" ON "partner_wallets" ("partner_id", "network") WHERE "status" in ('pending', 'confirmed');
CREATE TABLE IF NOT EXISTS "member_emails" (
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
  "hard_bounces" integer DEFAULT 0 NOT NULL,
  "failing_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "member_emails_wallet_unique" UNIQUE("wallet")
);
CREATE TABLE IF NOT EXISTS "notification_outbox" (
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
  "sent_at" timestamp with time zone,
  "event_id" uuid
);
CREATE INDEX IF NOT EXISTS "notification_outbox_due_idx" ON "notification_outbox" ("state", "next_try_at");
CREATE INDEX IF NOT EXISTS "notification_outbox_wallet_idx" ON "notification_outbox" ("recipient_wallet");
ALTER TABLE "notification_outbox" ADD COLUMN IF NOT EXISTS "event_id" uuid;
ALTER TABLE "member_emails" ADD COLUMN IF NOT EXISTS "hard_bounces" integer DEFAULT 0 NOT NULL;
ALTER TABLE "member_emails" ADD COLUMN IF NOT EXISTS "failing_at" timestamp with time zone;
CREATE UNIQUE INDEX IF NOT EXISTS "notification_outbox_event_idx" ON "notification_outbox" ("event_id", "recipient_wallet") WHERE event_id is not null;
CREATE TABLE IF NOT EXISTS "notification_seen" (
  "event_id" uuid PRIMARY KEY NOT NULL,
  "seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "notification_cursor" (
  "id" varchar(20) PRIMARY KEY NOT NULL,
  "last_at" timestamp with time zone NOT NULL,
  "last_id" uuid NOT NULL
);
`;
