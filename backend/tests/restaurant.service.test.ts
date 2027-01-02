import { assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { restaurantService } from '../src/services/restaurant.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE kitchens (id TEXT PRIMARY KEY);
    CREATE TABLE media_assets (id TEXT PRIMARY KEY);
    CREATE TABLE restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      offers_dine_in INTEGER CHECK (offers_dine_in IN (0, 1)),
      offers_takeout INTEGER CHECK (offers_takeout IN (0, 1)),
      offers_delivery INTEGER CHECK (offers_delivery IN (0, 1)),
      offers_direct_delivery INTEGER NOT NULL DEFAULT 0 CHECK (offers_direct_delivery IN (0, 1)),
      direct_delivery_fee_cents INTEGER CHECK (direct_delivery_fee_cents IS NULL OR direct_delivery_fee_cents >= 0),
      direct_delivery_url TEXT,
      archived_at TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (kitchen_id, name_normalized)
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
    CREATE TABLE meal_plans (
      id TEXT PRIMARY KEY,
      day TEXT NOT NULL,
      planned_date TEXT NOT NULL,
      meal_type TEXT NOT NULL,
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
      subtotal_cents INTEGER NOT NULL DEFAULT 0,
      charges_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL DEFAULT 0,
      is_total_manual INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      receipt_photo_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
      source TEXT NOT NULL DEFAULT 'manual',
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
      unit_price_cents INTEGER NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE dining_order_charges (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES dining_orders(id) ON DELETE CASCADE,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      label TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      rate_percent REAL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    INSERT INTO users (id) VALUES ('u1');
    INSERT INTO kitchens (id) VALUES ('k1'), ('k2');
  `);
  return db;
}

Deno.test('RestaurantService - CRUD, duplicate 409, stats sorting, archive/restore, upsertByName, and listOrders', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const thai = await restaurantService.create('k1', 'u1', { name: '  Thai   Basil ' });
    assertEquals(thai.name, 'Thai Basil');
    assertEquals(thai.archived, false);
    assertEquals(thai.dishCount, 0);
    assertEquals(thai.orderCount, 0);
    assertEquals(thai.lastOrderedOn, null);

    // Duplicate -> typed AppError(409)
    const dupErr = await assertRejects(
      () => restaurantService.create('k1', 'u1', { name: 'thai basil' }),
      AppError,
    );
    assertEquals(dupErr.statusCode, 409);

    const alpha = await restaurantService.create('k1', 'u1', { name: 'Alpha Cafe' });
    const chipotle = restaurantService.upsertByName('Chipotle', 'k1', 'u1');
    assertEquals(chipotle?.name, 'Chipotle');

    await restaurantService.create('k2', 'u1', { name: 'Other Kitchen Spot' });

    // Add 1 active dish + 1 archived dish + 2 orders to Thai Basil
    db.prepare(
      "INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized) VALUES ('d1', ?, 'k1', 'Pad Thai', 'pad thai')",
    ).run(thai.id);
    db.prepare(
      "INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized, archived_at) VALUES ('d2', ?, 'k1', 'Old Soup', 'old soup', datetime('now'))",
    ).run(thai.id);
    db.prepare(
      "INSERT INTO meal_plans (id, day, planned_date, meal_type, kitchen_id) VALUES ('mp1', 'Monday', '2026-12-01', 'Dinner', 'k1'), ('mp2', 'Friday', '2026-12-18', 'Dinner', 'k1')",
    ).run();
    db.prepare(
      "INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_id, restaurant_name, order_type, ordered_on, subtotal_cents, total_cents) VALUES ('o1', 'k1', 'mp1', ?, 'Thai Basil', 'takeout', '2026-12-01', 1500, 1650), ('o2', 'k1', 'mp2', ?, 'Thai Basil', 'delivery', '2026-12-18', 2500, 3100)",
    ).run(thai.id, thai.id);

    // Sorting: lastOrderedOn DESC NULLS LAST, name COLLATE NOCASE ASC
    const list = await restaurantService.list('k1');
    assertEquals(list.map((r) => r.name), ['Thai Basil', 'Alpha Cafe', 'Chipotle']);
    assertEquals(list[0].dishCount, 1);
    assertEquals(list[0].orderCount, 2);
    assertEquals(list[0].lastOrderedOn, '2026-12-18');

    // listOrders returns newest first with mealPlanId, plannedDate, mealType
    const orders = await restaurantService.listOrders(thai.id, 'k1', 10);
    assertEquals(orders.length, 2);
    assertEquals(orders[0].id, 'o2');
    assertEquals(orders[0].mealPlanId, 'mp2');
    assertEquals(orders[0].plannedDate, '2026-12-18');
    assertEquals(orders[0].mealType, 'Dinner');
    assertEquals(orders[1].id, 'o1');

    // Rename conflict -> 409
    const renameConflict = await assertRejects(
      () => restaurantService.update(alpha.id, 'k1', 'u1', { name: 'thai basil' }),
      AppError,
    );
    assertEquals(renameConflict.statusCode, 409);

    // Cross-kitchen update returns null
    const crossUpdate = await restaurantService.update(thai.id, 'k2', 'u1', { name: 'Hacked' });
    assertEquals(crossUpdate, null);

    // Unreferenced -> hard delete
    const deletedRes = await restaurantService.deleteOrArchive(alpha.id, 'k1', 'u1');
    assertEquals(deletedRes, { deleted: true });

    // Referenced -> archive
    const archivedRes = await restaurantService.deleteOrArchive(thai.id, 'k1', 'u1');
    assertEquals(archivedRes, { archived: true });
    assertEquals((await restaurantService.list('k1')).map((r) => r.name), ['Chipotle']);
    assertEquals(
      (await restaurantService.list('k1', { includeArchived: true })).find((r) => r.id === thai.id)
        ?.archived,
      true,
    );

    // Restore explicitly
    const restored = await restaurantService.restore(thai.id, 'k1', 'u1');
    assertEquals(restored?.archived, false);

    // Archive again, then upsertByName restores it automatically
    await restaurantService.deleteOrArchive(thai.id, 'k1', 'u1');
    const upserted = restaurantService.upsertByName('thai basil', 'k1', 'u1');
    assertEquals(upserted?.id, thai.id);
    assertEquals((await restaurantService.getById(thai.id, 'k1'))?.archived, false);
  } finally {
    db.close();
  }
});
