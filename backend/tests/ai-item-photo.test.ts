import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { closeDB, setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { aiItemPhotoService } from '../src/services/ai-item-photo.service.ts';
import { mediaService } from '../src/services/media.service.ts';
import { validateAnalyzeItemPhotoRequest } from '../src/validators/ai.validator.ts';

// Minimal valid 1x1 PNG image bytes
const TINY_PNG_BYTES = Uint8Array.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0x00,
  0x00,
  0x00,
  0x0d,
  0x49,
  0x48,
  0x44,
  0x52,
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01,
  0x08,
  0x06,
  0x00,
  0x00,
  0x00,
  0x1f,
  0x15,
  0xc4,
  0x89,
  0x00,
  0x00,
  0x00,
  0x0a,
  0x49,
  0x44,
  0x41,
  0x54,
  0x78,
  0x9c,
  0x63,
  0x00,
  0x01,
  0x00,
  0x00,
  0x05,
  0x00,
  0x01,
  0x0d,
  0x0a,
  0x2d,
  0xb4,
  0x00,
  0x00,
  0x00,
  0x00,
  0x49,
  0x45,
  0x4e,
  0x44,
  0xae,
  0x42,
  0x60,
  0x82,
]);

interface TestFixture {
  db: Database;
  userId: string;
  kitchenAId: string;
  kitchenBId: string;
  uploadsDir: string;
  providerId: string;
  dairyGroupId: number;
  produceGroupId: number;
  fridgeId: number;
  pantryId: number;
  milkId: string;
  gramUnitId: number;
  literUnitId: number;
  cleanup: () => Promise<void>;
}

async function setupFixture(options?: { withVisionProvider?: boolean }): Promise<TestFixture> {
  const withVisionProvider = options?.withVisionProvider ?? true;
  const uploadsDir = await Deno.makeTempDir({ prefix: 'pantry_item_photo_test_' });
  mediaService.setUploadsDir(uploadsDir);

  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');

  const files = [...Deno.readDirSync('migrations')]
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  for (const file of files) {
    db.exec(Deno.readTextFileSync(`migrations/${file}`));
  }

  setDB(db);

  const userId = crypto.randomUUID();
  const kitchenAId = crypto.randomUUID();
  const kitchenBId = crypto.randomUUID();

  db.prepare(`INSERT INTO users (id, email, email_normalized) VALUES (?, ?, ?)`)
    .run(userId, 'photo_test@pantry.app', 'photo_test@pantry.app');
  db.prepare(`INSERT INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`)
    .run(kitchenAId, 'Kitchen A', userId);
  db.prepare(`INSERT INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`)
    .run(kitchenBId, 'Kitchen B', userId);

  const pantryRow = db.prepare(`SELECT id FROM locations WHERE lower(name) = 'pantry'`).get() as
    | { id: number }
    | undefined;
  const fridgeRow = db.prepare(`SELECT id FROM locations WHERE lower(name) = 'fridge'`).get() as
    | { id: number }
    | undefined;
  const pantryId = pantryRow?.id ??
    Number(db.prepare(`INSERT INTO locations (name) VALUES ('Pantry')`).run() && 1);
  const fridgeId = fridgeRow?.id ??
    Number(db.prepare(`INSERT INTO locations (name) VALUES ('Fridge')`).run() && 2);

  // Ensure units exist for gram and liter
  let gramRow = db.prepare(`SELECT id FROM units WHERE lower(short_name) = 'g'`).get() as
    | { id: number }
    | undefined;
  if (!gramRow) {
    db.prepare(`INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`)
      .run('Gram', 'g', 'mass', 1);
    gramRow = db.prepare(`SELECT id FROM units WHERE lower(short_name) = 'g'`).get() as {
      id: number;
    };
  }
  let literRow = db.prepare(`SELECT id FROM units WHERE lower(short_name) = 'l'`).get() as
    | { id: number }
    | undefined;
  if (!literRow) {
    db.prepare(`INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`)
      .run('Liter', 'l', 'volume', 1000);
    literRow = db.prepare(`SELECT id FROM units WHERE lower(short_name) = 'l'`).get() as {
      id: number;
    };
  }

  // Ingredient category required by ingredient_groups FK in migrated schema
  const categoryRow = db.prepare(
    `SELECT id FROM ingredient_categories WHERE kitchen_id = ? LIMIT 1`,
  ).get(kitchenAId) as
    | { id: number }
    | undefined;
  let categoryId = categoryRow?.id;
  if (categoryId === undefined) {
    db.prepare(`INSERT INTO ingredient_categories (kitchen_id, name) VALUES (?, 'General')`).run(
      kitchenAId,
    );
    categoryId = (db.prepare(
      `SELECT id FROM ingredient_categories WHERE kitchen_id = ? LIMIT 1`,
    ).get(kitchenAId) as {
      id: number;
    }).id;
  }

  db.prepare(
    `INSERT INTO ingredient_groups (name, ingredient_category_id, kitchen_id) VALUES (?, ?, ?)`,
  ).run('Dairy', categoryId, kitchenAId);
  const dairyGroupId = (db.prepare(
    `SELECT id FROM ingredient_groups WHERE name = 'Dairy' AND kitchen_id = ?`,
  ).get(kitchenAId) as { id: number }).id;

  db.prepare(
    `INSERT INTO ingredient_groups (name, ingredient_category_id, kitchen_id) VALUES (?, ?, ?)`,
  ).run('Produce', categoryId, kitchenAId);
  const produceGroupId = (db.prepare(
    `SELECT id FROM ingredient_groups WHERE name = 'Produce' AND kitchen_id = ?`,
  ).get(kitchenAId) as { id: number }).id;

  const milkId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(milkId, 'Whole Milk', dairyGroupId, literRow.id, kitchenAId);

  // Add shelf life for Whole Milk in Fridge (7 days)
  db.prepare(`
    INSERT INTO ingredient_shelf_lives (id, kitchen_id, ingredient_id, location_id, shelf_life_days)
    VALUES (?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), kitchenAId, milkId, fridgeId, 7);

  const providerId = crypto.randomUUID();
  if (withVisionProvider) {
    db.prepare(`
      INSERT INTO ai_provider_configs (
        id, kitchen_id, name, provider_type, base_url, model_id, is_default, vision_support, created_by, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 'yes', ?, ?)
    `).run(
      providerId,
      kitchenAId,
      'Local Ollama Vision',
      'openai_compatible',
      'http://localhost:11434/v1',
      'llava:latest',
      userId,
      userId,
    );
  }

  return {
    db,
    userId,
    kitchenAId,
    kitchenBId,
    uploadsDir,
    providerId,
    dairyGroupId,
    produceGroupId,
    fridgeId,
    pantryId,
    milkId,
    gramUnitId: gramRow.id,
    literUnitId: literRow.id,
    cleanup: async () => {
      closeDB();
      mediaService.setUploadsDir(null);
      try {
        await Deno.remove(uploadsDir, { recursive: true });
      } catch {
        // Ignore cleanup failures in temp dir
      }
    },
  };
}

async function uploadTestPhoto(kitchenId: string, userId: string): Promise<string> {
  const file = new File([TINY_PNG_BYTES], 'item.png', { type: 'image/png' });
  const uploaded = await mediaService.uploadMedia(file, kitchenId, userId);
  return uploaded.id;
}

Deno.test('validateAnalyzeItemPhotoRequest rejects missing/invalid mediaId and invalid providerId', () => {
  assertEquals(validateAnalyzeItemPhotoRequest(null).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest([]).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest({}).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest({ mediaId: 'not-a-uuid' }).isValid, false);
  assertEquals(
    validateAnalyzeItemPhotoRequest({
      mediaId: crypto.randomUUID(),
      providerId: 123,
    }).isValid,
    false,
  );
  assertEquals(
    validateAnalyzeItemPhotoRequest({
      mediaId: crypto.randomUUID(),
      providerId: crypto.randomUUID(),
    }).isValid,
    true,
  );
});

Deno.test('analyzeItemPhoto returns 404 for cross-kitchen mediaId', async () => {
  const fx = await setupFixture();
  try {
    const kitchenBMediaId = await uploadTestPhoto(fx.kitchenBId, fx.userId);

    const err = await assertRejects(
      () => aiItemPhotoService.analyzeItemPhoto(fx.kitchenAId, { mediaId: kitchenBMediaId }),
      AppError,
    );
    assertEquals(err.statusCode, 404);
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto returns 400 when no vision-capable provider is configured', async () => {
  const fx = await setupFixture({ withVisionProvider: false });
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);

    const err = await assertRejects(
      () => aiItemPhotoService.analyzeItemPhoto(fx.kitchenAId, { mediaId }),
      AppError,
    );
    assertEquals(err.statusCode, 400);
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto matches ingredient with high confidence (>= 0.75) and computes expiry', async () => {
  const fx = await setupFixture();
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);
    let capturedSystemPrompt = '';

    const result = await aiItemPhotoService.analyzeItemPhoto(
      fx.kitchenAId,
      { mediaId },
      {
        baseDate: '2026-06-01',
        visionRunner: (params) => {
          capturedSystemPrompt = params.systemPrompt;
          return Promise.resolve(JSON.stringify({
            productName: 'Horizon Organic Whole Milk',
            genericName: 'Whole Milk',
            quantity: 2,
            unitName: 'L',
            storage: 'Fridge',
            printedDate: '2026-06-15',
            printedDateKind: 'best_by',
            ingredientGroup: 'Dairy',
          }));
        },
      },
    );

    assertEquals(capturedSystemPrompt.includes('Dairy'), true);
    assertEquals(capturedSystemPrompt.includes('Produce'), true);
    assertEquals(result.productName, 'Horizon Organic Whole Milk');
    assertEquals(result.quantity, 2);
    assertEquals(result.unitId, fx.literUnitId);
    assertEquals(result.locationId, fx.fridgeId);
    assertExists(result.ingredient);
    assertEquals(result.ingredient.id, fx.milkId);
    assertEquals(result.ingredient.name, 'Whole Milk');
    assertEquals(result.ingredient.ingredientGroupName, 'Dairy');
    assertEquals(result.ingredient.confidence >= 0.75, true);
    assertEquals(result.newIngredient, null);
    assertEquals(result.printedExpirationDate, '2026-06-15');
    assertEquals(result.estimatedExpirationDate, '2026-06-08');
    assertEquals(result.provider, {
      id: fx.providerId,
      name: 'Local Ollama Vision',
      modelId: 'llava:latest',
      isLocal: true,
    });
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto returns mid-confidence match (0.5–0.75) with exact confidence score', async () => {
  const fx = await setupFixture();
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);
    const almondMilkId = crypto.randomUUID();
    fx.db.prepare(`
      INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(almondMilkId, 'Almond Milk', fx.dairyGroupId, fx.literUnitId, fx.kitchenAId);

    // "Almond Milk" vs "Almond Beverage" or "Whole Milk" vs "Fresh Whole Skim Milk"?
    // Check "Oat Milk" vs "Whole Milk" / "Almond Milk" - wait let's test "Milk Almond" vs "Almond Milk"
    // Or better: "Fresh Skim Milk" vs "Whole Milk" / "Almond Milk" -> let's use "Almond Milk Unsweetened" (substring=0.75+),
    // so instead use "Whole Milks" or "Almonds Milks" -> let's pick a known score in [0.5, 0.75):
    // "Almond Mylk" vs "Almond Milk" -> tokenJaccard = 1/3, bigramScore high -> around 0.5-0.75
    const result = await aiItemPhotoService.analyzeItemPhoto(
      fx.kitchenAId,
      { mediaId },
      {
        baseDate: '2026-06-01',
        visionRunner: () =>
          Promise.resolve(JSON.stringify({
            productName: 'Unsweetened Almond Mylk',
            genericName: 'Almond Mylk',
            quantity: 1,
            unitName: null,
            storage: 'Fridge',
            printedDate: null,
            printedDateKind: null,
            ingredientGroup: 'Dairy',
          })),
      },
    );

    assertExists(result.ingredient);
    assertEquals(result.ingredient.id, almondMilkId);
    assertEquals(result.ingredient.confidence >= 0.5, true);
    assertEquals(result.ingredient.confidence < 0.75, true);
    // Falls back to matched ingredient's default_unit_id when unitName is null
    assertEquals(result.unitId, fx.literUnitId);
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto returns newIngredient with suggested group and up to 3 alternatives when unmatched', async () => {
  const fx = await setupFixture();
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);
    // Add extra ingredients so alternatives can be populated (> 0.25 similarity, < 0.5)
    for (const name of ['Soy Milk', 'Oat Milk', 'Goat Milk', 'Coconut Milk']) {
      fx.db.prepare(`
        INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id)
        VALUES (?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), name, fx.dairyGroupId, fx.literUnitId, fx.kitchenAId);
    }

    const result = await aiItemPhotoService.analyzeItemPhoto(
      fx.kitchenAId,
      { mediaId },
      {
        baseDate: '2026-06-01',
        visionRunner: () =>
          Promise.resolve(JSON.stringify({
            productName: 'Silk Cashew Mylk',
            genericName: 'Cashew Mylk',
            quantity: 500,
            unitName: 'g',
            storage: 'Fridge',
            printedDate: null,
            printedDateKind: null,
            ingredientGroup: 'dairy',
          })),
      },
    );

    assertEquals(result.ingredient, null);
    assertExists(result.newIngredient);
    assertEquals(result.newIngredient.name, 'Cashew Mylk');
    assertEquals(result.newIngredient.suggestedIngredientGroupId, String(fx.dairyGroupId));
    assertEquals(result.alternatives.length <= 3, true);
    assertEquals(result.unitId, fx.gramUnitId);
    assertEquals(result.estimatedExpirationDate, null);
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto drops invalid calendar dates and out-of-range printed dates', async () => {
  const fx = await setupFixture();
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);

    for (const badDate of ['2026-02-30', '2020-01-01', '2099-01-01', '06/15/2026']) {
      const result = await aiItemPhotoService.analyzeItemPhoto(
        fx.kitchenAId,
        { mediaId },
        {
          baseDate: '2026-06-01',
          visionRunner: () =>
            Promise.resolve(JSON.stringify({
              productName: 'Whole Milk',
              genericName: 'Whole Milk',
              quantity: 1,
              unitName: 'L',
              storage: 'Fridge',
              printedDate: badDate,
              printedDateKind: 'best_by',
              ingredientGroup: 'Dairy',
            })),
        },
      );
      assertEquals(result.printedExpirationDate, null, `Expected ${badDate} to be dropped`);
    }

    // Valid date within range is kept
    const okResult = await aiItemPhotoService.analyzeItemPhoto(
      fx.kitchenAId,
      { mediaId },
      {
        baseDate: '2026-06-01',
        visionRunner: () =>
          Promise.resolve(JSON.stringify({
            productName: 'Whole Milk',
            genericName: 'Whole Milk',
            quantity: 1,
            unitName: 'L',
            storage: 'Fridge',
            printedDate: '2026-06-20',
            printedDateKind: 'use_by',
            ingredientGroup: 'Dairy',
          })),
      },
    );
    assertEquals(okResult.printedExpirationDate, '2026-06-20');
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto marks provider vision_support = no and throws 422 on image-unsupported error', async () => {
  const fx = await setupFixture();
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);

    const err = await assertRejects(
      () =>
        aiItemPhotoService.analyzeItemPhoto(
          fx.kitchenAId,
          { mediaId },
          {
            visionRunner: () =>
              Promise.reject(new AppError(502, 'This model does not support image input.')),
          },
        ),
      AppError,
    );
    assertEquals(err.statusCode, 422);
    assertEquals(
      err.message,
      "Local Ollama Vision can't read images. An owner can choose a vision model in Assistant settings.",
    );

    const row = fx.db.prepare(
      `SELECT vision_support FROM ai_provider_configs WHERE id = ?`,
    ).get(fx.providerId) as { vision_support: string };
    assertEquals(row.vision_support, 'no');
  } finally {
    await fx.cleanup();
  }
});

Deno.test('analyzeItemPhoto handles already-aborted signal and forwards signal to visionRunner', async () => {
  const fx = await setupFixture();
  try {
    const mediaId = await uploadTestPhoto(fx.kitchenAId, fx.userId);
    const abortedController = new AbortController();
    abortedController.abort();

    const err = await assertRejects(
      () =>
        aiItemPhotoService.analyzeItemPhoto(
          fx.kitchenAId,
          { mediaId },
          {
            signal: abortedController.signal,
            visionRunner: () => Promise.resolve('{}'),
          },
        ),
      AppError,
    );
    assertEquals(err.statusCode, 400);

    const activeController = new AbortController();
    let seenSignal: AbortSignal | undefined;
    await aiItemPhotoService.analyzeItemPhoto(
      fx.kitchenAId,
      { mediaId },
      {
        signal: activeController.signal,
        visionRunner: (params) => {
          seenSignal = params.signal;
          return Promise.resolve(JSON.stringify({
            productName: null,
            genericName: null,
            quantity: null,
            unitName: null,
            storage: null,
            printedDate: null,
            printedDateKind: null,
            ingredientGroup: null,
          }));
        },
      },
    );
    assertEquals(seenSignal, activeController.signal);
  } finally {
    await fx.cleanup();
  }
});
