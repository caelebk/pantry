import { assert, assertEquals, assertExists, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { cookingService } from '../src/services/cooking.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      username TEXT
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
    CREATE TABLE ingredient_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a'
    );
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_group_id INTEGER,
      default_unit_id INTEGER,
      par_level_quantity REAL,
      par_level_unit_id INTEGER,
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
      difficulty_id INTEGER,
      servings REAL,
      prep_time REAL,
      cook_time REAL,
      image_url TEXT,
      photo_id TEXT,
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
    CREATE TABLE shopping_list_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_id TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'kitchen-a'
    );
    CREATE TABLE cooking_logs (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL,
      recipe_id TEXT,
      meal_plan_id TEXT,
      servings_multiplier REAL NOT NULL DEFAULT 1,
      deductions_json TEXT NOT NULL DEFAULT '[]',
      leftover_item_id TEXT,
      cooked_by TEXT,
      cooked_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.prepare('INSERT INTO locations (id, name) VALUES (1, ?), (2, ?)').run('Pantry', 'Fridge');
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (1, ?, ?, ?, ?), (2, ?, ?, ?, ?), (3, ?, ?, ?, ?)',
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
  );
  return db;
}

const KITCHEN_A = 'kitchen-a';
const KITCHEN_B = 'kitchen-b';
const USER_A = '11111111-1111-4111-8111-111111111111';
const RECIPE_ID = '22222222-2222-4222-8222-222222222222';
const ING_FLOUR = '33333333-3333-4333-8333-333333333331';
const ING_EGGS = '33333333-3333-4333-8333-333333333332';
const ING_BUTTER = '33333333-3333-4333-8333-333333333333';
const ING_SUGAR = '33333333-3333-4333-8333-333333333334';

const ITEM_FLOUR_SOON = '44444444-4444-4444-8444-444444444441';
const ITEM_FLOUR_LATER = '44444444-4444-4444-8444-444444444442';
const ITEM_FLOUR_NULL_EXP = '44444444-4444-4444-8444-444444444443';
const ITEM_FLOUR_EXPIRED = '44444444-4444-4444-8444-444444444444';
const ITEM_BUTTER_UNCONVERTIBLE = '44444444-4444-4444-8444-444444444445';
const ITEM_FLOUR_KITCHEN_B = '44444444-4444-4444-8444-444444444446';

function isoOffsetDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

Deno.test('CookingService.previewCook - FIFO ordering, unit conversion, and expired exclusion', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(ING_FLOUR, 'Flour', 1, KITCHEN_A);
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(ING_EGGS, 'Eggs', 3, KITCHEN_A);
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(ING_BUTTER, 'Butter', 1, KITCHEN_A);
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(ING_SUGAR, 'Sugar', 1, KITCHEN_A);

  db.prepare(
    'INSERT INTO recipes (id, name, servings, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(RECIPE_ID, 'Pancakes', 4, KITCHEN_A);

  // Recipe needs 500 g flour, 2 pc eggs (missing), 100 g butter (only piece in stock -> unconvertible), 50 g sugar (partial: 20 g)
  db.prepare(
    'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id, ingredient_order) VALUES (?, ?, ?, ?, ?)',
  ).run(RECIPE_ID, ING_FLOUR, 500, 1, 1);
  db.prepare(
    'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id, ingredient_order) VALUES (?, ?, ?, ?, ?)',
  ).run(RECIPE_ID, ING_EGGS, 2, 3, 2);
  db.prepare(
    'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id, ingredient_order) VALUES (?, ?, ?, ?, ?)',
  ).run(RECIPE_ID, ING_BUTTER, 100, 1, 3);
  db.prepare(
    'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id, ingredient_order) VALUES (?, ?, ?, ?, ?)',
  ).run(RECIPE_ID, ING_SUGAR, 50, 1, 4);

  const now = new Date().toISOString();
  // Flour batches:
  // 1. Expired (yesterday) - 1000 g -> MUST be skipped
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    ITEM_FLOUR_EXPIRED,
    ING_FLOUR,
    'Expired Flour',
    1000,
    1,
    1,
    isoOffsetDays(-1),
    now,
    KITCHEN_A,
  );
  // 2. Null expiry - 500 g -> MUST come LAST (after non-null dates)
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_NULL_EXP, ING_FLOUR, 'Bulk Flour (No exp)', 500, 1, 1, null, now, KITCHEN_A);
  // 3. Soonest expiring (+2 days) - 0.2 kg (= 200 g)
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_SOON, ING_FLOUR, 'Soon Flour', 0.2, 2, 1, isoOffsetDays(2), now, KITCHEN_A);
  // 4. Later expiring (+10 days) - 400 g
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_LATER, ING_FLOUR, 'Later Flour', 400, 1, 1, isoOffsetDays(10), now, KITCHEN_A);
  // 5. Kitchen B flour (+1 day) -> MUST be ignored by Kitchen A
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    ITEM_FLOUR_KITCHEN_B,
    ING_FLOUR,
    'Kitchen B Flour',
    500,
    1,
    1,
    isoOffsetDays(1),
    now,
    KITCHEN_B,
  );

  // Butter in count unit (unconvertible to gram)
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    ITEM_BUTTER_UNCONVERTIBLE,
    ING_BUTTER,
    'Butter Stick',
    2,
    3,
    2,
    isoOffsetDays(5),
    now,
    KITCHEN_A,
  );

  // Sugar partial (20 g)
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    '44444444-4444-4444-8444-444444444449',
    ING_SUGAR,
    'Sugar Jar',
    20,
    1,
    1,
    null,
    now,
    KITCHEN_A,
  );

  const preview = await cookingService.previewCook(RECIPE_ID, KITCHEN_A, 1);
  assertEquals(preview.recipeId, RECIPE_ID);
  assertEquals(preview.recipeName, 'Pancakes');
  assertEquals(preview.servingsMultiplier, 1);

  // Flour should deduct 0.2 kg from Soon Flour, then 300 g from Later Flour (leaving Null Exp untouched)
  const flourDeductions = preview.deductions.filter((d) => d.ingredientId === ING_FLOUR);
  assertEquals(flourDeductions.length, 2);
  assertEquals(flourDeductions[0].itemId, ITEM_FLOUR_SOON);
  assertEquals(flourDeductions[0].deductQuantity, 0.2);
  assertEquals(flourDeductions[0].itemUnitId, 2);
  assertEquals(flourDeductions[1].itemId, ITEM_FLOUR_LATER);
  assertEquals(flourDeductions[1].deductQuantity, 300);

  // Sugar deduction should be 20 g
  const sugarDeductions = preview.deductions.filter((d) => d.ingredientId === ING_SUGAR);
  assertEquals(sugarDeductions.length, 1);
  assertEquals(sugarDeductions[0].deductQuantity, 20);

  // Missing ingredients: Eggs (missing), Butter (unconvertible), Sugar (insufficient: 30 g short)
  assertEquals(preview.missingIngredients.length, 3);
  const eggsMiss = preview.missingIngredients.find((m) => m.ingredientId === ING_EGGS);
  assertEquals(eggsMiss?.reason, 'missing');
  assertEquals(eggsMiss?.shortfallQuantity, 2);

  const butterMiss = preview.missingIngredients.find((m) => m.ingredientId === ING_BUTTER);
  assertEquals(butterMiss?.reason, 'unconvertible');

  const sugarMiss = preview.missingIngredients.find((m) => m.ingredientId === ING_SUGAR);
  assertEquals(sugarMiss?.reason, 'insufficient');
  assertEquals(sugarMiss?.coveredQuantity, 20);
  assertEquals(sugarMiss?.shortfallQuantity, 30);

  // Servings multiplier = 2 -> Flour needs 1000 g: 200 g (0.2 kg) + 400 g + 400 g from null exp
  const scaled = await cookingService.previewCook(RECIPE_ID, KITCHEN_A, 2);
  const scaledFlour = scaled.deductions.filter((d) => d.ingredientId === ING_FLOUR);
  assertEquals(scaledFlour.length, 3);
  assertEquals(scaledFlour[0].itemId, ITEM_FLOUR_SOON);
  assertEquals(scaledFlour[0].deductQuantity, 0.2);
  assertEquals(scaledFlour[1].itemId, ITEM_FLOUR_LATER);
  assertEquals(scaledFlour[1].deductQuantity, 400);
  assertEquals(scaledFlour[2].itemId, ITEM_FLOUR_NULL_EXP);
  assertEquals(scaledFlour[2].deductQuantity, 400);
});

Deno.test('CookingService.cookRecipe - decrements, deletes depleted, updates meal plan, logs cooking & leftovers, returns low stock', async () => {
  const db = createTestDB();
  setDB(db);

  // Flour is a staple with par level 300 g
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, par_level_quantity, par_level_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(ING_FLOUR, 'Flour', 1, 300, 1, KITCHEN_A);

  db.prepare(
    'INSERT INTO recipes (id, name, servings, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(RECIPE_ID, 'Flatbread', 2, KITCHEN_A);

  const now = new Date().toISOString();
  // Batch 1: 200 g -> will be fully depleted & deleted
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_SOON, ING_FLOUR, 'Small Flour', 200, 1, 1, isoOffsetDays(2), now, KITCHEN_A);
  // Batch 2: 300 g -> deduct 150 g, leaving 150 g (which is below par level 300 g!)
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_LATER, ING_FLOUR, 'Main Flour', 300, 1, 1, isoOffsetDays(10), now, KITCHEN_A);

  const mealPlanId = 'mp-cook-1';
  db.prepare(
    'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
  ).run(mealPlanId, 'Monday', '2026-12-12', 'Dinner', RECIPE_ID, 'Flatbread', KITCHEN_A);

  const result = await cookingService.cookRecipe(RECIPE_ID, KITCHEN_A, USER_A, {
    servingsMultiplier: 1,
    mealPlanId,
    deductions: [
      { itemId: ITEM_FLOUR_SOON, quantity: 200 },
      { itemId: ITEM_FLOUR_LATER, quantity: 150 },
    ],
    leftover: {
      enabled: true,
      quantity: 2,
      unitId: 3, // piece
      locationId: 2, // Fridge
    },
  });

  assertExists(result.logId);
  assertEquals(result.recipeId, RECIPE_ID);
  assertEquals(result.mealPlanId, mealPlanId);
  assertEquals(result.deductions.length, 2);
  assertEquals(result.deductions[0].deleted, true);
  assertEquals(result.deductions[0].remainingQuantity, 0);
  assertEquals(result.deductions[1].deleted, false);
  assertEquals(result.deductions[1].remainingQuantity, 150);

  // Batch 1 deleted, Batch 2 updated to 150
  const deletedRow = db.prepare('SELECT id FROM ingredient_items WHERE id = ?').get(
    ITEM_FLOUR_SOON,
  );
  assertEquals(deletedRow, undefined);
  const updatedRow = db.prepare('SELECT quantity FROM ingredient_items WHERE id = ?').get(
    ITEM_FLOUR_LATER,
  ) as { quantity: number };
  assertEquals(updatedRow.quantity, 150);

  // Meal plan marked cooked = 1
  const mpRow = db.prepare('SELECT cooked, cooked_at FROM meal_plans WHERE id = ?').get(
    mealPlanId,
  ) as {
    cooked: number;
    cooked_at: string | null;
  };
  assertEquals(mpRow.cooked, 1);
  assertExists(mpRow.cooked_at);

  // Leftover item created with default label and ~+3 days expiry
  assertExists(result.leftoverItem);
  assertEquals(result.leftoverItem?.label, 'Flatbread (Leftover)');
  assertEquals(result.leftoverItem?.quantity, 2);
  assertEquals(result.leftoverItem?.unitId, 3);
  assertEquals(result.leftoverItem?.locationId, 2);
  assertExists(result.leftoverItem?.expirationDate);
  const diffDays = (new Date(result.leftoverItem!.expirationDate!).getTime() - Date.now()) /
    (24 * 60 * 60 * 1000);
  assert(diffDays > 2.8 && diffDays < 3.2, `Expected ~3 days expiry, got ${diffDays}`);

  // Cooking log inserted
  const logRow = db.prepare('SELECT * FROM cooking_logs WHERE id = ?').get(result.logId) as {
    kitchen_id: string;
    recipe_id: string;
    meal_plan_id: string;
    leftover_item_id: string;
    cooked_by: string;
    deductions_json: string;
  };
  assertEquals(logRow.kitchen_id, KITCHEN_A);
  assertEquals(logRow.recipe_id, RECIPE_ID);
  assertEquals(logRow.meal_plan_id, mealPlanId);
  assertEquals(logRow.leftover_item_id, result.leftoverItem!.id);
  assertEquals(logRow.cooked_by, USER_A);
  assertEquals(JSON.parse(logRow.deductions_json).length, 2);

  // Low stock returned (150 g < 300 g par level)
  assertEquals(result.lowStockIngredients.length, 1);
  assertEquals(result.lowStockIngredients[0].ingredientId, ING_FLOUR);
  assertEquals(result.lowStockIngredients[0].currentQuantity, 150);
  assertEquals(result.lowStockIngredients[0].deficitQuantity, 150);
});

Deno.test('CookingService - tenancy isolation & transaction rollback on invalid item', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare(
    'INSERT INTO recipes (id, name, servings, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run(RECIPE_ID, 'Secret Recipe', 2, KITCHEN_A);

  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_SOON, null, 'Kitchen A Item', 100, 1, 1, null, now, KITCHEN_A);
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(ITEM_FLOUR_KITCHEN_B, null, 'Kitchen B Item', 100, 1, 1, null, now, KITCHEN_B);

  // Kitchen B cannot preview Kitchen A's recipe
  await assertRejects(
    () => cookingService.previewCook(RECIPE_ID, KITCHEN_B, 1),
    AppError,
  );

  // Kitchen A deducting a Kitchen B item fails & rolls back earlier Kitchen A deduction
  await assertRejects(
    () =>
      cookingService.cookRecipe(RECIPE_ID, KITCHEN_A, USER_A, {
        deductions: [
          { itemId: ITEM_FLOUR_SOON, quantity: 50 },
          { itemId: ITEM_FLOUR_KITCHEN_B, quantity: 10 },
        ],
      }),
    AppError,
  );

  const itemARow = db.prepare('SELECT quantity FROM ingredient_items WHERE id = ?').get(
    ITEM_FLOUR_SOON,
  ) as { quantity: number };
  assertEquals(itemARow.quantity, 100);
});

Deno.test('CookingService.cookRecipe - rejects dining meals with AppError(400) without deducting stock', async () => {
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
      'INSERT INTO recipes (id, name, servings, kitchen_id) VALUES (?, ?, ?, ?)',
    ).run(RECIPE_ID, 'Pad Thai', 2, KITCHEN_A);

    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(ITEM_FLOUR_SOON, null, 'Rice Noodles', 500, 1, 1, null, now, KITCHEN_A);

    const diningMealPlanId = 'mp-dining-1';
    db.prepare(
      'INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, cooked, kitchen_id) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    ).run(diningMealPlanId, 'Friday', '2026-12-12', 'Dinner', 'Pai Northern Thai', KITCHEN_A);
    db.prepare(
      'INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type) VALUES (?, ?, ?, ?, ?)',
    ).run('do-cook-1', KITCHEN_A, diningMealPlanId, 'Pai Northern Thai', 'delivery');

    const err = await assertRejects(
      () =>
        cookingService.cookRecipe(RECIPE_ID, KITCHEN_A, USER_A, {
          mealPlanId: diningMealPlanId,
          deductions: [{ itemId: ITEM_FLOUR_SOON, quantity: 200 }],
        }),
      AppError,
    );
    assertEquals(err.statusCode, 400);

    // Stock untouched
    const itemRow = db.prepare('SELECT quantity FROM ingredient_items WHERE id = ?').get(
      ITEM_FLOUR_SOON,
    ) as { quantity: number };
    assertEquals(itemRow.quantity, 500);

    // Meal plan remains uncooked
    const mpRow = db.prepare('SELECT cooked FROM meal_plans WHERE id = ?').get(
      diningMealPlanId,
    ) as { cooked: number };
    assertEquals(mpRow.cooked, 0);

    // No cooking log written
    const logCount = (db.prepare('SELECT COUNT(*) AS cnt FROM cooking_logs').get() as {
      cnt: number;
    }).cnt;
    assertEquals(logCount, 0);
  } finally {
    db.close();
  }
});
