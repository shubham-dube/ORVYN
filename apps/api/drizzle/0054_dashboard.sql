CREATE TABLE "calendar_guests" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"calendar_id" uuid NOT NULL,
	"names" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "home_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"day" text NOT NULL,
	"picks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "calendar_guests_owner_idx" ON "calendar_guests" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "home_days_owner_day_uq" ON "home_days" USING btree ("owner_id","day");