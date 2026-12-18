/**
 * Recipes API routes
 */

import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { RecipeMessages } from '../messages/recipe.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type {
  CookPreviewRequestDTO,
  CookRecipeRequestDTO,
} from '../models/data-models/cooking.model.ts';
import type { CreateRecipeDTO, UpdateRecipeDTO } from '../models/data-models/recipe.model.ts';
import { cookingService } from '../services/cooking.service.ts';
import { isValidRecipeSortMode } from '../services/recipe-ranking.service.ts';
import { recipeService } from '../services/recipe.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { isValidUUID } from '../utils/validators.ts';

import { isValidCookPreviewDTO, isValidCookRecipeDTO } from '../validators/cooking.validator.ts';
import { isValidCreateRecipeDTO, isValidUpdateRecipeDTO } from '../validators/recipe.validator.ts';

import { authMiddleware } from '../middleware/auth.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';

const recipes = new Hono();
recipes.use('*', authMiddleware);
recipes.use('*', requireEditorForMutations);

// GET /api/recipes - Get all recipes
recipes.get('/', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const data = await recipeService.getAllRecipes(activeKitchenId);
    return c.json(successResponse(data), HttpStatusCode.OK);
  } catch (error: unknown) {
    console.error('Error fetching recipes:', error);
    return c.json(
      errorResponse(RecipeMessages.FETCH_ALL_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// GET /api/recipes/available - Get available recipes based on pantry items
recipes.get('/available', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const rawSort = c.req.query('sort');
    const data = await recipeService.getAvailableRecipes(
      activeKitchenId,
      isValidRecipeSortMode(rawSort) ? rawSort : undefined,
    );
    return c.json(successResponse(data), HttpStatusCode.OK);
  } catch (error: unknown) {
    console.error('Error fetching available recipes:', error);
    return c.json(
      errorResponse(RecipeMessages.FETCH_AVAILABLE_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// GET /api/recipes/:id - Get recipe by ID
recipes.get('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(RecipeMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const recipe = await recipeService.getRecipeById(id, activeKitchenId);
    if (recipe) {
      return c.json(successResponse(recipe), HttpStatusCode.OK);
    } else {
      return c.json(errorResponse(RecipeMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }
  } catch (error: unknown) {
    console.error('Error fetching recipe by ID:', error);
    return c.json(
      errorResponse(RecipeMessages.FETCH_ALL_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/recipes - Create new recipe
recipes.post('/', async (c: Context) => {
  try {
    const body: CreateRecipeDTO = await c.req.json();

    if (!isValidCreateRecipeDTO(body)) {
      return c.json(
        errorResponse('Invalid recipe data or payload schema'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const recipe = await recipeService.createRecipe(body, activeKitchenId, userId);
    return c.json(successResponse(recipe), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error creating recipe:', error);
    return c.json(
      errorResponse(RecipeMessages.DB_CREATE_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// PUT /api/recipes/:id - Update recipe
recipes.put('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(RecipeMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }

    const body: UpdateRecipeDTO = await c.req.json();
    if (!isValidUpdateRecipeDTO(body)) {
      return c.json(
        errorResponse('Invalid recipe update payload schema'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const recipe = await recipeService.updateRecipe(id, activeKitchenId, body, userId);
    if (recipe) {
      return c.json(successResponse(recipe), HttpStatusCode.OK);
    } else {
      return c.json(errorResponse(RecipeMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error updating recipe:', error);
    return c.json(
      errorResponse(RecipeMessages.DB_UPDATE_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// DELETE /api/recipes/:id - Delete recipe
recipes.delete('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(RecipeMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const checkRecipe = await recipeService.getRecipeById(id, activeKitchenId);
    if (!checkRecipe) {
      return c.json(errorResponse(RecipeMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }

    await recipeService.deleteRecipe(id, activeKitchenId);
    return c.json(
      successResponse({ message: RecipeMessages.DELETE_SUCCESS(id) }),
      HttpStatusCode.OK,
    );
  } catch (error: unknown) {
    console.error('Error deleting recipe:', error);
    return c.json(
      errorResponse(RecipeMessages.DELETE_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/v1/recipes/:id/cook-preview - Preview FIFO stock deductions before cooking
recipes.post('/:id/cook-preview', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(RecipeMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }

    let body: CookPreviewRequestDTO = {};
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
      }
    }

    if (!isValidCookPreviewDTO(body)) {
      return c.json(
        errorResponse('Invalid cook preview payload'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const preview = await cookingService.previewCook(
      id,
      activeKitchenId,
      body.servingsMultiplier ?? 1,
    );
    return c.json(successResponse(preview), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error previewing recipe cook:', error);
    return c.json(
      errorResponse('Failed to preview recipe cook'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/v1/recipes/:id/cook - Deduct stock, mark meal plan cooked, log leftovers & cooking history
recipes.post('/:id/cook', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(RecipeMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }

    let body: CookRecipeRequestDTO;
    try {
      body = await c.req.json();
    } catch {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }

    if (!isValidCookRecipeDTO(body)) {
      return c.json(
        errorResponse('Invalid cook recipe payload'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const result = await cookingService.cookRecipe(id, activeKitchenId, userId, body);
    return c.json(successResponse(result), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error cooking recipe:', error);
    return c.json(
      errorResponse('Failed to log cooked recipe'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

export default recipes;
