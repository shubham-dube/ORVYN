CREATE TABLE "apply_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"sealed" text NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apply_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"batch_id" uuid,
	"url" text NOT NULL,
	"key" text NOT NULL,
	"platform" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"need" text,
	"reason" text DEFAULT '' NOT NULL,
	"step" text DEFAULT '' NOT NULL,
	"questions" integer DEFAULT 0 NOT NULL,
	"asked" integer DEFAULT 0 NOT NULL,
	"changed" integer DEFAULT 0 NOT NULL,
	"ai_long" integer DEFAULT 0 NOT NULL,
	"ai_short" integer DEFAULT 0 NOT NULL,
	"ai_usd" double precision DEFAULT 0 NOT NULL,
	"my_seconds" integer DEFAULT 0 NOT NULL,
	"stops" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sealed" text NOT NULL,
	"sign_in" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone,
	"sent_by" text,
	"send_at" timestamp with time zone,
	"permit_at" timestamp with time zone,
	"confirmed" boolean DEFAULT false NOT NULL,
	"submitted_at" timestamp with time zone,
	"lease_by" text,
	"lease_until" timestamp with time zone,
	"reply" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apply_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"links" integer NOT NULL,
	"sign_in" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apply_mails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"application_id" uuid,
	"kind" text NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"sealed" text,
	"when_at" timestamp with time zone,
	"at" timestamp with time zone NOT NULL,
	"seen" boolean DEFAULT false NOT NULL,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apply_profiles" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"sealed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apply_settings" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL,
	"chrome_at" timestamp with time zone,
	"day_told" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apply_answers" ADD CONSTRAINT "apply_answers_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_applications" ADD CONSTRAINT "apply_applications_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_applications" ADD CONSTRAINT "apply_applications_batch_id_apply_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."apply_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_batches" ADD CONSTRAINT "apply_batches_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_mails" ADD CONSTRAINT "apply_mails_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_mails" ADD CONSTRAINT "apply_mails_application_id_apply_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."apply_applications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_profiles" ADD CONSTRAINT "apply_profiles_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_settings" ADD CONSTRAINT "apply_settings_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apply_answers_owner_idx" ON "apply_answers" USING btree ("owner_id","updated_at");--> statement-breakpoint
CREATE INDEX "apply_applications_owner_state_idx" ON "apply_applications" USING btree ("owner_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "apply_applications_owner_key_idx" ON "apply_applications" USING btree ("owner_id","key");--> statement-breakpoint
CREATE INDEX "apply_batches_owner_idx" ON "apply_batches" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "apply_mails_owner_message_idx" ON "apply_mails" USING btree ("owner_id","message_id");--> statement-breakpoint
CREATE INDEX "apply_mails_owner_at_idx" ON "apply_mails" USING btree ("owner_id","at");