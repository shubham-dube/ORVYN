ALTER TABLE "ipo_decisions" ADD COLUMN "lots" integer;--> statement-breakpoint
ALTER TABLE "ipo_decisions" ADD COLUMN "allotted_lots" integer;--> statement-breakpoint
ALTER TABLE "ipo_decisions" ADD COLUMN "sold_price" double precision;--> statement-breakpoint
ALTER TABLE "ipo_decisions" ADD COLUMN "sale_costs_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ipo_decisions" ADD COLUMN "imported_gain_minor" bigint;--> statement-breakpoint
ALTER TABLE "ipo_decisions" ADD COLUMN "import_id" uuid;