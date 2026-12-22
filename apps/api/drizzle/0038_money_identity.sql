CREATE TABLE "money_joins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"keep_id" uuid NOT NULL,
	"names" text[] DEFAULT '{}'::text[] NOT NULL,
	"moving" integer DEFAULT 0 NOT NULL,
	"doubles" integer DEFAULT 0 NOT NULL,
	"before" jsonb NOT NULL,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "identities" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "account_hint" jsonb;--> statement-breakpoint
CREATE INDEX "money_joins_owner_idx" ON "money_joins" USING btree ("owner_id","created_at");