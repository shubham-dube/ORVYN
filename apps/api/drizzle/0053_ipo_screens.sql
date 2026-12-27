ALTER TABLE "ipo_applications" ADD COLUMN "for_partner_id" uuid;--> statement-breakpoint
ALTER TABLE "ipo_applications" ADD COLUMN "note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_book_imports" ADD COLUMN "people" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_book_imports" ADD COLUMN "sheets" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_decisions" ADD COLUMN "note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_partners" ADD COLUMN "role" text DEFAULT 'partner' NOT NULL;