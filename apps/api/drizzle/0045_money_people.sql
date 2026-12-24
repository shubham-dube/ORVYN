CREATE TABLE "money_people" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"upi" text DEFAULT '' NOT NULL,
	"relation" text DEFAULT '' NOT NULL,
	"sure" boolean DEFAULT true NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"quick_minor" bigint DEFAULT 1500000 NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "money_people_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"on" timestamp with time zone NOT NULL,
	"kind" text DEFAULT 'sent' NOT NULL,
	"tag" text,
	"round_id" uuid,
	"for_person_id" uuid,
	"paid_by" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"tx_id" uuid,
	"ipo_entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "money_people_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"key" text NOT NULL,
	"person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ipo_partners" ADD COLUMN "person_id" uuid;--> statement-breakpoint
CREATE INDEX "money_people_owner_idx" ON "money_people" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "money_people_entries_owner_idx" ON "money_people_entries" USING btree ("owner_id","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "money_people_entries_ipo_uq" ON "money_people_entries" USING btree ("owner_id","ipo_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "money_people_rules_uq" ON "money_people_rules" USING btree ("owner_id","key");