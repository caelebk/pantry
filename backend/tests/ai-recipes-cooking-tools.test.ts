import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { recipeTools } from '../src/ai/tools/recipes.tools.ts';
import { PantryToolRegistry, ToolExecutionContext } from '../src/ai/tools/tool-registry.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import type {
  CookPreviewResponseDTO,
  CookRecipeResponseDTO,
} from '../src/models/data-models/cooking.model.ts';
import type { RecipeDTO } from '../src/models/data-models/recipe.model.ts';

function createFreshRegistry(): PantryToolRegistry {
  const registry = new PantryToolRegistry();
  registry.registerAll(recipeTools);
  return registry;
}

function daysFromTodayIso(days: number): string {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

function seedFixture(db: ReturnType<typeof initMigratedDB>) {
  db.exec(`
    DELETE FROM cooking_logs;
    DELETE FROM meal_plans;
    DELETE FROM recipe_steps;
    DELETE FROM recipe_ingredients;
    DELETE FROM recipes;
    DELETE FROM ingredient_items;
    DELETE FROM ingredients;
  `);

  const ensureDifficulty = (id: number, name: string) => {
    db.prepare(`INSERT OR IGNORE INTO difficulties (id, name) VALUES (?, ?)`).run(id, name);
  };
  ensureDifficulty(1, 'Easy');
  ensureDifficulty(2, 'Medium');
  ensureDifficulty(3, 'Hard');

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
  ).run('user-a', 'usera@recipes.test', 'usera@recipes.test');
  db.prepare(`INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)`).run(
    'user-a',
    'User A',
  );
  db.prepare(`INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`).run(
    'kitchen-a',
    'Kitchen A',
    'user-a',
  );
  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status) VALUES (?, ?, 'owner', 'active')`,
  ).run('user-a', 'kitchen-a');

  const fridge = db.prepare(`SELECT id FROM locations WHERE name = 'Fridge'`).get() as {
    id: number;
  };
  const pantry = db.prepare(`SELECT id FROM locations WHERE name = 'Pantry'`).get() as {
    id: number;
  };
  const gram = db.prepare(`SELECT id FROM units WHERE short_name = 'g'`).get() as { id: number };
  const pcs = db.prepare(`SELECT id FROM units WHERE short_name = 'pcs'`).get() as { id: number };

  return { fridgeId: fridge.id, pantryId: pantry.id, gramId: gram.id, pcsId: pcs.id };
}

function insertIngredient(
  db: ReturnType<typeof initMigratedDB>,
  name: string,
  unitId: number,
  parLevelQuantity?: number,
): string {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO ingredients (id, name, default_unit_id, par_level_quantity, par_level_unit_id, kitchen_id)
     VALUES (?, ?, ?, ?, ?, 'kitchen-a')`,
  ).run(id, name, unitId, parLevelQuantity ?? null, parLevelQuantity ? unitId : null);
  return id;
}

function insertIngredientItem(
  db: ReturnType<typeof initMigratedDB>,
  opts: {
    ingredientId: string;
    label: string;
    quantity: number;
    unitId: number;
    locationId: number;
    expirationDate: string | null;
  },
): string {
  const id = crypto.randomUUID();
  const purchaseDate = new Date().toISOString();
  db.prepare(
    `INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'kitchen-a', 'user-a', 'user-a')`,
  ).run(
    id,
    opts.ingredientId,
    opts.label,
    opts.quantity,
    opts.unitId,
    opts.locationId,
    opts.expirationDate,
    purchaseDate,
  );
  return id;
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

const patReadCtx: ToolExecutionContext = {
  kitchenId: 'kitchen-a',
  userId: 'user-a',
  kitchenRole: 'editor',
  authType: 'pat',
  tokenScope: 'read',
};

Deno.test('Recipes Tools - list_recipes with onlyCookableNow=true and sort=use_it_up ranks expiring recipe first', async () => {
  const db = initMigratedDB();
  try {
    const { fridgeId, pantryId, gramId } = seedFixture(db);
    const registry = createFreshRegistry();

    const spinachId = insertIngredient(db, 'Spinach', gramId);
    const riceId = insertIngredient(db, 'Jasmine Rice', gramId);

    // Spinach expires in 1 day; rice expires in 40 days
    insertIngredientItem(db, {
      ingredientId: spinachId,
      label: 'Baby Spinach',
      quantity: 200,
      unitId: gramId,
      locationId: fridgeId,
      expirationDate: daysFromTodayIso(1),
    });
    insertIngredientItem(db, {
      ingredientId: riceId,
      label: 'Jasmine Rice Bag',
      quantity: 1000,
      unitId: gramId,
      locationId: pantryId,
      expirationDate: daysFromTodayIso(40),
    });

    await registry.execute(
      'create_recipe',
      {
        name: 'Plain Rice Bowl',
        ingredients: [{ ingredientId: riceId, quantity: 200, unitId: gramId }],
      },
      ownerCtx,
    );
    await registry.execute(
      'create_recipe',
      {
        name: 'Quick Spinach Saute',
        ingredients: [{ ingredientId: spinachId, quantity: 100, unitId: gramId }],
      },
      ownerCtx,
    );

    const ranked = await registry.execute(
      'list_recipes',
      { onlyCookableNow: true, sort: 'use_it_up' },
      ownerCtx,
    ) as {
      onlyCookableNow: boolean;
      count: number;
      recipes: Array<{
        name: string;
        expiringMatchCount?: number;
        soonestExpiringDays?: number | null;
        useItUpScore?: number;
      }>;
    };

    assertEquals(ranked.onlyCookableNow, true);
    assertEquals(ranked.count, 2);
    assertEquals(ranked.recipes[0].name, 'Quick Spinach Saute');
    assertEquals(ranked.recipes[0].expiringMatchCount, 1);
    assertEquals(ranked.recipes[0].soonestExpiringDays, 1);
    assertExists(ranked.recipes[0].useItUpScore);
    assertEquals(ranked.recipes[1].name, 'Plain Rice Bowl');
    assertEquals(ranked.recipes[1].expiringMatchCount, 0);

    // Non-available listing preserves compatibility without failing
    const allList = await registry.execute('list_recipes', {}, ownerCtx) as {
      onlyCookableNow: boolean;
      count: number;
      recipes: Array<Record<string, unknown>>;
    };
    assertEquals(allList.onlyCookableNow, false);
    assertEquals(allList.count, 2);
    assertEquals(allList.recipes[0].expiringMatchCount, undefined);
  } finally {
    closeDB();
  }
});

Deno.test('Recipes Tools - create_recipe and update_recipe support difficulty and difficultyId', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createFreshRegistry();

    const createdByLabel = await registry.execute(
      'create_recipe',
      {
        name: 'Garlic Toast',
        difficulty: 'Easy',
        servings: 2,
      },
      ownerCtx,
    ) as RecipeDTO;
    assertEquals(createdByLabel.difficultyId, 1);
    assertEquals(createdByLabel.difficulty, 'Easy');

    const createdById = await registry.execute(
      'create_recipe',
      {
        name: 'Beef Wellington',
        difficultyId: 3,
        difficulty: 'Easy', // difficultyId takes precedence when provided
      },
      ownerCtx,
    ) as RecipeDTO;
    assertEquals(createdById.difficultyId, 3);
    assertEquals(createdById.difficulty, 'Hard');

    const updatedByLabel = await registry.execute(
      'update_recipe',
      {
        id: createdByLabel.id,
        difficulty: 'Medium',
      },
      ownerCtx,
    ) as RecipeDTO;
    assertEquals(updatedByLabel.difficultyId, 2);
    assertEquals(updatedByLabel.difficulty, 'Medium');

    const updatedById = await registry.execute(
      'update_recipe',
      {
        id: createdByLabel.id,
        difficultyId: 3,
      },
      ownerCtx,
    ) as RecipeDTO;
    assertEquals(updatedById.difficultyId, 3);
    assertEquals(updatedById.difficulty, 'Hard');

    // Invalid difficulty values rejected with 400
    const badLabelErr = await assertRejects(
      () =>
        registry.execute(
          'create_recipe',
          { name: 'Bad Diff', difficulty: 'Impossible' },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badLabelErr.statusCode, 400);

    const badIdErr = await assertRejects(
      () =>
        registry.execute(
          'update_recipe',
          { id: createdByLabel.id, difficultyId: 9 },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badIdErr.statusCode, 400);
  } finally {
    closeDB();
  }
});

Deno.test('Recipes Tools - preview_cook_recipe returns FIFO deductions and missing ingredients', async () => {
  const db = initMigratedDB();
  try {
    const { fridgeId, gramId, pcsId } = seedFixture(db);
    const registry = createFreshRegistry();

    const chickenId = insertIngredient(db, 'Chicken Breast', gramId);
    const saffronId = insertIngredient(db, 'Saffron', pcsId);

    const olderBatchId = insertIngredientItem(db, {
      ingredientId: chickenId,
      label: 'Chicken Pack A',
      quantity: 150,
      unitId: gramId,
      locationId: fridgeId,
      expirationDate: daysFromTodayIso(2),
    });
    const newerBatchId = insertIngredientItem(db, {
      ingredientId: chickenId,
      label: 'Chicken Pack B',
      quantity: 500,
      unitId: gramId,
      locationId: fridgeId,
      expirationDate: daysFromTodayIso(6),
    });

    const recipe = await registry.execute(
      'create_recipe',
      {
        name: 'Saffron Chicken',
        servings: 2,
        ingredients: [
          { ingredientId: chickenId, quantity: 200, unitId: gramId },
          { ingredientId: saffronId, quantity: 1, unitId: pcsId },
        ],
      },
      ownerCtx,
    ) as RecipeDTO;

    // Accessible to viewer and read-only PAT
    assertEquals(registry.get('preview_cook_recipe')?.accessLevel, 'read');
    const preview = await registry.execute(
      'preview_cook_recipe',
      { recipeId: recipe.id, servingsMultiplier: 2 },
      patReadCtx,
    ) as CookPreviewResponseDTO;

    assertEquals(preview.recipeId, recipe.id);
    assertEquals(preview.servingsMultiplier, 2);
    assertEquals(preview.deductions.length, 2);
    assertEquals(preview.deductions[0].itemId, olderBatchId);
    assertEquals(preview.deductions[0].deductQuantity, 150);
    assertEquals(preview.deductions[1].itemId, newerBatchId);
    assertEquals(preview.deductions[1].deductQuantity, 250);
    assertEquals(preview.missingIngredients.length, 1);
    assertEquals(preview.missingIngredients[0].ingredientId, saffronId);
    assertEquals(preview.missingIngredients[0].requiredQuantity, 2);
    assertEquals(preview.missingIngredients[0].reason, 'missing');
  } finally {
    closeDB();
  }
});

Deno.test('Recipes Tools - cook_recipe supports explicit deductions and autoDeductFromPreview with mealPlanId, leftover, and lowStockIngredients', async () => {
  const db = initMigratedDB();
  try {
    const { fridgeId, gramId } = seedFixture(db);
    const registry = createFreshRegistry();

    const tofuId = insertIngredient(db, 'Firm Tofu', gramId, 300);
    const soupIngId = insertIngredient(db, 'Tofu Soup', gramId);

    const tofuBatch1 = insertIngredientItem(db, {
      ingredientId: tofuId,
      label: 'Tofu Block 1',
      quantity: 200,
      unitId: gramId,
      locationId: fridgeId,
      expirationDate: daysFromTodayIso(1),
    });
    const tofuBatch2 = insertIngredientItem(db, {
      ingredientId: tofuId,
      label: 'Tofu Block 2',
      quantity: 400,
      unitId: gramId,
      locationId: fridgeId,
      expirationDate: daysFromTodayIso(5),
    });

    const recipe = await registry.execute(
      'create_recipe',
      {
        name: 'Tofu Soup',
        servings: 2,
        ingredients: [{ ingredientId: tofuId, quantity: 350, unitId: gramId }],
      },
      ownerCtx,
    ) as RecipeDTO;

    // 1. Explicit deductions (deduct 100g from batch 2, leaving 200g + 300g = 500g)
    const explicitResult = await registry.execute(
      'cook_recipe',
      {
        recipeId: recipe.id,
        servingsMultiplier: 1,
        deductions: [{ itemId: tofuBatch2, quantity: 100 }],
      },
      ownerCtx,
    ) as CookRecipeResponseDTO;

    assertExists(explicitResult.logId);
    assertEquals(explicitResult.deductions.length, 1);
    assertEquals(explicitResult.deductions[0].itemId, tofuBatch2);
    assertEquals(explicitResult.deductions[0].remainingQuantity, 300);
    assertEquals(explicitResult.deductions[0].deleted, false);
    assertEquals(explicitResult.lowStockIngredients.length, 0);

    // 2. Link a meal plan and cook with autoDeductFromPreview=true + leftover using names
    const mealPlanId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO meal_plans (id, day, meal_type, recipe_id, recipe_name, kitchen_id, created_by, updated_by)
       VALUES (?, '2026-12-20', 'Dinner', ?, 'Tofu Soup', 'kitchen-a', 'user-a', 'user-a')`,
    ).run(mealPlanId, recipe.id);

    const autoResult = await registry.execute(
      'cook_recipe',
      {
        recipeId: recipe.id,
        servingsMultiplier: 1,
        autoDeductFromPreview: true,
        mealPlanId,
        leftover: {
          enabled: true,
          label: 'Tofu Soup Leftover',
          quantity: 250,
          unitName: 'g',
          locationName: 'Fridge',
          ingredientName: 'Tofu Soup',
          expirationDate: daysFromTodayIso(3).slice(0, 10),
        },
      },
      ownerCtx,
    ) as CookRecipeResponseDTO;

    assertExists(autoResult.logId);
    assertEquals(autoResult.mealPlanId, mealPlanId);
    assertEquals(autoResult.deductions.length, 2);
    // Batch 1 (200g) fully depleted & deleted; Batch 2 (300g) deducted 150g -> 150g remaining
    assertEquals(autoResult.deductions[0].itemId, tofuBatch1);
    assertEquals(autoResult.deductions[0].deleted, true);
    assertEquals(autoResult.deductions[1].itemId, tofuBatch2);
    assertEquals(autoResult.deductions[1].remainingQuantity, 150);

    // Meal plan marked as cooked
    const mpRow = db.prepare(`SELECT cooked FROM meal_plans WHERE id = ?`).get(mealPlanId) as {
      cooked: number;
    };
    assertEquals(mpRow.cooked, 1);

    // Leftover item created with resolved IDs
    assertExists(autoResult.leftoverItem);
    assertEquals(autoResult.leftoverItem.label, 'Tofu Soup Leftover');
    assertEquals(autoResult.leftoverItem.quantity, 250);
    assertEquals(autoResult.leftoverItem.unitId, gramId);
    assertEquals(autoResult.leftoverItem.locationId, fridgeId);
    assertEquals(autoResult.leftoverItem.ingredientId, soupIngId);

    // Firm Tofu remaining is 150g < par level 300g -> reported in lowStockIngredients
    assertEquals(autoResult.lowStockIngredients.length, 1);
    assertEquals(autoResult.lowStockIngredients[0].ingredientId, tofuId);
    assertEquals(autoResult.lowStockIngredients[0].currentQuantity, 150);

    // RBAC: viewer and read PAT blocked with 403
    const viewerErr = await assertRejects(
      () => registry.execute('cook_recipe', { recipeId: recipe.id, deductions: [] }, viewerCtx),
      AppError,
    );
    assertEquals(viewerErr.statusCode, 403);

    const patErr = await assertRejects(
      () => registry.execute('cook_recipe', { recipeId: recipe.id, deductions: [] }, patReadCtx),
      AppError,
    );
    assertEquals(patErr.statusCode, 403);

    // Invalid payload rejected with 400
    const badErr = await assertRejects(
      () =>
        registry.execute(
          'cook_recipe',
          {
            recipeId: recipe.id,
            deductions: [{ itemId: 'not-a-uuid', quantity: -5 }],
          },
          ownerCtx,
        ),
      AppError,
    );
    assertEquals(badErr.statusCode, 400);
  } finally {
    closeDB();
  }
});

Deno.test('Recipes Tools - import_recipe_from_url rejects SSRF/invalid URLs and enforces RBAC', async () => {
  const db = initMigratedDB();
  try {
    seedFixture(db);
    const registry = createFreshRegistry();

    const tool = registry.get('import_recipe_from_url');
    assertExists(tool);
    assertEquals(tool.accessLevel, 'write');

    // RBAC: viewer and read-only PAT cannot trigger outbound URL fetches
    const viewerErr = await assertRejects(
      () =>
        registry.execute(
          'import_recipe_from_url',
          { url: 'https://example.com/recipe' },
          viewerCtx,
        ),
      AppError,
    );
    assertEquals(viewerErr.statusCode, 403);

    const patReadErr = await assertRejects(
      () =>
        registry.execute(
          'import_recipe_from_url',
          { url: 'https://example.com/recipe' },
          patReadCtx,
        ),
      AppError,
    );
    assertEquals(patReadErr.statusCode, 403);

    // Invalid / missing URL
    const emptyErr = await assertRejects(
      () => registry.execute('import_recipe_from_url', { url: '' }, ownerCtx),
      AppError,
    );
    assertEquals(emptyErr.statusCode, 400);

    // Blocked SSRF / private / non-HTTP URLs
    const blockedUrls = [
      'http://localhost:8000/secret',
      'http://127.0.0.1/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.1/router',
      'file:///etc/passwd',
      'http://internal/api',
    ];
    for (const url of blockedUrls) {
      const err = await assertRejects(
        () => registry.execute('import_recipe_from_url', { url }, ownerCtx),
        AppError,
      );
      assertEquals(err.statusCode, 400);
    }
  } finally {
    closeDB();
  }
});
