-- Migration 0035: Restaurant fulfillment options, delivery providers with subscriptions,
-- restaurant-provider links, per-provider dish prices, and dining order provider tracking.

PRAGMA foreign_keys = ON;

ALTER TABLE restaurants ADD COLUMN offers_dine_in INTEGER CHECK (offers_dine_in IN (0, 1));
ALTER TABLE restaurants ADD COLUMN offers_takeout INTEGER CHECK (offers_takeout IN (0, 1));
ALTER TABLE restaurants ADD COLUMN offers_delivery INTEGER CHECK (offers_delivery IN (0, 1));
ALTER TABLE restaurants ADD COLUMN offers_direct_delivery INTEGER NOT NULL DEFAULT 0 CHECK (offers_direct_delivery IN (0, 1));
ALTER TABLE restaurants ADD COLUMN direct_delivery_fee_cents INTEGER CHECK (direct_delivery_fee_cents IS NULL OR direct_delivery_fee_cents >= 0);
ALTER TABLE restaurants ADD COLUMN direct_delivery_url TEXT;

CREATE TABLE delivery_providers (
  id TEXT PRIMARY KEY,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL,
  subscription_name TEXT,
  has_subscription INTEGER NOT NULL DEFAULT 0 CHECK (has_subscription IN (0, 1)),
  subscription_starts_on TEXT,
  subscription_expires_on TEXT,
  subscription_auto_renew INTEGER NOT NULL DEFAULT 0 CHECK (subscription_auto_renew IN (0, 1)),
  default_delivery_fee_cents INTEGER CHECK (default_delivery_fee_cents IS NULL OR default_delivery_fee_cents >= 0),
  default_service_fee_percent REAL CHECK (default_service_fee_percent IS NULL OR (default_service_fee_percent >= 0 AND default_service_fee_percent <= 100)),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE (kitchen_id, name_normalized)
);

CREATE INDEX idx_delivery_providers_kitchen ON delivery_providers(kitchen_id);

CREATE TABLE restaurant_delivery_providers (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES delivery_providers(id) ON DELETE CASCADE,
  kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
  delivery_fee_cents INTEGER CHECK (delivery_fee_cents IS NULL OR delivery_fee_cents >= 0),
  waived_by_subscription INTEGER NOT NULL DEFAULT 0 CHECK (waived_by_subscription IN (0, 1)),
  waiver_min_subtotal_cents INTEGER CHECK (waiver_min_subtotal_cents IS NULL OR waiver_min_subtotal_cents >= 0),
  menu_url TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE (restaurant_id, provider_id)
);

CREATE INDEX idx_restaurant_delivery_providers_restaurant ON restaurant_delivery_providers(restaurant_id);
CREATE INDEX idx_restaurant_delivery_providers_provider ON restaurant_delivery_providers(provider_id);

CREATE TABLE restaurant_dish_provider_prices (
  dish_id TEXT NOT NULL REFERENCES restaurant_dishes(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES delivery_providers(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (dish_id, provider_id)
);

ALTER TABLE dining_orders ADD COLUMN delivery_provider_id TEXT REFERENCES delivery_providers(id) ON DELETE SET NULL;
ALTER TABLE dining_orders ADD COLUMN is_direct_delivery INTEGER NOT NULL DEFAULT 0 CHECK (is_direct_delivery IN (0, 1));
CREATE INDEX idx_dining_orders_delivery_provider ON dining_orders(delivery_provider_id);
