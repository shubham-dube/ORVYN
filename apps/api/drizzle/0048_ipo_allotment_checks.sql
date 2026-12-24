CREATE TABLE "ipo_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"application_id" uuid,
	"by" text,
	"source" text,
	"state" text NOT NULL,
	"applied_shares" integer,
	"allotted_shares" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ipo_applications" ADD COLUMN "application_no" text;--> statement-breakpoint
ALTER TABLE "ipo_applications" ADD COLUMN "registrar_result" jsonb;--> statement-breakpoint
ALTER TABLE "ipo_applications" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "registrar" text;--> statement-breakpoint
ALTER TABLE "ipo_partners" ADD COLUMN "pan_enc" text;--> statement-breakpoint
ALTER TABLE "ipo_partners" ADD COLUMN "pan_mask" text;--> statement-breakpoint
ALTER TABLE "ipo_partners" ADD COLUMN "pan_vault_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_pool_settings" ADD COLUMN "pan_enc" text;--> statement-breakpoint
ALTER TABLE "ipo_pool_settings" ADD COLUMN "pan_mask" text;--> statement-breakpoint
ALTER TABLE "ipo_pool_settings" ADD COLUMN "pan_vault_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "ipo_checks_owner_idx" ON "ipo_checks" USING btree ("owner_id","issue_id");--> statement-breakpoint
CREATE INDEX "ipo_checks_app_idx" ON "ipo_checks" USING btree ("application_id");