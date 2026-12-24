ALTER TABLE "ipo_partners" ADD COLUMN "way" text DEFAULT 'ask' NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_partners" ADD COLUMN "quiet_asked_at" timestamp with time zone;--> statement-breakpoint
UPDATE "ipo_partners" SET "way" = 'archived' WHERE "active" = false;
