ALTER TABLE "verifications" ADD COLUMN "signed_decision" text;--> statement-breakpoint
ALTER TABLE "verifications" ADD COLUMN "signed_by" varchar(42);--> statement-breakpoint
ALTER TABLE "verifications" ADD COLUMN "sign_message" text;--> statement-breakpoint
ALTER TABLE "verifications" ADD COLUMN "signature" varchar(132);