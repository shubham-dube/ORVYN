CREATE TABLE "money_import_rows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"n" integer NOT NULL,
	"row" jsonb NOT NULL,
	"tx_id" uuid,
	"outcome" text,
	"before" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "money_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"file_hash" text NOT NULL,
	"account_id" uuid,
	"kind" text DEFAULT 'bank' NOT NULL,
	"last4" text,
	"from_day" text,
	"to_day" text,
	"state" text DEFAULT 'read' NOT NULL,
	"rows" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"joined" integer DEFAULT 0 NOT NULL,
	"to_check" integer DEFAULT 0 NOT NULL,
	"proved" boolean,
	"brought_in_at" timestamp with time zone,
	"undo_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "fingerprint" text;--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "import_id" uuid;--> statement-breakpoint
CREATE INDEX "money_import_rows_import_idx" ON "money_import_rows" USING btree ("import_id","n");--> statement-breakpoint
CREATE INDEX "money_imports_owner_hash_idx" ON "money_imports" USING btree ("owner_id","file_hash");