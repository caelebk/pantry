-- Migration 0026: Barcode / UPC mappings with kitchen memory
-- Standards: Foreign Keys Enabled, WAL Mode Compatible, Kitchen-Scoped Multi-Tenancy

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ingredient_barcodes (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  barcode TEXT NOT NULL,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  default_quantity REAL CHECK (default_quantity IS NULL OR default_quantity > 0),
  default_unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  product_name TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(kitchen_id, barcode)
);

CREATE INDEX IF NOT EXISTS idx_ingredient_barcodes_kitchen_barcode
  ON ingredient_barcodes(kitchen_id, barcode);

CREATE INDEX IF NOT EXISTS idx_ingredient_barcodes_kitchen_ingredient
  ON ingredient_barcodes(kitchen_id, ingredient_id);
