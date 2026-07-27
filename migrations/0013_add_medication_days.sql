-- Per-day medication-taken flag.
-- `date` is the user's LOCAL calendar date (YYYY-MM-DD), not an instant: whether you took
-- your medication is a property of the day as you experienced it, so storing the date
-- string directly avoids the UTC-vs-local day-boundary problem entirely.
CREATE TABLE IF NOT EXISTS medication_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_medication_days_user_date ON medication_days(user_id, date);
