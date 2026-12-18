-- Migration 0028: Scheduled expiry & dinner digest notification preferences
-- Standards: Foreign Keys Enabled, WAL Mode Compatible, Per-User Per-Kitchen Preferences

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS notification_preferences (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  digest_enabled INTEGER NOT NULL DEFAULT 0,
  digest_frequency TEXT NOT NULL DEFAULT 'daily' CHECK (digest_frequency IN ('daily', 'weekly')),
  digest_hour INTEGER NOT NULL DEFAULT 8 CHECK (digest_hour >= 0 AND digest_hour <= 23),
  expiry_window_days INTEGER NOT NULL DEFAULT 3 CHECK (expiry_window_days >= 1 AND expiry_window_days <= 30),
  include_tonight_dinner INTEGER NOT NULL DEFAULT 1,
  last_sent_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, kitchen_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_preferences_digest_schedule
  ON notification_preferences(digest_enabled, digest_hour);
