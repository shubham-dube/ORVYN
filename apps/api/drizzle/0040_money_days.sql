CREATE TABLE "money_days" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"day" text NOT NULL,
	"known" jsonb NOT NULL,
	"corrected" jsonb NOT NULL,
	"corrected_at" timestamp with time zone,
	"via" text DEFAULT 'night' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "money_days_owner_day_idx" ON "money_days" USING btree ("owner_id","day");