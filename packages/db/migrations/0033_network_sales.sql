CREATE TABLE "network_sales" (
	"chain_id" integer PRIMARY KEY NOT NULL,
	"state" varchar(8) NOT NULL,
	"note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "network_sales" ADD CONSTRAINT "network_sales_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;