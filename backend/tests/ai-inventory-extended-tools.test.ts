import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { inventoryTools } from '../src/ai/tools/inventory.tools.ts';
import { PantryToolRegistry, ToolExecutionContext } from '../src/ai/tools/tool-registry.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';

function createInventoryRegistry(): PantryToolRegistry {
  const registry = new PantryToolRegistry();
  registry.registerAll(inventoryTools);
  return registry;
}

function seedBaseReferenceData(db: ReturnType<typeof initMigratedDB>) {
  db.exec(`
    DELETE FROM ingredient_barcodes;
    DELETE FROM ingredient_shelf_lives;
    DELETE FROM shopping_list_items;
    DELETE FROM ingredient_items;
    DELETE FROM ingredients;
    DELETE FROM ingredient_groups;
    DELETE FROM ingredient_categories;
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
  ensureUnit('Kilogram', 'kg', 'weight', 1000);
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

const ownerCtxA: ToolExecutionContext = {
  kitchenId: 'kitchen-a',
  userId: 'user-a',
  kitchenRole: 'owner',
  authType: 'jwt',
  destructiveApproved: true,
};

const ownerCtxB: ToolExecutionContext = {
  kitchenId: 'kitchen-b',
  userId: 'user-b',
  kitchenRole: 'owner',
  authType: 'jwt',
  destructiveApproved: true,
};

Deno.test('Inventory Extended Tools - registers all 10 new tools with expected access levels', () => {
  const registry = createInventoryRegistry();

  assertEquals(registry.get('create_ingredient_category')?.accessLevel, 'write');
  assertEquals(registry.get('update_ingredient_category')?.accessLevel, 'write');
  assertEquals(registry.get('delete_ingredient_category')?.accessLevel, 'destructive');
  assertExists(registry.get('delete_ingredient_category')?.summarize);

  assertEquals(registry.get('get_low_stock_ingredients')?.accessLevel, 'read');
  assertEquals(registry.get('get_suggested_expiry')?.accessLevel, 'read');
  assertEquals(registry.get('find_similar_ingredient_items')?.accessLevel, 'read');

  assertEquals(registry.get('lookup_barcode')?.accessLevel, 'read');
  assertEquals(registry.get('list_ingredient_barcodes')?.accessLevel, 'read');
  assertEquals(registry.get('save_barcode_mapping')?.accessLevel, 'write');
  assertEquals(registry.get('delete_barcode_mapping')?.accessLevel, 'destructive');
  assertExists(registry.get('delete_barcode_mapping')?.summarize);

  // Check total inventory tools: 18 existing + 10 new = 28
  assertEquals(registry.list().length, 28);
});

Deno.test('Inventory Extended Tools - Tier 1 Ingredient Categories CRUD, dedup, validation, tenancy', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    const registry = createInventoryRegistry();

    // Validation errors on create
    const shortNameErr = await assertRejects(
      () => registry.execute('create_ingredient_category', { name: 'A' }, ownerCtxA),
      AppError,
    );
    assertEquals(shortNameErr.statusCode, 400);

    const badColorErr = await assertRejects(
      () =>
        registry.execute(
          'create_ingredient_category',
          { name: 'Protein & Dairy', color: 'green' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badColorErr.statusCode, 400);

    // Create category
    const created = await registry.execute(
      'create_ingredient_category',
      { name: 'Protein & Dairy', color: '#10b981' },
      ownerCtxA,
    ) as { id: number; name: string; color?: string };
    assertExists(created.id);
    assertEquals(created.name, 'Protein & Dairy');
    assertEquals(created.color, '#10b981');

    // Case-insensitive dedup
    const dup = await registry.execute(
      'create_ingredient_category',
      { name: 'protein & dairy', color: '#ffffff' },
      ownerCtxA,
    ) as { alreadyExisted: boolean; ingredientCategory: { id: number; name: string } };
    assertEquals(dup.alreadyExisted, true);
    assertEquals(dup.ingredientCategory.id, created.id);

    // Create a second category for duplicate rename check
    const second = await registry.execute(
      'create_ingredient_category',
      { name: 'Fiber & Produce', color: '#22c55e' },
      ownerCtxA,
    ) as { id: number };

    // Update name and clear color
    const updated = await registry.execute(
      'update_ingredient_category',
      { id: created.id, name: 'Proteins', color: null },
      ownerCtxA,
    ) as { id: number; name: string; color?: string };
    assertEquals(updated.id, created.id);
    assertEquals(updated.name, 'Proteins');
    assertEquals(updated.color, undefined);

    // Validation error on update
    const badIdErr = await assertRejects(
      () => registry.execute('update_ingredient_category', { id: 0, name: 'Valid' }, ownerCtxA),
      AppError,
    );
    assertEquals(badIdErr.statusCode, 400);

    const badUpdateColorErr = await assertRejects(
      () =>
        registry.execute(
          'update_ingredient_category',
          { id: created.id, color: '#xyz' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badUpdateColorErr.statusCode, 400);

    // Duplicate name conflict on update
    const conflictErr = await assertRejects(
      () =>
        registry.execute(
          'update_ingredient_category',
          { id: second.id, name: 'Proteins' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(conflictErr.statusCode, 409);

    // Cross-tenant isolation on update and delete
    const crossUpdateErr = await assertRejects(
      () =>
        registry.execute(
          'update_ingredient_category',
          { id: created.id, name: 'Hijacked' },
          ownerCtxB,
        ),
      AppError,
    );
    assertEquals(crossUpdateErr.statusCode, 404);

    const crossDeleteErr = await assertRejects(
      () => registry.execute('delete_ingredient_category', { id: created.id }, ownerCtxB),
      AppError,
    );
    assertEquals(crossDeleteErr.statusCode, 404);

    // Create child group to verify unclassification on delete
    const group = await registry.execute(
      'create_ingredient_group',
      { name: 'Dairy', ingredientCategoryId: created.id },
      ownerCtxA,
    ) as { id: number; ingredientCategoryId?: number };
    assertEquals(group.ingredientCategoryId, created.id);

    // Delete invalid id
    const badDeleteIdErr = await assertRejects(
      () => registry.execute('delete_ingredient_category', { id: -5 }, ownerCtxA),
      AppError,
    );
    assertEquals(badDeleteIdErr.statusCode, 400);

    // Delete category
    const deleted = await registry.execute(
      'delete_ingredient_category',
      { id: created.id },
      ownerCtxA,
    ) as { deleted: boolean; id: number };
    assertEquals(deleted, { deleted: true, id: created.id });

    // Group should still exist with null category
    const groupRow = db.prepare(
      'SELECT ingredient_category_id FROM ingredient_groups WHERE id = ?',
    ).get(group.id) as { ingredient_category_id: number | null };
    assertEquals(groupRow.ingredient_category_id, null);

    // Delete again returns 404
    const notFoundErr = await assertRejects(
      () => registry.execute('delete_ingredient_category', { id: created.id }, ownerCtxA),
      AppError,
    );
    assertEquals(notFoundErr.statusCode, 404);
  } finally {
    closeDB();
  }
});

Deno.test('Inventory Extended Tools - par levels, shelf lives, low-stock staples, and suggested expiry', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    const registry = createInventoryRegistry();

    // Validation errors on create_ingredient par level / shelf lives
    const badParErr = await assertRejects(
      () =>
        registry.execute(
          'create_ingredient',
          { name: 'Bad Par', unitName: 'g', parLevelQuantity: -10 },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badParErr.statusCode, 400);

    const dupLocationErr = await assertRejects(
      () =>
        registry.execute(
          'create_ingredient',
          {
            name: 'Dup Shelf Life',
            unitName: 'g',
            shelfLives: [
              { locationName: 'Fridge', shelfLifeDays: 5 },
              { locationName: 'Fridge', shelfLifeDays: 10 },
            ],
          },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(dupLocationErr.statusCode, 400);

    const badDaysErr = await assertRejects(
      () =>
        registry.execute(
          'create_ingredient',
          {
            name: 'Bad Days',
            unitName: 'g',
            shelfLives: [{ locationName: 'Fridge', shelfLifeDays: 0 }],
          },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badDaysErr.statusCode, 400);

    // Create staple ingredient with par level in kg and shelf lives by locationName
    const rice = await registry.execute(
      'create_ingredient',
      {
        name: 'Jasmine Rice',
        unitName: 'g',
        parLevelQuantity: 2,
        parLevelUnitName: 'kg',
        shelfLives: [
          { locationName: 'Pantry', shelfLifeDays: 365 },
          { locationName: 'Freezer', shelfLifeDays: 730 },
        ],
      },
      ownerCtxA,
    ) as {
      id: string;
      name: string;
      parLevelQuantity?: number;
      parLevelUnitName?: string;
      shelfLives?: Array<{ locationName?: string; shelfLifeDays: number }>;
    };

    assertEquals(rice.parLevelQuantity, 2);
    assertEquals(rice.parLevelUnitName, 'Kilogram');
    assertEquals(rice.shelfLives?.length, 2);

    // Log 500 g of Jasmine Rice (0.5 kg < 2 kg par level -> deficit 1.5 kg)
    await registry.execute(
      'log_ingredient_item',
      {
        label: 'Jasmine Rice Bag',
        quantity: 500,
        unitName: 'g',
        locationName: 'Pantry',
        ingredientName: 'Jasmine Rice',
      },
      ownerCtxA,
    );

    // Low stock check in Kitchen A
    const lowStockA = await registry.execute(
      'get_low_stock_ingredients',
      {},
      ownerCtxA,
    ) as {
      count: number;
      lowStockIngredients: Array<{
        ingredientId: string;
        currentQuantity: number;
        deficitQuantity: number;
        parLevelQuantity: number;
      }>;
    };
    assertEquals(lowStockA.count, 1);
    assertEquals(lowStockA.lowStockIngredients[0].ingredientId, rice.id);
    assertEquals(lowStockA.lowStockIngredients[0].currentQuantity, 0.5);
    assertEquals(lowStockA.lowStockIngredients[0].deficitQuantity, 1.5);

    // Kitchen B sees zero low-stock ingredients
    const lowStockB = await registry.execute(
      'get_low_stock_ingredients',
      {},
      ownerCtxB,
    ) as { count: number };
    assertEquals(lowStockB.count, 0);

    // Suggested expiry with ingredientName, locationName, baseDate
    const suggested = await registry.execute(
      'get_suggested_expiry',
      { ingredientName: 'Jasmine Rice', locationName: 'Pantry', baseDate: '2026-01-10' },
      ownerCtxA,
    ) as { shelfLifeDays: number; suggestedExpirationDate: string };
    assertEquals(suggested.shelfLifeDays, 365);
    assertEquals(suggested.suggestedExpirationDate, '2027-01-10');

    // No shelf life configured for Fridge -> null
    const noneSuggested = await registry.execute(
      'get_suggested_expiry',
      { ingredientId: rice.id, locationName: 'Fridge', baseDate: '2026-01-10' },
      ownerCtxA,
    );
    assertEquals(noneSuggested, null);

    // Invalid baseDate -> 400
    const badBaseDateErr = await assertRejects(
      () =>
        registry.execute(
          'get_suggested_expiry',
          { ingredientId: rice.id, locationName: 'Pantry', baseDate: '2026-02-30' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badBaseDateErr.statusCode, 400);

    // Cross-tenant suggested expiry -> 404
    const crossExpiryErr = await assertRejects(
      () =>
        registry.execute(
          'get_suggested_expiry',
          { ingredientId: rice.id, locationName: 'Pantry' },
          ownerCtxB,
        ),
      AppError,
    );
    assertEquals(crossExpiryErr.statusCode, 404);

    // Upgrade update_ingredient: change shelfLives and clear parLevelQuantity
    const updatedRice = await registry.execute(
      'update_ingredient',
      {
        id: rice.id,
        parLevelQuantity: null,
        parLevelUnitId: null,
        shelfLives: [{ locationName: 'Fridge', shelfLifeDays: 14 }],
      },
      ownerCtxA,
    ) as {
      parLevelQuantity?: number | null;
      shelfLives?: Array<{ locationName?: string; shelfLifeDays: number }>;
    };
    assertEquals(updatedRice.parLevelQuantity ?? null, null);
    assertEquals(updatedRice.shelfLives?.length, 1);
    assertEquals(updatedRice.shelfLives?.[0].shelfLifeDays, 14);

    // After clearing par level, no longer low-stock
    const lowStockAfter = await registry.execute(
      'get_low_stock_ingredients',
      {},
      ownerCtxA,
    ) as { count: number };
    assertEquals(lowStockAfter.count, 0);
  } finally {
    closeDB();
  }
});

Deno.test('Inventory Extended Tools - item similarity, openedDate, purchaseDate, and ingredient relink/unlink', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    const registry = createInventoryRegistry();

    const milkIng = await registry.execute(
      'create_ingredient',
      { name: 'Whole Milk', unitName: 'ml' },
      ownerCtxA,
    ) as { id: string };
    const oatIng = await registry.execute(
      'create_ingredient',
      { name: 'Oat Milk', unitName: 'ml' },
      ownerCtxA,
    ) as { id: string };
    const foreignIng = await registry.execute(
      'create_ingredient',
      { name: 'Secret Sauce', unitName: 'ml' },
      ownerCtxB,
    ) as { id: string };

    // Invalid openedDate on log_ingredient_item -> 400
    const badOpenedErr = await assertRejects(
      () =>
        registry.execute(
          'log_ingredient_item',
          {
            label: 'Organic Whole Milk',
            quantity: 1000,
            unitName: 'ml',
            locationName: 'Fridge',
            openedDate: 'not-a-date',
          },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badOpenedErr.statusCode, 400);

    // log_ingredient_item with openedDate
    const milkItem = await registry.execute(
      'log_ingredient_item',
      {
        label: 'Organic Whole Milk',
        quantity: 1000,
        unitName: 'ml',
        locationName: 'Fridge',
        ingredientName: 'Whole Milk',
        purchaseDate: '2026-05-01',
        openedDate: '2026-05-03',
      },
      ownerCtxA,
    ) as { id: string; openedDate?: Date; purchaseDate: Date; ingredientId?: string };

    assertExists(milkItem.openedDate);
    assertEquals(milkItem.openedDate.toISOString().slice(0, 10), '2026-05-03');
    assertEquals(milkItem.purchaseDate.toISOString().slice(0, 10), '2026-05-01');
    assertEquals(milkItem.ingredientId, milkIng.id);

    // find_similar_ingredient_items validation errors
    const emptyNameErr = await assertRejects(
      () => registry.execute('find_similar_ingredient_items', { name: '   ' }, ownerCtxA),
      AppError,
    );
    assertEquals(emptyNameErr.statusCode, 400);

    const badThresholdErr = await assertRejects(
      () =>
        registry.execute(
          'find_similar_ingredient_items',
          { name: 'Whole Milk', threshold: 1.5 },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badThresholdErr.statusCode, 400);

    // find_similar_ingredient_items matches in Kitchen A, not Kitchen B
    const similarA = await registry.execute(
      'find_similar_ingredient_items',
      { name: 'Organic Whole Milk', threshold: 0.45 },
      ownerCtxA,
    ) as { count: number; candidates: Array<{ item: { id: string }; tier: string }> };
    assertEquals(similarA.count, 1);
    assertEquals(similarA.candidates[0].item.id, milkItem.id);
    assertEquals(similarA.candidates[0].tier, 'exact');

    const similarB = await registry.execute(
      'find_similar_ingredient_items',
      { name: 'Organic Whole Milk' },
      ownerCtxB,
    ) as { count: number };
    assertEquals(similarB.count, 0);

    // update_ingredient_item validation errors on openedDate / purchaseDate
    const badUpdateOpenedErr = await assertRejects(
      () =>
        registry.execute(
          'update_ingredient_item',
          { id: milkItem.id, openedDate: '2026-02-30' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badUpdateOpenedErr.statusCode, 400);

    const badUpdatePurchaseErr = await assertRejects(
      () =>
        registry.execute(
          'update_ingredient_item',
          { id: milkItem.id, purchaseDate: 'bad-date' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badUpdatePurchaseErr.statusCode, 400);

    // Cross-tenant relink rejected (404)
    const crossRelinkErr = await assertRejects(
      () =>
        registry.execute(
          'update_ingredient_item',
          { id: milkItem.id, ingredientId: foreignIng.id },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(crossRelinkErr.statusCode, 404);

    // Update openedDate, purchaseDate, and relink via ingredientName
    const relinked = await registry.execute(
      'update_ingredient_item',
      {
        id: milkItem.id,
        purchaseDate: '2026-05-02',
        openedDate: '2026-05-04',
        ingredientName: 'Oat Milk',
      },
      ownerCtxA,
    ) as { openedDate?: Date; purchaseDate: Date; ingredientId?: string };
    assertEquals(relinked.purchaseDate.toISOString().slice(0, 10), '2026-05-02');
    assertEquals(relinked.openedDate?.toISOString().slice(0, 10), '2026-05-04');
    assertEquals(relinked.ingredientId, oatIng.id);

    // Clear openedDate and unlink ingredientId
    const unlinked = await registry.execute(
      'update_ingredient_item',
      {
        id: milkItem.id,
        openedDate: null,
        ingredientId: null,
      },
      ownerCtxA,
    ) as { openedDate?: Date; ingredientId?: string };
    assertEquals(unlinked.openedDate, undefined);
    assertEquals(unlinked.ingredientId, undefined);
  } finally {
    closeDB();
  }
});

Deno.test('Inventory Extended Tools - barcode lookup, save, list, delete, validation, tenancy', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    const registry = createInventoryRegistry();

    const soy = await registry.execute(
      'create_ingredient',
      { name: 'Soy Sauce', unitName: 'ml' },
      ownerCtxA,
    ) as { id: string };

    // Validation errors on save_barcode_mapping
    const badBarcodeErr = await assertRejects(
      () =>
        registry.execute(
          'save_barcode_mapping',
          { ingredientId: soy.id, barcode: 'ab' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badBarcodeErr.statusCode, 400);

    const badQtyErr = await assertRejects(
      () =>
        registry.execute(
          'save_barcode_mapping',
          { ingredientId: soy.id, barcode: '012345678905', defaultQuantity: 0 },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badQtyErr.statusCode, 400);

    // Cross-tenant save_barcode_mapping -> 404
    const crossSaveErr = await assertRejects(
      () =>
        registry.execute(
          'save_barcode_mapping',
          { ingredientId: soy.id, barcode: '012345678905' },
          ownerCtxB,
        ),
      AppError,
    );
    assertEquals(crossSaveErr.statusCode, 404);

    // Save barcode mapping using ingredientName and unitName
    const saved = await registry.execute(
      'save_barcode_mapping',
      {
        ingredientName: 'Soy Sauce',
        barcode: '012345678905',
        productName: 'Kikkoman Soy Sauce',
        defaultQuantity: 500,
        unitName: 'ml',
      },
      ownerCtxA,
    ) as {
      id: string;
      barcode: string;
      ingredientId: string;
      productName: string | null;
      defaultQuantity: number | null;
      defaultUnitName?: string;
    };
    assertExists(saved.id);
    assertEquals(saved.barcode, '012345678905');
    assertEquals(saved.ingredientId, soy.id);
    assertEquals(saved.productName, 'Kikkoman Soy Sauce');
    assertEquals(saved.defaultQuantity, 500);
    assertEquals(saved.defaultUnitName, 'Milliliter');

    // lookup_barcode hit in Kitchen A
    const lookupHit = await registry.execute(
      'lookup_barcode',
      { code: '012345678905' },
      ownerCtxA,
    ) as { matched: boolean; source: string; ingredientId?: string; productName?: string | null };
    assertEquals(lookupHit.matched, true);
    assertEquals(lookupHit.source, 'kitchen');
    assertEquals(lookupHit.ingredientId, soy.id);
    assertEquals(lookupHit.productName, 'Kikkoman Soy Sauce');

    // lookup_barcode miss in Kitchen B (tenancy isolation)
    const lookupMissB = await registry.execute(
      'lookup_barcode',
      { code: '012345678905' },
      ownerCtxB,
    ) as { matched: boolean; source: string };
    assertEquals(lookupMissB.matched, false);
    assertEquals(lookupMissB.source, 'none');

    // lookup_barcode invalid format -> 400
    const badLookupErr = await assertRejects(
      () => registry.execute('lookup_barcode', { code: '!' }, ownerCtxA),
      AppError,
    );
    assertEquals(badLookupErr.statusCode, 400);

    // list_ingredient_barcodes
    const listed = await registry.execute(
      'list_ingredient_barcodes',
      { ingredientName: 'Soy Sauce' },
      ownerCtxA,
    ) as { ingredientId: string; count: number; barcodes: Array<{ id: string }> };
    assertEquals(listed.ingredientId, soy.id);
    assertEquals(listed.count, 1);
    assertEquals(listed.barcodes[0].id, saved.id);

    // Cross-tenant list_ingredient_barcodes -> 404
    const crossListErr = await assertRejects(
      () => registry.execute('list_ingredient_barcodes', { ingredientId: soy.id }, ownerCtxB),
      AppError,
    );
    assertEquals(crossListErr.statusCode, 404);

    // delete_barcode_mapping validation error
    const badBarcodeIdErr = await assertRejects(
      () =>
        registry.execute(
          'delete_barcode_mapping',
          { ingredientId: soy.id, barcodeId: 'not-a-uuid' },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(badBarcodeIdErr.statusCode, 400);

    // Cross-tenant delete_barcode_mapping -> 404
    const crossDeleteErr = await assertRejects(
      () =>
        registry.execute(
          'delete_barcode_mapping',
          { ingredientId: soy.id, barcodeId: saved.id },
          ownerCtxB,
        ),
      AppError,
    );
    assertEquals(crossDeleteErr.statusCode, 404);

    // Delete barcode mapping
    const deleted = await registry.execute(
      'delete_barcode_mapping',
      { ingredientName: 'Soy Sauce', barcodeId: saved.id },
      ownerCtxA,
    ) as { deleted: boolean; id: string; ingredientId: string };
    assertEquals(deleted, { deleted: true, id: saved.id, ingredientId: soy.id });

    // Deleting again returns 404
    const missingDeleteErr = await assertRejects(
      () =>
        registry.execute(
          'delete_barcode_mapping',
          { ingredientId: soy.id, barcodeId: saved.id },
          ownerCtxA,
        ),
      AppError,
    );
    assertEquals(missingDeleteErr.statusCode, 404);
  } finally {
    closeDB();
  }
});

Deno.test('Inventory Extended Tools - RBAC, PAT scopes, and destructive approval enforcement', async () => {
  const db = initMigratedDB();
  try {
    seedBaseReferenceData(db);
    const registry = createInventoryRegistry();

    const ing = await registry.execute(
      'create_ingredient',
      { name: 'Olive Oil', unitName: 'ml' },
      ownerCtxA,
    ) as { id: string };
    const cat = await registry.execute(
      'create_ingredient_category',
      { name: 'Oils & Fats' },
      ownerCtxA,
    ) as { id: number };
    const bc = await registry.execute(
      'save_barcode_mapping',
      { ingredientId: ing.id, barcode: '999888777666' },
      ownerCtxA,
    ) as { id: string };

    // Viewer: reads allowed, writes & destructive blocked
    const viewerCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'viewer',
      authType: 'jwt',
    };
    await registry.execute('get_low_stock_ingredients', {}, viewerCtx);
    await registry.execute(
      'get_suggested_expiry',
      { ingredientId: ing.id, locationName: 'Pantry' },
      viewerCtx,
    );
    await registry.execute('find_similar_ingredient_items', { name: 'Oil' }, viewerCtx);
    await registry.execute('lookup_barcode', { code: '999888777666' }, viewerCtx);
    await registry.execute('list_ingredient_barcodes', { ingredientId: ing.id }, viewerCtx);

    for (
      const [tool, args] of [
        ['create_ingredient_category', { name: 'Blocked Cat' }],
        ['update_ingredient_category', { id: cat.id, name: 'Blocked' }],
        ['delete_ingredient_category', { id: cat.id }],
        ['save_barcode_mapping', { ingredientId: ing.id, barcode: '111222333444' }],
        ['delete_barcode_mapping', { ingredientId: ing.id, barcodeId: bc.id }],
      ] as const
    ) {
      const err = await assertRejects(
        () => registry.execute(tool, args, viewerCtx),
        AppError,
      );
      assertEquals(err.statusCode, 403);
    }

    // PAT read scope: write blocked
    const patReadCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'editor',
      authType: 'pat',
      tokenScope: 'read',
    };
    const patReadErr = await assertRejects(
      () => registry.execute('create_ingredient_category', { name: 'Blocked' }, patReadCtx),
      AppError,
    );
    assertEquals(patReadErr.statusCode, 403);

    // PAT read_write scope: write allowed, destructive blocked
    const patRwCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'editor',
      authType: 'pat',
      tokenScope: 'read_write',
    };
    const patCat = await registry.execute(
      'create_ingredient_category',
      { name: 'Spices' },
      patRwCtx,
    ) as { id: number };
    const patDelCatErr = await assertRejects(
      () => registry.execute('delete_ingredient_category', { id: patCat.id }, patRwCtx),
      AppError,
    );
    assertEquals(patDelCatErr.statusCode, 403);

    const patDelBcErr = await assertRejects(
      () =>
        registry.execute(
          'delete_barcode_mapping',
          { ingredientId: ing.id, barcodeId: bc.id },
          patRwCtx,
        ),
      AppError,
    );
    assertEquals(patDelBcErr.statusCode, 403);

    // JWT unapproved destructive blocked
    const jwtUnapprovedCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
      destructiveApproved: false,
    };
    const jwtCatErr = await assertRejects(
      () => registry.execute('delete_ingredient_category', { id: patCat.id }, jwtUnapprovedCtx),
      AppError,
    );
    assertEquals(jwtCatErr.statusCode, 403);

    const jwtBcErr = await assertRejects(
      () =>
        registry.execute(
          'delete_barcode_mapping',
          { ingredientId: ing.id, barcodeId: bc.id },
          jwtUnapprovedCtx,
        ),
      AppError,
    );
    assertEquals(jwtBcErr.statusCode, 403);

    // PAT read_write_destructive allowed
    const patFullCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'pat',
      tokenScope: 'read_write_destructive',
    };
    const deletedCat = await registry.execute(
      'delete_ingredient_category',
      { id: patCat.id },
      patFullCtx,
    ) as { deleted: boolean };
    assertEquals(deletedCat.deleted, true);

    const deletedBc = await registry.execute(
      'delete_barcode_mapping',
      { ingredientId: ing.id, barcodeId: bc.id },
      patFullCtx,
    ) as { deleted: boolean };
    assertEquals(deletedBc.deleted, true);
  } finally {
    closeDB();
  }
});
