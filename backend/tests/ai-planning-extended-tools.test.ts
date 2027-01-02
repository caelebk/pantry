import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects, assertStringIncludes } from '@std/assert';
import { planningTools } from '../src/ai/tools/planning.tools.ts';
import { PantryToolRegistry, ToolExecutionContext } from '../src/ai/tools/tool-registry.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import {
  shoppingListEvents,
  ShoppingListMutationType,
} from '../src/services/shopping-list-events.service.ts';

function createRegistry(): PantryToolRegistry {
  const registry = new PantryToolRegistry();
  registry.registerAll(planningTools);
  return registry;
}

function seedFixture(db: ReturnType<typeof initMigratedDB>) {
  db.exec(`
    DELETE FROM notification_preferences;
    DELETE FROM store_group_orders;
    DELETE FROM dining_order_charges;
    DELETE FROM dining_order_items;
    DELETE FROM dining_orders;
    DELETE FROM meal_plans;
    DELETE FROM recipe_ingredients;
    DELETE FROM recipes;
    DELETE FROM shopping_list_items;
    DELETE FROM ingredient_items;
    DELETE FROM ingredients;
    DELETE FROM ingredient_groups;
    DELETE FROM delivery_providers;
    DELETE FROM restaurants;
    DELETE FROM stores;
  `);

  const ensureLocation = (name: string) => {
    const existing = db.prepare('SELECT id FROM locations WHERE name = ?').get(name);
    if (!existing) {
      db.prepare('INSERT INTO locations (name) VALUES (?)').run(name);
    }
  };
  ensureLocation('Fridge');
  ensureLocation('Pantry');

  const ensureUnit = (name: string, shortName: string, type: string, factor: number) => {
    const existing = db.prepare('SELECT id FROM units WHERE short_name = ?').get(shortName);
    if (!existing) {
      db.prepare(
        'INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)',
      ).run(name, shortName, type, factor);
    }
  };
  ensureUnit('Gram', 'g', 'weight', 1);
  ensureUnit('Piece', 'pcs', 'count', 1);

  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized, status, global_role)
     VALUES (?, ?, ?, 'active', 'user')`,
  ).run('user-a', 'usera@pantry.test', 'usera@pantry.test');
  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized, status, global_role)
     VALUES (?, ?, ?, 'active', 'user')`,
  ).run('user-b', 'userb@pantry.test', 'userb@pantry.test');
  db.prepare('INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)').run(
    'user-a',
    'User A',
  );
  db.prepare('INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)').run(
    'user-b',
    'User B',
  );
  db.prepare('INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)').run(
    'kitchen-a',
    'Kitchen A',
    'user-a',
  );
  db.prepare('INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)').run(
    'kitchen-b',
    'Kitchen B',
    'user-b',
  );
  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status)
     VALUES (?, ?, 'owner', 'active')`,
  ).run('user-a', 'kitchen-a');
  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status)
     VALUES (?, ?, 'owner', 'active')`,
  ).run('user-b', 'kitchen-b');
}

const ownerCtx: ToolExecutionContext = {
  kitchenId: 'kitchen-a',
  userId: 'user-a',
  kitchenRole: 'owner',
  authType: 'jwt',
};

const viewerCtx: ToolExecutionContext = {
  kitchenId: 'kitchen-a',
  userId: 'user-a',
  kitchenRole: 'viewer',
  authType: 'jwt',
};

Deno.test('Planning Extended Tools - create_meal_plan & update_meal_plan diningOrder parity', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createRegistry();

    const createSchema = registry.get('create_meal_plan')?.inputSchema as unknown as {
      properties: { diningOrder: { properties: Record<string, unknown> } };
    };
    assertExists(createSchema.properties.diningOrder.properties.deliveryProviderId);
    assertExists(createSchema.properties.diningOrder.properties.isDirectDelivery);

    const providerId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO delivery_providers (id, kitchen_id, name, name_normalized)
       VALUES (?, 'kitchen-a', 'Uber Eats', 'uber eats')`,
    ).run(providerId);

    const recipeId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO recipes (id, name, kitchen_id) VALUES (?, 'Home Tacos', 'kitchen-a')`,
    ).run(recipeId);

    const otherKitchenRecipeId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO recipes (id, name, kitchen_id) VALUES (?, 'Other Curry', 'kitchen-b')`,
    ).run(otherKitchenRecipeId);

    // 1. Create with deliveryProviderId & isDirectDelivery: false
    const createdDelivery = await registry.execute(
      'create_meal_plan',
      {
        plannedDate: '2026-12-20',
        mealType: 'Dinner',
        diningOrder: {
          restaurantName: 'Taco Spot',
          orderType: 'delivery',
          deliveryProviderId: providerId,
          isDirectDelivery: false,
          items: [{ name: 'Birria Tacos', unitPriceCents: 1500, quantity: 1 }],
        },
      },
      ownerCtx,
    ) as {
      id: string;
      recipeName: string;
      diningOrder: {
        deliveryProviderId: string | null;
        isDirectDelivery: boolean;
        orderType: string;
      } | null;
    };

    assertExists(createdDelivery.diningOrder);
    assertEquals(createdDelivery.diningOrder.deliveryProviderId, providerId);
    assertEquals(createdDelivery.diningOrder.isDirectDelivery, false);

    // 2. Update diningOrder to direct delivery
    const updatedDirect = await registry.execute(
      'update_meal_plan',
      {
        id: createdDelivery.id,
        diningOrder: {
          restaurantName: 'Pizza Express',
          orderType: 'delivery',
          deliveryProviderId: null,
          isDirectDelivery: true,
        },
      },
      ownerCtx,
    ) as {
      recipeName: string;
      diningOrder: {
        restaurantName: string;
        deliveryProviderId: string | null;
        isDirectDelivery: boolean;
      } | null;
    };

    assertEquals(updatedDirect.recipeName, 'Pizza Express');
    assertExists(updatedDirect.diningOrder);
    assertEquals(updatedDirect.diningOrder.deliveryProviderId, null);
    assertEquals(updatedDirect.diningOrder.isDirectDelivery, true);

    // 3. Mutual exclusion on update_meal_plan -> 400
    const mutualErr = await assertRejects(
      () =>
        registry.execute(
          'update_meal_plan',
          {
            id: createdDelivery.id,
            recipeId,
            diningOrder: {
              restaurantName: 'Conflict Cafe',
              orderType: 'takeout',
            },
          },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(mutualErr.statusCode, 400);

    // 4. Invalid diningOrder payload on update_meal_plan -> 400
    const badDiningErr = await assertRejects(
      () =>
        registry.execute(
          'update_meal_plan',
          {
            id: createdDelivery.id,
            diningOrder: {
              restaurantName: 'Bad Diner',
              orderType: 'telepathy',
            },
          },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badDiningErr.statusCode, 400);

    // 5. Cross-kitchen recipeId on update_meal_plan -> 404
    const crossErr = await assertRejects(
      () =>
        registry.execute(
          'update_meal_plan',
          {
            id: createdDelivery.id,
            recipeId: otherKitchenRecipeId,
          },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(crossErr.statusCode, 404);

    // 6. Clear diningOrder and link a valid kitchen recipe
    const converted = await registry.execute(
      'update_meal_plan',
      {
        id: createdDelivery.id,
        diningOrder: null,
        recipeId,
        recipeName: 'Home Tacos',
      },
      ownerCtx,
    ) as {
      recipeId?: string;
      recipeName: string;
      diningOrder: unknown;
    };

    assertEquals(converted.diningOrder, null);
    assertEquals(converted.recipeId, recipeId);
    assertEquals(converted.recipeName, 'Home Tacos');
  } finally {
    closeDB();
  }
});

Deno.test('Planning Extended Tools - meal plan shopping diff & sync', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createRegistry();

    const gram = db.prepare("SELECT id FROM units WHERE short_name = 'g'").get() as { id: number };
    const fridge = db.prepare("SELECT id FROM locations WHERE name = 'Fridge'").get() as {
      id: number;
    };

    db.prepare(
      `INSERT INTO ingredient_groups (name, kitchen_id) VALUES ('Produce', 'kitchen-a')`,
    ).run();
    const groupRow = db.prepare(
      "SELECT id FROM ingredient_groups WHERE name = 'Produce' AND kitchen_id = 'kitchen-a'",
    ).get() as { id: number };

    const tomatoId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id)
       VALUES (?, 'Tomato', ?, ?, 'kitchen-a')`,
    ).run(tomatoId, groupRow.id, gram.id);

    // On hand: 200g Tomato
    db.prepare(
      `INSERT INTO ingredient_items (id, label, quantity, unit_id, location_id, ingredient_id, purchase_date, kitchen_id)
       VALUES (?, 'Tomatoes', 200, ?, ?, ?, '2026-12-19', 'kitchen-a')`,
    ).run(crypto.randomUUID(), gram.id, fridge.id, tomatoId);

    const storeId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO stores (id, name, name_normalized, kitchen_id)
       VALUES (?, 'Trader Joes', 'trader joes', 'kitchen-a')`,
    ).run(storeId);

    const recipeId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO recipes (id, name, servings, kitchen_id)
       VALUES (?, 'Tomato Soup', 2, 'kitchen-a')`,
    ).run(recipeId);
    db.prepare(
      `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id)
       VALUES (?, ?, 500, ?)`,
    ).run(recipeId, tomatoId, gram.id);

    db.prepare(
      `INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, servings, cooked, kitchen_id)
       VALUES (?, 'Monday', '2026-12-21', 'Dinner', ?, 'Tomato Soup', 2, 0, 'kitchen-a')`,
    ).run(crypto.randomUUID(), recipeId);

    // Invalid date range -> 400
    const badRangeErr = await assertRejects(
      () =>
        registry.execute(
          'get_meal_plan_shopping_diff',
          { startDate: '2026-12-25', endDate: '2026-12-21' },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badRangeErr.statusCode, 400);

    const diff = await registry.execute(
      'get_meal_plan_shopping_diff',
      { startDate: '2026-12-21', endDate: '2026-12-25', includeCooked: false },
      ownerCtx,
    ) as {
      mealPlanCount: number;
      items: Array<{
        ingredientId: string;
        ingredientName: string;
        requiredQuantity: number;
        onHandQuantity: number;
        missingQuantity: number;
      }>;
    };

    assertEquals(diff.mealPlanCount, 1);
    assertEquals(diff.items.length, 1);
    assertEquals(diff.items[0].ingredientId, tomatoId);
    assertEquals(diff.items[0].requiredQuantity, 500);
    assertEquals(diff.items[0].onHandQuantity, 200);
    assertEquals(diff.items[0].missingQuantity, 300);

    const events: ShoppingListMutationType[] = [];
    const unsubscribe = shoppingListEvents.subscribe('kitchen-a', (e) => events.push(e.type));
    try {
      const synced = await registry.execute(
        'sync_meal_plan_to_shopping_list',
        {
          items: [
            {
              name: 'Tomato',
              quantity: 300,
              ingredientName: 'Tomato',
              unitName: 'g',
              storeName: 'Trader Joes',
            },
          ],
        },
        ownerCtx,
      ) as {
        addedCount: number;
        mergedCount: number;
        items: Array<{
          ingredientId?: string;
          storeId?: string;
          storeName: string;
          quantity: number;
        }>;
      };

      assertEquals(synced.addedCount, 1);
      assertEquals(synced.items[0].ingredientId, tomatoId);
      assertEquals(synced.items[0].storeId, storeId);
      assertEquals(synced.items[0].storeName, 'Trader Joes');
      assertEquals(synced.items[0].quantity, 300);
      assertEquals(events, ['bulk_created']);
    } finally {
      unsubscribe();
    }

    // Unknown storeName in sync -> 404
    const badStoreErr = await assertRejects(
      () =>
        registry.execute(
          'sync_meal_plan_to_shopping_list',
          {
            items: [{ name: 'Basil', quantity: 1, storeName: 'Ghost Market' }],
          },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badStoreErr.statusCode, 404);
  } finally {
    closeDB();
  }
});

Deno.test('Planning Extended Tools - store aisle ordering tools', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createRegistry();

    const storeId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO stores (id, name, name_normalized, kitchen_id)
       VALUES (?, 'Whole Foods', 'whole foods', 'kitchen-a')`,
    ).run(storeId);

    db.prepare(
      `INSERT INTO ingredient_groups (name, kitchen_id) VALUES ('Produce', 'kitchen-a')`,
    ).run();
    db.prepare(
      `INSERT INTO ingredient_groups (name, kitchen_id) VALUES ('Dairy', 'kitchen-a')`,
    ).run();
    const produce = db.prepare(
      "SELECT id FROM ingredient_groups WHERE name = 'Produce' AND kitchen_id = 'kitchen-a'",
    ).get() as { id: number };
    const dairy = db.prepare(
      "SELECT id FROM ingredient_groups WHERE name = 'Dairy' AND kitchen_id = 'kitchen-a'",
    ).get() as { id: number };

    // Initial order is empty
    const initial = await registry.execute(
      'get_store_group_order',
      { storeName: 'Whole Foods' },
      ownerCtx,
    ) as { storeId: string; storeName: string; groupIds: string[] };
    assertEquals(initial.storeId, storeId);
    assertEquals(initial.groupIds, []);

    // Update using integer IDs
    const updatedInt = await registry.execute(
      'update_store_group_order',
      { storeName: 'Whole Foods', groupIds: [dairy.id, produce.id] },
      ownerCtx,
    ) as { groupIds: string[] };
    assertEquals(updatedInt.groupIds, [String(dairy.id), String(produce.id)]);

    // Read back by storeId
    const afterGet = await registry.execute(
      'get_store_group_order',
      { storeId },
      ownerCtx,
    ) as { groupIds: string[] };
    assertEquals(afterGet.groupIds, [String(dairy.id), String(produce.id)]);

    // Update using string IDs
    const updatedStr = await registry.execute(
      'update_store_group_order',
      { storeId, groupIds: [String(produce.id), String(dairy.id)] },
      ownerCtx,
    ) as { groupIds: string[] };
    assertEquals(updatedStr.groupIds, [String(produce.id), String(dairy.id)]);

    // Unknown store -> 404
    const notFoundErr = await assertRejects(
      () => registry.execute('get_store_group_order', { storeName: 'Nonexistent' }, ownerCtx),
      AppError,
    );
    assertEquals(notFoundErr.statusCode, 404);

    // Duplicate groupIds -> 400
    const dupErr = await assertRejects(
      () =>
        registry.execute(
          'update_store_group_order',
          { storeId, groupIds: [String(produce.id), String(produce.id)] },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(dupErr.statusCode, 400);
  } finally {
    closeDB();
  }
});

Deno.test('Planning Extended Tools - shopping list SSE events, estimatedPrice, storeId sync, check/uncheck & bulk delete', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createRegistry();

    const store1Id = crypto.randomUUID();
    const store2Id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO stores (id, name, name_normalized, kitchen_id)
       VALUES (?, 'Costco', 'costco', 'kitchen-a')`,
    ).run(store1Id);
    db.prepare(
      `INSERT INTO stores (id, name, name_normalized, kitchen_id)
       VALUES (?, 'Aldi', 'aldi', 'kitchen-a')`,
    ).run(store2Id);

    const events: ShoppingListMutationType[] = [];
    const unsubscribe = shoppingListEvents.subscribe('kitchen-a', (e) => events.push(e.type));
    try {
      // 1. Add items with estimatedPrice & category -> bulk_created
      const added = await registry.execute(
        'add_shopping_list_items',
        {
          items: [
            {
              name: 'Milk',
              quantity: 2,
              unit: 'pcs',
              storeName: 'Costco',
              estimatedPrice: 5.5,
              category: 'Dairy',
            },
            { name: 'Eggs', quantity: 1, unit: 'pcs', estimatedPrice: 4.0 },
            { name: 'Bread', quantity: 1, unit: 'pcs' },
          ],
        },
        ownerCtx,
      ) as {
        addedCount: number;
        items: Array<{
          id: string;
          estimatedPrice: number;
          category: string;
          storeId?: string;
          storeName: string;
        }>;
      };
      assertEquals(added.addedCount, 3);
      assertEquals(added.items[0].estimatedPrice, 5.5);
      assertEquals(added.items[0].category, 'Dairy');
      assertEquals(added.items[0].storeId, store1Id);
      assertEquals(events.at(-1), 'bulk_created');

      const [milk, eggs, bread] = added.items;

      // Negative estimatedPrice rejected -> 400
      const negPriceErr = await assertRejects(
        () =>
          registry.execute(
            'add_shopping_list_items',
            { items: [{ name: 'Bad', estimatedPrice: -1 }] },
            ownerCtx,
          ),
        AppError,
      );
      assertEquals(negPriceErr.statusCode, 400);

      // 2. Update item by storeName -> keeps storeId in sync + updates estimatedPrice & category
      const updated = await registry.execute(
        'update_shopping_list_item',
        {
          id: milk.id,
          storeName: 'Aldi',
          estimatedPrice: 3.99,
          category: 'Organic Dairy',
        },
        ownerCtx,
      ) as { storeId?: string; storeName: string; estimatedPrice: number; category: string };
      assertEquals(updated.storeId, store2Id);
      assertEquals(updated.storeName, 'Aldi');
      assertEquals(updated.estimatedPrice, 3.99);
      assertEquals(updated.category, 'Organic Dairy');
      assertEquals(events.at(-1), 'updated');

      // 3. Rename store -> updated SSE event
      await registry.execute(
        'update_store',
        { id: store2Id, name: 'Aldi Market' },
        ownerCtx,
      );
      assertEquals(events.at(-1), 'updated');

      // 4. mark_shopping_items_bought -> bulk_updated
      const bought = await registry.execute(
        'mark_shopping_items_bought',
        { ids: [milk.id] },
        ownerCtx,
      ) as { markedBoughtCount: number };
      assertEquals(bought.markedBoughtCount, 1);
      assertEquals(events.at(-1), 'bulk_updated');

      // 5. set_shopping_items_checked (check then uncheck) -> bulk_updated
      const checkedRes = await registry.execute(
        'set_shopping_items_checked',
        { ids: [eggs.id], checked: true },
        ownerCtx,
      ) as { updatedCount: number; checked: boolean };
      assertEquals(checkedRes.updatedCount, 1);
      assertEquals(checkedRes.checked, true);
      assertEquals(events.at(-1), 'bulk_updated');

      const uncheckedRes = await registry.execute(
        'set_shopping_items_checked',
        { ids: [eggs.id], checked: false },
        ownerCtx,
      ) as { updatedCount: number; checked: boolean };
      assertEquals(uncheckedRes.updatedCount, 1);
      assertEquals(uncheckedRes.checked, false);
      assertEquals(events.at(-1), 'bulk_updated');

      // 6. restock_purchased_items -> bulk_deleted
      const restocked = await registry.execute(
        'restock_purchased_items',
        { entries: [{ shoppingListItemId: bread.id, locationName: 'Pantry', unitName: 'pcs' }] },
        ownerCtx,
      ) as { restockedCount: number };
      assertEquals(restocked.restockedCount, 1);
      assertEquals(events.at(-1), 'bulk_deleted');

      // 7. clear_checked_shopping_items (milk is checked) -> deleted_checked
      const approvedOwner: ToolExecutionContext = { ...ownerCtx, destructiveApproved: true };
      const cleared = await registry.execute(
        'clear_checked_shopping_items',
        {},
        approvedOwner,
      ) as { deletedCount: number };
      assertEquals(cleared.deletedCount, 1);
      assertEquals(events.at(-1), 'deleted_checked');

      // 8. Add 2 items and bulk_delete_shopping_list_items -> bulk_deleted
      const added2 = await registry.execute(
        'add_shopping_list_items',
        { items: [{ name: 'Apple' }, { name: 'Banana' }] },
        ownerCtx,
      ) as { items: Array<{ id: string }> };
      const bulkDeleted = await registry.execute(
        'bulk_delete_shopping_list_items',
        { ids: added2.items.map((i) => i.id) },
        approvedOwner,
      ) as { deletedCount: number };
      assertEquals(bulkDeleted.deletedCount, 2);
      assertEquals(events.at(-1), 'bulk_deleted');

      // 9. delete_shopping_list_item (eggs) -> deleted
      const singleDeleted = await registry.execute(
        'delete_shopping_list_item',
        { id: eggs.id },
        approvedOwner,
      ) as { deleted: boolean };
      assertEquals(singleDeleted.deleted, true);
      assertEquals(events.at(-1), 'deleted');
    } finally {
      unsubscribe();
    }
  } finally {
    closeDB();
  }
});

Deno.test('Planning Extended Tools - digest & notification preference tools', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createRegistry();

    const today = new Date().toISOString().slice(0, 10);
    const fridge = db.prepare("SELECT id FROM locations WHERE name = 'Fridge'").get() as {
      id: number;
    };
    const pcs = db.prepare("SELECT id FROM units WHERE short_name = 'pcs'").get() as { id: number };

    // Seed expiring item today and tonight dinner
    db.prepare(
      `INSERT INTO ingredient_items (id, label, quantity, unit_id, location_id, purchase_date, expiration_date, kitchen_id)
       VALUES (?, 'Spinach', 1, ?, ?, ?, ?, 'kitchen-a')`,
    ).run(crypto.randomUUID(), pcs.id, fridge.id, today, today);
    db.prepare(
      `INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, kitchen_id)
       VALUES (?, 'Monday', ?, 'Dinner', 'Spinach Pasta', 'kitchen-a')`,
    ).run(crypto.randomUUID(), today);

    // Default preferences
    const defaultPrefs = await registry.execute(
      'get_notification_preferences',
      {},
      ownerCtx,
    ) as { digestEnabled: boolean; digestFrequency: string; expiryWindowDays: number };
    assertEquals(defaultPrefs.digestEnabled, false);
    assertEquals(defaultPrefs.digestFrequency, 'daily');
    assertEquals(defaultPrefs.expiryWindowDays, 3);

    // Update preferences
    const updatedPrefs = await registry.execute(
      'update_notification_preferences',
      {
        digestEnabled: true,
        digestFrequency: 'weekly',
        digestHour: 9,
        expiryWindowDays: 5,
        includeTonightDinner: true,
      },
      ownerCtx,
    ) as {
      digestEnabled: boolean;
      digestFrequency: string;
      digestHour: number;
      expiryWindowDays: number;
      includeTonightDinner: boolean;
    };
    assertEquals(updatedPrefs.digestEnabled, true);
    assertEquals(updatedPrefs.digestFrequency, 'weekly');
    assertEquals(updatedPrefs.digestHour, 9);
    assertEquals(updatedPrefs.expiryWindowDays, 5);
    assertEquals(updatedPrefs.includeTonightDinner, true);

    // Invalid preferences -> 400
    const badPrefsErr = await assertRejects(
      () =>
        registry.execute(
          'update_notification_preferences',
          { digestHour: 25 },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badPrefsErr.statusCode, 400);

    // Empty preferences update -> 400
    const emptyPrefsErr = await assertRejects(
      () => registry.execute('update_notification_preferences', {}, ownerCtx),
      AppError,
    );
    assertEquals(emptyPrefsErr.statusCode, 400);

    // Digest preview
    const digest = await registry.execute('get_kitchen_digest', {}, ownerCtx) as {
      kitchenId: string;
      hasContent: boolean;
      expiringItems: Array<{ label: string }>;
      tonightMeals: Array<{ recipeName: string }>;
      textBody: string;
    };
    assertEquals(digest.kitchenId, 'kitchen-a');
    assertEquals(digest.hasContent, true);
    assertEquals(digest.expiringItems.map((i) => i.label), ['Spinach']);
    assertEquals(digest.tonightMeals.map((m) => m.recipeName), ['Spinach Pasta']);
    assertStringIncludes(digest.textBody, 'Spinach');
  } finally {
    closeDB();
  }
});

Deno.test('Planning Extended Tools - RBAC and PAT scope enforcement', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createRegistry();

    const patReadCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'pat',
      tokenScope: 'read',
    };
    const patWriteCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'pat',
      tokenScope: 'read_write',
    };
    const patDestructiveCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'pat',
      tokenScope: 'read_write_destructive',
    };

    // Viewer can read new read tools
    const prefs = await registry.execute('get_notification_preferences', {}, viewerCtx);
    assertExists(prefs);
    const digest = await registry.execute('get_kitchen_digest', {}, viewerCtx);
    assertExists(digest);

    // Viewer cannot mutate new write/destructive tools -> 403
    for (
      const [tool, args] of [
        ['sync_meal_plan_to_shopping_list', { items: [{ name: 'Salt', quantity: 1 }] }],
        ['update_store_group_order', { storeName: 'X', groupIds: [] }],
        ['set_shopping_items_checked', { ids: [crypto.randomUUID()], checked: true }],
        ['bulk_delete_shopping_list_items', { ids: [crypto.randomUUID()] }],
        ['update_notification_preferences', { digestEnabled: true }],
      ] as const
    ) {
      const err = await assertRejects(() => registry.execute(tool, args, viewerCtx), AppError);
      assertEquals(err.statusCode, 403, `${tool} should reject viewer`);
    }

    // PAT read cannot write or destroy -> 403
    const patReadErr = await assertRejects(
      () =>
        registry.execute(
          'set_shopping_items_checked',
          { ids: [crypto.randomUUID()], checked: true },
          patReadCtx,
        ),
      AppError,
    );
    assertEquals(patReadErr.statusCode, 403);

    // PAT read_write can write but cannot bulk_delete_shopping_list_items -> 403
    const patWriteBulkDelErr = await assertRejects(
      () =>
        registry.execute(
          'bulk_delete_shopping_list_items',
          { ids: [crypto.randomUUID()] },
          patWriteCtx,
        ),
      AppError,
    );
    assertEquals(patWriteBulkDelErr.statusCode, 403);

    // Interactive JWT without destructiveApproved cannot run bulk_delete_shopping_list_items -> 403
    const unapprovedErr = await assertRejects(
      () =>
        registry.execute(
          'bulk_delete_shopping_list_items',
          { ids: [crypto.randomUUID()] },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(unapprovedErr.statusCode, 403);

    // PAT read_write_destructive can run bulk_delete_shopping_list_items
    const delRes = await registry.execute(
      'bulk_delete_shopping_list_items',
      { ids: [crypto.randomUUID()] },
      patDestructiveCtx,
    ) as { deletedCount: number };
    assertEquals(delRes.deletedCount, 0);
  } finally {
    closeDB();
  }
});
