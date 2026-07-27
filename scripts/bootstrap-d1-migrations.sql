-- ONE-TIME bootstrap. Run this against the remote D1 database exactly once, before the
-- first CI run that includes the automated `wrangler d1 migrations apply` step.
--
-- Why this is needed: migrations 0001-0012 were applied to the live database by hand, so
-- wrangler's `d1_migrations` tracking table was never created. Without this bootstrap,
-- `wrangler d1 migrations apply --remote` believes NOTHING has been applied and tries to
-- replay every migration from 0001 -- which fails on 0002 with "duplicate column name:
-- meal" and leaves the deploy broken.
--
-- This creates the tracking table and records 0001-0012 as already applied, so wrangler
-- picks up from 0013 onward. It does NOT touch any application data.
--
-- Run with:
--   npx wrangler d1 execute foodtrackerd1 --remote --file scripts/bootstrap-d1-migrations.sql
--
-- Then verify (0001-0012 should be absent, 0013+ listed as pending):
--   npx wrangler d1 migrations list foodtrackerd1 --remote

CREATE TABLE IF NOT EXISTS d1_migrations(
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

INSERT OR IGNORE INTO d1_migrations (name) VALUES
  ('0001_initial_schema.sql'),
  ('0002_add_meal_column.sql'),
  ('0003_create_reactions.sql'),
  ('0004_add_day_notes.sql'),
  ('0005_favorites_and_templates.sql'),
  ('0006_add_users_and_user_id.sql'),
  ('0007_webauthn.sql'),
  ('0008_add_barcode_data.sql'),
  ('0009_add_user_allergens.sql'),
  ('0010_add_performance_indexes.sql'),
  ('0011_add_password_hash.sql'),
  ('0012_add_manual_allergen_warnings.sql');
