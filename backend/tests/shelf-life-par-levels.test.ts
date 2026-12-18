import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { ingredientService } from '../src/services/ingredients.service.ts';
import { shelfLifeService } from '../src/services/shelf-life.service.ts';

interface SeedFixtures {
  tokenA: string;
  tokenB: string;
  viewerTokenA: string;
  kitchenA: string;
  kitchenB: string;
  userA: string;
  userB: string;
  pantryLocId: number;
  fridgeLocId: number;
  freezerLocId: number;
  gramUnitId: number;
  kgUnitId: number;
  literUnitId: number;
  pieceUnitId: number;
}

async function setupKitchenFixtures(db: ReturnType<typeof initMigratedDB>): Promise<SeedFixtures> {
  db.exec('DELETE FROM auth_rate_limits;');
  db.exec('DELETE FROM shopping_list_items;');
  db.exec('DELETE FROM ingredient_items;');
  db.exec('DELETE FROM ingredients;');
  db.exec('DELETE FROM ingredient_groups;');

  const ensureLocation = (name: string): number => {
    const existing = db.prepare('SELECT id FROM locations WHERE name = ?').get(name) as
      | { id: number }
      | undefined;
    if (existing) return existing.id;
    db.prepare('INSERT INTO locations (name) VALUES (?)').run(name);
    return (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
  };

  const ensureUnit = (
    name: string,
    shortName: string,
    type: string,
    toBaseFactor: number,
  ): number => {
    const existing = db.prepare('SELECT id FROM units WHERE short_name = ?').get(shortName) as
      | { id: number }
      | undefined;
    if (existing) return existing.id;
    db.prepare('INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)')
      .run(name, shortName, type, toBaseFactor);
    return (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
  };

  const pantryLocId = ensureLocation('Pantry');
  const fridgeLocId = ensureLocation('Fridge');
  const freezerLocId = ensureLocation('Freezer');

  const gramUnitId = ensureUnit('gram', 'g', 'weight', 1);
  const kgUnitId = ensureUnit('kilogram', 'kg', 'weight', 1000);
  const literUnitId = ensureUnit('liter', 'l', 'volume', 1000);
  const pieceUnitId = ensureUnit('piece', 'pc', 'count', 1);

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const password = 'Password123!';

  const signupAndCreateKitchen = async (label: string) => {
    const email = `sl_${label}_${suffix}@pantry.app`;
    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: `User ${label}` }),
    });
    assertEquals(signupRes.status, 201);
    const signupJson = await signupRes.json();
    const token = signupJson.data.accessToken as string;
    const userId = signupJson.data.user.id as string;

    const kRes = await app.request('/api/v1/kitchens', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Kitchen ${label}` }),
    });
    assertEquals(kRes.status, 201);
    const kitchenId = (await kRes.json()).data.id as string;
    return { token, userId, kitchenId };
  };

  const a = await signupAndCreateKitchen('a');
  const b = await signupAndCreateKitchen('b');

  // Create viewer in Kitchen A
  const viewerEmail = `sl_viewer_${suffix}@pantry.app`;
  const vSignup = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, password, fullName: 'Viewer A' }),
  });
  assertEquals(vSignup.status, 201);
  const viewerTokenA = (await vSignup.json()).data.accessToken as string;

  const inviteRes = await app.request(`/api/v1/kitchens/${a.kitchenId}/members`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
  });
  assertEquals(inviteRes.status, 201);

  return {
    tokenA: a.token,
    tokenB: b.token,
    viewerTokenA,
    kitchenA: a.kitchenId,
    kitchenB: b.kitchenId,
    userA: a.userId,
    userB: b.userId,
    pantryLocId,
    fridgeLocId,
    freezerLocId,
    gramUnitId,
    kgUnitId,
    literUnitId,
    pieceUnitId,
  };
}

Deno.test('Shelf-Life & Par Levels - migration creates schema, constraints, and index', () => {
  const db = initMigratedDB();
  try {
    const table = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ingredient_shelf_lives'",
    ).get() as { name: string } | undefined;
    assertExists(table);

    const idx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_ingredient_shelf_lives_kitchen_ingredient'",
    ).get() as { name: string } | undefined;
    assertExists(idx);

    const ingCols = db.prepare('PRAGMA table_info(ingredients)').all() as Array<{ name: string }>;
    const colNames = new Set(ingCols.map((c) => c.name));
    assertEquals(colNames.has('par_level_quantity'), true);
    assertEquals(colNames.has('par_level_unit_id'), true);
  } finally {
    closeDB();
  }
});

Deno.test('Shelf-Life Service - CRUD, upsert replacement, and validation', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupKitchenFixtures(db);

    const milk = await ingredientService.createIngredient(
      {
        name: 'Whole Milk',
        defaultUnitId: fx.literUnitId,
        parLevelQuantity: 2,
        parLevelUnitId: fx.literUnitId,
        shelfLives: [
          { locationId: fx.fridgeLocId, shelfLifeDays: 7 },
          { locationId: fx.freezerLocId, shelfLifeDays: 90 },
        ],
      },
      fx.kitchenA,
      fx.userA,
    );

    assertEquals(milk.parLevelQuantity, 2);
    assertEquals(milk.parLevelUnitId, fx.literUnitId);
    assertEquals(milk.shelfLives?.length, 2);

    const list = await shelfLifeService.getShelfLivesForIngredient(milk.id, fx.kitchenA);
    assertEquals(list.length, 2);
    const fridgeRule = list.find((s) => s.locationId === fx.fridgeLocId);
    assertEquals(fridgeRule?.shelfLifeDays, 7);
    assertEquals(fridgeRule?.locationName, 'Freezer' === fridgeRule?.locationName ? '' : 'Fridge');

    // Upsert replaces set: keep Fridge (updated to 10), remove Freezer, add Pantry (2)
    const updatedList = await shelfLifeService.upsertShelfLivesForIngredient(
      milk.id,
      fx.kitchenA,
      [
        { locationId: fx.fridgeLocId, shelfLifeDays: 10 },
        { locationId: fx.pantryLocId, shelfLifeDays: 2 },
      ],
    );
    assertEquals(updatedList.length, 2);
    assertEquals(
      updatedList.find((s) => s.locationId === fx.fridgeLocId)?.shelfLifeDays,
      10,
    );
    assertEquals(
      updatedList.find((s) => s.locationId === fx.freezerLocId),
      undefined,
    );

    // Invalid shelfLifeDays <= 0 throws AppError(400)
    await assertRejects(
      () =>
        shelfLifeService.upsertShelfLivesForIngredient(milk.id, fx.kitchenA, [
          { locationId: fx.fridgeLocId, shelfLifeDays: 0 },
        ]),
      AppError,
    );

    // Unknown locationId throws AppError(400)
    await assertRejects(
      () =>
        shelfLifeService.upsertShelfLivesForIngredient(milk.id, fx.kitchenA, [
          { locationId: 999999, shelfLifeDays: 5 },
        ]),
      AppError,
    );
  } finally {
    closeDB();
  }
});

Deno.test('Shelf-Life Service - getSuggestedExpiryDate calculates date or returns null', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupKitchenFixtures(db);

    const yogurt = await ingredientService.createIngredient(
      {
        name: 'Greek Yogurt',
        defaultUnitId: fx.gramUnitId,
        shelfLives: [{ locationId: fx.fridgeLocId, shelfLifeDays: 14 }],
      },
      fx.kitchenA,
      fx.userA,
    );

    const suggested = await shelfLifeService.getSuggestedExpiryDate(
      yogurt.id,
      fx.fridgeLocId,
      fx.kitchenA,
      '2026-08-01',
    );
    assertEquals(suggested, {
      shelfLifeDays: 14,
      suggestedExpirationDate: '2026-08-15',
    });

    const missingLocationRule = await shelfLifeService.getSuggestedExpiryDate(
      yogurt.id,
      fx.pantryLocId,
      fx.kitchenA,
      '2026-08-01',
    );
    assertEquals(missingLocationRule, null);
  } finally {
    closeDB();
  }
});

Deno.test('Shelf-Life Service - getLowStockIngredients detects deficits with unit conversion, expired exclusion, and shopping list flag', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupKitchenFixtures(db);

    // 1. Flour: par 2 kg. Stock: 500 g + 1 kg (fresh) + 5 kg (expired) -> usable = 1.5 kg < 2 kg -> low stock!
    const flour = await ingredientService.createIngredient(
      {
        name: 'All-Purpose Flour',
        defaultUnitId: fx.gramUnitId,
        parLevelQuantity: 2,
        parLevelUnitId: fx.kgUnitId,
      },
      fx.kitchenA,
      fx.userA,
    );

    const futureDate = new Date(Date.now() + 30 * 86400_000).toISOString();
    const pastDate = new Date(Date.now() - 2 * 86400_000).toISOString();
    const now = new Date().toISOString();

    // 500 g usable
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      crypto.randomUUID(),
      flour.id,
      'Bag 1',
      500,
      fx.gramUnitId,
      fx.pantryLocId,
      futureDate,
      now,
      fx.kitchenA,
      fx.userA,
      fx.userA,
    );
    // 1 kg usable (NULL expiration also counts as usable)
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      crypto.randomUUID(),
      flour.id,
      'Bag 2',
      1,
      fx.kgUnitId,
      fx.pantryLocId,
      null,
      now,
      fx.kitchenA,
      fx.userA,
      fx.userA,
    );
    // 5 kg EXPIRED -> must NOT count toward on-hand
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      crypto.randomUUID(),
      flour.id,
      'Spoiled Bag',
      5,
      fx.kgUnitId,
      fx.pantryLocId,
      pastDate,
      now,
      fx.kitchenA,
      fx.userA,
      fx.userA,
    );

    // 2. Eggs: par 12 pc (parLevelUnitId omitted -> falls back to defaultUnitId = piece), stock = 0 -> low stock, alreadyOnShoppingList = true
    const eggs = await ingredientService.createIngredient(
      {
        name: 'Large Eggs',
        defaultUnitId: fx.pieceUnitId,
        parLevelQuantity: 12,
      },
      fx.kitchenA,
      fx.userA,
    );
    db.prepare(
      'INSERT INTO shopping_list_items (id, ingredient_id, name, quantity, unit, kitchen_id, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      crypto.randomUUID(),
      eggs.id,
      'Large Eggs',
      12,
      'pc',
      fx.kitchenA,
      fx.userA,
      fx.userA,
    );

    // 3. Milk: par 2 L, stock = 2 L -> fully stocked -> NOT returned
    const milk = await ingredientService.createIngredient(
      {
        name: 'Milk',
        defaultUnitId: fx.literUnitId,
        parLevelQuantity: 2,
        parLevelUnitId: fx.literUnitId,
      },
      fx.kitchenA,
      fx.userA,
    );
    db.prepare(
      'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      crypto.randomUUID(),
      milk.id,
      'Milk Carton',
      2,
      fx.literUnitId,
      fx.fridgeLocId,
      futureDate,
      now,
      fx.kitchenA,
      fx.userA,
      fx.userA,
    );

    // 4. Salt: no par level -> NOT returned
    await ingredientService.createIngredient(
      { name: 'Salt', defaultUnitId: fx.gramUnitId },
      fx.kitchenA,
      fx.userA,
    );

    const lowStock = await shelfLifeService.getLowStockIngredients(fx.kitchenA);
    assertEquals(lowStock.length, 2);

    const flourEntry = lowStock.find((x) => x.ingredientId === flour.id);
    assertExists(flourEntry);
    assertEquals(flourEntry.ingredientName, 'All-Purpose Flour');
    assertEquals(flourEntry.parLevelQuantity, 2);
    assertEquals(flourEntry.parLevelUnitId, fx.kgUnitId);
    assertEquals(flourEntry.parLevelUnitName, 'kilogram');
    assertEquals(flourEntry.currentQuantity, 1.5);
    assertEquals(flourEntry.deficitQuantity, 0.5);
    assertEquals(flourEntry.alreadyOnShoppingList, false);

    const eggsEntry = lowStock.find((x) => x.ingredientId === eggs.id);
    assertExists(eggsEntry);
    assertEquals(eggsEntry.parLevelUnitId, fx.pieceUnitId);
    assertEquals(eggsEntry.currentQuantity, 0);
    assertEquals(eggsEntry.deficitQuantity, 12);
    assertEquals(eggsEntry.alreadyOnShoppingList, true);
  } finally {
    closeDB();
  }
});

Deno.test('Ingredients Routes & Tenancy - par levels, shelf lives, suggested-expiry, low-stock, and cross-kitchen isolation', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupKitchenFixtures(db);

    const headersA = {
      Authorization: `Bearer ${fx.tokenA}`,
      'X-Kitchen-Id': fx.kitchenA,
      'Content-Type': 'application/json',
    };
    const headersB = {
      Authorization: `Bearer ${fx.tokenB}`,
      'X-Kitchen-Id': fx.kitchenB,
      'Content-Type': 'application/json',
    };
    const viewerHeadersA = {
      Authorization: `Bearer ${fx.viewerTokenA}`,
      'X-Kitchen-Id': fx.kitchenA,
      'Content-Type': 'application/json',
    };

    // 1. POST creates ingredient with par level & shelf lives
    const createRes = await app.request('/api/v1/ingredients', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Spinach',
        defaultUnitId: fx.gramUnitId,
        parLevelQuantity: 300,
        parLevelUnitId: fx.gramUnitId,
        shelfLives: [{ locationId: fx.fridgeLocId, shelfLifeDays: 5 }],
      }),
    });
    assertEquals(createRes.status, 200);
    const created = (await createRes.json()).data;
    assertEquals(created.parLevelQuantity, 300);
    assertEquals(created.parLevelUnitId, fx.gramUnitId);
    assertEquals(created.shelfLives.length, 1);
    assertEquals(created.shelfLives[0].shelfLifeDays, 5);

    // 2. GET /api/v1/ingredients returns parLevel & shelfLives
    const listRes = await app.request('/api/v1/ingredients', { method: 'GET', headers: headersA });
    assertEquals(listRes.status, 200);
    const listData = (await listRes.json()).data as Array<{ id: string; shelfLives: unknown[] }>;
    assertEquals(listData.length, 1);
    assertEquals(listData[0].shelfLives.length, 1);

    // 3. GET /api/v1/ingredients/low-stock is matched BEFORE /:id and returns Kitchen A's low stock only
    const lowStockResA = await app.request('/api/v1/ingredients/low-stock', {
      method: 'GET',
      headers: viewerHeadersA, // viewer CAN read
    });
    assertEquals(lowStockResA.status, 200);
    const lowStockA = (await lowStockResA.json()).data;
    assertEquals(lowStockA.length, 1);
    assertEquals(lowStockA[0].ingredientId, created.id);

    const lowStockResB = await app.request('/api/v1/ingredients/low-stock', {
      method: 'GET',
      headers: headersB,
    });
    assertEquals(lowStockResB.status, 200);
    assertEquals((await lowStockResB.json()).data.length, 0);

    // 4. GET /api/v1/ingredients/:id/suggested-expiry?locationId=...
    const expiryResA = await app.request(
      `/api/v1/ingredients/${created.id}/suggested-expiry?locationId=${fx.fridgeLocId}&baseDate=2026-10-01`,
      { method: 'GET', headers: viewerHeadersA },
    );
    assertEquals(expiryResA.status, 200);
    assertEquals((await expiryResA.json()).data, {
      shelfLifeDays: 5,
      suggestedExpirationDate: '2026-10-06',
    });

    // Cross-kitchen isolation: Kitchen B gets 404 for Kitchen A's ingredient
    const expiryResB = await app.request(
      `/api/v1/ingredients/${created.id}/suggested-expiry?locationId=${fx.fridgeLocId}`,
      { method: 'GET', headers: headersB },
    );
    assertEquals(expiryResB.status, 404);

    // Invalid locationId -> 400
    const badExpiryRes = await app.request(
      `/api/v1/ingredients/${created.id}/suggested-expiry?locationId=abc`,
      { method: 'GET', headers: headersA },
    );
    assertEquals(badExpiryRes.status, 400);

    // 5. PUT clears par level & updates shelf lives; viewer is rejected with 403
    const viewerPut = await app.request(`/api/v1/ingredients/${created.id}`, {
      method: 'PUT',
      headers: viewerHeadersA,
      body: JSON.stringify({ parLevelQuantity: 500 }),
    });
    assertEquals(viewerPut.status, 403);

    const updateRes = await app.request(`/api/v1/ingredients/${created.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        parLevelQuantity: null,
        parLevelUnitId: null,
        shelfLives: [{ locationId: fx.freezerLocId, shelfLifeDays: 60 }],
      }),
    });
    assertEquals(updateRes.status, 200);
    const updated = (await updateRes.json()).data;
    assertEquals(updated.parLevelQuantity ?? null, null);
    assertEquals(updated.shelfLives.length, 1);
    assertEquals(updated.shelfLives[0].locationId, fx.freezerLocId);

    // After clearing par level, low-stock is empty
    const lowStockAfter = await app.request('/api/v1/ingredients/low-stock', {
      method: 'GET',
      headers: headersA,
    });
    assertEquals(lowStockAfter.status, 200);
    assertEquals((await lowStockAfter.json()).data.length, 0);

    // 6. Validation errors: negative par level, duplicate shelfLife locationId
    const badParRes = await app.request('/api/v1/ingredients', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Bad Par',
        defaultUnitId: fx.gramUnitId,
        parLevelQuantity: -1,
      }),
    });
    assertEquals(badParRes.status, 400);

    const dupShelfRes = await app.request('/api/v1/ingredients', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Dup Shelf',
        defaultUnitId: fx.gramUnitId,
        shelfLives: [
          { locationId: fx.fridgeLocId, shelfLifeDays: 3 },
          { locationId: fx.fridgeLocId, shelfLifeDays: 5 },
        ],
      }),
    });
    assertEquals(dupShelfRes.status, 400);
  } finally {
    closeDB();
  }
});
