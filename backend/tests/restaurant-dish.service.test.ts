import { assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import {
  restaurantDishService,
  upsertDishByName,
} from '../src/services/restaurant-dish.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE kitchens (id TEXT PRIMARY KEY);
    CREATE TABLE restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      archived_at TEXT,
      created_by TEXT,
      updated_by TEXT,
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
      name_normalized TEXT NOT NULL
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
    CREATE TABLE dining_orders (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL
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

    INSERT INTO kitchens (id) VALUES ('k1'), ('k2');
    INSERT INTO restaurants (id, name, name_normalized, kitchen_id)
      VALUES ('r1', 'Pai', 'pai', 'k1'),
             ('r2', 'K2 Sushi', 'k2 sushi', 'k2');
  `);
  return db;
}

Deno.test('RestaurantDishService - CRUD, prices per order type, duplicate 409, and kitchen isolation', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await restaurantDishService.createDish('r1', 'k1', {
      name: '  Khao   Soi ',
      prices: { restaurant: 1650, delivery: 1850 },
    });
    assertEquals(created.name, 'Khao Soi');
    assertEquals(created.archived, false);
    assertEquals(created.prices, { restaurant: 1650, delivery: 1850 });

    // Duplicate normalized name -> 409
    const dupErr = await assertRejects(
      () => restaurantDishService.createDish('r1', 'k1', { name: 'khao soi' }),
      AppError,
    );
    assertEquals(dupErr.statusCode, 409);

    // Cross-kitchen restaurant -> 404
    const crossErr = await assertRejects(
      () => restaurantDishService.listDishes('r2', 'k1'),
      AppError,
    );
    assertEquals(crossErr.statusCode, 404);

    // Update name and partial prices preserves untouched order type
    const updated = await restaurantDishService.updateDish(created.id, 'r1', 'k1', {
      name: 'Khao Soi Chicken',
      prices: { takeout: 1700 },
    });
    assertEquals(updated.name, 'Khao Soi Chicken');
    assertEquals(updated.prices, { restaurant: 1650, delivery: 1850, takeout: 1700 });

    // Clear order-type and provider prices via null
    db.prepare(
      "INSERT INTO delivery_providers (id, kitchen_id, name, name_normalized) VALUES ('p1', 'k1', 'Uber Eats', 'uber eats')",
    ).run();
    const withProvider = await restaurantDishService.updateDish(created.id, 'r1', 'k1', {
      providerPrices: { p1: 1999 },
    });
    assertEquals(withProvider.providerPrices, { p1: 1999 });

    const cleared = await restaurantDishService.updateDish(created.id, 'r1', 'k1', {
      prices: { takeout: null },
      providerPrices: { p1: null },
    });
    assertEquals(cleared.prices, { restaurant: 1650, delivery: 1850 });
    assertEquals(cleared.providerPrices, {});

    // Hard delete when unreferenced
    const tempDish = await restaurantDishService.createDish('r1', 'k1', { name: 'Tea' });
    const delResult = await restaurantDishService.deleteOrArchiveDish(tempDish.id, 'r1', 'k1');
    assertEquals(delResult, { deleted: true });

    // Archive when referenced by dining_order_items
    db.prepare(
      "INSERT INTO dining_orders (id, kitchen_id, restaurant_id) VALUES ('o1', 'k1', 'r1')",
    )
      .run();
    db.prepare(
      "INSERT INTO dining_order_items (id, order_id, kitchen_id, dish_id, name, unit_price_cents, quantity) VALUES ('i1', 'o1', 'k1', ?, 'Khao Soi Chicken', 1850, 1)",
    ).run(created.id);

    const archResult = await restaurantDishService.deleteOrArchiveDish(created.id, 'r1', 'k1');
    assertEquals(archResult, { archived: true });

    assertEquals((await restaurantDishService.listDishes('r1', 'k1')).length, 0);
    const withArchived = await restaurantDishService.listDishes('r1', 'k1', {
      includeArchived: true,
    });
    assertEquals(withArchived.length, 1);
    assertEquals(withArchived[0].archived, true);

    // upsertDishByName restores archived dish
    const restored = upsertDishByName(db, 'r1', 'k1', 'khao soi chicken');
    assertEquals(restored.id, created.id);
    assertEquals((await restaurantDishService.listDishes('r1', 'k1')).length, 1);
  } finally {
    db.close();
  }
});
