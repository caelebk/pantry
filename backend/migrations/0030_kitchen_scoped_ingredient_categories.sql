-- 0030: Make ingredient_categories kitchen-scoped
--
-- Rebuilds ingredient_categories with a required kitchen_id foreign key,
-- per-kitchen uniqueness on (kitchen_id, name), and audit columns.
-- Uses a FK-safe rebuild sequence because PRAGMA foreign_keys = ON stays
-- active inside the migration runner's transaction.

-- 1. Create the rebuilt kitchen-scoped table
CREATE TABLE ingredient_categories_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    description TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(kitchen_id, name)
);

-- 2. Clone existing global categories into every existing kitchen
INSERT OR IGNORE INTO ingredient_categories_new (kitchen_id, name, icon, color, description)
SELECT k.id, ic.name, ic.icon, ic.color, ic.description
FROM kitchens k
CROSS JOIN ingredient_categories ic;

-- 3. Snapshot each ingredient group's category name within its kitchen
CREATE TEMP TABLE _tmp_ig_cat_map AS
SELECT ig.id AS group_id, ig.kitchen_id, ic.name AS cat_name
FROM ingredient_groups ig
JOIN ingredient_categories ic ON ig.ingredient_category_id = ic.id;

-- 4. Clear FK references so the old table can be dropped safely
UPDATE ingredient_groups SET ingredient_category_id = NULL;

-- 5. Swap tables
DROP TABLE ingredient_categories;
ALTER TABLE ingredient_categories_new RENAME TO ingredient_categories;

-- 6. Recreate index and updated_at trigger
CREATE INDEX IF NOT EXISTS idx_ingredient_categories_kitchen_id
    ON ingredient_categories(kitchen_id);

CREATE TRIGGER update_ingredient_categories_updated_at
    AFTER UPDATE ON ingredient_categories
    FOR EACH ROW
BEGIN
    UPDATE ingredient_categories SET updated_at = datetime('now') WHERE id = OLD.id;
END;

-- 7. Restore ingredient_groups references to each kitchen's own category rows
UPDATE ingredient_groups
SET ingredient_category_id = (
    SELECT ic.id
    FROM _tmp_ig_cat_map m
    JOIN ingredient_categories ic
      ON ic.kitchen_id = m.kitchen_id AND ic.name = m.cat_name
    WHERE m.group_id = ingredient_groups.id
)
WHERE EXISTS (
    SELECT 1 FROM _tmp_ig_cat_map m WHERE m.group_id = ingredient_groups.id
);

-- 8. Drop temporary mapping table
DROP TABLE _tmp_ig_cat_map;
