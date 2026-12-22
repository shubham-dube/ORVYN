CREATE TABLE "money_expected" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"by_day" text,
	"done_at" timestamp with time zone,
	"tx_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "money_balance_points" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"account_id" uuid,
	"pool_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"kind" text DEFAULT 'balance' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "money_limit_pools" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"institution" text,
	"limit_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "money_stable_parts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"name" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"from_day" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "pool_id" uuid;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "holder" text;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "network" text;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "statement_day" integer;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "due_day" integer;--> statement-breakpoint
CREATE INDEX "money_expected_owner_idx" ON "money_expected" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "money_balance_points_owner_idx" ON "money_balance_points" USING btree ("owner_id","at");--> statement-breakpoint
CREATE INDEX "money_limit_pools_owner_idx" ON "money_limit_pools" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "money_stable_parts_owner_idx" ON "money_stable_parts" USING btree ("owner_id");