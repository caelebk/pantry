-- Migration 0034: Dining orders aggregate, restaurant dish/price memory, and removal of legacy flat meal_plans dining columns (no backfill, per D1).

PRAGMA foreign_keys = ON;

ALTER TABLE restaurants ADD COLUMN archived_at TEXT;
ALTER TABLE restaurants ADD COLUMN created_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE restaurants ADD COLUMN updated_by TEXT REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE restaurant_dishes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL,
  archived_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE (restaurant_id, name_normalized)
);

CREATE TABLE restaurant_dish_prices (
  dish_id TEXT NOT NULL REFERENCES restaurant_dishes(id) ON DELETE CASCADE,
  order_type TEXT NOT NULL CHECK (order_type IN ('restaurant','takeout','delivery')),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (dish_id, order_type)
);

CREATE TABLE dining_orders (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  meal_plan_id TEXT UNIQUE REFERENCES meal_plans(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
  restaurant_name TEXT NOT NULL,                    -- snapshot
  order_type TEXT NOT NULL CHECK (order_type IN ('restaurant','takeout','delivery')),
  ordered_on TEXT NOT NULL,                         -- YYYY-MM-DD, mirrors meal_plans.planned_date
  subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  charges_cents INTEGER NOT NULL DEFAULT 0,         -- may be negative (discounts)
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  is_total_manual INTEGER NOT NULL DEFAULT 0,       -- 1 = total-only order
  currency TEXT NOT NULL DEFAULT 'USD',
  receipt_photo_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','receipt_scan')),
  notes TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE dining_order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES dining_orders(id) ON DELETE CASCADE,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  dish_id TEXT REFERENCES restaurant_dishes(id) ON DELETE SET NULL,
  name TEXT NOT NULL,                               -- snapshot
  unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE dining_order_charges (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES dining_orders(id) ON DELETE CASCADE,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('tax','tip','delivery_fee','service_fee','small_order_fee',
                                     'bag_fee','utensil_fee','discount','adjustment','other')),
  label TEXT,                                       -- e.g. 'GST', 'PST', custom name for 'other'
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), -- sign derived from kind
  rate_percent REAL CHECK (rate_percent IS NULL OR (rate_percent >= 0 AND rate_percent <= 100)),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_restaurant_dishes_restaurant ON restaurant_dishes(restaurant_id);
CREATE INDEX idx_dining_orders_kitchen_date ON dining_orders(kitchen_id, ordered_on);
CREATE INDEX idx_dining_orders_restaurant ON dining_orders(restaurant_id);
CREATE INDEX idx_dining_order_items_order ON dining_order_items(order_id);
CREATE INDEX idx_dining_order_charges_order ON dining_order_charges(order_id);

-- Legacy removal (no backfill, per D1)
DROP INDEX IF EXISTS idx_meal_plans_restaurant;
UPDATE meal_plans SET restaurant_id = NULL;
ALTER TABLE meal_plans DROP COLUMN restaurant_name;
ALTER TABLE meal_plans DROP COLUMN dining_type;
ALTER TABLE meal_plans DROP COLUMN price;
ALTER TABLE meal_plans DROP COLUMN tax;
ALTER TABLE meal_plans DROP COLUMN tip;
ALTER TABLE meal_plans DROP COLUMN delivery_fee;
ALTER TABLE meal_plans DROP COLUMN other_fees;
DROP TABLE IF EXISTS meal_plan_dishes;

-- Strip legacy 'Restaurant'/'Takeout'/'Delivery' entries from meal_plans.tags
UPDATE meal_plans
SET tags = (
  SELECT json_group_array(value)
  FROM json_each(meal_plans.tags)
  WHERE type != 'text' OR value NOT IN ('Restaurant', 'Takeout', 'Delivery')
)
WHERE tags IS NOT NULL
  AND json_valid(tags)
  AND json_type(tags) = 'array'
  AND EXISTS (
    SELECT 1
    FROM json_each(meal_plans.tags)
    WHERE type = 'text' AND value IN ('Restaurant', 'Takeout', 'Delivery')
  );
