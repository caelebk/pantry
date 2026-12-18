-- Migration 0025: Per-store Ingredient Group aisle ordering
-- Standards: Foreign Keys Enabled, WAL Mode Compatible, Kitchen-Scoped Multi-Tenancy

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS store_group_orders (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ingredient_group_id TEXT NOT NULL REFERENCES ingredient_groups(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(kitchen_id, store_id, ingredient_group_id)
);

CREATE INDEX IF NOT EXISTS idx_store_group_orders_kitchen_store_order
  ON store_group_orders(kitchen_id, store_id, sort_order);
