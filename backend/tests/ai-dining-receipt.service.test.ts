import { initMigratedDB } from './helpers/test-db-path.ts';
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { Database } from '@db/sqlite';
import app from '../src/app.ts';
import { closeDB, setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import {
  aiDiningReceiptService,
  mapChargeLabelToKind,
  scoreNameMatch,
  validateParseDiningReceiptRequest,
} from '../src/services/ai-dining-receipt.service.ts';
import { aiProviderService } from '../src/services/ai-provider.service.ts';
import { mediaService } from '../src/services/media.service.ts';

function readFixtureText(filename: string): string {
  return Deno.readTextFileSync(`tests/fixtures/dining-receipts/${filename}`);
}

function makeJpegBytes(extraLength = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(3 + extraLength));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  return bytes;
}

function makePngBytes(extraLength = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(8 + extraLength));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function createServiceTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE kitchens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE
    );
    CREATE TABLE media_assets (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE ai_provider_configs (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      provider_type TEXT NOT NULL CHECK (provider_type IN ('openai_compatible', 'anthropic')),
      base_url TEXT NOT NULL,
      model_id TEXT NOT NULL,
      api_key_encrypted TEXT,
      api_key_hint TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      temperature REAL DEFAULT 0.3,
      max_tokens INTEGER,
      vision_support TEXT NOT NULL DEFAULT 'unknown' CHECK (vision_support IN ('yes', 'no', 'unknown')),
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE restaurants (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      archived_at TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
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
    CREATE TABLE dining_orders (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL
    );
    CREATE TABLE dining_order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL
    );
    CREATE TABLE dining_order_charges (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL
    );
  `);

  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-a', 'Kitchen A');
  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-b', 'Kitchen B');
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('user-a', 'a@pantry.app');
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('user-b', 'b@pantry.app');

  // Kitchen A restaurants & dishes
  db.prepare(
    'INSERT INTO restaurants (id, kitchen_id, name, archived_at) VALUES (?, ?, ?, ?)',
  ).run('rest-pai', 'kitchen-a', 'Pai Northern Thai Kitchen', null);
  db.prepare(
    'INSERT INTO restaurants (id, kitchen_id, name, archived_at) VALUES (?, ?, ?, ?)',
  ).run('rest-kinton', 'kitchen-a', 'Kinton Ramen', null);
  db.prepare(
    'INSERT INTO restaurants (id, kitchen_id, name, archived_at) VALUES (?, ?, ?, ?)',
  ).run('rest-archived', 'kitchen-a', 'Sugo', '2026-10-01T00:00:00Z');

  db.prepare(
    'INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized, archived_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('dish-khao', 'rest-pai', 'kitchen-a', 'Khao Soi Chicken', 'khao soi chicken', null);
  db.prepare(
    'INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized, archived_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    'dish-padthai',
    'rest-pai',
    'kitchen-a',
    'Pad Thai Chicken Classic',
    'pad thai chicken classic',
    null,
  );
  db.prepare(
    'INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized, archived_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    'dish-rolls-archived',
    'rest-pai',
    'kitchen-a',
    'Thai Spring Rolls',
    'thai spring rolls',
    '2026-09-01T00:00:00Z',
  );

  // Kitchen B restaurant (must not leak to Kitchen A)
  db.prepare(
    'INSERT INTO restaurants (id, kitchen_id, name, archived_at) VALUES (?, ?, ?, ?)',
  ).run('rest-b-bahn', 'kitchen-b', 'Bahn Mi Boys', null);

  return db;
}

Deno.test('validateParseDiningReceiptRequest - validates media, mimeType, and hints', () => {
  assertEquals(validateParseDiningReceiptRequest(null).isValid, false);
  assertEquals(validateParseDiningReceiptRequest({}).isValid, false);
  assertEquals(
    validateParseDiningReceiptRequest({ imageBase64: 'abc', mimeType: 'image/gif' }).isValid,
    false,
  );
  assertEquals(
    validateParseDiningReceiptRequest({ mediaId: 'm1', orderTypeHint: 'drive_thru' }).isValid,
    false,
  );
  assertEquals(
    validateParseDiningReceiptRequest({ mediaId: 'm1', restaurantIdHint: 123 }).isValid,
    false,
  );
  assertEquals(
    validateParseDiningReceiptRequest({
      mediaId: 'media-123',
      orderTypeHint: 'delivery',
      restaurantIdHint: 'rest-pai',
    }).isValid,
    true,
  );
  assertEquals(
    validateParseDiningReceiptRequest({
      imageBase64: toBase64(makeJpegBytes()),
      mimeType: 'image/jpeg',
      orderTypeHint: 'takeout',
    }).isValid,
    true,
  );
});

Deno.test('mapChargeLabelToKind - maps receipt labels verbatim to ChargeKind', () => {
  assertEquals(mapChargeLabelToKind('Delivery fee'), {
    kind: 'delivery_fee',
    label: 'Delivery fee',
  });
  assertEquals(mapChargeLabelToKind('GST'), { kind: 'tax', label: 'GST' });
  assertEquals(mapChargeLabelToKind('HST 13%'), { kind: 'tax', label: 'HST 13%' });
  assertEquals(mapChargeLabelToKind('PST'), { kind: 'tax', label: 'PST' });
  assertEquals(mapChargeLabelToKind('QST'), { kind: 'tax', label: 'QST' });
  assertEquals(mapChargeLabelToKind('Sales Tax'), { kind: 'tax', label: 'Sales Tax' });
  assertEquals(mapChargeLabelToKind('Service fee'), {
    kind: 'service_fee',
    label: 'Service fee',
  });
  assertEquals(mapChargeLabelToKind('Small order fee'), {
    kind: 'small_order_fee',
    label: 'Small order fee',
  });
  assertEquals(mapChargeLabelToKind('Paper bag'), { kind: 'bag_fee', label: 'Paper bag' });
  assertEquals(mapChargeLabelToKind('Utensil fee'), {
    kind: 'utensil_fee',
    label: 'Utensil fee',
  });
  assertEquals(mapChargeLabelToKind('Tip'), { kind: 'tip', label: 'Tip' });
  assertEquals(mapChargeLabelToKind('Gratuity'), { kind: 'tip', label: 'Gratuity' });
  assertEquals(mapChargeLabelToKind('Dasher Tip'), { kind: 'tip', label: 'Dasher Tip' });
  assertEquals(mapChargeLabelToKind('Promo'), { kind: 'discount', label: 'Promo' });
  assertEquals(mapChargeLabelToKind('Member Discount'), {
    kind: 'discount',
    label: 'Member Discount',
  });
  assertEquals(mapChargeLabelToKind('Coupon SAVE5'), {
    kind: 'discount',
    label: 'Coupon SAVE5',
  });
  assertEquals(mapChargeLabelToKind('Green eco surcharge'), {
    kind: 'other',
    label: 'Green eco surcharge',
  });
});

Deno.test('scoreNameMatch - normalized exact match and token overlap scoring', () => {
  assertEquals(scoreNameMatch('Pai Northern Thai Kitchen!', 'pai northern thai kitchen'), 1.0);
  // 4 shared tokens out of 5 unique tokens = 0.8
  assertEquals(scoreNameMatch('Khao Soi Chicken Spicy Soup', 'Khao Soi Chicken Soup'), 0.8);
  // 3 shared tokens out of 4 unique tokens = 0.75 (< 0.8)
  assertEquals(scoreNameMatch('Pai Northern Thai', 'Pai Northern Thai Kitchen'), 0.75);
  assertEquals(scoreNameMatch('Sushi Spot', 'Burger Palace'), 0);
});

Deno.test('AiDiningReceiptService - parses restaurant GST/PST/tip fixture, matches non-archived restaurant & dishes, and never writes DB', async () => {
  const db = createServiceTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_dining_receipt_' });
  mediaService.setUploadsDir(tempDir);

  try {
    const provider = await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Local Vision',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: 'llama3.2-vision',
    });

    const upload = await mediaService.uploadMedia(
      new File([makeJpegBytes()], 'bill.jpg', { type: 'image/jpeg' }),
      'kitchen-a',
      'user-a',
    );

    const fixtureText = readFixtureText('restaurant-gst-pst-tip.json');
    const result = await aiDiningReceiptService.parseDiningReceipt(
      'kitchen-a',
      { mediaId: upload.id },
      {
        visionRunner: async (params) => {
          assertEquals(params.provider.id, provider.id);
          assertEquals(params.mimeType, 'image/jpeg');
          return await Promise.resolve(fixtureText);
        },
      },
    );

    assertEquals(result.providerId, provider.id);
    assertEquals(result.providerName, 'Local Vision');
    assertEquals(result.modelId, 'llama3.2-vision');

    assertEquals(result.restaurant, {
      rawName: 'Pai Northern Thai Kitchen',
      matchedRestaurantId: 'rest-pai',
      matchedName: 'Pai Northern Thai Kitchen',
      confidence: 0.96,
    });
    assertEquals(result.orderType, { value: 'restaurant', confidence: 0.91 });
    assertEquals(result.orderedOn, { value: '2026-12-10', confidence: 0.94 });

    assertEquals(result.items.length, 2);
    assertEquals(result.items[0], {
      rawName: 'Khao Soi Chicken',
      matchedDishId: 'dish-khao',
      name: 'Khao Soi Chicken',
      quantity: 2,
      unitPriceCents: 1850,
      confidence: 0.95,
    });
    // Archived dish "Thai Spring Rolls" must NOT be matched
    assertEquals(result.items[1], {
      rawName: 'Thai Spring Rolls',
      matchedDishId: null,
      name: 'Thai Spring Rolls',
      quantity: 1,
      unitPriceCents: 900,
      confidence: 0.88,
    });

    assertEquals(result.charges, [
      { kind: 'tax', label: 'GST', amountCents: 230, ratePercent: 5, confidence: 0.97 },
      { kind: 'tax', label: 'PST', amountCents: 322, ratePercent: 7, confidence: 0.96 },
      { kind: 'tip', label: 'Tip', amountCents: 828, ratePercent: 18, confidence: 0.92 },
    ]);

    assertEquals(result.printed, { subtotalCents: 4600, totalCents: 5980, currency: 'USD' });
    assertEquals(result.reconciliation, { computedTotalCents: 5980, differenceCents: 0 });
    assertEquals(result.warnings, []);

    // Never writes to DB
    assertEquals(
      (db.prepare('SELECT COUNT(*) AS c FROM dining_orders').get() as { c: number }).c,
      0,
    );
    assertEquals(
      (db.prepare('SELECT COUNT(*) AS c FROM dining_order_items').get() as { c: number }).c,
      0,
    );
    assertEquals(
      (db.prepare('SELECT COUNT(*) AS c FROM dining_order_charges').get() as { c: number }).c,
      0,
    );
    assertEquals(
      (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c,
      4,
    );
    assertEquals(
      (db.prepare('SELECT COUNT(*) AS c FROM restaurant_dishes').get() as { c: number }).c,
      3,
    );
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});

Deno.test('AiDiningReceiptService - parses DoorDash delivery screenshot with promo discount', async () => {
  const db = createServiceTestDB();
  setDB(db);
  try {
    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Cloud Vision',
      providerType: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      modelId: 'claude-3-5-sonnet-latest',
      apiKey: 'sk-ant-test',
    });

    const fixtureText = readFixtureText('doordash-delivery.json');
    const result = await aiDiningReceiptService.parseDiningReceipt(
      'kitchen-a',
      { imageBase64: toBase64(makePngBytes()), mimeType: 'image/png' },
      { visionRunner: async () => await Promise.resolve(fixtureText) },
    );

    assertEquals(result.restaurant.matchedRestaurantId, 'rest-kinton');
    assertEquals(result.orderType, { value: 'delivery', confidence: 0.99 });
    assertEquals(result.charges, [
      {
        kind: 'delivery_fee',
        label: 'Delivery fee',
        amountCents: 399,
        ratePercent: null,
        confidence: 0.98,
      },
      {
        kind: 'service_fee',
        label: 'Service fee',
        amountCents: 450,
        ratePercent: null,
        confidence: 0.95,
      },
      {
        kind: 'discount',
        label: 'Promo',
        amountCents: 500,
        ratePercent: null,
        confidence: 0.92,
      },
      {
        kind: 'tax',
        label: 'Tax',
        amountCents: 270,
        ratePercent: null,
        confidence: 0.91,
      },
      {
        kind: 'tip',
        label: 'Dasher Tip',
        amountCents: 322,
        ratePercent: 15,
        confidence: 0.89,
      },
    ]);
    assertEquals(result.printed, { subtotalCents: 2649, totalCents: 3590, currency: 'USD' });
    assertEquals(result.reconciliation, { computedTotalCents: 3590, differenceCents: 0 });
    assertEquals(result.warnings, []);
  } finally {
    db.close();
  }
});

Deno.test('AiDiningReceiptService - parses takeout bag fee fixture with unknown charge and mismatch diff', async () => {
  const db = createServiceTestDB();
  setDB(db);
  try {
    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test',
    });

    const fixtureText = readFixtureText('takeout-bag-fee.json');
    const result = await aiDiningReceiptService.parseDiningReceipt(
      'kitchen-a',
      { imageBase64: toBase64(makeJpegBytes()), mimeType: 'image/jpeg' },
      { visionRunner: async () => await Promise.resolve(fixtureText) },
    );

    // Kitchen B's "Bahn Mi Boys" must NOT match in Kitchen A
    assertEquals(result.restaurant.matchedRestaurantId, null);
    assertEquals(result.orderType.value, 'takeout');
    assertEquals(result.charges.map((c) => c.kind), [
      'bag_fee',
      'utensil_fee',
      'small_order_fee',
      'other',
    ]);
    assertEquals(result.charges[3].label, 'Green eco surcharge');
    assertEquals(result.reconciliation, { computedTotalCents: 1485, differenceCents: 25 });
    assertEquals(result.warnings, []);
  } finally {
    db.close();
  }
});

Deno.test('AiDiningReceiptService - parses HST CAD receipt, skips archived restaurant, emits currency_mismatch warning', async () => {
  const db = createServiceTestDB();
  setDB(db);
  try {
    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test',
    });

    const fixtureText = readFixtureText('hst-receipt.json');
    const result = await aiDiningReceiptService.parseDiningReceipt(
      'kitchen-a',
      { imageBase64: toBase64(makeJpegBytes()), mimeType: 'image/jpeg' },
      { visionRunner: async () => await Promise.resolve(fixtureText) },
    );

    // Archived restaurant "Sugo" must NOT match
    assertEquals(result.restaurant.matchedRestaurantId, null);
    assertEquals(result.charges[0], {
      kind: 'tax',
      label: 'HST',
      amountCents: 286,
      ratePercent: 13,
      confidence: 0.98,
    });
    assertEquals(result.charges[1].kind, 'tip');
    assertEquals(result.charges[1].label, 'Gratuity');
    assertEquals(result.printed, { subtotalCents: 2200, totalCents: 2900, currency: 'CAD' });
    assertEquals(result.reconciliation, { computedTotalCents: 2886, differenceCents: 14 });
    assert(result.warnings.includes('currency_mismatch'));
  } finally {
    db.close();
  }
});

Deno.test('AiDiningReceiptService - parses prose-wrapped JSON, normalizes negative coupon, and matches dishes via restaurantIdHint', async () => {
  const db = createServiceTestDB();
  setDB(db);
  try {
    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test',
    });

    const wrapper = JSON.parse(readFixtureText('prose-wrapped-json.json')) as { rawText: string };
    const result = await aiDiningReceiptService.parseDiningReceipt(
      'kitchen-a',
      {
        imageBase64: toBase64(makePngBytes()),
        mimeType: 'image/png',
        restaurantIdHint: 'rest-pai',
      },
      { visionRunner: async () => await Promise.resolve(wrapper.rawText) },
    );

    // "Pai Northern Thai" vs "Pai Northern Thai Kitchen" has 0.75 token overlap (< 0.8), so not auto-matched
    assertEquals(result.restaurant.matchedRestaurantId, null);
    // restaurantIdHint lets us match dish names against rest-pai!
    // "Pad Thai Chicken" vs "Pad Thai Chicken Classic" has 0.75 (< 0.8) -> null
    assertEquals(result.items[0].matchedDishId, null);
    assertEquals(result.charges[0], {
      kind: 'tax',
      label: 'QST',
      amountCents: 165,
      ratePercent: 9.975,
      confidence: 0.88,
    });
    // Negative "-2.0" normalized to positive 200 cents discount
    assertEquals(result.charges[1], {
      kind: 'discount',
      label: 'Coupon',
      amountCents: 200,
      ratePercent: null,
      confidence: 0.86,
    });
    assertEquals(result.reconciliation, { computedTotalCents: 1615, differenceCents: 0 });
  } finally {
    db.close();
  }
});

Deno.test('AiDiningReceiptService - emits items_unreadable warning when no items are extracted', async () => {
  const db = createServiceTestDB();
  setDB(db);
  try {
    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test',
    });

    const result = await aiDiningReceiptService.parseDiningReceipt(
      'kitchen-a',
      { imageBase64: toBase64(makeJpegBytes()), mimeType: 'image/jpeg' },
      {
        visionRunner: async () =>
          await Promise.resolve(
            JSON.stringify({
              restaurantName: 'Blurry Cafe',
              restaurantConfidence: 0.4,
              orderType: null,
              orderTypeConfidence: 0,
              orderedOn: null,
              orderedOnConfidence: 0,
              items: [],
              charges: [],
              printed: { subtotal: null, total: 18.5, currency: 'USD' },
            }),
          ),
      },
    );

    assertEquals(result.items.length, 0);
    assertEquals(result.reconciliation, { computedTotalCents: 0, differenceCents: 1850 });
    assert(result.warnings.includes('items_unreadable'));
  } finally {
    db.close();
  }
});

Deno.test('AiDiningReceiptService - error cases: invalid JSON (400), no provider (400), cross-kitchen mediaId (404)', async () => {
  const db = createServiceTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_dining_errors_' });
  mediaService.setUploadsDir(tempDir);

  try {
    // 1. No provider configured -> 400 with settings message
    const noProviderErr = await assertRejects(
      () =>
        aiDiningReceiptService.parseDiningReceipt('kitchen-a', {
          imageBase64: toBase64(makePngBytes()),
          mimeType: 'image/png',
        }),
      AppError,
    );
    assertEquals(noProviderErr.statusCode, 400);
    assertStringIncludes(noProviderErr.message, 'Assistant settings');

    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision A',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-a',
    });

    await aiProviderService.createProvider('kitchen-b', 'user-b', {
      name: 'Vision B',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-b',
    });

    // 2. Invalid JSON -> 400
    const badJsonErr = await assertRejects(
      () =>
        aiDiningReceiptService.parseDiningReceipt(
          'kitchen-a',
          { imageBase64: toBase64(makePngBytes()), mimeType: 'image/png' },
          { visionRunner: async () => await Promise.resolve('Not JSON at all!') },
        ),
      AppError,
    );
    assertEquals(badJsonErr.statusCode, 400);

    // 3. Cross-kitchen mediaId -> 404
    const uploadA = await mediaService.uploadMedia(
      new File([makePngBytes()], 'a.png', { type: 'image/png' }),
      'kitchen-a',
      'user-a',
    );
    const crossMediaErr = await assertRejects(
      () =>
        aiDiningReceiptService.parseDiningReceipt(
          'kitchen-b',
          { mediaId: uploadA.id },
          { visionRunner: async () => await Promise.resolve('{"items":[]}') },
        ),
      AppError,
    );
    assertEquals(crossMediaErr.statusCode, 404);
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});

Deno.test('POST /api/v1/ai/parse-dining-receipt - returns 403 for viewer and 400 for invalid body', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');

  try {
    const suffix = Date.now();
    const ownerEmail = `dining_receipt_owner_${suffix}@pantry.app`;
    const viewerEmail = `dining_receipt_viewer_${suffix}@pantry.app`;
    const password = 'SecurePassword123!';

    const ownerSignup = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password, fullName: 'Receipt Owner' }),
    });
    assertEquals(ownerSignup.status, 201);
    const ownerJson = await ownerSignup.json();
    const ownerToken = ownerJson.data.accessToken as string;
    const kitchenId = ownerJson.data.user.primaryKitchenId as string;

    await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: viewerEmail, password, fullName: 'Receipt Viewer' }),
    });
    const viewerLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: viewerEmail, password }),
    });
    const viewerToken = (await viewerLogin.json()).data.accessToken as string;

    const inviteRes = await app.request(`/api/v1/kitchens/${kitchenId}/members`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
    });
    assertEquals(inviteRes.status, 201);

    // Viewer gets 403
    const viewerRes = await app.request('/api/v1/ai/parse-dining-receipt', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${viewerToken}`,
        'X-Kitchen-Id': kitchenId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ mediaId: 'some-media-id' }),
    });
    assertEquals(viewerRes.status, 403);

    // Owner gets 400 on invalid body
    const invalidBodyRes = await app.request('/api/v1/ai/parse-dining-receipt', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'X-Kitchen-Id': kitchenId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ orderTypeHint: 'invalid_type' }),
    });
    assertEquals(invalidBodyRes.status, 400);
  } finally {
    closeDB();
  }
});
