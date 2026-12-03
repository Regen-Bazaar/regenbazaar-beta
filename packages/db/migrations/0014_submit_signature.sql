ALTER TABLE "impact_submissions" ADD COLUMN "submitted_by" varchar(42);--> statement-breakpoint
ALTER TABLE "impact_submissions" ADD COLUMN "submit_report" text;--> statement-breakpoint
ALTER TABLE "impact_submissions" ADD COLUMN "submit_message" text;--> statement-breakpoint
ALTER TABLE "impact_submissions" ADD COLUMN "submit_signature" varchar(132);