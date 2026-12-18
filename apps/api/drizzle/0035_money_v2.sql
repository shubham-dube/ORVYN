CREATE TABLE "money_bills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"min_due_minor" bigint,
	"currency" text DEFAULT 'INR' NOT NULL,
	"due_date" text NOT NULL,
	"account_id" uuid,
	"source" text DEFAULT 'manual' NOT NULL,
	"ref" text,
	"status" text DEFAULT 'due' NOT NULL,
	"paid_tx_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"remind_on" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "money_mail_seen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "money_settings" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"mail_capture" boolean DEFAULT false NOT NULL,
	"mail_exclude" text[] DEFAULT '{}'::text[] NOT NULL,
	"mail_last_run_at" timestamp with time zone,
	"mail_last_found" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "seen_in" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "refund_of" uuid;--> statement-breakpoint
CREATE INDEX "money_bills_owner_due_idx" ON "money_bills" USING btree ("owner_id","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "money_bills_owner_ref_uq" ON "money_bills" USING btree ("owner_id","ref") WHERE "money_bills"."ref" is not null and "money_bills"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "money_mail_seen_owner_hash_uq" ON "money_mail_seen" USING btree ("owner_id","hash");--> statement-breakpoint
CREATE INDEX "money_mail_seen_at_idx" ON "money_mail_seen" USING btree ("seen_at");--> statement-breakpoint
UPDATE "money_transactions" SET "seen_in" = ARRAY["source"] WHERE "seen_in" = '{}'::text[];