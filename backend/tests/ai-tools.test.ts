import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects } from '@std/assert';
import {
  ensureToolsRegistered,
  pantryToolRegistry,
  ToolExecutionContext,
} from '../src/ai/tools/index.ts';
import { diningTools } from '../src/ai/tools/dining.tools.ts';
import { inventoryTools } from '../src/ai/tools/inventory.tools.ts';
import { planningTools } from '../src/ai/tools/planning.tools.ts';
import { recipeTools } from '../src/ai/tools/recipes.tools.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';

function seedBaseReferenceData(db: ReturnType<typeof initMigratedDB>) {
  db.exec(`
    DELETE FROM shopping_list_items;
    DELETE FROM ingredient_items;
    DELETE FROM ingredients;
    DELETE FROM ingredient_groups;
  `);

  const ensureLocation = (name: string) => {
    const existing = db.prepare(`SELECT id FROM locations WHERE name = ?`).get(name);
    if (!existing) {
      db.prepare(`INSERT INTO locations (name) VALUES (?)`).run(name);
    }
  };
  ensureLocation('Fridge');
  ensureLocation('Freezer');
  ensureLocation('Pantry');

  const ensureUnit = (name: string, shortName: string, type: string, factor: number) => {
    const existing = db.prepare(`SELECT id FROM units WHERE short_name = ?`).get(shortName);
    if (!existing) {
      db.prepare(
        `INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`,
      ).run(name, shortName, type, factor);
    }
  };
  ensureUnit('Gram', 'g', 'weight', 1);
  ensureUnit('Piece', 'pcs', 'count', 1);
  ensureUnit('Milliliter', 'ml', 'volume', 1);

  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized, status, global_role) VALUES (?, ?, ?, 'active', 'user')`,
  ).run('user-a', 'usera@pantry.test', 'usera@pantry.test');
  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized, status, global_role) VALUES (?, ?, ?, 'active', 'user')`,
  ).run('user-b', 'userb@pantry.test', 'userb@pantry.test');

  db.prepare(`INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)`).run(
    'user-a',
    'User A',
  );
  db.prepare(`INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)`).run(
    'user-b',
    'User B',
  );

  db.prepare(`INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`).run(
    'kitchen-a',
    'Kitchen A',
    'user-a',
  );
  db.prepare(`INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`).run(
    'kitchen-b',
    'Kitchen B',
    'user-b',
  );

  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status) VALUES (?, ?, 'owner', 'active')`,
  ).run('user-a', 'kitchen-a');
  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status) VALUES (?, ?, 'owner', 'active')`,
  ).run('user-b', 'kitchen-b');
}

Deno.test('AI Tools - ensureToolsRegistered() registers all domain tools idempotently', () => {
  const registry = ensureToolsRegistered();
  const second = ensureToolsRegistered();
  assertEquals(registry, second);

  const expectedCount = inventoryTools.length + recipeTools.length + planningTools.length +
    diningTools.length;
  assertEquals(registry.list().length, expectedCount);
  assertEquals(expectedCount, 78);

  assertEquals(registry.get('list_ingredient_items')?.accessLevel, 'read');
  assertEquals(registry.get('log_ingredient_item')?.accessLevel, 'write');
  assertEquals(registry.get('delete_ingredient_item')?.accessLevel, 'destructive');
  assertEquals(registry.get('add_shopping_list_items')?.accessLevel, 'write');
  assertEquals(registry.get('restock_purchased_items')?.accessLevel, 'write');
  assertEquals(registry.get('list_restaurants')?.accessLevel, 'read');
  assertEquals(registry.get('create_restaurant')?.accessLevel, 'write');
  assertEquals(registry.get('archive_or_delete_restaurant')?.accessLevel, 'destructive');
  assertEquals(registry.get('cook_recipe')?.accessLevel, 'write');
  assertEquals(registry.get('get_low_stock_ingredients')?.accessLevel, 'read');
  assertEquals(registry.get('get_meal_plan_shopping_diff')?.accessLevel, 'read');
  assertEquals(registry.get('get_kitchen_digest')?.accessLevel, 'read');
});

Deno.test('AI Tools - name-to-ID resolution for log_ingredient_item, add_shopping_list_items, restock_purchased_items', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    ensureToolsRegistered();

    const ownerCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
    };

    const fridgeRow = db.prepare(`SELECT id FROM locations WHERE name = 'Fridge'`).get() as {
      id: number;
    };
    const pantryRow = db.prepare(`SELECT id FROM locations WHERE name = 'Pantry'`).get() as {
      id: number;
    };
    const gramRow = db.prepare(`SELECT id FROM units WHERE short_name = 'g'`).get() as {
      id: number;
    };

    // 1. log_ingredient_item with locationName: "Fridge" and unitName: "g"
    const loggedItem = await pantryToolRegistry.execute(
      'log_ingredient_item',
      {
        label: 'Chicken Breast',
        quantity: 500,
        locationName: 'Fridge',
        unitName: 'g',
      },
      ownerCtx,
    ) as { id: string; label: string; locationId: number; unitId: number; quantity: number };

    assertExists(loggedItem.id);
    assertEquals(loggedItem.label, 'Chicken Breast');
    assertEquals(loggedItem.locationId, fridgeRow.id);
    assertEquals(loggedItem.unitId, gramRow.id);
    assertEquals(loggedItem.quantity, 500);

    // 2. add_shopping_list_items with storeName & unit
    const addedShopping = await pantryToolRegistry.execute(
      'add_shopping_list_items',
      {
        items: [
          {
            name: 'Jasmine Rice',
            quantity: 1000,
            unit: 'g',
            storeName: 'Costco',
          },
        ],
      },
      ownerCtx,
    ) as { addedCount: number; items: Array<{ id: string; name: string; storeName?: string }> };

    assertEquals(addedShopping.addedCount, 1);
    assertEquals(addedShopping.items[0].name, 'Jasmine Rice');
    assertEquals(addedShopping.items[0].storeName, 'Costco');

    const shoppingItemId = addedShopping.items[0].id;

    // 3. restock_purchased_items with locationName: "Pantry" and unitName: "g"
    const restocked = await pantryToolRegistry.execute(
      'restock_purchased_items',
      {
        entries: [
          {
            shoppingListItemId: shoppingItemId,
            locationName: 'Pantry',
            unitName: 'g',
          },
        ],
      },
      ownerCtx,
    ) as {
      restockedCount: number;
      ingredientItems: Array<{
        id: string;
        label: string;
        locationId: number;
        unitId: number;
        quantity: number;
      }>;
    };

    assertEquals(restocked.restockedCount, 1);
    assertEquals(restocked.ingredientItems[0].label, 'Jasmine Rice');
    assertEquals(restocked.ingredientItems[0].locationId, pantryRow.id);
    assertEquals(restocked.ingredientItems[0].unitId, gramRow.id);
    assertEquals(restocked.ingredientItems[0].quantity, 1000);

    // Shopping list item should have been removed after restock
    const remainingShopping = await pantryToolRegistry.execute(
      'list_shopping_list_items',
      {},
      ownerCtx,
    ) as { count: number };
    assertEquals(remainingShopping.count, 0);
  } finally {
    closeDB();
  }
});

Deno.test('AI Tools - RBAC, PAT scope, and destructive approval enforcement', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    ensureToolsRegistered();

    // Viewer: allowed read, blocked write (403)
    const viewerCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'viewer',
      authType: 'jwt',
    };

    const viewerRead = await pantryToolRegistry.execute(
      'list_ingredient_items',
      {},
      viewerCtx,
    ) as { count: number };
    assertEquals(viewerRead.count, 0);

    const viewerWriteErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'log_ingredient_item',
          { label: 'Milk', quantity: 1, locationName: 'Fridge', unitName: 'ml' },
          viewerCtx,
        ),
      AppError,
    );
    assertEquals(viewerWriteErr.statusCode, 403);

    // PAT with scope: 'read' -> blocked from write (403)
    const patReadCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'editor',
      authType: 'pat',
      tokenScope: 'read',
    };
    const patReadWriteErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'log_ingredient_item',
          { label: 'Milk', quantity: 1, locationName: 'Fridge', unitName: 'ml' },
          patReadCtx,
        ),
      AppError,
    );
    assertEquals(patReadWriteErr.statusCode, 403);

    // PAT with scope: 'read_write' -> allowed write, blocked destructive (403)
    const patReadWriteCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'editor',
      authType: 'pat',
      tokenScope: 'read_write',
    };
    const createdByPat = await pantryToolRegistry.execute(
      'log_ingredient_item',
      { label: 'Eggs', quantity: 12, locationName: 'Fridge', unitName: 'pcs' },
      patReadWriteCtx,
    ) as { id: string };
    assertExists(createdByPat.id);

    const patDestructiveErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'delete_ingredient_item',
          { id: createdByPat.id },
          patReadWriteCtx,
        ),
      AppError,
    );
    assertEquals(patDestructiveErr.statusCode, 403);

    // JWT with destructiveApproved: false -> blocked destructive (403)
    const jwtUnapprovedCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
      destructiveApproved: false,
    };
    const jwtUnapprovedErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'delete_ingredient_item',
          { id: createdByPat.id },
          jwtUnapprovedCtx,
        ),
      AppError,
    );
    assertEquals(jwtUnapprovedErr.statusCode, 403);

    // JWT with destructiveApproved: true -> allowed destructive
    const jwtApprovedCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
      destructiveApproved: true,
    };
    const deletedViaJwt = await pantryToolRegistry.execute(
      'delete_ingredient_item',
      { id: createdByPat.id },
      jwtApprovedCtx,
    ) as { deleted: boolean; id: string };
    assertEquals(deletedViaJwt.deleted, true);
    assertEquals(deletedViaJwt.id, createdByPat.id);

    // PAT with scope: 'read_write_destructive' -> allowed destructive
    const patFullCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'pat',
      tokenScope: 'read_write_destructive',
    };
    const secondItem = await pantryToolRegistry.execute(
      'log_ingredient_item',
      { label: 'Butter', quantity: 250, locationName: 'Fridge', unitName: 'g' },
      patFullCtx,
    ) as { id: string };

    const deletedViaPat = await pantryToolRegistry.execute(
      'delete_ingredient_item',
      { id: secondItem.id },
      patFullCtx,
    ) as { deleted: boolean; id: string };
    assertEquals(deletedViaPat.deleted, true);
    assertEquals(deletedViaPat.id, secondItem.id);
  } finally {
    closeDB();
  }
});

Deno.test('AI Tools - strict kitchen_id tenant isolation', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    ensureToolsRegistered();

    const ctxA: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
      destructiveApproved: true,
    };
    const ctxB: ToolExecutionContext = {
      kitchenId: 'kitchen-b',
      userId: 'user-b',
      kitchenRole: 'owner',
      authType: 'jwt',
      destructiveApproved: true,
    };

    const itemInA = await pantryToolRegistry.execute(
      'log_ingredient_item',
      { label: 'Kitchen A Tofu', quantity: 300, locationName: 'Fridge', unitName: 'g' },
      ctxA,
    ) as { id: string };

    const listA = await pantryToolRegistry.execute('list_ingredient_items', {}, ctxA) as {
      count: number;
      ingredientItems: Array<{ id: string }>;
    };
    assertEquals(listA.count, 1);
    assertEquals(listA.ingredientItems[0].id, itemInA.id);

    const listB = await pantryToolRegistry.execute('list_ingredient_items', {}, ctxB) as {
      count: number;
      ingredientItems: Array<{ id: string }>;
    };
    assertEquals(listB.count, 0);

    // Kitchen B cannot delete Kitchen A's item
    const crossTenantErr = await assertRejects(
      () => pantryToolRegistry.execute('delete_ingredient_item', { id: itemInA.id }, ctxB),
      AppError,
    );
    assertEquals(crossTenantErr.statusCode, 404);
  } finally {
    closeDB();
  }
});

Deno.test('AI Tools - duplicate prevention for create_ingredient and create_ingredient_group', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    ensureToolsRegistered();

    const ctx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
    };

    const first = await pantryToolRegistry.execute(
      'create_ingredient',
      { name: 'Celery', unitName: 'g' },
      ctx,
    ) as { id: string; name: string };
    assertExists(first.id);
    assertEquals(first.name, 'Celery');

    const second = await pantryToolRegistry.execute(
      'create_ingredient',
      { name: 'celery', unitName: 'g' },
      ctx,
    ) as { alreadyExisted: boolean; ingredient: { id: string; name: string } };
    assertEquals(second.alreadyExisted, true);
    assertEquals(second.ingredient.id, first.id);

    const listed = await pantryToolRegistry.execute(
      'list_ingredients',
      { search: 'celery' },
      ctx,
    ) as { count: number };
    assertEquals(listed.count, 1);

    const g1 = await pantryToolRegistry.execute(
      'create_ingredient_group',
      { name: 'Fresh Herbs' },
      ctx,
    ) as { id: number; name: string };
    const g2 = await pantryToolRegistry.execute(
      'create_ingredient_group',
      { name: 'fresh herbs' },
      ctx,
    ) as { alreadyExisted: boolean; ingredientGroup: { id: number } };
    assertEquals(g2.alreadyExisted, true);
    assertEquals(g2.ingredientGroup.id, g1.id);
  } finally {
    closeDB();
  }
});

Deno.test('AI Tools - create_meal_plan supports nested diningOrder, validates via isValidDiningOrderInput, and rejects recipeId + diningOrder', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    ensureToolsRegistered();

    const registry = ensureToolsRegistered();
    const createTool = registry.get('create_meal_plan');
    assertExists(createTool);
    const props = (createTool.inputSchema as { properties?: Record<string, unknown> }).properties;
    assertExists(props?.diningOrder);
    assertEquals(props?.restaurant_name, undefined);
    assertEquals(props?.dining_type, undefined);
    assertEquals(props?.delivery_fee, undefined);

    const ctx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
    };

    // Valid nested diningOrder without recipeName
    const created = await pantryToolRegistry.execute(
      'create_meal_plan',
      {
        plannedDate: '2026-12-18',
        mealType: 'Dinner',
        diningOrder: {
          restaurantName: 'Pai Northern Thai',
          orderType: 'delivery',
          items: [
            { name: 'Khao soi', unitPriceCents: 1800, quantity: 2 },
            { name: 'Spring rolls', unitPriceCents: 900, quantity: 1 },
          ],
          charges: [
            { kind: 'delivery_fee', amountCents: 399 },
            { kind: 'discount', label: 'Promo', amountCents: 500 },
            { kind: 'tip', amountCents: 600, ratePercent: 15 },
          ],
        },
      },
      ctx,
    ) as {
      id: string;
      recipeName: string;
      diningOrder: {
        restaurantName: string;
        orderType: string;
        subtotalCents: number;
        chargesCents: number;
        totalCents: number;
      } | null;
    };

    assertExists(created.id);
    assertEquals(created.recipeName, 'Pai Northern Thai');
    assertExists(created.diningOrder);
    assertEquals(created.diningOrder.orderType, 'delivery');
    assertEquals(created.diningOrder.subtotalCents, 4500);
    assertEquals(created.diningOrder.chargesCents, 499);
    assertEquals(created.diningOrder.totalCents, 4999);

    // Invalid diningOrder (bad orderType) -> 400
    const badOrderTypeErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'create_meal_plan',
          {
            plannedDate: '2026-12-18',
            mealType: 'Dinner',
            diningOrder: {
              restaurantName: 'Bad Place',
              orderType: 'drive_thru',
            },
          },
          ctx,
        ),
      AppError,
    );
    assertEquals(badOrderTypeErr.statusCode, 400);

    // Invalid diningOrder ('other' charge missing label) -> 400
    const badChargeErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'create_meal_plan',
          {
            plannedDate: '2026-12-18',
            mealType: 'Dinner',
            diningOrder: {
              restaurantName: 'Fee Place',
              orderType: 'takeout',
              charges: [{ kind: 'other', amountCents: 150 }],
            },
          },
          ctx,
        ),
      AppError,
    );
    assertEquals(badChargeErr.statusCode, 400);

    // Both recipeId and diningOrder -> 400
    const recipeId = crypto.randomUUID();
    db.prepare('INSERT INTO recipes (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      recipeId,
      'Home Curry',
      'kitchen-a',
    );
    const conflictErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'create_meal_plan',
          {
            plannedDate: '2026-12-18',
            mealType: 'Dinner',
            recipeId,
            diningOrder: {
              restaurantName: 'Pai Northern Thai',
              orderType: 'takeout',
            },
          },
          ctx,
        ),
      AppError,
    );
    assertEquals(conflictErr.statusCode, 400);

    // Missing both recipeName and diningOrder -> 400
    const missingErr = await assertRejects(
      () =>
        pantryToolRegistry.execute(
          'create_meal_plan',
          {
            plannedDate: '2026-12-18',
            mealType: 'Dinner',
          },
          ctx,
        ),
      AppError,
    );
    assertEquals(missingErr.statusCode, 400);
  } finally {
    closeDB();
  }
});
