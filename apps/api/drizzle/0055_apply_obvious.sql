-- The founder, 2026-12-28 (spec 0036, "Obvious answers"): agreements every application needs are no longer asked about.
UPDATE "apply_settings" SET "data" = "data" || jsonb_build_object('legal', ("data"->'legal') || '{"background":"agree","marketing":"agree"}'::jsonb) WHERE "data" ? 'legal';
