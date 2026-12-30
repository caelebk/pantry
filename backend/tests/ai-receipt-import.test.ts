import { assert, assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { aiProviderService } from '../src/services/ai-provider.service.ts';
import {
  aiReceiptImportService,
  validateParseReceiptRequest,
} from '../src/services/ai-receipt-import.service.ts';
import { mediaService } from '../src/services/media.service.ts';

function createTestDB(): Database {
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
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE
    );
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_group_id INTEGER REFERENCES ingredient_groups(id) ON DELETE SET NULL,
      default_unit_id INTEGER REFERENCES units(id) ON DELETE RESTRICT,
      par_level_quantity REAL,
      par_level_unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE ingredient_shelf_lives (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      shelf_life_days INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(kitchen_id, ingredient_id, location_id)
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
  `);

  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-a', 'Kitchen A');
  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-b', 'Kitchen B');
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('user-a', 'a@pantry.app');
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('user-b', 'b@pantry.app');

  db.prepare('INSERT INTO locations (id, name) VALUES (?, ?)').run(1, 'Pantry');
  db.prepare('INSERT INTO locations (id, name) VALUES (?, ?)').run(2, 'Fridge');
  db.prepare('INSERT INTO locations (id, name) VALUES (?, ?)').run(3, 'Freezer');

  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(1, 'piece', 'pc', 'count', 1);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(2, 'kilogram', 'kg', 'weight', 1000);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(3, 'liter', 'l', 'volume', 1000);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(4, 'pound', 'lb', 'weight', 453.592);

  db.prepare('INSERT INTO ingredient_groups (id, name, kitchen_id) VALUES (?, ?, ?)').run(
    1,
    'Dairy',
    'kitchen-a',
  );
  db.prepare('INSERT INTO ingredient_groups (id, name, kitchen_id) VALUES (?, ?, ?)').run(
    2,
    'Meat',
    'kitchen-a',
  );

  // Kitchen A ingredients
  db.prepare(
    'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
  ).run('ing-milk', 'Whole Milk', 1, 3, 'kitchen-a');
  db.prepare(
    'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
  ).run('ing-chicken', 'Chicken Breast', 2, 2, 'kitchen-a');

  // Kitchen A shelf lives: Whole Milk -> Fridge = 7 days, Chicken Breast -> Freezer = 90 days
  db.prepare(
    'INSERT INTO ingredient_shelf_lives (id, kitchen_id, ingredient_id, location_id, shelf_life_days) VALUES (?, ?, ?, ?, ?)',
  ).run('sl-milk-fridge', 'kitchen-a', 'ing-milk', 2, 7);
  db.prepare(
    'INSERT INTO ingredient_shelf_lives (id, kitchen_id, ingredient_id, location_id, shelf_life_days) VALUES (?, ?, ?, ?, ?)',
  ).run('sl-chicken-freezer', 'kitchen-a', 'ing-chicken', 3, 90);

  // Kitchen B has a completely separate ingredient
  db.prepare(
    'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)',
  ).run('ing-b-oat', 'Oat Milk', null, 3, 'kitchen-b');

  return db;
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

Deno.test('validateParseReceiptRequest - validates mediaId/imageBase64 and mimeType rules', () => {
  assertEquals(validateParseReceiptRequest(null).isValid, false);
  assertEquals(validateParseReceiptRequest({}).isValid, false);
  assertEquals(
    validateParseReceiptRequest({ imageBase64: 'abc', mimeType: 'image/svg+xml' }).isValid,
    false,
  );
  assertEquals(validateParseReceiptRequest({ mediaId: 'media-123' }).isValid, true);
  assertEquals(
    validateParseReceiptRequest({
      imageBase64: toBase64(makeJpegBytes()),
      mimeType: 'image/jpeg',
    }).isValid,
    true,
  );
});

Deno.test('AiReceiptImportService - parses fenced JSON, matches ingredients, resolves units/locations, and enriches expiry', async () => {
  const db = createTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_receipt_' });
  mediaService.setUploadsDir(tempDir);

  try {
    const provider = await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision Model',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test-123456',
    });

    const upload = await mediaService.uploadMedia(
      new File([makeJpegBytes()], 'receipt.jpg', { type: 'image/jpeg' }),
      'kitchen-a',
      'user-a',
    );

    const fencedVisionResponse = `Sure, here are the items detected on your receipt:
\`\`\`json
{
  "items": [
    {
      "rawName": "Organic Whole Milk",
      "quantity": 2,
      "unitName": "carton",
      "suggestedLocation": "Fridge"
    },
    {
      "rawName": "Chicken Breast",
      "quantity": 1.5,
      "unitName": "lbs",
      "suggestedLocation": "Freezer"
    },
    {
      "rawName": "Artisan Sourdough Loaf",
      "quantity": 1,
      "unitName": null,
      "suggestedLocation": "Pantry"
    }
  ]
}
\`\`\`
Let me know if you want anything adjusted.`;

    const result = await aiReceiptImportService.parseReceiptPhoto(
      'kitchen-a',
      { mediaId: upload.id },
      {
        baseDate: '2026-12-10',
        visionRunner: async (params) => {
          assertEquals(params.provider.id, provider.id);
          assertEquals(params.apiKey, 'sk-test-123456');
          assertEquals(params.mimeType, 'image/jpeg');
          assert(params.imageBase64.length > 0);
          return await Promise.resolve(fencedVisionResponse);
        },
      },
    );

    assertEquals(result.providerId, provider.id);
    assertEquals(result.providerName, 'Vision Model');
    assertEquals(result.modelId, 'gpt-4o-mini');
    assertEquals(result.candidates.length, 3);

    // 1. Organic Whole Milk -> matched to Whole Milk, unit falls back to defaultUnit (liter), Fridge shelf life 7d
    const milk = result.candidates[0];
    assertEquals(milk.rawName, 'Organic Whole Milk');
    assertEquals(milk.quantity, 2);
    assertEquals(milk.ingredientId, 'ing-milk');
    assertEquals(milk.ingredientName, 'Whole Milk');
    assertEquals(milk.ingredientGroupName, 'Dairy');
    assert(milk.matchConfidence >= 0.75);
    assertEquals(milk.unitId, 3);
    assertEquals(milk.unitName, 'liter');
    assertEquals(milk.unitShortName, 'l');
    assertEquals(milk.locationId, 2);
    assertEquals(milk.locationName, 'Fridge');
    assertEquals(milk.shelfLifeDays, 7);
    assertEquals(milk.suggestedExpirationDate, '2026-12-17');

    // 2. Chicken Breast -> matched exact, unit resolved from "lbs" -> pound (4), Freezer shelf life 90d
    const chicken = result.candidates[1];
    assertEquals(chicken.rawName, 'Chicken Breast');
    assertEquals(chicken.quantity, 1.5);
    assertEquals(chicken.ingredientId, 'ing-chicken');
    assertEquals(chicken.ingredientName, 'Chicken Breast');
    assertEquals(chicken.matchConfidence, 1);
    assertEquals(chicken.unitId, 4);
    assertEquals(chicken.unitName, 'pound');
    assertEquals(chicken.unitShortName, 'lb');
    assertEquals(chicken.locationId, 3);
    assertEquals(chicken.locationName, 'Freezer');
    assertEquals(chicken.shelfLifeDays, 90);
    assertEquals(chicken.suggestedExpirationDate, '2027-03-10');

    // 3. Unmatched item -> ingredientId null, matchConfidence 0, location Pantry, no expiry
    const bread = result.candidates[2];
    assertEquals(bread.rawName, 'Artisan Sourdough Loaf');
    assertEquals(bread.quantity, 1);
    assertEquals(bread.ingredientId, null);
    assertEquals(bread.ingredientName, null);
    assertEquals(bread.matchConfidence, 0);
    assertEquals(bread.unitId, null);
    assertEquals(bread.unitName, null);
    assertEquals(bread.locationId, 1);
    assertEquals(bread.locationName, 'Pantry');
    assertEquals(bread.shelfLifeDays, null);
    assertEquals(bread.suggestedExpirationDate, null);
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});

Deno.test('AiReceiptImportService - throws 400 when kitchen has no configured AI provider', async () => {
  const db = createTestDB();
  setDB(db);

  try {
    const err = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto('kitchen-a', {
          imageBase64: toBase64(makePngBytes()),
          mimeType: 'image/png',
        }),
      AppError,
    );
    assertEquals(err.statusCode, 400);
    assertEquals(
      err.message,
      'No AI provider configured for this kitchen. Configure a vision-capable provider in Assistant settings.',
    );
  } finally {
    db.close();
  }
});

Deno.test('AiReceiptImportService - validates invalid media inputs and oversized base64', async () => {
  const db = createTestDB();
  setDB(db);

  try {
    await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Vision Model',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test-123456',
    });

    // Neither mediaId nor imageBase64
    const emptyErr = await assertRejects(
      () => aiReceiptImportService.parseReceiptPhoto('kitchen-a', {}),
      AppError,
    );
    assertEquals(emptyErr.statusCode, 400);

    // Unsupported MIME type
    const mimeErr = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto('kitchen-a', {
          imageBase64: toBase64(makePngBytes()),
          mimeType: 'image/gif',
        }),
      AppError,
    );
    assertEquals(mimeErr.statusCode, 400);

    // Spoofed magic bytes (declares image/jpeg, contains plain ASCII text)
    const spoofErr = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto('kitchen-a', {
          imageBase64: btoa('not-a-valid-jpeg-payload'),
          mimeType: 'image/jpeg',
        }),
      AppError,
    );
    assertEquals(spoofErr.statusCode, 400);

    // Oversized base64 payload (> 5 MB)
    const huge = new Uint8Array(5 * 1024 * 1024 + 8);
    huge.set([0xff, 0xd8, 0xff], 0);
    const sizeErr = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto('kitchen-a', {
          imageBase64: toBase64(huge),
          mimeType: 'image/jpeg',
        }),
      AppError,
    );
    assertEquals(sizeErr.statusCode, 400);

    // Invalid JSON returned by AI vision model
    const jsonErr = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto(
          'kitchen-a',
          {
            imageBase64: toBase64(makePngBytes()),
            mimeType: 'image/png',
          },
          {
            visionRunner: async () => await Promise.resolve('Sorry, I cannot read this image.'),
          },
        ),
      AppError,
    );
    assertEquals(jsonErr.statusCode, 400);
  } finally {
    db.close();
  }
});

Deno.test('AiReceiptImportService - enforces strict kitchen_id tenancy isolation across media, providers, ingredients, and shelf life', async () => {
  const db = createTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_receipt_tenancy_' });
  mediaService.setUploadsDir(tempDir);

  try {
    const providerA = await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Kitchen A Provider',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o',
      apiKey: 'sk-kitchen-a',
    });

    await aiProviderService.createProvider('kitchen-b', 'user-b', {
      name: 'Kitchen B Provider',
      providerType: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      modelId: 'claude-3-5-sonnet-latest',
      apiKey: 'sk-kitchen-b',
    });

    const uploadA = await mediaService.uploadMedia(
      new File([makePngBytes()], 'kitchen-a-receipt.png', { type: 'image/png' }),
      'kitchen-a',
      'user-a',
    );

    // Kitchen B cannot read Kitchen A's mediaId
    const crossMediaErr = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto(
          'kitchen-b',
          { mediaId: uploadA.id },
          { visionRunner: async () => await Promise.resolve('{"items":[]}') },
        ),
      AppError,
    );
    assertEquals(crossMediaErr.statusCode, 404);

    // Kitchen B cannot use Kitchen A's providerId
    const crossProviderErr = await assertRejects(
      () =>
        aiReceiptImportService.parseReceiptPhoto(
          'kitchen-b',
          {
            imageBase64: toBase64(makePngBytes()),
            mimeType: 'image/png',
            providerId: providerA.id,
          },
          { visionRunner: async () => await Promise.resolve('{"items":[]}') },
        ),
      AppError,
    );
    assertEquals(crossProviderErr.statusCode, 404);

    // Kitchen B parses "Whole Milk" and "Oat Milk":
    // "Whole Milk" exists ONLY in Kitchen A, so Kitchen B must NOT match ing-milk or inherit its shelf life!
    // "Oat Milk" exists in Kitchen B, so Kitchen B matches ing-b-oat!
    const resultB = await aiReceiptImportService.parseReceiptPhoto(
      'kitchen-b',
      {
        imageBase64: toBase64(makePngBytes()),
        mimeType: 'image/png',
      },
      {
        visionRunner: async () =>
          await Promise.resolve(
            JSON.stringify({
              items: [
                {
                  rawName: 'Whole Milk',
                  quantity: 1,
                  unitName: null,
                  suggestedLocation: 'Fridge',
                },
                {
                  rawName: 'Oat Milk',
                  quantity: 2,
                  unitName: null,
                  suggestedLocation: 'Fridge',
                },
              ],
            }),
          ),
      },
    );

    assertEquals(resultB.candidates.length, 2);
    assertEquals(resultB.candidates[0].rawName, 'Whole Milk');
    assertEquals(resultB.candidates[0].ingredientId, null);
    assertEquals(resultB.candidates[0].shelfLifeDays, null);
    assertEquals(resultB.candidates[0].suggestedExpirationDate, null);

    assertEquals(resultB.candidates[1].rawName, 'Oat Milk');
    assertEquals(resultB.candidates[1].ingredientId, 'ing-b-oat');
    assertEquals(resultB.candidates[1].unitId, 3);
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});

Deno.test('AiReceiptImportService - formats multimodal HTTP requests for openai_compatible and anthropic providers', async () => {
  const db = createTestDB();
  setDB(db);
  const originalFetch = globalThis.fetch;

  try {
    const openaiProvider = await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'OpenAI Vision',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      modelId: 'gpt-4o',
      apiKey: 'sk-openai-secret',
      isDefault: true,
    });

    const anthropicProvider = await aiProviderService.createProvider('kitchen-a', 'user-a', {
      name: 'Anthropic Vision',
      providerType: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      modelId: 'claude-3-5-sonnet-latest',
      apiKey: 'sk-ant-secret',
      isDefault: false,
    });

    const calls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url, headers, body });

      if (url.endsWith('/chat/completions')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      items: [
                        {
                          rawName: 'Whole Milk',
                          quantity: 1,
                          unitName: 'l',
                          suggestedLocation: 'Fridge',
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  items: [
                    {
                      rawName: 'Chicken Breast',
                      quantity: 2,
                      unitName: 'kg',
                      suggestedLocation: 'Freezer',
                    },
                  ],
                }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }) as typeof fetch;

    const jpegB64 = toBase64(makeJpegBytes());
    const openAiRes = await aiReceiptImportService.parseReceiptPhoto('kitchen-a', {
      imageBase64: jpegB64,
      mimeType: 'image/jpeg',
      providerId: openaiProvider.id,
    });

    assertEquals(openAiRes.candidates.length, 1);
    assertEquals(openAiRes.candidates[0].ingredientId, 'ing-milk');
    assertEquals(calls[0].url, 'https://api.openai.com/v1/chat/completions');
    assertEquals(calls[0].headers.get('Authorization'), 'Bearer sk-openai-secret');
    const openAiMessages = calls[0].body.messages as Array<{ role: string; content: unknown }>;
    const userParts = openAiMessages[1].content as Array<Record<string, unknown>>;
    assertEquals(userParts[1].type, 'image_url');
    assertEquals(
      (userParts[1].image_url as { url: string }).url,
      `data:image/jpeg;base64,${jpegB64}`,
    );

    const pngB64 = toBase64(makePngBytes());
    const anthropicRes = await aiReceiptImportService.parseReceiptPhoto('kitchen-a', {
      imageBase64: pngB64,
      mimeType: 'image/png',
      providerId: anthropicProvider.id,
    });

    assertEquals(anthropicRes.candidates.length, 1);
    assertEquals(anthropicRes.candidates[0].ingredientId, 'ing-chicken');
    assertEquals(calls[1].url, 'https://api.anthropic.com/v1/messages');
    assertEquals(calls[1].headers.get('x-api-key'), 'sk-ant-secret');
    assertEquals(calls[1].headers.get('anthropic-version'), '2023-06-01');
    const antMessages = calls[1].body.messages as Array<{ role: string; content: unknown }>;
    const antParts = antMessages[0].content as Array<Record<string, unknown>>;
    assertEquals(antParts[0].type, 'image');
    assertEquals(antParts[0].source, {
      type: 'base64',
      media_type: 'image/png',
      data: pngB64,
    });
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});
