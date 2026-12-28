-- Soccer season: a fixed-length training block with an end date.
-- Every `date` is the user's LOCAL calendar date (YYYY-MM-DD), as in medication_days.
CREATE TABLE IF NOT EXISTS season_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_season_checkins_user_date ON season_checkins(user_id, date);

-- One row per Monday game. soreness is filled in the next day, so it may be NULL.
CREATE TABLE IF NOT EXISTS season_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  effort INTEGER NOT NULL,
  sharpness INTEGER NOT NULL,
  soreness INTEGER DEFAULT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_season_scores_user_date ON season_scores(user_id, date);

-- Short voice memos, base64 audio. One per game; re-recording replaces it.
CREATE TABLE IF NOT EXISTS season_memos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_season_memos_user_date ON season_memos(user_id, date);

CREATE TABLE IF NOT EXISTS season_settings (
  user_id INTEGER PRIMARY KEY,
  workout_time TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Devices that asked for reminders. Pushes carry no payload, so no encryption keys are kept.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

-- What the service worker shows when a push wakes it. (user, date, slot) also stops
-- the schedule from sending the same reminder twice.
CREATE TABLE IF NOT EXISTS push_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT NOT NULL,
  urgent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_push_alerts_user_date_slot ON push_alerts(user_id, date, slot);

-- Anything done outside the plan, such as a long walk on a rest day.
CREATE TABLE IF NOT EXISTS season_extras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  miles REAL DEFAULT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_season_extras_user_date ON season_extras(user_id, date DESC);
