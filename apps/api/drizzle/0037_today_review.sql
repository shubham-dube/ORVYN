CREATE TABLE "today_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"occurrence" text DEFAULT '' NOT NULL,
	"outcome" text NOT NULL,
	"reason" text,
	"closed_at" timestamp with time zone NOT NULL,
	"closed_day" text NOT NULL,
	"due_day" text,
	"minute" integer NOT NULL,
	"moves" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "today_tasks" ADD COLUMN "skipped" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "today_tasks" ADD COLUMN "skip_reason" text;--> statement-breakpoint
ALTER TABLE "today_tasks" ADD COLUMN "moves" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "today_outcomes_task_uq" ON "today_outcomes" USING btree ("owner_id","task_id","occurrence");--> statement-breakpoint
CREATE INDEX "today_outcomes_owner_day_idx" ON "today_outcomes" USING btree ("owner_id","closed_day");--> statement-breakpoint
-- Tasks already done start the Review off: their day is known. Past occurrences of repeating tasks were never kept.
INSERT INTO "today_outcomes" ("owner_id", "task_id", "outcome", "closed_at", "closed_day", "due_day", "minute")
SELECT t.owner_id, t.id,
  CASE WHEN d.due_day IS NOT NULL AND d.closed_day > d.due_day THEN 'late' ELSE 'on_time' END,
  t.completed_at, d.closed_day, d.due_day,
  (extract(hour FROM d.moment) * 60 + extract(minute FROM d.moment))::int
FROM "today_tasks" t
LEFT JOIN "today_settings" s ON s.owner_id = t.owner_id
CROSS JOIN LATERAL (SELECT coalesce(s.time_zone, t.time_zone) AS tz) z
CROSS JOIN LATERAL (
  SELECT
    to_char(t.completed_at AT TIME ZONE z.tz, 'YYYY-MM-DD') AS closed_day,
    coalesce(to_char(coalesce(t.scheduled_start, t.due_at) AT TIME ZONE z.tz, 'YYYY-MM-DD'), t.due_date, t.deadline) AS due_day,
    coalesce(t.scheduled_start, t.due_at, t.completed_at) AT TIME ZONE z.tz AS moment
) d
WHERE t.completed_at IS NOT NULL AND t.deleted_at IS NULL AND t.rrule IS NULL
ON CONFLICT DO NOTHING;
