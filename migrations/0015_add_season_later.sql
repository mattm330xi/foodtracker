-- "Later today": a one-day replacement for the workout time. Ignored once the date passes.
ALTER TABLE season_settings ADD COLUMN later_date TEXT DEFAULT NULL;
ALTER TABLE season_settings ADD COLUMN later_time TEXT DEFAULT NULL;
