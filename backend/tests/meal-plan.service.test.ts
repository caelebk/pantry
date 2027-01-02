import { assertEquals, assertNotEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { mealPlanService } from '../src/services/meal-plan.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE kitchens (id TEXT PRIMARY KEY);
    CREATE TABLE recipes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE
    );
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
      restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
      prep_time_minutes INTEGER,
      calories INTEGER,
      servings INTEGER,
      cooked INTEGER NOT NULL DEFAULT 0,
      cooked_at TEXT,
      missing_ingredients TEXT,
      tags TEXT,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      created_by TEXT,
      updated_by TEXT,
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

    INSERT INTO users (id) VALUES ('test-user-id');
    INSERT INTO kitchens (id) VALUES ('test-kitchen-id'), ('other-kitchen');
  `);
  return db;
}

Deno.test('MealPlanService - missing metadata remains unknown through create and update', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        day: 'Monday',
        mealType: 'Dinner',
        recipeName: 'Unspecified recipe',
      },
      'test-kitchen-id',
      'test-user-id',
    );
    assertEquals(created.prepTimeMinutes, null);
    assertEquals(created.calories, null);
    assertEquals(created.servings, null);
    assertEquals(created.diningOrder, null);
    const updated = await mealPlanService.updateMealPlan(created.id, 'test-kitchen-id', {
      cooked: true,
    }, 'test-user-id');
    assertEquals(updated?.prepTimeMinutes, null);
    assertEquals(updated?.calories, null);
    assertEquals(updated?.servings, null);
    assertEquals((await mealPlanService.getAllMealPlans('test-kitchen-id'))[0], updated);
    assertEquals(await mealPlanService.getMealPlanById(created.id, 'other-kitchen'), null);
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - known zero metadata and user servings are preserved', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        day: 'Monday',
        mealType: 'Dinner',
        recipeName: 'Known recipe',
        prepTimeMinutes: 0,
        calories: 0,
        servings: 3,
      },
      'test-kitchen-id',
      'test-user-id',
    );
    assertEquals(created.prepTimeMinutes, 0);
    assertEquals(created.calories, 0);
    assertEquals(created.servings, 3);
    const updated = await mealPlanService.updateMealPlan(created.id, 'test-kitchen-id', {
      cooked: true,
    }, 'test-user-id');
    assertEquals(updated?.prepTimeMinutes, 0);
    assertEquals(updated?.calories, 0);
    assertEquals(updated?.servings, 3);
    const cleared = await mealPlanService.updateMealPlan(created.id, 'test-kitchen-id', {
      prepTimeMinutes: null,
      calories: null,
      servings: null,
    }, 'test-user-id');
    assertEquals(cleared?.prepTimeMinutes, null);
    assertEquals(cleared?.calories, null);
    assertEquals(cleared?.servings, null);
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - create and retrieve meal plan', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        day: 'Monday',
        mealType: 'Dinner',
        recipeName: 'Test Spaghetti',
        prepTimeMinutes: 20,
        calories: 500,
        servings: 2,
        cooked: false,
        missingIngredients: ['Garlic', 'Olive Oil'],
        tags: ['Italian'],
      },
      'test-kitchen-id',
      'test-user-id',
    );

    assertNotEquals(created.id, undefined);
    assertEquals(created.recipeName, 'Test Spaghetti');
    assertEquals(created.day, 'Monday');
    assertEquals(created.mealType, 'Dinner');
    assertEquals(created.cooked, false);
    assertEquals(created.missingIngredients, ['Garlic', 'Olive Oil']);

    const fetched = await mealPlanService.getMealPlanById(created.id, 'test-kitchen-id');
    assertEquals(fetched?.id, created.id);
    assertEquals(fetched?.recipeName, 'Test Spaghetti');

    await mealPlanService.deleteMealPlan(created.id, 'test-kitchen-id');
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - update meal plan status', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        day: 'Tuesday',
        mealType: 'Lunch',
        recipeName: 'Salad',
        cooked: false,
      },
      'test-kitchen-id',
      'test-user-id',
    );

    const updated = await mealPlanService.updateMealPlan(created.id, 'test-kitchen-id', {
      cooked: true,
    }, 'test-user-id');
    assertEquals(updated?.cooked, true);

    await mealPlanService.deleteMealPlan(created.id, 'test-kitchen-id');
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - delete meal plan', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        day: 'Wednesday',
        mealType: 'Breakfast',
        recipeName: 'Pancakes',
      },
      'test-kitchen-id',
      'test-user-id',
    );

    await mealPlanService.deleteMealPlan(created.id, 'test-kitchen-id');
    const fetched = await mealPlanService.getMealPlanById(created.id, 'test-kitchen-id');
    assertEquals(fetched, null);
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - derives day from plannedDate and tracks cookedAt lifecycle', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-03',
        mealType: 'Dinner',
        recipeName: 'Roast Chicken',
        cooked: false,
      },
      'test-kitchen-id',
      'test-user-id',
    );
    assertEquals(created.plannedDate, '2026-12-03');
    assertEquals(created.day, 'Thursday');
    assertEquals(created.cooked, false);
    assertEquals(created.cookedAt, null);

    const markedCooked = await mealPlanService.updateMealPlan(
      created.id,
      'test-kitchen-id',
      { cooked: true },
      'test-user-id',
    );
    assertEquals(markedCooked?.cooked, true);
    assertNotEquals(markedCooked?.cookedAt, null);

    const markedUncooked = await mealPlanService.updateMealPlan(
      created.id,
      'test-kitchen-id',
      { cooked: false },
      'test-user-id',
    );
    assertEquals(markedUncooked?.cooked, false);
    assertEquals(markedUncooked?.cookedAt, null);

    const moved = await mealPlanService.updateMealPlan(
      created.id,
      'test-kitchen-id',
      { plannedDate: '2026-12-05' },
      'test-user-id',
    );
    assertEquals(moved?.plannedDate, '2026-12-05');
    assertEquals(moved?.day, 'Saturday');
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - filters meal plans by date range and cooked state', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    await mealPlanService.createMealPlan(
      { plannedDate: '2026-11-23', mealType: 'Lunch', recipeName: 'Last Week Soup', cooked: true },
      'test-kitchen-id',
      'test-user-id',
    );
    await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-01',
        mealType: 'Dinner',
        recipeName: 'This Week Tacos',
        cooked: false,
      },
      'test-kitchen-id',
      'test-user-id',
    );
    await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-03',
        mealType: 'Dinner',
        recipeName: 'This Week Curry',
        cooked: true,
      },
      'test-kitchen-id',
      'test-user-id',
    );
    await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-10',
        mealType: 'Dinner',
        recipeName: 'Next Week Pasta',
        cooked: false,
      },
      'test-kitchen-id',
      'test-user-id',
    );

    const thisWeek = await mealPlanService.getAllMealPlans('test-kitchen-id', {
      startDate: '2026-11-30',
      endDate: '2026-12-06',
    });
    assertEquals(thisWeek.map((m) => m.recipeName), ['This Week Tacos', 'This Week Curry']);

    const cookedOnly = await mealPlanService.getAllMealPlans('test-kitchen-id', {
      cooked: true,
    });
    assertEquals(cookedOnly.map((m) => m.recipeName), ['Last Week Soup', 'This Week Curry']);
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - diningOrder create, sync orderedOn, update, remove, and cascade delete', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    const created = await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-30',
        mealType: 'Dinner',
        diningOrder: {
          restaurantName: '  Siam Kitchen  ',
          orderType: 'delivery',
          items: [
            { name: 'Pad Thai', unitPriceCents: 1650, quantity: 1 },
            { name: 'Spring Rolls', unitPriceCents: 700, quantity: 1 },
          ],
          charges: [
            { kind: 'tax', label: 'GST', amountCents: 211 },
            { kind: 'tip', amountCents: 450 },
            { kind: 'delivery_fee', amountCents: 400 },
          ],
          notes: 'Extra spicy',
        },
      },
      'test-kitchen-id',
      'test-user-id',
    );

    assertEquals(created.recipeId, undefined);
    assertEquals(created.recipeName, 'Siam Kitchen');
    assertNotEquals(created.diningOrder, null);
    assertEquals(created.diningOrder?.orderedOn, '2026-12-30');
    assertEquals(created.diningOrder?.subtotalCents, 2350);
    assertEquals(created.diningOrder?.chargesCents, 1061);
    assertEquals(created.diningOrder?.totalCents, 3411);
    assertEquals(created.diningOrder?.items.map((d) => d.name), ['Pad Thai', 'Spring Rolls']);
    assertEquals(created.diningOrder?.notes, 'Extra spicy');

    // Moving plannedDate syncs ordered_on automatically
    const moved = await mealPlanService.updateMealPlan(
      created.id,
      'test-kitchen-id',
      { plannedDate: '2026-12-31' },
      'test-user-id',
    );
    assertEquals(moved?.diningOrder?.orderedOn, '2026-12-31');

    // Updating diningOrder replaces items/charges and updates recipe_name
    const updated = await mealPlanService.updateMealPlan(
      created.id,
      'test-kitchen-id',
      {
        diningOrder: {
          restaurantName: 'Siam Bistro',
          orderType: 'takeout',
          totalCents: 2340,
        },
      },
      'test-user-id',
    );
    assertEquals(updated?.recipeName, 'Siam Bistro');
    assertEquals(updated?.diningOrder?.isTotalManual, true);
    assertEquals(updated?.diningOrder?.totalCents, 2340);
    assertEquals(updated?.diningOrder?.items, []);
    assertEquals(updated?.diningOrder?.charges, []);

    // Setting diningOrder: null deletes the dining order
    const cleared = await mealPlanService.updateMealPlan(
      created.id,
      'test-kitchen-id',
      { diningOrder: null, recipeName: 'Homemade Pasta' },
      'test-user-id',
    );
    assertEquals(cleared?.diningOrder, null);
    assertEquals(cleared?.recipeName, 'Homemade Pasta');
    const orphanCount = (db.prepare('SELECT COUNT(*) AS c FROM dining_orders').get() as {
      c: number;
    }).c;
    assertEquals(orphanCount, 0);

    // Cascade delete when meal plan is deleted
    const second = await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-28',
        mealType: 'Lunch',
        diningOrder: {
          restaurantName: 'Taco Spot',
          orderType: 'takeout',
          items: [{ name: 'Tacos', unitPriceCents: 1200, quantity: 1 }],
        },
      },
      'test-kitchen-id',
      'test-user-id',
    );
    await mealPlanService.deleteMealPlan(second.id, 'test-kitchen-id');
    const afterDeleteOrders = (db.prepare('SELECT COUNT(*) AS c FROM dining_orders').get() as {
      c: number;
    }).c;
    const afterDeleteItems = (db.prepare('SELECT COUNT(*) AS c FROM dining_order_items').get() as {
      c: number;
    }).c;
    assertEquals(afterDeleteOrders, 0);
    assertEquals(afterDeleteItems, 0);
  } finally {
    db.close();
  }
});

Deno.test('MealPlanService - rolls back transaction on diningOrder error and rejects recipeId + diningOrder', async () => {
  const db = createTestDB();
  setDB(db);
  try {
    db.prepare(
      "INSERT INTO restaurants (id, name, name_normalized, kitchen_id) VALUES ('r-other', 'Other', 'other', 'other-kitchen')",
    ).run();
    db.prepare(
      "INSERT INTO recipes (id, name, kitchen_id) VALUES ('rec-1', 'Soup', 'test-kitchen-id')",
    ).run();

    // Mutual exclusivity
    const conflictErr = await assertRejects(
      () =>
        mealPlanService.createMealPlan(
          {
            plannedDate: '2026-12-30',
            mealType: 'Dinner',
            recipeId: 'rec-1',
            diningOrder: { restaurantName: 'Pai', orderType: 'takeout' },
          },
          'test-kitchen-id',
          'test-user-id',
        ),
      AppError,
    );
    assertEquals(conflictErr.statusCode, 400);

    // Failed diningOrder insert rolls back meal_plans row atomically
    await assertRejects(
      () =>
        mealPlanService.createMealPlan(
          {
            plannedDate: '2026-12-30',
            mealType: 'Dinner',
            diningOrder: { restaurantId: 'r-other', restaurantName: 'Other', orderType: 'takeout' },
          },
          'test-kitchen-id',
          'test-user-id',
        ),
      AppError,
    );

    const mealPlanCount = (db.prepare('SELECT COUNT(*) AS c FROM meal_plans').get() as {
      c: number;
    }).c;
    assertEquals(mealPlanCount, 0);
  } finally {
    db.close();
  }
});
