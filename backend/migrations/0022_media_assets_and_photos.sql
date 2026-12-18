-- Migration 0022: Media assets table and photo links for recipes and ingredient items
-- Standards: Foreign Keys Enabled, WAL Mode Compatible, Kitchen-Scoped Multi-Tenancy

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  created_by TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_media_assets_kitchen_id ON media_assets(kitchen_id);

ALTER TABLE recipes ADD COLUMN photo_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL;
ALTER TABLE ingredient_items ADD COLUMN photo_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL;
