import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { mealPlanSyncService } from '../src/services/meal-plan-sync.service.ts';
import {
  isValidShoppingDiffRequestDTO,
  isValidSyncShoppingListRequestDTO,
} from '../src/validators/meal-plan.validator.ts';

function createTestDB(options?: { omitSourceColumn?: boolean }): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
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
    CREATE TABLE kitchens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );
    CREATE TABLE units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      type TEXT NOT NULL,
      to_base_factor REAL NOT NULL
    );
    CREATE TABLE ingredient_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );
    CREATE TABLE ingredient_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ingredient_category_id INTEGER,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a'
    );
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_group_id INTEGER,
      default_unit_id INTEGER,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE ingredient_items (
      id TEXT PRIMARY KEY,
      ingredient_id TEXT,
      label TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      expiration_date TEXT,
      opened_date TEXT,
      purchase_date TEXT NOT NULL,
      notes TEXT,
      photo_id TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE recipes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      servings REAL,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE recipe_ingredients (
      recipe_id TEXT,
      ingredient_id TEXT,
      quantity REAL NOT NULL,
      unit_id INTEGER,
      ingredient_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (recipe_id, ingredient_id)
    );
    CREATE TABLE meal_plans (
      id TEXT PRIMARY KEY,
      day TEXT NOT NULL,
      planned_date TEXT,
      meal_type TEXT NOT NULL,
      recipe_id TEXT,
      recipe_name TEXT NOT NULL,
      prep_time_minutes INTEGER,
      calories INTEGER,
      servings INTEGER,
      cooked INTEGER NOT NULL DEFAULT 0,
      cooked_at TEXT,
      missing_ingredients TEXT,
      tags TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE stores (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      kitchen_id TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    ${
    options?.omitSourceColumn
      ? `
    CREATE TABLE shopping_list_items (
      id TEXT PRIMARY KEY,
      ingredient_id TEXT,
      store_id TEXT,
      name TEXT NOT NULL,
      category TEXT DEFAULT 'General',
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'pcs',
      checked INTEGER NOT NULL DEFAULT 0,
      estimated_price REAL DEFAULT 0,
      store_name TEXT DEFAULT '',
      recipe_name TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT
    );`
      : `
    CREATE TABLE shopping_list_items (
      id TEXT PRIMARY KEY,
      ingredient_id TEXT,
      store_id TEXT,
      name TEXT NOT NULL,
      category TEXT DEFAULT 'General',
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'pcs',
      checked INTEGER NOT NULL DEFAULT 0,
      estimated_price REAL DEFAULT 0,
      store_name TEXT DEFAULT '',
      source TEXT DEFAULT 'manual',
      recipe_name TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT
    );`
  }
    CREATE UNIQUE INDEX idx_shopping_list_one_active_ingredient
      ON shopping_list_items(kitchen_id, ingredient_id)
      WHERE ingredient_id IS NOT NULL;
  `);

  db.prepare('INSERT INTO locations (id, name) VALUES (1, ?), (2, ?)').run('Pantry', 'Fridge');
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (1, ?, ?, ?, ?), (2, ?, ?, ?, ?), (3, ?, ?, ?, ?), (4, ?, ?, ?, ?)',
  ).run(
    'gram',
    'g',
    'weight',
    1,
    'kilogram',
    'kg',
    'weight',
    1000,
    'piece',
    'pc',
    'count',
    1,
    'milliliter',
    'ml',
    'volume',
    1,
  );
  return db;
}

const KITCHEN_A = 'kitchen-a';
const KITCHEN_B = 'kitchen-b';
const USER_A = '11111111-1111-4111-8111-111111111111';

const ING_FLOUR = '33333333-3333-4333-8333-333333333331';
const ING_EGGS = '33333333-3333-4333-8333-333333333332';
const ING_TOMATO = '33333333-3333-4333-8333-333333333333';
const ING_MILK = '33333333-3333-4333-8333-333333333334';
const ING_SALT = '33333333-3333-4333-8333-333333333335';

const REC_1 = '22222222-2222-4222-8222-222222222221';
const REC_2 = '22222222-2222-4222-8222-222222222222';
const REC_COOKED = '22222222-2222-4222-8222-222222222223';
const REC_OUTSIDE = '22222222-2222-4222-8222-222222222224';

const STORE_TRADER_JOES = 'store-tj';
const STORE_ARCHIVED = 'store-old';
const STORE_KITCHEN_B = 'store-kb';

function isoOffsetDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

Deno.test('MealPlanSync Validator - shopping-diff & sync-shopping-list payloads', () => {
  assertEquals(
    isValidShoppingDiffRequestDTO({ startDate: '2026-12-07', endDate: '2026-12-13' }),
    true,
  );
  assertEquals(
    isValidShoppingDiffRequestDTO({
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      includeCooked: true,
    }),
    true,
  );
  assertEquals(
    isValidShoppingDiffRequestDTO({ startDate: '2026-12-14', endDate: '2026-12-07' }),
    false,
  );
  assertEquals(
    isValidShoppingDiffRequestDTO({ startDate: '2026-02-30', endDate: '2026-03-02' }),
    false,
  );
  assertEquals(
    isValidShoppingDiffRequestDTO({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      includeCooked: 'true',
    }),
    false,
  );

  assertEquals(
    isValidSyncShoppingListRequestDTO({
      items: [{ name: 'Flour', quantity: 500, ingredientId: ING_FLOUR, unitId: 1, storeId: 's1' }],
    }),
    true,
  );
  assertEquals(isValidSyncShoppingListRequestDTO({ items: [] }), false);
  assertEquals(
    isValidSyncShoppingListRequestDTO({ items: [{ name: '   ', quantity: 1 }] }),
    false,
  );
  assertEquals(
    isValidSyncShoppingListRequestDTO({ items: [{ name: 'Flour', quantity: 0 }] }),
    false,
  );
  assertEquals(
    isValidSyncShoppingListRequestDTO({ items: [{ name: 'Flour', quantity: -2 }] }),
    false,
  );
  assertEquals(
    isValidSyncShoppingListRequestDTO({ items: [{ name: 'Flour', quantity: 1, unitId: 0 }] }),
    false,
  );
});

Deno.test('MealPlanSyncService.computeShoppingDiff - aggregation, unit conversion, stock & list subtraction, includeCooked', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    db.prepare(
      'INSERT INTO ingredient_groups (id, name, kitchen_id) VALUES (1, ?, ?), (2, ?, ?)',
    ).run('Baking', KITCHEN_A, 'Produce', KITCHEN_A);

    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_FLOUR, 'Flour', 1, 1, KITCHEN_A); // gram
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_EGGS, 'Eggs', 1, 3, KITCHEN_A); // piece
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_TOMATO, 'Tomato', 2, 3, KITCHEN_A); // piece
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_MILK, 'Milk', 1, 4, KITCHEN_A); // ml
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_SALT, 'Salt', 1, 1, KITCHEN_A); // gram

    db.prepare(
      'INSERT INTO stores (id, name, name_normalized, kitchen_id, archived) VALUES (?, ?, ?, ?, ?)',
    ).run(STORE_TRADER_JOES, "Trader Joe's", "trader joe's", KITCHEN_A, 0);
    db.prepare(
      'INSERT INTO stores (id, name, name_normalized, kitchen_id, archived) VALUES (?, ?, ?, ?, ?)',
    ).run(STORE_ARCHIVED, 'Closed Mart', 'closed mart', KITCHEN_A, 1);

    // Recipes
    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      REC_1,
      'Pasta Dough',
      KITCHEN_A,
    );
    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      REC_2,
      'Tomato Crepes',
      KITCHEN_A,
    );
    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      REC_COOKED,
      'Cooked Soup',
      KITCHEN_A,
    );
    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      REC_OUTSIDE,
      'Next Week Cake',
      KITCHEN_A,
    );

    // REC_1: 300 g flour, 3 pc eggs, 10 g salt
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_1, ING_FLOUR, 300, 1);
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_1, ING_EGGS, 3, 3);
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_1, ING_SALT, 10, 1);

    // REC_2: 0.7 kg flour (= 700 g), 4 pc tomatoes, 500 ml milk
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_2, ING_FLOUR, 0.7, 2);
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_2, ING_TOMATO, 4, 3);
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_2, ING_MILK, 500, 4);

    // REC_COOKED: 200 ml milk
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_COOKED, ING_MILK, 200, 4);

    // REC_OUTSIDE: 1000 g flour (outside date window)
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_OUTSIDE, ING_FLOUR, 1000, 1);

    // Meal plans in window 2026-12-07..2026-12-13
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('mp-1', 'Monday', '2026-12-07', 'Dinner', REC_1, 'Pasta Dough', 0, KITCHEN_A);
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('mp-2', 'Wednesday', '2026-12-09', 'Lunch', REC_2, 'Tomato Crepes', 0, KITCHEN_A);
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('mp-cooked', 'Tuesday', '2026-12-08', 'Lunch', REC_COOKED, 'Cooked Soup', 1, KITCHEN_A);
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('mp-custom', 'Thursday', '2026-12-10', 'Dinner', null, 'Takeout', 0, KITCHEN_A);
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('mp-out', 'Monday', '2026-12-14', 'Dinner', REC_OUTSIDE, 'Next Week Cake', 0, KITCHEN_A);

    const now = new Date().toISOString();
    // Stock:
    // - Flour: 0.2 kg (= 200 g) non-expired + 500 g EXPIRED (must be ignored!)
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('st-flour-ok', ING_FLOUR, 'Flour Bag', 0.2, 2, 1, isoOffsetDays(14), now, KITCHEN_A);
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('st-flour-exp', ING_FLOUR, 'Old Flour', 500, 1, 1, isoOffsetDays(-2), now, KITCHEN_A);
    // - Salt: 20 g non-expired (null expiry) -> completely covers 10 g needed
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('st-salt', ING_SALT, 'Salt Jar', 20, 1, 1, null, now, KITCHEN_A);
    // - Milk: 1 pc (incompatible unit with ml!) -> should NOT be subtracted from 500 ml
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('st-milk-pc', ING_MILK, 'Milk Carton', 1, 3, 2, isoOffsetDays(5), now, KITCHEN_A);

    // Shopping list items:
    // - Flour: 0.3 kg (= 300 g), unchecked, linked by ingredient_id, store = Trader Joe's
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, store_id, name, quantity, unit, checked, store_name, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'sl-flour',
      ING_FLOUR,
      STORE_TRADER_JOES,
      'Flour',
      0.3,
      'kg',
      0,
      "Trader Joe's",
      KITCHEN_A,
    );
    // - Tomato: 1 pc, unchecked, NO ingredient_id (matched by case-insensitive name 'tomato')
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, store_id, name, quantity, unit, checked, store_name, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('sl-tomato', null, null, '  tomato  ', 1, 'pc', 0, '', KITCHEN_A);
    // - Eggs: 10 pc, CHECKED (checked = 1 -> must NOT be deducted, and archived store ignored!)
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, store_id, name, quantity, unit, checked, store_name, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'sl-eggs-checked',
      ING_EGGS,
      STORE_ARCHIVED,
      'Eggs',
      10,
      'pc',
      1,
      'Closed Mart',
      KITCHEN_A,
    );

    const diff = await mealPlanSyncService.computeShoppingDiff(
      KITCHEN_A,
      '2026-12-07',
      '2026-12-13',
      false,
    );

    assertEquals(diff.startDate, '2026-12-07');
    assertEquals(diff.endDate, '2026-12-13');
    assertEquals(diff.mealPlanCount, 2); // mp-1 + mp-2 (mp-cooked, mp-custom, mp-out excluded)

    // Salt is fully covered -> should not appear
    assertEquals(diff.items.find((i) => i.ingredientId === ING_SALT), undefined);

    // Flour: 300 + 700 = 1000 g required, 200 g on hand, 300 g on list -> 500 g missing
    const flour = diff.items.find((i) => i.ingredientId === ING_FLOUR);
    assertExists(flour);
    assertEquals(flour.ingredientName, 'Flour');
    assertEquals(flour.ingredientGroupId, 1);
    assertEquals(flour.ingredientGroupName, 'Baking');
    assertEquals(flour.unitId, 1);
    assertEquals(flour.unitName, 'gram');
    assertEquals(flour.requiredQuantity, 1000);
    assertEquals(flour.onHandQuantity, 200);
    assertEquals(flour.alreadyOnListQuantity, 300);
    assertEquals(flour.missingQuantity, 500);
    assertEquals(flour.suggestedStoreId, STORE_TRADER_JOES);

    // Eggs: 3 required, 0 on hand, 0 unchecked on list -> 3 missing, archived store -> null
    const eggs = diff.items.find((i) => i.ingredientId === ING_EGGS);
    assertExists(eggs);
    assertEquals(eggs.requiredQuantity, 3);
    assertEquals(eggs.onHandQuantity, 0);
    assertEquals(eggs.alreadyOnListQuantity, 0);
    assertEquals(eggs.missingQuantity, 3);
    assertEquals(eggs.suggestedStoreId, null);

    // Tomato: 4 required, 0 on hand, 1 on list (matched by case-insensitive name) -> 3 missing
    const tomato = diff.items.find((i) => i.ingredientId === ING_TOMATO);
    assertExists(tomato);
    assertEquals(tomato.alreadyOnListQuantity, 1);
    assertEquals(tomato.missingQuantity, 3);

    // Milk: 500 ml required, incompatible 1 pc ignored -> 500 ml missing
    const milk = diff.items.find((i) => i.ingredientId === ING_MILK);
    assertExists(milk);
    assertEquals(milk.onHandQuantity, 0);
    assertEquals(milk.missingQuantity, 500);

    // With includeCooked = true: mp-cooked adds 200 ml milk -> 700 ml milk
    const diffWithCooked = await mealPlanSyncService.computeShoppingDiff(
      KITCHEN_A,
      '2026-12-07',
      '2026-12-13',
      true,
    );
    assertEquals(diffWithCooked.mealPlanCount, 3);
    const milkWithCooked = diffWithCooked.items.find((i) => i.ingredientId === ING_MILK);
    assertEquals(milkWithCooked?.requiredQuantity, 700);
    assertEquals(milkWithCooked?.missingQuantity, 700);
  } finally {
    db.close();
  }
});

Deno.test('MealPlanSyncService.syncShoppingDiffToList - inserts, merges duplicates safely, handles checked rows & schema without source', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    db.prepare('INSERT INTO ingredient_groups (id, name, kitchen_id) VALUES (1, ?, ?)').run(
      'Baking',
      KITCHEN_A,
    );
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_FLOUR, 'Flour', 1, 1, KITCHEN_A);
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_EGGS, 'Eggs', 1, 3, KITCHEN_A);
    db.prepare(
      'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
    ).run(ING_TOMATO, 'Tomato', 1, 3, KITCHEN_A);
    db.prepare(
      'INSERT INTO stores (id, name, name_normalized, kitchen_id, archived) VALUES (?, ?, ?, ?, ?)',
    ).run(STORE_TRADER_JOES, "Trader Joe's", "trader joe's", KITCHEN_A, 0);

    // Existing unchecked flour (0.3 kg) -> should merge cleanly
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, store_id, name, quantity, unit, checked, store_name, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('sl-flour', ING_FLOUR, null, 'Flour', 0.3, 'kg', 0, '', KITCHEN_A);

    // Existing CHECKED eggs row -> unique index on (kitchen_id, ingredient_id) would reject duplicate INSERT; must cleanly reuse/reset without throwing
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, store_id, name, quantity, unit, checked, store_name, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('sl-eggs', ING_EGGS, null, 'Eggs', 6, 'pc', 1, '', KITCHEN_A);

    // Existing manual unchecked 'tomato' with null ingredient_id -> should merge by case-insensitive name
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, store_id, name, quantity, unit, checked, store_name, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('sl-tomato', null, null, 'tomato', 1, 'pc', 0, '', KITCHEN_A);

    const res = await mealPlanSyncService.syncShoppingDiffToList(KITCHEN_A, USER_A, [
      {
        name: 'Flour',
        quantity: 500, // 500 g -> +0.5 kg onto existing 0.3 kg = 0.8 kg
        ingredientId: ING_FLOUR,
        unitId: 1,
        storeId: STORE_TRADER_JOES,
      },
      {
        name: 'Eggs',
        quantity: 4,
        ingredientId: ING_EGGS,
        unitId: 3,
      },
      {
        name: 'Tomato',
        quantity: 3,
        ingredientId: ING_TOMATO,
        unitId: 3,
        storeId: STORE_TRADER_JOES,
      },
      {
        name: 'Olive Oil',
        quantity: 1,
        unitId: 4,
        storeId: STORE_TRADER_JOES,
      },
    ]);

    assertEquals(res.items.length, 4);
    assertEquals(res.addedCount, 1); // Olive Oil
    assertEquals(res.mergedCount, 3); // Flour, Eggs (reopened), Tomato

    const flourRow = db.prepare(
      'SELECT quantity, unit, store_id, store_name, source FROM shopping_list_items WHERE id = ?',
    ).get('sl-flour') as {
      quantity: number;
      unit: string;
      store_id: string;
      store_name: string;
      source: string;
    };
    assertEquals(flourRow.quantity, 0.8);
    assertEquals(flourRow.unit, 'kg');
    assertEquals(flourRow.store_id, STORE_TRADER_JOES);
    assertEquals(flourRow.store_name, "Trader Joe's");

    const eggsRow = db.prepare(
      'SELECT quantity, checked, source FROM shopping_list_items WHERE id = ?',
    ).get('sl-eggs') as {
      quantity: number;
      checked: number;
      source: string;
    };
    assertEquals(eggsRow.quantity, 4);
    assertEquals(eggsRow.checked, 0);
    assertEquals(eggsRow.source, 'meal_plan');

    const tomatoRow = db.prepare(
      'SELECT quantity, ingredient_id, store_id FROM shopping_list_items WHERE id = ?',
    ).get('sl-tomato') as {
      quantity: number;
      ingredient_id: string;
      store_id: string;
    };
    assertEquals(tomatoRow.quantity, 4);
    assertEquals(tomatoRow.ingredient_id, ING_TOMATO);
    assertEquals(tomatoRow.store_id, STORE_TRADER_JOES);

    const oilRow = db.prepare(
      "SELECT name, category, quantity, unit, source, store_name FROM shopping_list_items WHERE name = 'Olive Oil'",
    ).get() as {
      name: string;
      category: string;
      quantity: number;
      unit: string;
      source: string;
      store_name: string;
    };
    assertEquals(oilRow.quantity, 1);
    assertEquals(oilRow.unit, 'ml');
    assertEquals(oilRow.source, 'meal_plan');
    assertEquals(oilRow.store_name, "Trader Joe's");
  } finally {
    db.close();
  }

  // Test minimal schema without `source` column
  const dbNoSource = createTestDB({ omitSourceColumn: true });
  setDB(dbNoSource);
  try {
    const res = await mealPlanSyncService.syncShoppingDiffToList(KITCHEN_A, USER_A, [
      { name: 'Garlic', quantity: 2, unitId: 3 },
    ]);
    assertEquals(res.addedCount, 1);
    assertEquals(res.items[0].name, 'Garlic');
  } finally {
    dbNoSource.close();
  }
});

Deno.test('MealPlanSyncService - kitchen_id tenancy isolation and transaction rollback', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    db.prepare(
      'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
    ).run(ING_FLOUR, 'Flour', 1, KITCHEN_A);
    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      REC_1,
      'Bread',
      KITCHEN_A,
    );
    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?)',
    ).run(REC_1, ING_FLOUR, 500, 1);
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('mp-a', 'Monday', '2026-12-07', 'Dinner', REC_1, 'Bread', 0, KITCHEN_A);
    db.prepare(
      'INSERT INTO stores (id, name, name_normalized, kitchen_id, archived) VALUES (?, ?, ?, ?, ?)',
    ).run(STORE_KITCHEN_B, 'Secret Store', 'secret store', KITCHEN_B, 0);

    // Kitchen B sees zero meals and zero diff items from Kitchen A
    const kitchenBDiff = await mealPlanSyncService.computeShoppingDiff(
      KITCHEN_B,
      '2026-12-07',
      '2026-12-13',
      false,
    );
    assertEquals(kitchenBDiff.mealPlanCount, 0);
    assertEquals(kitchenBDiff.items.length, 0);

    // Kitchen A cannot reference Kitchen B's storeId; transaction rolls back previous insert
    await assertRejects(
      () =>
        mealPlanSyncService.syncShoppingDiffToList(KITCHEN_A, USER_A, [
          { name: 'Sugar', quantity: 100, unitId: 1 },
          { name: 'Flour', quantity: 500, ingredientId: ING_FLOUR, storeId: STORE_KITCHEN_B },
        ]),
      AppError,
    );

    const sugarRow = db.prepare("SELECT id FROM shopping_list_items WHERE name = 'Sugar'").get();
    assertEquals(sugarRow, undefined);

    // Kitchen B cannot sync Kitchen A's ingredientId
    await assertRejects(
      () =>
        mealPlanSyncService.syncShoppingDiffToList(KITCHEN_B, USER_A, [
          { name: 'Flour', quantity: 500, ingredientId: ING_FLOUR },
        ]),
      AppError,
    );
  } finally {
    db.close();
  }
});

Deno.test('MealPlanSyncService.computeShoppingDiff - skips dining meals (without recipeId and with dining_orders row)', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    db.exec(`
      CREATE TABLE dining_orders (
        id TEXT PRIMARY KEY,
        kitchen_id TEXT NOT NULL,
        meal_plan_id TEXT UNIQUE NOT NULL,
        restaurant_name TEXT NOT NULL,
        order_type TEXT NOT NULL
      );
    `);

    db.prepare(
      'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
    ).run(ING_FLOUR, 'Flour', 1, KITCHEN_A, ING_TOMATO, 'Tomato', 3, KITCHEN_A);

    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?), (?, ?, ?)').run(
      REC_1,
      'Home Pasta',
      KITCHEN_A,
      REC_2,
      'Should Not Sync Recipe',
      KITCHEN_A,
    );

    db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
    ).run(REC_1, ING_FLOUR, 300, 1, REC_2, ING_TOMATO, 5, 3);

    // 1. Regular cooked recipe meal -> included
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).run('mp-home', 'Monday', '2026-12-07', 'Dinner', REC_1, 'Home Pasta', KITCHEN_A);

    // 2. Normal dining meal (no recipe_id + dining_orders row) -> skipped
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    ).run('mp-dining', 'Tuesday', '2026-12-08', 'Dinner', 'Pai Northern Thai', KITCHEN_A);
    db.prepare(
      'INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type) VALUES (?, ?, ?, ?, ?)',
    ).run('do-1', KITCHEN_A, 'mp-dining', 'Pai Northern Thai', 'delivery');

    // 3. Corrupted/hybrid meal plan with BOTH recipe_id AND dining_orders row -> must still be skipped
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).run('mp-dining-hybrid', 'Wednesday', '2026-12-09', 'Dinner', REC_2, 'Bad Hybrid', KITCHEN_A);
    db.prepare(
      'INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type) VALUES (?, ?, ?, ?, ?)',
    ).run('do-2', KITCHEN_A, 'mp-dining-hybrid', 'Bad Hybrid', 'restaurant');

    const diff = await mealPlanSyncService.computeShoppingDiff(
      KITCHEN_A,
      '2026-12-07',
      '2026-12-13',
      false,
    );

    assertEquals(diff.mealPlanCount, 1);
    assertEquals(diff.items.length, 1);
    assertEquals(diff.items[0].ingredientId, ING_FLOUR);
    assertEquals(diff.items.find((i) => i.ingredientId === ING_TOMATO), undefined);
  } finally {
    db.close();
  }
});
