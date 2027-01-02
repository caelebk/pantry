-- Persist user-entered restaurants/takeout spots per kitchen for autocomplete and management.
CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE (kitchen_id, name_normalized)
);

CREATE INDEX IF NOT EXISTS idx_restaurants_kitchen ON restaurants (kitchen_id);
