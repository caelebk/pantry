import { assert, assertEquals } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { computeRecipeRanking, sortRankedRecipes } from '../src/services/recipe-ranking.service.ts';
import { recipeService } from '../src/services/recipe.service.ts';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function createRankingTestDB(): Database {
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
    CREATE TABLE difficulties (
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
    CREATE TABLE recipe_steps (
      id TEXT PRIMARY KEY,
      recipe_id TEXT,
      step_number INTEGER NOT NULL,
      instruction_text TEXT NOT NULL,
      image_url TEXT,
      timer_seconds INTEGER,
      textarea_height INTEGER
    );
  `);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(1, 'gram', 'g', 'weight', 1);
  return db;
}

Deno.test('computeRecipeRanking - distinguishes expiring (0..7d), fresh (>7d), expired, and undated items', () => {
  const now = new Date('2026-10-03T12:00:00.000Z');
  const daysFromNow = (days: number) => new Date(now.getTime() + days * MS_PER_DAY).toISOString();

  const ingredients = [
    { ingredientId: 'ing-tomato', quantity: 200, unitId: 1 },
    { ingredientId: 'ing-spinach', quantity: 100, unitId: 1 },
    { ingredientId: 'ing-rice', quantity: 200, unitId: 1 },
    { ingredientId: 'ing-salt', quantity: 5, unitId: 1 },
  ];

  const items = [
    // Multiple expiring batches of same ingredient still count as 1 distinct recipe ingredient
    { ingredientId: 'ing-tomato', quantity: 100, expirationDate: daysFromNow(2) },
    { ingredientId: 'ing-tomato', quantity: 150, expirationDate: daysFromNow(5) },
    // Already expired spinach must be excluded; fresh spinach (>7d) does not count as expiring
    { ingredientId: 'ing-spinach', quantity: 200, expirationDate: daysFromNow(-1) },
    { ingredientId: 'ing-spinach', quantity: 150, expirationDate: daysFromNow(10) },
    // Exactly 7 days away is included in 0..7 window
    { ingredientId: 'ing-rice', quantity: 500, expirationDate: daysFromNow(7) },
    // Out-of-stock expiring item must be excluded
    { ingredientId: 'ing-salt', quantity: 0, expirationDate: daysFromNow(1) },
    // Undated stock for salt
    { ingredientId: 'ing-salt', quantity: 100, expirationDate: null },
  ];

  const metrics = computeRecipeRanking(ingredients, items, 100, now);

  assertEquals(metrics.expiringMatchCount, 2); // tomato (2d) and rice (7d)
  assertEquals(metrics.soonestExpiringDays, 2);
  assert(metrics.useItUpScore > 2000);
});

Deno.test('computeRecipeRanking - returns null soonestExpiringDays when matched items have no expiry date', () => {
  const now = new Date('2026-10-03T12:00:00.000Z');
  const metrics = computeRecipeRanking(
    [{ ingredientId: 'ing-flour', quantity: 200, unitId: 1 }],
    [{ ingredientId: 'ing-flour', quantity: 500, expirationDate: null }],
    100,
    now,
  );

  assertEquals(metrics.expiringMatchCount, 0);
  assertEquals(metrics.soonestExpiringDays, null);
  assertEquals(metrics.useItUpScore, 100);
});

Deno.test('computeRecipeRanking - handles 0-day expiry as non-negative and beats later expiry', () => {
  const now = new Date('2026-10-03T12:00:00.000Z');
  const todayExpiry = new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString(); // +4h (0 days)
  const threeDaysExpiry = new Date(now.getTime() + 3 * MS_PER_DAY).toISOString();

  const urgent = computeRecipeRanking(
    [{ ingredientId: 'ing-milk', quantity: 100, unitId: 1 }],
    [{ ingredientId: 'ing-milk', quantity: 500, expirationDate: todayExpiry }],
    100,
    now,
  );
  const later = computeRecipeRanking(
    [{ ingredientId: 'ing-eggs', quantity: 2, unitId: 1 }],
    [{ ingredientId: 'ing-eggs', quantity: 6, expirationDate: threeDaysExpiry }],
    100,
    now,
  );

  assertEquals(urgent.expiringMatchCount, 1);
  assertEquals(urgent.soonestExpiringDays, 0);
  assertEquals(later.expiringMatchCount, 1);
  assertEquals(later.soonestExpiringDays, 3);
  assert(urgent.useItUpScore > later.useItUpScore);
});

Deno.test('sortRankedRecipes - orders distinctly for use_it_up vs availability vs name', () => {
  const recipes = [
    {
      id: 'r1',
      name: 'Zucchini Pasta',
      expiringMatchCount: 2,
      soonestExpiringDays: 2,
      useItUpScore: 2350,
      availabilityPercentage: 50,
    },
    {
      id: 'r2',
      name: 'Mango Salad',
      expiringMatchCount: 0,
      soonestExpiringDays: 20,
      useItUpScore: 100.0476,
      availabilityPercentage: 100,
    },
    {
      id: 'r3',
      name: 'Apple Tart',
      expiringMatchCount: 1,
      soonestExpiringDays: 1,
      useItUpScore: 1450,
      availabilityPercentage: 100,
    },
  ];

  const byUseItUp = sortRankedRecipes(recipes, 'use_it_up').map((r) => r.name);
  assertEquals(byUseItUp, ['Zucchini Pasta', 'Apple Tart', 'Mango Salad']);

  const byAvailability = sortRankedRecipes(recipes, 'availability').map((r) => r.name);
  assertEquals(byAvailability, ['Apple Tart', 'Mango Salad', 'Zucchini Pasta']);

  const byName = sortRankedRecipes(recipes, 'name').map((r) => r.name);
  assertEquals(byName, ['Apple Tart', 'Mango Salad', 'Zucchini Pasta']);
});

Deno.test('RecipeService.getAvailableRecipes - attaches ranking fields and sorts by use_it_up vs availability vs name', async () => {
  const db = createRankingTestDB();
  setDB(db);

  for (
    const [id, name] of [
      ['ing-spinach', 'Spinach'],
      ['ing-tomato', 'Tomato'],
      ['ing-rice', 'Rice'],
      ['ing-milk', 'Milk'],
    ]
  ) {
    db.prepare('INSERT INTO ingredients (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      id,
      name,
      'kitchen-a',
    );
  }

  const now = Date.now();
  const in1Day = new Date(now + 1 * MS_PER_DAY + 60_000).toISOString();
  const in5Days = new Date(now + 5 * MS_PER_DAY + 60_000).toISOString();
  const in20Days = new Date(now + 20 * MS_PER_DAY + 60_000).toISOString();
  const yesterday = new Date(now - 1 * MS_PER_DAY).toISOString();

  // Pantry items in kitchen-a
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('item-spinach', 'ing-spinach', 'Spinach', 300, 1, 1, in1Day, '2026-10-01', 'kitchen-a');
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('item-tomato', 'ing-tomato', 'Tomato', 300, 1, 1, in5Days, '2026-10-01', 'kitchen-a');
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('item-rice', 'ing-rice', 'Rice', 500, 1, 1, in20Days, '2026-10-01', 'kitchen-a');
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'item-expired',
    'ing-milk',
    'Expired Milk',
    500,
    1,
    1,
    yesterday,
    '2026-09-20',
    'kitchen-a',
  );

  // Recipe A: "Alpha Rice Bowl" - 0 expiring, fresh 20d
  await recipeService.create(
    {
      name: 'Alpha Rice Bowl',
      ingredients: [{ ingredientId: 'ing-rice', quantity: 100, unitId: 1 }],
    },
    'kitchen-a',
    'user-a',
  );

  // Recipe B: "Beta Tomato Salad" - 1 expiring (5d)
  await recipeService.create(
    {
      name: 'Beta Tomato Salad',
      ingredients: [{ ingredientId: 'ing-tomato', quantity: 100, unitId: 1 }],
    },
    'kitchen-a',
    'user-a',
  );

  // Recipe C: "Zucchini Rescue" - 2 expiring (1d + 5d)
  await recipeService.create(
    {
      name: 'Zucchini Rescue',
      ingredients: [
        { ingredientId: 'ing-spinach', quantity: 100, unitId: 1 },
        { ingredientId: 'ing-tomato', quantity: 100, unitId: 1 },
      ],
    },
    'kitchen-a',
    'user-a',
  );

  // Recipe D: requires expired milk -> not available
  await recipeService.create(
    {
      name: 'Milk Shake',
      ingredients: [{ ingredientId: 'ing-milk', quantity: 100, unitId: 1 }],
    },
    'kitchen-a',
    'user-a',
  );

  const defaultAvailable = await recipeService.getAvailableRecipes('kitchen-a');
  assertEquals(defaultAvailable.length, 3);
  assert(defaultAvailable.every((r) => typeof r.expiringMatchCount === 'number'));
  assert(defaultAvailable.every((r) => typeof r.useItUpScore === 'number'));

  const byUseItUp = await recipeService.getAvailableRecipes('kitchen-a', 'use_it_up');
  assertEquals(
    byUseItUp.map((r) => r.name),
    ['Zucchini Rescue', 'Beta Tomato Salad', 'Alpha Rice Bowl'],
  );
  assertEquals(byUseItUp[0].expiringMatchCount, 2);
  assertEquals(byUseItUp[0].soonestExpiringDays, 1);
  assert((byUseItUp[0].useItUpScore ?? 0) > (byUseItUp[1].useItUpScore ?? 0));
  assertEquals(byUseItUp[1].expiringMatchCount, 1);
  assertEquals(byUseItUp[1].soonestExpiringDays, 5);
  assertEquals(byUseItUp[2].expiringMatchCount, 0);
  assertEquals(byUseItUp[2].soonestExpiringDays, 20);

  const byName = await recipeService.getAvailableRecipes('kitchen-a', 'name');
  assertEquals(
    byName.map((r) => r.name),
    ['Alpha Rice Bowl', 'Beta Tomato Salad', 'Zucchini Rescue'],
  );

  const byAvailability = await recipeService.getAvailableRecipes('kitchen-a', 'availability');
  assertEquals(
    byAvailability.map((r) => r.name),
    ['Alpha Rice Bowl', 'Beta Tomato Salad', 'Zucchini Rescue'],
  );

  db.close();
});

Deno.test('RecipeService.getAvailableRecipes - isolates expiring items and recipes by kitchen_id', async () => {
  const db = createRankingTestDB();
  setDB(db);

  db.prepare('INSERT INTO ingredients (id, name, kitchen_id) VALUES (?, ?, ?)').run(
    'ing-garlic-a',
    'Garlic',
    'kitchen-a',
  );
  db.prepare('INSERT INTO ingredients (id, name, kitchen_id) VALUES (?, ?, ?)').run(
    'ing-garlic-b',
    'Garlic',
    'kitchen-b',
  );

  const now = Date.now();
  const tomorrow = new Date(now + 1 * MS_PER_DAY + 60_000).toISOString();
  const nextMonth = new Date(now + 30 * MS_PER_DAY + 60_000).toISOString();

  // Kitchen A has fresh garlic (30d)
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('item-a', 'ing-garlic-a', 'Garlic A', 100, 1, 1, nextMonth, '2026-10-01', 'kitchen-a');

  // Kitchen B has expiring garlic (1d) -> MUST NOT bleed into Kitchen A's ranking!
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('item-b', 'ing-garlic-b', 'Garlic B', 100, 1, 1, tomorrow, '2026-10-01', 'kitchen-b');

  await recipeService.create(
    {
      name: 'Kitchen A Garlic Bread',
      ingredients: [{ ingredientId: 'ing-garlic-a', quantity: 50, unitId: 1 }],
    },
    'kitchen-a',
    'user-a',
  );
  await recipeService.create(
    {
      name: 'Kitchen B Garlic Soup',
      ingredients: [{ ingredientId: 'ing-garlic-b', quantity: 50, unitId: 1 }],
    },
    'kitchen-b',
    'user-b',
  );

  const kitchenAResults = await recipeService.getAvailableRecipes('kitchen-a', 'use_it_up');
  assertEquals(kitchenAResults.length, 1);
  assertEquals(kitchenAResults[0].name, 'Kitchen A Garlic Bread');
  assertEquals(kitchenAResults[0].expiringMatchCount, 0);
  assert((kitchenAResults[0].soonestExpiringDays ?? 0) >= 29);

  const kitchenBResults = await recipeService.getAvailableRecipes('kitchen-b', 'use_it_up');
  assertEquals(kitchenBResults.length, 1);
  assertEquals(kitchenBResults[0].name, 'Kitchen B Garlic Soup');
  assertEquals(kitchenBResults[0].expiringMatchCount, 1);
  assert((kitchenBResults[0].soonestExpiringDays ?? 99) <= 1);

  db.close();
});
