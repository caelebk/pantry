import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { barcodeService, normalizeBarcode } from '../src/services/barcode.service.ts';
import { ingredientService } from '../src/services/ingredients.service.ts';

interface BarcodeTestFixtures {
  tokenA: string;
  tokenB: string;
  viewerTokenA: string;
  editorTokenA: string;
  kitchenA: string;
  kitchenB: string;
  userA: string;
  userB: string;
  gramUnitId: number;
  literUnitId: number;
}

async function setupFixtures(db: ReturnType<typeof initMigratedDB>): Promise<BarcodeTestFixtures> {
  db.exec('DELETE FROM auth_rate_limits;');
  db.exec('DELETE FROM ingredient_barcodes;');
  db.exec('DELETE FROM ingredient_items;');
  db.exec('DELETE FROM ingredients;');
  db.exec('DELETE FROM ingredient_groups;');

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

  const gramUnitId = ensureUnit('gram', 'g', 'weight', 1);
  const literUnitId = ensureUnit('liter', 'l', 'volume', 1000);

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const password = 'Password123!';

  const signupAndCreateKitchen = async (label: string) => {
    const email = `bc_${label}_${suffix}@pantry.app`;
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

  const inviteMember = async (label: string, role: 'viewer' | 'editor') => {
    const email = `bc_${label}_${suffix}@pantry.app`;
    const sRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: `Member ${label}` }),
    });
    assertEquals(sRes.status, 201);
    const token = (await sRes.json()).data.accessToken as string;
    const iRes = await app.request(`/api/v1/kitchens/${a.kitchenId}/members`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, role }),
    });
    assertEquals(iRes.status, 201);
    return token;
  };

  const viewerTokenA = await inviteMember('viewer', 'viewer');
  const editorTokenA = await inviteMember('editor', 'editor');

  return {
    tokenA: a.token,
    tokenB: b.token,
    viewerTokenA,
    editorTokenA,
    kitchenA: a.kitchenId,
    kitchenB: b.kitchenId,
    userA: a.userId,
    userB: b.userId,
    gramUnitId,
    literUnitId,
  };
}

Deno.test('Barcode Migration - creates ingredient_barcodes table, indexes, and constraints', () => {
  const db = initMigratedDB();
  try {
    const table = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ingredient_barcodes'",
    ).get() as { name: string } | undefined;
    assertExists(table);

    const cols = db.prepare('PRAGMA table_info(ingredient_barcodes)').all() as Array<{
      name: string;
    }>;
    const colNames = new Set(cols.map((c) => c.name));
    assertEquals(colNames.has('id'), true);
    assertEquals(colNames.has('kitchen_id'), true);
    assertEquals(colNames.has('barcode'), true);
    assertEquals(colNames.has('ingredient_id'), true);
    assertEquals(colNames.has('default_quantity'), true);
    assertEquals(colNames.has('default_unit_id'), true);
    assertEquals(colNames.has('product_name'), true);
    assertEquals(colNames.has('created_at'), true);

    const indexes = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ingredient_barcodes'",
    ).all() as Array<{ name: string }>;
    const idxNames = new Set(indexes.map((i) => i.name));
    assertEquals(idxNames.has('idx_ingredient_barcodes_kitchen_barcode'), true);
    assertEquals(idxNames.has('idx_ingredient_barcodes_kitchen_ingredient'), true);
  } finally {
    closeDB();
  }
});

Deno.test('Barcode Normalization - trims valid codes and rejects invalid inputs', () => {
  assertEquals(normalizeBarcode('  012345678905  '), '012345678905');
  assertEquals(normalizeBarcode('ABCD'), 'ABCD');
  assertEquals(normalizeBarcode('SKU-90210-az'), 'SKU-90210-az');
  assertEquals(normalizeBarcode('A'.repeat(64)), 'A'.repeat(64));

  for (const bad of ['', '   ', '123', 'A'.repeat(65), '1234 5678', '1234/5678', 'abc_123']) {
    let threw = false;
    try {
      normalizeBarcode(bad);
    } catch (err) {
      threw = err instanceof AppError && err.statusCode === 400;
    }
    assertEquals(threw, true, `Expected AppError(400) for "${bad}"`);
  }
});

Deno.test('Barcode Service - save, kitchen lookup, upsert, list, delete, and tenancy isolation', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupFixtures(db);

    const milk = await ingredientService.createIngredient(
      { name: 'Whole Milk', defaultUnitId: fx.literUnitId },
      fx.kitchenA,
      fx.userA,
    );
    const oatMilk = await ingredientService.createIngredient(
      { name: 'Oat Milk', defaultUnitId: fx.literUnitId },
      fx.kitchenA,
      fx.userA,
    );
    const flourB = await ingredientService.createIngredient(
      { name: 'Bread Flour', defaultUnitId: fx.gramUnitId },
      fx.kitchenB,
      fx.userB,
    );

    // 1. Save barcode mapping in Kitchen A
    const saved = await barcodeService.saveBarcodeMapping(fx.kitchenA, milk.id, {
      barcode: '  012345678905 ',
      defaultQuantity: 1,
      defaultUnitId: fx.literUnitId,
      productName: 'Horizon Organic Whole Milk',
    });
    assertExists(saved.id);
    assertEquals(saved.barcode, '012345678905');
    assertEquals(saved.ingredientId, milk.id);
    assertEquals(saved.ingredientName, 'Whole Milk');
    assertEquals(saved.defaultQuantity, 1);
    assertEquals(saved.defaultUnitId, fx.literUnitId);
    assertEquals(saved.productName, 'Horizon Organic Whole Milk');

    // 2. Lookup by barcode in Kitchen A finds kitchen match
    const found = await barcodeService.lookupByBarcode('012345678905', fx.kitchenA);
    assertEquals(found.matched, true);
    assertEquals(found.source, 'kitchen');
    assertEquals(found.barcode, '012345678905');
    assertEquals(found.ingredientId, milk.id);
    assertEquals(found.ingredientName, 'Whole Milk');
    assertEquals(found.defaultQuantity, 1);
    assertEquals(found.defaultUnitId, fx.literUnitId);
    assertEquals(found.productName, 'Horizon Organic Whole Milk');

    // 3. Kitchen B cannot see Kitchen A's mapping and can store its own mapping for the same barcode
    const missInB = await barcodeService.lookupByBarcode('012345678905', fx.kitchenB);
    assertEquals(missInB, {
      matched: false,
      source: 'none',
      barcode: '012345678905',
    });

    const savedInB = await barcodeService.saveBarcodeMapping(fx.kitchenB, flourB.id, {
      barcode: '012345678905',
      defaultQuantity: 1000,
      defaultUnitId: fx.gramUnitId,
      productName: 'King Arthur Flour',
    });
    assertEquals(savedInB.ingredientId, flourB.id);

    // 4. Kitchen B cannot map a barcode to Kitchen A's ingredient
    await assertRejects(
      () =>
        barcodeService.saveBarcodeMapping(fx.kitchenB, milk.id, {
          barcode: '999999999999',
        }),
      AppError,
    );

    // 5. Upsert in Kitchen A updates ingredient/defaults for existing barcode
    const upserted = await barcodeService.saveBarcodeMapping(fx.kitchenA, oatMilk.id, {
      barcode: '012345678905',
      defaultQuantity: 2,
      defaultUnitId: fx.literUnitId,
      productName: 'Oatly Oat Milk 2-Pack',
    });
    assertEquals(upserted.ingredientId, oatMilk.id);
    assertEquals(upserted.defaultQuantity, 2);
    assertEquals(upserted.productName, 'Oatly Oat Milk 2-Pack');

    const milkBarcodes = await barcodeService.listBarcodesForIngredient(milk.id, fx.kitchenA);
    assertEquals(milkBarcodes.length, 0);

    const oatBarcodes = await barcodeService.listBarcodesForIngredient(oatMilk.id, fx.kitchenA);
    assertEquals(oatBarcodes.length, 1);
    assertEquals(oatBarcodes[0].barcode, '012345678905');

    // 6. Cross-kitchen list & delete isolation
    await assertRejects(
      () => barcodeService.listBarcodesForIngredient(oatMilk.id, fx.kitchenB),
      AppError,
    );
    const crossDelete = await barcodeService.deleteBarcodeMapping(
      oatBarcodes[0].id,
      oatMilk.id,
      fx.kitchenB,
    );
    assertEquals(crossDelete, false);

    // 7. Delete with mismatched ingredientId returns false, then valid delete returns true
    const wrongIngredientDelete = await barcodeService.deleteBarcodeMapping(
      oatBarcodes[0].id,
      milk.id,
      fx.kitchenA,
    );
    assertEquals(wrongIngredientDelete, false);

    const deleted = await barcodeService.deleteBarcodeMapping(
      oatBarcodes[0].id,
      oatMilk.id,
      fx.kitchenA,
    );
    assertEquals(deleted, true);

    const afterDelete = await barcodeService.listBarcodesForIngredient(oatMilk.id, fx.kitchenA);
    assertEquals(afterDelete.length, 0);
  } finally {
    closeDB();
  }
});

Deno.test('Barcode Service - OpenFoodFacts lookup fallback and graceful error handling', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupFixtures(db);

    // 1. Found in OpenFoodFacts with product_name
    let requestedUrl = '';
    let receivedSignal: AbortSignal | undefined;
    const foundResult = await barcodeService.lookupByBarcode(
      '3017620422003',
      fx.kitchenA,
      (input: RequestInfo | URL, init?: RequestInit) => {
        requestedUrl = String(input);
        receivedSignal = init?.signal ?? undefined;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 1,
              product: { product_name: '  Nutella Hazelnut Spread  ' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      },
    );
    assertEquals(
      requestedUrl,
      'https://world.openfoodfacts.org/api/v2/product/3017620422003.json',
    );
    assertEquals(receivedSignal instanceof AbortSignal, true);
    assertEquals(foundResult, {
      matched: false,
      source: 'openfoodfacts',
      barcode: '3017620422003',
      suggestedProductName: 'Nutella Hazelnut Spread',
    });

    // 2. Product not found (status: 0)
    const notFoundResult = await barcodeService.lookupByBarcode(
      '000000000000',
      fx.kitchenA,
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ status: 0 }), { status: 200 }),
        ),
    );
    assertEquals(notFoundResult, {
      matched: false,
      source: 'none',
      barcode: '000000000000',
    });

    // 3. Non-OK HTTP status
    const httpErrorResult = await barcodeService.lookupByBarcode(
      '404040404040',
      fx.kitchenA,
      () => Promise.resolve(new Response('Not Found', { status: 404 })),
    );
    assertEquals(httpErrorResult, {
      matched: false,
      source: 'none',
      barcode: '404040404040',
    });

    // 4. Network rejection / timeout
    const networkErrorResult = await barcodeService.lookupByBarcode(
      '500000000000',
      fx.kitchenA,
      () => Promise.reject(new DOMException('Aborted', 'TimeoutError')),
    );
    assertEquals(networkErrorResult, {
      matched: false,
      source: 'none',
      barcode: '500000000000',
    });

    // 5. Invalid JSON response
    const parseErrorResult = await barcodeService.lookupByBarcode(
      '600000000000',
      fx.kitchenA,
      () => Promise.resolve(new Response('{invalid json', { status: 200 })),
    );
    assertEquals(parseErrorResult, {
      matched: false,
      source: 'none',
      barcode: '600000000000',
    });

    // 6. Falls back to product_name_en when product_name is absent
    const englishFallbackResult = await barcodeService.lookupByBarcode(
      '700000000000',
      fx.kitchenA,
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              status: 1,
              product: { product_name: '   ', product_name_en: 'Sparkling Water' },
            }),
            { status: 200 },
          ),
        ),
    );
    assertEquals(englishFallbackResult, {
      matched: false,
      source: 'openfoodfacts',
      barcode: '700000000000',
      suggestedProductName: 'Sparkling Water',
    });

    // 7. Missing kitchenId throws AppError(400)
    await assertRejects(
      () => barcodeService.lookupByBarcode('700000000000', ''),
      AppError,
    );
  } finally {
    closeDB();
  }
});

Deno.test('Barcode Routes - endpoints, routing order before /:id, RBAC, validation, and tenancy', async () => {
  const db = initMigratedDB();
  try {
    const fx = await setupFixtures(db);

    const ownerHeadersA = {
      Authorization: `Bearer ${fx.tokenA}`,
      'X-Kitchen-Id': fx.kitchenA,
      'Content-Type': 'application/json',
    };
    const editorHeadersA = {
      Authorization: `Bearer ${fx.editorTokenA}`,
      'X-Kitchen-Id': fx.kitchenA,
      'Content-Type': 'application/json',
    };
    const viewerHeadersA = {
      Authorization: `Bearer ${fx.viewerTokenA}`,
      'X-Kitchen-Id': fx.kitchenA,
      'Content-Type': 'application/json',
    };
    const ownerHeadersB = {
      Authorization: `Bearer ${fx.tokenB}`,
      'X-Kitchen-Id': fx.kitchenB,
      'Content-Type': 'application/json',
    };

    const ingRes = await app.request('/api/v1/ingredients', {
      method: 'POST',
      headers: ownerHeadersA,
      body: JSON.stringify({ name: 'Greek Yogurt', defaultUnitId: fx.gramUnitId }),
    });
    assertEquals(ingRes.status, 200);
    const ingredientId = (await ingRes.json()).data.id as string;

    // 1. Viewer CANNOT create a barcode mapping (403)
    const viewerPost = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'POST',
      headers: viewerHeadersA,
      body: JSON.stringify({ barcode: '011110856029', defaultQuantity: 500 }),
    });
    assertEquals(viewerPost.status, 403);

    // 2. Editor CAN create a barcode mapping (200)
    const editorPost = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'POST',
      headers: editorHeadersA,
      body: JSON.stringify({
        barcode: '011110856029',
        defaultQuantity: 500,
        defaultUnitId: fx.gramUnitId,
        productName: 'Fage Total 500g',
      }),
    });
    assertEquals(editorPost.status, 200);
    const createdMapping = (await editorPost.json()).data;
    assertEquals(createdMapping.barcode, '011110856029');
    assertEquals(createdMapping.ingredientId, ingredientId);
    assertEquals(createdMapping.defaultQuantity, 500);

    // 3. Viewer CAN lookup by barcode (GET /by-barcode/:code before /:id)
    const viewerLookup = await app.request('/api/v1/ingredients/by-barcode/011110856029', {
      method: 'GET',
      headers: viewerHeadersA,
    });
    assertEquals(viewerLookup.status, 200);
    const lookupBody = (await viewerLookup.json()).data;
    assertEquals(lookupBody.matched, true);
    assertEquals(lookupBody.source, 'kitchen');
    assertEquals(lookupBody.ingredientId, ingredientId);
    assertEquals(lookupBody.ingredientName, 'Greek Yogurt');
    assertEquals(lookupBody.defaultQuantity, 500);
    assertEquals(lookupBody.defaultUnitId, fx.gramUnitId);
    assertEquals(lookupBody.productName, 'Fage Total 500g');

    // 4. Viewer CAN list barcodes for ingredient
    const viewerList = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'GET',
      headers: viewerHeadersA,
    });
    assertEquals(viewerList.status, 200);
    const listBody = (await viewerList.json()).data;
    assertEquals(listBody.length, 1);
    assertEquals(listBody[0].id, createdMapping.id);

    // 5. Kitchen B isolation on lookup, list, post, delete
    const lookupB = await app.request('/api/v1/ingredients/by-barcode/011110856029', {
      method: 'GET',
      headers: ownerHeadersB,
    });
    assertEquals(lookupB.status, 200);
    assertEquals((await lookupB.json()).data.matched, false);

    const listB = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'GET',
      headers: ownerHeadersB,
    });
    assertEquals(listB.status, 404);

    const postB = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'POST',
      headers: ownerHeadersB,
      body: JSON.stringify({ barcode: '011110856029' }),
    });
    assertEquals(postB.status, 404);

    const deleteB = await app.request(
      `/api/v1/ingredients/${ingredientId}/barcodes/${createdMapping.id}`,
      { method: 'DELETE', headers: ownerHeadersB },
    );
    assertEquals(deleteB.status, 404);

    // 6. Validation errors (400)
    const badLookup = await app.request('/api/v1/ingredients/by-barcode/12', {
      method: 'GET',
      headers: ownerHeadersA,
    });
    assertEquals(badLookup.status, 400);

    const badPostQty = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'POST',
      headers: ownerHeadersA,
      body: JSON.stringify({ barcode: '011110856029', defaultQuantity: -1 }),
    });
    assertEquals(badPostQty.status, 400);

    const badPostUnit = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'POST',
      headers: ownerHeadersA,
      body: JSON.stringify({ barcode: '011110856029', defaultUnitId: 999999 }),
    });
    assertEquals(badPostUnit.status, 400);

    const badJsonPost = await app.request(`/api/v1/ingredients/${ingredientId}/barcodes`, {
      method: 'POST',
      headers: ownerHeadersA,
      body: '{invalid-json',
    });
    assertEquals(badJsonPost.status, 400);

    const badUuidList = await app.request('/api/v1/ingredients/not-a-uuid/barcodes', {
      method: 'GET',
      headers: ownerHeadersA,
    });
    assertEquals(badUuidList.status, 400);

    const badUuidDelete = await app.request(
      `/api/v1/ingredients/${ingredientId}/barcodes/not-a-uuid`,
      { method: 'DELETE', headers: ownerHeadersA },
    );
    assertEquals(badUuidDelete.status, 400);

    // 7. Viewer CANNOT delete (403); Editor CAN delete (200)
    const viewerDelete = await app.request(
      `/api/v1/ingredients/${ingredientId}/barcodes/${createdMapping.id}`,
      { method: 'DELETE', headers: viewerHeadersA },
    );
    assertEquals(viewerDelete.status, 403);

    const editorDelete = await app.request(
      `/api/v1/ingredients/${ingredientId}/barcodes/${createdMapping.id}`,
      { method: 'DELETE', headers: editorHeadersA },
    );
    assertEquals(editorDelete.status, 200);

    const afterDeleteLookup = await app.request('/api/v1/ingredients/by-barcode/011110856029', {
      method: 'GET',
      headers: ownerHeadersA,
    });
    assertEquals(afterDeleteLookup.status, 200);
    assertEquals((await afterDeleteLookup.json()).data.matched, false);
  } finally {
    closeDB();
  }
});
