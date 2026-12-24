CREATE TABLE "ipo_book_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"columns" jsonb NOT NULL,
	"cells" jsonb NOT NULL,
	"mapping" jsonb NOT NULL,
	"mapped_by" text DEFAULT 'headers' NOT NULL,
	"state" text DEFAULT 'preview' NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ipo_applications" ADD COLUMN "imported_gain_minor" bigint;--> statement-breakpoint
ALTER TABLE "ipo_applications" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "ipo_issues" ADD COLUMN "private_owner_id" uuid;--> statement-breakpoint
CREATE INDEX "ipo_book_imports_owner_idx" ON "ipo_book_imports" USING btree ("owner_id");