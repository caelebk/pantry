-- Migration 0023: Default Shelf-Life by Storage Location & Staples Par Levels
-- Standards: Foreign Keys Enabled, WAL Mode Compatible, Kitchen-Scoped Multi-Tenancy

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ingredient_shelf_lives (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
    kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
    ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    shelf_life_days INTEGER NOT NULL CHECK (shelf_life_days > 0),
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(kitchen_id, ingredient_id, location_id)
);

CREATE INDEX IF NOT EXISTS idx_ingredient_shelf_lives_kitchen_ingredient
    ON ingredient_shelf_lives(kitchen_id, ingredient_id);

CREATE TRIGGER IF NOT EXISTS update_ingredient_shelf_lives_updated_at
    AFTER UPDATE ON ingredient_shelf_lives
    FOR EACH ROW
    WHEN OLD.updated_at IS NEW.updated_at
BEGIN
    UPDATE ingredient_shelf_lives SET updated_at = datetime('now') WHERE id = OLD.id;
END;

ALTER TABLE ingredients ADD COLUMN par_level_quantity REAL CHECK (par_level_quantity IS NULL OR par_level_quantity > 0);
ALTER TABLE ingredients ADD COLUMN par_level_unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL;
