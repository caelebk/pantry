-- Extend meal_plans with structured dining & finance fields and add meal_plan_dishes child table.
ALTER TABLE meal_plans ADD COLUMN restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL;
ALTER TABLE meal_plans ADD COLUMN dining_type TEXT;
ALTER TABLE meal_plans ADD COLUMN price REAL;
ALTER TABLE meal_plans ADD COLUMN tax REAL;
ALTER TABLE meal_plans ADD COLUMN tip REAL;
ALTER TABLE meal_plans ADD COLUMN delivery_fee REAL;
ALTER TABLE meal_plans ADD COLUMN other_fees REAL;

CREATE TABLE IF NOT EXISTS meal_plan_dishes (
  id TEXT PRIMARY KEY,
  meal_plan_id TEXT NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price REAL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_meal_plans_restaurant ON meal_plans (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_meal_plan_dishes_plan ON meal_plan_dishes (meal_plan_id);
CREATE INDEX IF NOT EXISTS idx_meal_plan_dishes_kitchen ON meal_plan_dishes (kitchen_id);
