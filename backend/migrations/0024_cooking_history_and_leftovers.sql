-- Migration 0024: Cooking history logs & leftover tracking
-- Standards: Foreign Keys Enabled, WAL Mode Compatible, Kitchen-Scoped Multi-Tenancy

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS cooking_logs (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
    kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
    recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
    meal_plan_id TEXT REFERENCES meal_plans(id) ON DELETE SET NULL,
    servings_multiplier REAL NOT NULL DEFAULT 1,
    deductions_json TEXT NOT NULL DEFAULT '[]',
    leftover_item_id TEXT REFERENCES ingredient_items(id) ON DELETE SET NULL,
    cooked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    cooked_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cooking_logs_kitchen_cooked_at
    ON cooking_logs(kitchen_id, cooked_at);
