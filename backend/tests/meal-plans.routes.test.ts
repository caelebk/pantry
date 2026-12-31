import { assertEquals } from '@std/assert';
import app from '../src/app.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { MealPlanDTO } from '../src/models/data-models/meal-plan.model.ts';
import { mealPlanSyncService } from '../src/services/meal-plan-sync.service.ts';
import { mealPlanService } from '../src/services/meal-plan.service.ts';

const mockMealPlan: MealPlanDTO = {
  id: 'mp-123',
  day: 'Monday',
  plannedDate: '2026-11-30',
  mealType: 'Dinner',
  recipeId: 'rec-1',
  recipeName: 'Tuscan Chicken',
  prepTimeMinutes: 20,
  calories: 450,
  servings: 2,
  cooked: false,
  cookedAt: null,
  missingIngredients: [],
  tags: ['Italian'],
  createdAt: new Date().toISOString(),
};

Deno.test('Meal Plans API - GET /api/v1/meal-plans - success', async () => {
  const originalGetAll = mealPlanService.getAllMealPlans;
  mealPlanService.getAllMealPlans = (_kitchenId) => Promise.resolve([mockMealPlan]);

  const res = await app.request('/api/v1/meal-plans');
  assertEquals(res.status, 200);

  const json = await res.json();
  assertEquals(json.status, 'success');
  assertEquals(json.data.length, 1);
  assertEquals(json.data[0].id, mockMealPlan.id);

  mealPlanService.getAllMealPlans = originalGetAll;
});

Deno.test('Meal Plans API - GET /api/v1/meal-plans/:id - success', async () => {
  const originalGetById = mealPlanService.getMealPlanById;
  mealPlanService.getMealPlanById = (id, _kitchenId) =>
    id === mockMealPlan.id ? Promise.resolve(mockMealPlan) : Promise.resolve(null);

  const res = await app.request(`/api/v1/meal-plans/${mockMealPlan.id}`);
  assertEquals(res.status, 200);

  const json = await res.json();
  assertEquals(json.status, 'success');
  assertEquals(json.data.id, mockMealPlan.id);

  mealPlanService.getMealPlanById = originalGetById;
});

Deno.test('Meal Plans API - GET /api/v1/meal-plans/:id - not found', async () => {
  const originalGetById = mealPlanService.getMealPlanById;
  mealPlanService.getMealPlanById = (_id, _kitchenId) => Promise.resolve(null);

  const res = await app.request('/api/v1/meal-plans/non-existent');
  assertEquals(res.status, 404);

  const json = await res.json();
  assertEquals(json.status, 'error');

  mealPlanService.getMealPlanById = originalGetById;
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans - success', async () => {
  const originalCreate = mealPlanService.createMealPlan;
  mealPlanService.createMealPlan = (dto, _kitchenId) =>
    Promise.resolve({ ...mockMealPlan, recipeName: dto.recipeName ?? '' });

  const res = await app.request('/api/v1/meal-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ day: 'Tuesday', mealType: 'Lunch', recipeName: 'Salad' }),
  });
  assertEquals(res.status, 201);

  const json = await res.json();
  assertEquals(json.status, 'success');
  assertEquals(json.data.recipeName, 'Salad');

  mealPlanService.createMealPlan = originalCreate;
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans rejects recipeId + diningOrder with 400', async () => {
  const res = await app.request('/api/v1/meal-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plannedDate: '2026-12-18',
      mealType: 'Dinner',
      recipeId: 'rec-1',
      diningOrder: { restaurantName: 'Pai', orderType: 'delivery' },
    }),
  });
  assertEquals(res.status, 400);
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans accepts nested diningOrder', async () => {
  const originalCreate = mealPlanService.createMealPlan;
  let capturedInput: unknown;
  mealPlanService.createMealPlan = (dto, _kitchenId) => {
    capturedInput = dto.diningOrder;
    return Promise.resolve({
      ...mockMealPlan,
      recipeId: undefined,
      recipeName: dto.diningOrder?.restaurantName ?? '',
      diningOrder: {
        id: 'do-1',
        restaurantId: 'r-1',
        restaurantName: 'Pai',
        orderType: 'takeout',
        orderedOn: '2026-12-18',
        items: [],
        charges: [],
        subtotalCents: 0,
        chargesCents: 0,
        totalCents: 2340,
        isTotalManual: true,
        currency: 'USD',
        receiptPhotoId: null,
        source: 'manual',
        notes: null,
      },
    });
  };
  try {
    const res = await app.request('/api/v1/meal-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plannedDate: '2026-12-18',
        mealType: 'Dinner',
        diningOrder: { restaurantName: 'Pai', orderType: 'takeout', totalCents: 2340 },
      }),
    });
    assertEquals(res.status, 201);
    const json = await res.json();
    assertEquals(json.data.diningOrder.totalCents, 2340);
    assertEquals(capturedInput, {
      restaurantName: 'Pai',
      orderType: 'takeout',
      totalCents: 2340,
    });
  } finally {
    mealPlanService.createMealPlan = originalCreate;
  }
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans - missing required fields', async () => {
  const res = await app.request('/api/v1/meal-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ day: 'Tuesday' }),
  });
  assertEquals(res.status, 400);
});

Deno.test('Meal Plans API - PUT /api/v1/meal-plans/:id - success', async () => {
  const originalUpdate = mealPlanService.updateMealPlan;
  mealPlanService.updateMealPlan = (id, _kitchenId, body) =>
    Promise.resolve({ ...mockMealPlan, id, cooked: body.cooked ?? false });

  const res = await app.request(`/api/v1/meal-plans/${mockMealPlan.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cooked: true }),
  });
  assertEquals(res.status, 200);

  const json = await res.json();
  assertEquals(json.status, 'success');
  assertEquals(json.data.cooked, true);

  mealPlanService.updateMealPlan = originalUpdate;
});

Deno.test('Meal Plans API - DELETE /api/v1/meal-plans/:id - success', async () => {
  const originalDelete = mealPlanService.deleteMealPlan;
  mealPlanService.deleteMealPlan = (_id, _kitchenId) => Promise.resolve(true);

  const res = await app.request(`/api/v1/meal-plans/${mockMealPlan.id}`, {
    method: 'DELETE',
  });
  assertEquals(res.status, 200);

  mealPlanService.deleteMealPlan = originalDelete;
});

Deno.test('Meal Plans API - GET /api/v1/meal-plans forwards date and cooked query filters', async () => {
  const originalGetAll = mealPlanService.getAllMealPlans;
  let capturedFilters: unknown;
  mealPlanService.getAllMealPlans = (_kitchenId, filters) => {
    capturedFilters = filters;
    return Promise.resolve([mockMealPlan]);
  };

  const res = await app.request(
    '/api/v1/meal-plans?startDate=2026-11-30&endDate=2026-12-06&cooked=true',
  );
  assertEquals(res.status, 200);
  assertEquals(capturedFilters, {
    startDate: '2026-11-30',
    endDate: '2026-12-06',
    cooked: true,
  });

  mealPlanService.getAllMealPlans = originalGetAll;
});

Deno.test('Meal Plans API - GET /api/v1/meal-plans rejects invalid date filters with 400', async () => {
  const res = await app.request('/api/v1/meal-plans?startDate=2026-02-30');
  assertEquals(res.status, 400);
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans accepts plannedDate without day and rejects invalid plannedDate', async () => {
  const originalCreate = mealPlanService.createMealPlan;
  mealPlanService.createMealPlan = (dto, _kitchenId) =>
    Promise.resolve({
      ...mockMealPlan,
      plannedDate: dto.plannedDate ?? '2026-12-03',
      day: 'Thursday',
      recipeName: dto.recipeName ?? '',
    });

  const okRes = await app.request('/api/v1/meal-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plannedDate: '2026-12-03', mealType: 'Dinner', recipeName: 'Chili' }),
  });
  assertEquals(okRes.status, 201);

  const badRes = await app.request('/api/v1/meal-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plannedDate: 'not-a-date', mealType: 'Dinner', recipeName: 'Chili' }),
  });
  assertEquals(badRes.status, 400);

  mealPlanService.createMealPlan = originalCreate;
});

Deno.test('Meal Plans API - PUT /api/v1/meal-plans/:id rejects invalid plannedDate with 400', async () => {
  const res = await app.request(`/api/v1/meal-plans/${mockMealPlan.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plannedDate: '2026-13-01' }),
  });
  assertEquals(res.status, 400);
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans/shopping-diff - success and validation', async () => {
  const originalCompute = mealPlanSyncService.computeShoppingDiff;
  let capturedArgs: unknown;
  mealPlanSyncService.computeShoppingDiff = (kitchenId, startDate, endDate, includeCooked) => {
    capturedArgs = { kitchenId, startDate, endDate, includeCooked };
    return Promise.resolve({
      startDate,
      endDate,
      mealPlanCount: 2,
      items: [
        {
          ingredientId: 'ing-1',
          ingredientName: 'Flour',
          ingredientGroupId: 1,
          ingredientGroupName: 'Baking',
          unitId: 1,
          unitName: 'gram',
          unitShortName: 'g',
          requiredQuantity: 500,
          onHandQuantity: 100,
          alreadyOnListQuantity: 0,
          missingQuantity: 400,
          suggestedStoreId: null,
        },
      ],
    });
  };

  try {
    const res = await app.request('/api/v1/meal-plans/shopping-diff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startDate: '2026-12-07',
        endDate: '2026-12-13',
        includeCooked: true,
      }),
    });
    assertEquals(res.status, 200);
    const json = await res.json();
    assertEquals(json.status, 'success');
    assertEquals(json.data.mealPlanCount, 2);
    assertEquals(json.data.items.length, 1);
    assertEquals(capturedArgs, {
      kitchenId: 'test-kitchen-id',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      includeCooked: true,
    });

    const badRes = await app.request('/api/v1/meal-plans/shopping-diff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate: '2026-12-14', endDate: '2026-12-07' }),
    });
    assertEquals(badRes.status, 400);
  } finally {
    mealPlanSyncService.computeShoppingDiff = originalCompute;
  }
});

Deno.test('Meal Plans API - POST /api/v1/meal-plans/sync-shopping-list - success, validation, and AppError', async () => {
  const originalSync = mealPlanSyncService.syncShoppingDiffToList;
  mealPlanSyncService.syncShoppingDiffToList = (_kitchenId, _userId, items) =>
    Promise.resolve({
      addedCount: items.length,
      mergedCount: 0,
      items: [
        {
          id: 'sl-1',
          ingredientId: 'ing-1',
          name: items[0].name,
          category: 'Baking',
          quantity: items[0].quantity,
          unit: 'g',
          checked: false,
          estimatedPrice: 0,
          storeName: '',
          source: 'recipe_plan',
        },
      ],
    });

  try {
    const res = await app.request('/api/v1/meal-plans/sync-shopping-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ name: 'Flour', quantity: 400, ingredientId: 'ing-1', unitId: 1 }],
      }),
    });
    assertEquals(res.status, 200);
    const json = await res.json();
    assertEquals(json.status, 'success');
    assertEquals(json.data.addedCount, 1);

    const invalidRes = await app.request('/api/v1/meal-plans/sync-shopping-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [] }),
    });
    assertEquals(invalidRes.status, 400);

    mealPlanSyncService.syncShoppingDiffToList = () =>
      Promise.reject(new AppError(404, 'Store not found.'));
    const appErrorRes = await app.request('/api/v1/meal-plans/sync-shopping-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ name: 'Flour', quantity: 400, storeId: 'missing-store' }],
      }),
    });
    assertEquals(appErrorRes.status, 404);
    const errJson = await appErrorRes.json();
    assertEquals(errJson.message, 'Store not found.');
  } finally {
    mealPlanSyncService.syncShoppingDiffToList = originalSync;
  }
});
