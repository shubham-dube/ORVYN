CREATE TABLE "money_holds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"account_id" uuid,
	"account_hint" jsonb,
	"amount_minor" bigint NOT NULL,
	"purpose" text DEFAULT 'ipo' NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'blocked' NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"source" text DEFAULT 'sms' NOT NULL,
	"issue_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "money_groups" ADD COLUMN "purpose" text;--> statement-breakpoint
CREATE INDEX "money_holds_owner_idx" ON "money_holds" USING btree ("owner_id","state");