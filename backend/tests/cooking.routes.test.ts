import { assertEquals, assertExists } from '@std/assert';
import { Database } from '@db/sqlite';
import app from '../src/app.ts';
import { closeDB, setDB } from '../src/db/client.ts';
import { ingredientService } from '../src/services/ingredients.service.ts';
import { itemService } from '../src/services/item.service.ts';
import { mealPlanService } from '../src/services/meal-plan.service.ts';
import { recipeService } from '../src/services/recipe.service.ts';

function createMigratedTestDB(): { db: Database; cleanup: () => void } {
  const dir = Deno.makeTempDirSync({ prefix: 'pantry_cooking_test_' });
  const db = new Database(`${dir}/test.db`);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  setDB(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const files = [...Deno.readDirSync('migrations')]
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  for (const file of files) {
    db.exec(Deno.readTextFileSync(`migrations/${file}`));
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }

  return {
    db,
    cleanup: () => {
      closeDB();
      try {
        Deno.removeSync(dir, { recursive: true });
      } catch {
        // ignore temp cleanup errors
      }
    },
  };
}

interface RouteFixtures {
  tokenA: string;
  tokenB: string;
  viewerTokenA: string;
  kitchenA: string;
  kitchenB: string;
  userA: string;
  pantryLocId: number;
  fridgeLocId: number;
  gramUnitId: number;
  kgUnitId: number;
  pieceUnitId: number;
}

async function setupFixtures(db: Database): Promise<RouteFixtures> {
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
  const gramUnitId = ensureUnit('gram', 'g', 'weight', 1);
  const kgUnitId = ensureUnit('kilogram', 'kg', 'weight', 1000);
  const pieceUnitId = ensureUnit('piece', 'pc', 'count', 1);

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const password = 'Password123!';

  const signupAndCreateKitchen = async (label: string) => {
    const email = `cook_${label}_${suffix}@pantry.app`;
    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: `Chef ${label}` }),
    });
    assertEquals(signupRes.status, 201);
    const signupJson = await signupRes.json();
    const token = signupJson.data.accessToken as string;
    const userId = signupJson.data.user.id as string;

    const kRes = await app.request('/api/v1/kitchens', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Cook Kitchen ${label}` }),
    });
    assertEquals(kRes.status, 201);
    const kitchenId = (await kRes.json()).data.id as string;
    return { token, userId, kitchenId };
  };

  const a = await signupAndCreateKitchen('a');
  const b = await signupAndCreateKitchen('b');

  const viewerEmail = `cook_viewer_${suffix}@pantry.app`;
  const vSignup = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, password, fullName: 'Cook Viewer' }),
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
    pantryLocId,
    fridgeLocId,
    gramUnitId,
    kgUnitId,
    pieceUnitId,
  };
}

Deno.test('Migration 0024 - creates cooking_logs table and index', () => {
  const { db, cleanup } = createMigratedTestDB();
  try {
    const table = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cooking_logs'",
    ).get() as { name: string } | undefined;
    assertExists(table);

    const idx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_cooking_logs_kitchen_cooked_at'",
    ).get() as { name: string } | undefined;
    assertExists(idx);
  } finally {
    cleanup();
  }
});

Deno.test('Cooking Routes - preview, cook, RBAC, validation, and tenancy isolation', async () => {
  const { db, cleanup } = createMigratedTestDB();
  try {
    const fx = await setupFixtures(db);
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

    const pastaIng = await ingredientService.createIngredient(
      {
        name: 'Spaghetti',
        defaultUnitId: fx.gramUnitId,
        parLevelQuantity: 250,
        parLevelUnitId: fx.gramUnitId,
      },
      fx.kitchenA,
      fx.userA,
    );

    const soonExpiry = new Date(Date.now() + 2 * 86400_000).toISOString();
    const laterExpiry = new Date(Date.now() + 14 * 86400_000).toISOString();

    const batch1 = await itemService.createItem(
      {
        ingredientId: pastaIng.id,
        label: 'Spaghetti Box 1',
        quantity: 200,
        unitId: fx.gramUnitId,
        locationId: fx.pantryLocId,
        purchaseDate: new Date().toISOString(),
        expirationDate: soonExpiry,
      },
      fx.kitchenA,
      fx.userA,
    );

    const batch2 = await itemService.createItem(
      {
        ingredientId: pastaIng.id,
        label: 'Spaghetti Box 2',
        quantity: 300,
        unitId: fx.gramUnitId,
        locationId: fx.pantryLocId,
        purchaseDate: new Date().toISOString(),
        expirationDate: laterExpiry,
      },
      fx.kitchenA,
      fx.userA,
    );

    const recipe = await recipeService.createRecipe(
      {
        name: 'Aglio e Olio',
        servings: 2,
        ingredients: [{ ingredientId: pastaIng.id, quantity: 300, unitId: fx.gramUnitId }],
      },
      fx.kitchenA,
      fx.userA,
    );

    const mealPlan = await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-12',
        mealType: 'Dinner',
        recipeId: recipe.id,
        recipeName: recipe.name,
      },
      fx.kitchenA,
      fx.userA,
    );

    const mealPlanB = await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-12',
        mealType: 'Dinner',
        recipeName: 'Other Kitchen Meal',
      },
      fx.kitchenB,
      fx.userA,
    );

    // 1. Viewer cannot preview or cook (403)
    const viewerPreview = await app.request(`/api/v1/recipes/${recipe.id}/cook-preview`, {
      method: 'POST',
      headers: viewerHeadersA,
      body: JSON.stringify({}),
    });
    assertEquals(viewerPreview.status, 403);

    const viewerCook = await app.request(`/api/v1/recipes/${recipe.id}/cook`, {
      method: 'POST',
      headers: viewerHeadersA,
      body: JSON.stringify({ deductions: [] }),
    });
    assertEquals(viewerCook.status, 403);

    // 2. Invalid UUID and invalid payloads return 400
    const badIdRes = await app.request('/api/v1/recipes/not-a-uuid/cook-preview', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({}),
    });
    assertEquals(badIdRes.status, 400);

    const badMultiplierRes = await app.request(`/api/v1/recipes/${recipe.id}/cook-preview`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ servingsMultiplier: 0 }),
    });
    assertEquals(badMultiplierRes.status, 400);

    const badCookRes = await app.request(`/api/v1/recipes/${recipe.id}/cook`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        deductions: [{ itemId: 'bad-id', quantity: 10 }],
      }),
    });
    assertEquals(badCookRes.status, 400);

    const badLeftoverRes = await app.request(`/api/v1/recipes/${recipe.id}/cook`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        deductions: [],
        leftover: { enabled: true },
      }),
    });
    assertEquals(badLeftoverRes.status, 400);

    // 3. Kitchen B gets 404 on Kitchen A's recipe; Kitchen A gets 404 on Kitchen B's mealPlanId
    const otherPreview = await app.request(`/api/v1/recipes/${recipe.id}/cook-preview`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({}),
    });
    assertEquals(otherPreview.status, 404);

    const crossPlanCook = await app.request(`/api/v1/recipes/${recipe.id}/cook`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        deductions: [{ itemId: batch1.id, quantity: 10 }],
        mealPlanId: mealPlanB.id,
      }),
    });
    assertEquals(crossPlanCook.status, 404);

    // 4. Kitchen A gets FIFO preview (also supports empty request body defaulting multiplier to 1)
    const emptyBodyPreview = await app.request(`/api/v1/recipes/${recipe.id}/cook-preview`, {
      method: 'POST',
      headers: headersA,
    });
    assertEquals(emptyBodyPreview.status, 200);
    const previewJson = await emptyBodyPreview.json();
    assertEquals(previewJson.status, 'success');
    assertEquals(previewJson.data.deductions.length, 2);
    assertEquals(previewJson.data.deductions[0].itemId, batch1.id);
    assertEquals(previewJson.data.deductions[0].deductQuantity, 200);
    assertEquals(previewJson.data.deductions[1].itemId, batch2.id);
    assertEquals(previewJson.data.deductions[1].deductQuantity, 100);

    // 5. Cook recipe: depletes batch 1, leaves 200 g in batch 2 (< 250 g par level), marks meal plan cooked, logs leftover
    const cookRes = await app.request(`/api/v1/recipes/${recipe.id}/cook`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        servingsMultiplier: 1,
        mealPlanId: mealPlan.id,
        deductions: [
          { itemId: batch1.id, quantity: 200 },
          { itemId: batch2.id, quantity: 100 },
        ],
        leftover: {
          enabled: true,
          label: 'Leftover Pasta',
          quantity: 1,
          unitId: fx.pieceUnitId,
          locationId: fx.fridgeLocId,
        },
      }),
    });
    assertEquals(cookRes.status, 200);
    const cookData = (await cookRes.json()).data;
    assertExists(cookData.logId);
    assertEquals(cookData.mealPlanId, mealPlan.id);
    assertEquals(cookData.leftoverItem.label, 'Leftover Pasta');
    assertEquals(cookData.lowStockIngredients.length, 1);
    assertEquals(cookData.lowStockIngredients[0].ingredientId, pastaIng.id);
    assertEquals(cookData.lowStockIngredients[0].currentQuantity, 200);

    // Verify batch 1 was deleted, batch 2 has 200 g, and meal plan is cooked
    const gone = await itemService.getItemById(batch1.id, fx.kitchenA);
    assertEquals(gone, null);
    const remaining = await itemService.getItemById(batch2.id, fx.kitchenA);
    assertEquals(remaining?.quantity, 200);
    const updatedPlan = await mealPlanService.getMealPlanById(mealPlan.id, fx.kitchenA);
    assertEquals(updatedPlan?.cooked, true);
  } finally {
    cleanup();
  }
});
