import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { AppError } from '../middleware/errorHandler.ts';
import { CreateMealPlanDTO, UpdateMealPlanDTO } from '../models/data-models/meal-plan.model.ts';
import {
  MealPlanShoppingDiffRequestDTO,
  MealPlanSyncShoppingListRequestDTO,
} from '../models/data-models/meal-plan-sync.model.ts';
import { mealPlanSyncService } from '../services/meal-plan-sync.service.ts';
import { mealPlanService } from '../services/meal-plan.service.ts';
import { shoppingListEvents } from '../services/shopping-list-events.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import {
  isValidCreateMealPlanDTO,
  isValidShoppingDiffRequestDTO,
  isValidSyncShoppingListRequestDTO,
  isValidUpdateMealPlanDTO,
  parseMealPlanQueryFilters,
} from '../validators/meal-plan.validator.ts';

import { authMiddleware } from '../middleware/auth.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';

const mealPlans = new Hono();
mealPlans.use('*', authMiddleware);
mealPlans.use('*', requireEditorForMutations);

// GET /api/v1/meal-plans - Get planned meals (optionally filtered by date range / cooked)
mealPlans.get('/', async (c: Context) => {
  try {
    const filters = parseMealPlanQueryFilters({
      startDate: c.req.query('startDate'),
      endDate: c.req.query('endDate'),
      cooked: c.req.query('cooked'),
    });
    if (!filters) {
      return c.json(
        errorResponse('Invalid meal plan query filters'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const hasFilters = filters.startDate !== undefined ||
      filters.endDate !== undefined ||
      filters.cooked !== undefined;
    const data = hasFilters
      ? await mealPlanService.getAllMealPlans(activeKitchenId, filters)
      : await mealPlanService.getAllMealPlans(activeKitchenId);
    return c.json(successResponse(data), HttpStatusCode.OK);
  } catch (error: unknown) {
    console.error('Error fetching meal plans:', error);
    return c.json(
      errorResponse('Failed to fetch meal plans'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/v1/meal-plans/shopping-diff - Compute net missing ingredients for planned meals
mealPlans.post('/shopping-diff', async (c: Context) => {
  try {
    let body: MealPlanShoppingDiffRequestDTO;
    try {
      body = await c.req.json();
    } catch {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }

    if (!isValidShoppingDiffRequestDTO(body)) {
      return c.json(
        errorResponse(
          'Valid startDate and endDate (YYYY-MM-DD, startDate <= endDate) are required',
        ),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    if (!activeKitchenId) {
      return c.json(errorResponse('Active kitchen is required'), HttpStatusCode.BAD_REQUEST);
    }

    const diff = await mealPlanSyncService.computeShoppingDiff(
      activeKitchenId,
      body.startDate,
      body.endDate,
      body.includeCooked ?? false,
    );
    return c.json(successResponse(diff), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error computing meal plan shopping diff:', error);
    return c.json(
      errorResponse('Failed to compute meal plan shopping diff'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/v1/meal-plans/sync-shopping-list - Commit approved missing ingredients to shopping list
mealPlans.post('/sync-shopping-list', async (c: Context) => {
  try {
    let body: MealPlanSyncShoppingListRequestDTO;
    try {
      body = await c.req.json();
    } catch {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }

    if (!isValidSyncShoppingListRequestDTO(body)) {
      return c.json(
        errorResponse('Valid non-empty items array with name and positive quantity is required'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    if (!activeKitchenId) {
      return c.json(errorResponse('Active kitchen is required'), HttpStatusCode.BAD_REQUEST);
    }
    const userId = c.get('user').userId;

    const synced = await mealPlanSyncService.syncShoppingDiffToList(
      activeKitchenId,
      userId,
      body.items,
    );
    shoppingListEvents.publish(activeKitchenId, {
      type: 'bulk_created',
      updatedAt: new Date().toISOString(),
    });
    return c.json(successResponse(synced), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error syncing meal plan items to shopping list:', error);
    return c.json(
      errorResponse('Failed to sync meal plan items to shopping list'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// GET /api/v1/meal-plans/:id - Get meal plan by ID
mealPlans.get('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    const activeKitchenId = c.get('activeKitchenId') || '';
    const plan = await mealPlanService.getMealPlanById(id, activeKitchenId);
    if (plan) {
      return c.json(successResponse(plan), HttpStatusCode.OK);
    }
    return c.json(errorResponse('Meal plan not found'), HttpStatusCode.NOT_FOUND);
  } catch (error: unknown) {
    console.error('Error fetching meal plan:', error);
    return c.json(errorResponse('Failed to fetch meal plan'), HttpStatusCode.INTERNAL_SERVER_ERROR);
  }
});

// POST /api/v1/meal-plans - Add a new planned meal
mealPlans.post('/', async (c: Context) => {
  try {
    const body: CreateMealPlanDTO = await c.req.json();
    if (!isValidCreateMealPlanDTO(body)) {
      return c.json(
        errorResponse(
          'Valid plannedDate (or day), mealType, and either recipeName or diningOrder are required',
        ),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const created = await mealPlanService.createMealPlan(body, activeKitchenId, userId);
    return c.json(successResponse(created), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error creating meal plan:', error);
    return c.json(
      errorResponse('Failed to create meal plan'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// PUT /api/v1/meal-plans/:id - Update planned meal
mealPlans.put('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    const body: UpdateMealPlanDTO = await c.req.json();
    if (!isValidUpdateMealPlanDTO(body)) {
      return c.json(
        errorResponse('Invalid meal plan update payload'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const updated = await mealPlanService.updateMealPlan(id, activeKitchenId, body, userId);
    if (updated) {
      return c.json(successResponse(updated), HttpStatusCode.OK);
    }
    return c.json(errorResponse('Meal plan not found'), HttpStatusCode.NOT_FOUND);
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error updating meal plan:', error);
    return c.json(
      errorResponse('Failed to update meal plan'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// DELETE /api/v1/meal-plans/:id - Delete planned meal
mealPlans.delete('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    const activeKitchenId = c.get('activeKitchenId') || '';
    await mealPlanService.deleteMealPlan(id, activeKitchenId);
    return c.json(
      successResponse({ message: 'Meal plan deleted successfully' }),
      HttpStatusCode.OK,
    );
  } catch (error: unknown) {
    console.error('Error deleting meal plan:', error);
    return c.json(
      errorResponse('Failed to delete meal plan'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

export default mealPlans;
