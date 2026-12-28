import { assertEquals, assertNotEquals } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { shoppingListBackendService } from '../src/services/shopping-list.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      username TEXT
    );
    CREATE TABLE profiles (
      user_id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL
    );
    CREATE TABLE ingredient_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );
    CREATE TABLE ingredient_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ingredient_category_id INTEGER,
      kitchen_id TEXT NOT NULL DEFAULT 'test-kitchen-id'
    );
    CREATE TABLE units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL
    );
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_group_id INTEGER,
      default_unit_id INTEGER,
      kitchen_id TEXT NOT NULL DEFAULT 'test-kitchen-id'
    );
    CREATE TABLE stores (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      kitchen_id TEXT NOT NULL
    );
    CREATE TABLE shopping_list_items (
      id TEXT PRIMARY KEY,
      ingredient_id TEXT,
      store_id TEXT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'pcs',
      checked INTEGER NOT NULL DEFAULT 0,
      estimated_price REAL NOT NULL DEFAULT 0,
      store_name TEXT NOT NULL DEFAULT '',
      source TEXT,
      recipe_name TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'test-kitchen-id',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
  return db;
}

Deno.test('ShoppingListService - create and retrieve item', async () => {
  const db = createTestDB();
  setDB(db);

  const created = await shoppingListBackendService.createItem(
    {
      name: 'Olive Oil',
      category: 'Pantry',
      quantity: 1,
      unit: 'bottle',
      estimatedPrice: 8.99,
    },
    'test-kitchen-id',
    'test-user-id',
  );

  assertNotEquals(created.id, undefined);
  assertEquals(created.name, 'Olive Oil');
  assertEquals(created.estimatedPrice, 8.99);
  assertEquals(created.checked, false);

  const fetched = await shoppingListBackendService.getItemById(created.id, 'test-kitchen-id');
  assertEquals(fetched?.id, created.id);

  // Clean up
  await shoppingListBackendService.deleteItem(created.id, 'test-kitchen-id');
  db.close();
});

Deno.test('ShoppingListService - bulk insert and delete checked', async () => {
  const db = createTestDB();
  setDB(db);

  const items = await shoppingListBackendService.createMultipleItems(
    [
      { name: 'Item A', checked: true },
      { name: 'Item B', checked: false },
    ],
    'test-kitchen-id',
    'test-user-id',
  );

  assertEquals(items.length, 2);

  const deletedCount = await shoppingListBackendService.deleteCheckedItems('test-kitchen-id');
  assertEquals(deletedCount, 1);

  // Clean up remaining item
  for (const item of items) {
    await shoppingListBackendService.deleteItem(item.id, 'test-kitchen-id');
  }
  db.close();
});

Deno.test('ShoppingListService - preserves explicit item name and unit when linked to an ingredient', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare("INSERT INTO units (id, name, short_name) VALUES (1, 'Gram', 'g')").run();
  db.prepare(
    "INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES ('ing-1', 'Baby Spinach', 1, 'test-kitchen-id')",
  ).run();

  const created = await shoppingListBackendService.createItem(
    {
      ingredientId: 'ing-1',
      name: 'Organic Baby Spinach',
      category: 'Produce',
      quantity: 2,
      unit: 'bags',
    },
    'test-kitchen-id',
    'test-user-id',
  );

  assertEquals(created.name, 'Organic Baby Spinach');
  assertEquals(created.unit, 'bags');

  const fetched = await shoppingListBackendService.getItemById(created.id, 'test-kitchen-id');
  assertEquals(fetched?.name, 'Organic Baby Spinach');
  assertEquals(fetched?.unit, 'bags');

  const all = await shoppingListBackendService.getAllItems('test-kitchen-id');
  assertEquals(all[0]?.name, 'Organic Baby Spinach');
  assertEquals(all[0]?.unit, 'bags');

  db.close();
});
