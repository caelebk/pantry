import { assertEquals, assertThrows } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import {
  APP_CURRENCY,
  chargeSignedCents,
  computeTotals,
  tipBasisCents,
  tipFromPercent,
} from '../src/utils/money.ts';
import { diningOrderService } from '../src/services/dining-order.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE kitchens (id TEXT PRIMARY KEY);
    CREATE TABLE media_assets (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL
    );
    CREATE TABLE restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      archived_at TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (kitchen_id, name_normalized)
    );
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
    CREATE TABLE delivery_providers (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      subscription_name TEXT,
      has_subscription INTEGER NOT NULL DEFAULT 0,
      subscription_starts_on TEXT,
      subscription_expires_on TEXT,
      subscription_auto_renew INTEGER NOT NULL DEFAULT 0,
      default_delivery_fee_cents INTEGER,
      default_service_fee_percent REAL,
      archived_at TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (kitchen_id, name_normalized)
    );
    CREATE TABLE restaurant_delivery_providers (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      provider_id TEXT NOT NULL REFERENCES delivery_providers(id) ON DELETE CASCADE,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      delivery_fee_cents INTEGER,
      waived_by_subscription INTEGER NOT NULL DEFAULT 0,
      waiver_min_subtotal_cents INTEGER,
      menu_url TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (restaurant_id, provider_id)
    );
    CREATE TABLE restaurant_dish_provider_prices (
      dish_id TEXT NOT NULL REFERENCES restaurant_dishes(id) ON DELETE CASCADE,
      provider_id TEXT NOT NULL REFERENCES delivery_providers(id) ON DELETE CASCADE,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (dish_id, provider_id)
    );
    CREATE TABLE restaurant_dish_prices (
      dish_id TEXT NOT NULL REFERENCES restaurant_dishes(id) ON DELETE CASCADE,
      order_type TEXT NOT NULL CHECK (order_type IN ('restaurant','takeout','delivery')),
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (dish_id, order_type)
    );
    CREATE TABLE meal_plans (
      id TEXT PRIMARY KEY,
      day TEXT NOT NULL,
      planned_date TEXT,
      meal_type TEXT NOT NULL,
      recipe_id TEXT,
      recipe_name TEXT NOT NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE dining_orders (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      meal_plan_id TEXT UNIQUE REFERENCES meal_plans(id) ON DELETE CASCADE,
      restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
      restaurant_name TEXT NOT NULL,
      order_type TEXT NOT NULL CHECK (order_type IN ('restaurant','takeout','delivery')),
      delivery_provider_id TEXT REFERENCES delivery_providers(id) ON DELETE SET NULL,
      is_direct_delivery INTEGER NOT NULL DEFAULT 0,
      ordered_on TEXT NOT NULL,
      subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
      charges_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
      is_total_manual INTEGER NOT NULL DEFAULT 0,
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
      name TEXT NOT NULL,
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
      label TEXT,
      amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
      rate_percent REAL CHECK (rate_percent IS NULL OR (rate_percent >= 0 AND rate_percent <= 100)),
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    INSERT INTO users (id) VALUES ('u1'), ('u2');
    INSERT INTO kitchens (id) VALUES ('k1'), ('k2');
    INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, kitchen_id)
      VALUES ('mp1', 'Friday', '2026-12-18', 'Dinner', 'Pai', 'k1'),
             ('mp2', 'Saturday', '2026-12-19', 'Dinner', 'Pai', 'k1'),
             ('mp3', 'Sunday', '2026-12-20', 'Lunch', 'Other', 'k2');
  `);
  return db;
}

Deno.test('money utils - chargeSignedCents, computeTotals, tipBasisCents, tipFromPercent', () => {
  assertEquals(APP_CURRENCY, 'USD');
  assertEquals(chargeSignedCents({ kind: 'tax', amountCents: 270 }), 270);
  assertEquals(chargeSignedCents({ kind: 'discount', amountCents: 500 }), -500);
  assertEquals(chargeSignedCents({ kind: 'adjustment', amountCents: 125 }), 125);

  // Delivery example from §7.2: Khao soi x2 @ $18 + spring rolls @ $9 = $45 subtotal
  // delivery $3.99, service $4.50, promo -$5, GST $2.70, tip 15% of ($45 - $5 = $40) = $6
  const items = [
    { unitPriceCents: 1800, quantity: 2 },
    { unitPriceCents: 900, quantity: 1 },
  ];
  const baseCharges = [
    { kind: 'delivery_fee' as const, amountCents: 399 },
    { kind: 'service_fee' as const, amountCents: 450 },
    { kind: 'discount' as const, amountCents: 500 },
    { kind: 'tax' as const, amountCents: 270 },
  ];
  const basis = tipBasisCents(items, baseCharges);
  assertEquals(basis, 4000);
  const tip = tipFromPercent(basis, 15);
  assertEquals(tip, 600);

  const totals = computeTotals(items, [...baseCharges, { kind: 'tip', amountCents: tip }]);
  assertEquals(totals, {
    subtotalCents: 4500,
    chargesCents: 1219,
    totalCents: 5719,
    isTotalManual: false,
  });

  // Total-only mode allowed when 0 items and 0 charges
  assertEquals(computeTotals([], [], 2340), {
    subtotalCents: 0,
    chargesCents: 0,
    totalCents: 2340,
    isTotalManual: true,
  });

  // Manual total ignored when items exist
  assertEquals(computeTotals([{ unitPriceCents: 1000, quantity: 1 }], [], 9999), {
    subtotalCents: 1000,
    chargesCents: 0,
    totalCents: 1000,
    isTotalManual: false,
  });

  // Manual total ignored when charges exist
  assertEquals(computeTotals([], [{ kind: 'delivery_fee', amountCents: 300 }], 9999), {
    subtotalCents: 0,
    chargesCents: 300,
    totalCents: 300,
    isTotalManual: false,
  });

  // Discount larger than subtotal clamps total and tip basis to 0
  assertEquals(
    computeTotals(
      [{ unitPriceCents: 500, quantity: 1 }],
      [{ kind: 'discount', amountCents: 900 }],
    ),
    { subtotalCents: 500, chargesCents: -900, totalCents: 0, isTotalManual: false },
  );
  assertEquals(
    tipBasisCents(
      [{ unitPriceCents: 500, quantity: 1 }],
      [{ kind: 'discount', amountCents: 900 }],
    ),
    0,
  );
});

Deno.test('DiningOrderService - price memory isolated by order type and ignores zero prices', () => {
  const db = createTestDB();
  setDB(db);
  try {
    const deliveryOrder = diningOrderService.upsertForMealPlan(
      'mp1',
      'k1',
      'u1',
      {
        restaurantName: 'Pai Northern Thai',
        orderType: 'delivery',
        items: [
          { name: 'Khao Soi', unitPriceCents: 1800, quantity: 2 },
          { name: 'Water', unitPriceCents: 0, quantity: 1 },
        ],
        charges: [
          { kind: 'tax', label: 'GST', amountCents: 180 },
          { kind: 'tip', amountCents: 540, ratePercent: 15 },
        ],
      },
      '2026-12-18',
    );
    assertEquals(deliveryOrder.subtotalCents, 3600);
    assertEquals(deliveryOrder.chargesCents, 720);
    assertEquals(deliveryOrder.totalCents, 4320);
    assertEquals(deliveryOrder.isTotalManual, false);
    assertEquals(deliveryOrder.currency, APP_CURRENCY);
    assertEquals(deliveryOrder.source, 'manual');

    // Second order at same restaurant for dine-in should NOT overwrite delivery price
    const restaurantOrder = diningOrderService.upsertForMealPlan(
      'mp2',
      'k1',
      'u1',
      {
        restaurantName: 'pai northern thai',
        orderType: 'restaurant',
        items: [{ name: 'khao soi', unitPriceCents: 1600, quantity: 1 }],
      },
      '2026-12-19',
    );
    assertEquals(restaurantOrder.restaurantId, deliveryOrder.restaurantId);
    assertEquals(restaurantOrder.items[0].dishId, deliveryOrder.items[0].dishId);

    const khaoSoiId = deliveryOrder.items[0].dishId!;
    const waterId = deliveryOrder.items[1].dishId!;
    const prices = db.prepare(
      'SELECT order_type, price_cents FROM restaurant_dish_prices WHERE dish_id = ? ORDER BY order_type',
    ).all(khaoSoiId) as { order_type: string; price_cents: number }[];
    assertEquals(prices, [
      { order_type: 'delivery', price_cents: 1800 },
      { order_type: 'restaurant', price_cents: 1600 },
    ]);

    const waterPrices = db.prepare(
      'SELECT * FROM restaurant_dish_prices WHERE dish_id = ?',
    ).all(waterId);
    assertEquals(waterPrices.length, 0);

    // Batch load works for multiple meal plans
    const loaded = diningOrderService.loadByMealPlanIds('k1', ['mp1', 'mp2']);
    assertEquals(loaded.size, 2);
    assertEquals(loaded.get('mp1')?.items.length, 2);
    assertEquals(loaded.get('mp1')?.charges.length, 2);
    assertEquals(loaded.get('mp2')?.totalCents, 1600);
  } finally {
    db.close();
  }
});

Deno.test('DiningOrderService - snapshots survive restaurant and dish rename or archive', () => {
  const db = createTestDB();
  setDB(db);
  try {
    const order = diningOrderService.upsertForMealPlan(
      'mp1',
      'k1',
      'u1',
      {
        restaurantName: 'Old Name Thai',
        orderType: 'takeout',
        items: [{ name: 'Old Pad Thai', unitPriceCents: 1500, quantity: 1 }],
      },
      '2026-12-18',
    );

    db.prepare(
      "UPDATE restaurants SET name = 'New Name Thai', name_normalized = 'new name thai', archived_at = datetime('now') WHERE id = ?",
    ).run(order.restaurantId!);
    db.prepare(
      "UPDATE restaurant_dishes SET name = 'New Pad Thai', name_normalized = 'new pad thai', archived_at = datetime('now') WHERE id = ?",
    ).run(order.items[0].dishId!);

    const fetched = diningOrderService.loadByMealPlanIds('k1', ['mp1']).get('mp1')!;
    assertEquals(fetched.restaurantName, 'Old Name Thai');
    assertEquals(fetched.items[0].name, 'Old Pad Thai');
    assertEquals(fetched.items[0].unitPriceCents, 1500);
  } finally {
    db.close();
  }
});

Deno.test('DiningOrderService - enforces kitchen isolation (404) for restaurantId, dishId, and receiptPhotoId', () => {
  const db = createTestDB();
  setDB(db);
  try {
    db.prepare(
      "INSERT INTO restaurants (id, name, name_normalized, kitchen_id) VALUES ('r-k2', 'K2 Spot', 'k2 spot', 'k2')",
    ).run();
    db.prepare(
      "INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized) VALUES ('d-k2', 'r-k2', 'k2', 'K2 Dish', 'k2 dish')",
    ).run();
    db.prepare(
      "INSERT INTO media_assets (id, kitchen_id, storage_key, mime_type, byte_size) VALUES ('m-k2', 'k2', 'k2.jpg', 'image/jpeg', 100)",
    ).run();
    db.prepare(
      "INSERT INTO restaurants (id, name, name_normalized, kitchen_id) VALUES ('r-k1', 'K1 Spot', 'k1 spot', 'k1')",
    ).run();
    db.prepare(
      "INSERT INTO restaurants (id, name, name_normalized, kitchen_id) VALUES ('r-k1b', 'K1 Other', 'k1 other', 'k1')",
    ).run();
    db.prepare(
      "INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized) VALUES ('d-k1b', 'r-k1b', 'k1', 'Wrong Rest Dish', 'wrong rest dish')",
    ).run();

    // Cross-kitchen restaurantId
    assertThrows(
      () =>
        diningOrderService.upsertForMealPlan(
          'mp1',
          'k1',
          'u1',
          { restaurantId: 'r-k2', restaurantName: 'K2 Spot', orderType: 'takeout' },
          '2026-12-18',
        ),
      AppError,
      'Restaurant not found',
    );

    // Cross-kitchen receiptPhotoId
    assertThrows(
      () =>
        diningOrderService.upsertForMealPlan(
          'mp1',
          'k1',
          'u1',
          {
            restaurantName: 'K1 Spot',
            orderType: 'takeout',
            receiptPhotoId: 'm-k2',
          },
          '2026-12-18',
        ),
      AppError,
      'Receipt photo not found',
    );

    // Dish from wrong restaurant
    assertThrows(
      () =>
        diningOrderService.upsertForMealPlan(
          'mp1',
          'k1',
          'u1',
          {
            restaurantId: 'r-k1',
            restaurantName: 'K1 Spot',
            orderType: 'takeout',
            items: [{
              dishId: 'd-k1b',
              name: 'Wrong Rest Dish',
              unitPriceCents: 1000,
              quantity: 1,
            }],
          },
          '2026-12-18',
        ),
      AppError,
      'Dish not found',
    );

    // Cross-kitchen dishId
    assertThrows(
      () =>
        diningOrderService.upsertForMealPlan(
          'mp1',
          'k1',
          'u1',
          {
            restaurantId: 'r-k1',
            restaurantName: 'K1 Spot',
            orderType: 'takeout',
            items: [{ dishId: 'd-k2', name: 'K2 Dish', unitPriceCents: 1000, quantity: 1 }],
          },
          '2026-12-18',
        ),
      AppError,
      'Dish not found',
    );
  } finally {
    db.close();
  }
});
