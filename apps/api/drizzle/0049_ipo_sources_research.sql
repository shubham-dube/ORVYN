ALTER TABLE "ipo_issues" ADD COLUMN "nse_symbol" text;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "rhp_url" text;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "abridged_url" text;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "gmp_sources" jsonb;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "research" jsonb;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "estimate" jsonb;