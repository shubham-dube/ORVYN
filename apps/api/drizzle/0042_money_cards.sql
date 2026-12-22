CREATE TABLE "money_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"kind" text DEFAULT 'cash' NOT NULL,
	"state" text DEFAULT 'on_the_way' NOT NULL,
	"charge_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"arrival_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"to_account_id" uuid,
	"expected_minor" bigint NOT NULL,
	"payee" text DEFAULT '' NOT NULL,
	"charged_at" timestamp with time zone NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "cash_charge_bp" integer;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "yearly_fee_minor" bigint;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "fee_waiver_minor" bigint;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "vault_item_id" uuid;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "remind_due" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD COLUMN "cash_payees" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "group_id" uuid;--> statement-breakpoint
CREATE INDEX "money_groups_owner_idx" ON "money_groups" USING btree ("owner_id");