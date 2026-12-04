-- Migration: Add calendar date (planned_date) and cooked_at timestamp to meal_plans

ALTER TABLE meal_plans ADD COLUMN planned_date TEXT;
ALTER TABLE meal_plans ADD COLUMN cooked_at TEXT;

-- Backfill existing weekday-only records onto the current Monday-Sunday local week
UPDATE meal_plans
SET planned_date = date(
  'now',
  'localtime',
  '-' || ((CAST(strftime('%w', 'now', 'localtime') AS INTEGER) + 6) % 7) || ' days',
  '+' || CASE day
    WHEN 'Monday' THEN '0'
    WHEN 'Tuesday' THEN '1'
    WHEN 'Wednesday' THEN '2'
    WHEN 'Thursday' THEN '3'
    WHEN 'Friday' THEN '4'
    WHEN 'Saturday' THEN '5'
    WHEN 'Sunday' THEN '6'
    ELSE '0'
  END || ' days'
)
WHERE planned_date IS NULL;

-- Backfill cooked_at for already-cooked meals
UPDATE meal_plans
SET cooked_at = COALESCE(created_at, datetime('now'))
WHERE cooked = 1 AND cooked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_meal_plans_kitchen_date ON meal_plans(kitchen_id, planned_date);
CREATE INDEX IF NOT EXISTS idx_meal_plans_kitchen_cooked ON meal_plans(kitchen_id, cooked, planned_date);
