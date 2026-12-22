CREATE TABLE "vault_link_asks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"cards" jsonb,
	"browser" text DEFAULT '' NOT NULL,
	"place" text,
	"state" text DEFAULT 'asking' NOT NULL,
	"allowed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"shown_until" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_link_parts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"card" uuid NOT NULL,
	"field" text NOT NULL,
	"blob" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_link_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"browser" text DEFAULT '' NOT NULL,
	"place" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"salt" text NOT NULL,
	"kdf" jsonb NOT NULL,
	"check_value" text NOT NULL,
	"card_ids" jsonb NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"view_minutes" integer NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"ended_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "vault_link_asks_owner_idx" ON "vault_link_asks" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vault_link_parts_field_idx" ON "vault_link_parts" USING btree ("link_id","card","field");--> statement-breakpoint
CREATE INDEX "vault_link_sessions_link_idx" ON "vault_link_sessions" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX "vault_links_owner_idx" ON "vault_links" USING btree ("owner_id");