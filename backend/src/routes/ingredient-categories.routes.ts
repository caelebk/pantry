import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { IngredientCategoryMessages } from '../messages/ingredient-category.messages.ts';
import { authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';
import { ingredientCategoryService } from '../services/ingredient-category.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { isPositiveNumber } from '../utils/validators.ts';
import {
  validateCreateIngredientCategoryDTO,
  validateUpdateIngredientCategoryDTO,
} from '../validators/ingredient-category.validator.ts';

const ingredientCategories = new Hono();
ingredientCategories.use('*', authMiddleware);
ingredientCategories.use('*', requireEditorForMutations);

function parsePositiveIntId(rawId: string | undefined): number | null {
  if (!rawId) return null;
  const numericId = Number(rawId);
  if (!Number.isInteger(numericId) || !isPositiveNumber(numericId)) {
    return null;
  }
  return numericId;
}

/**
 * GET /api/v1/ingredient-categories
 */
ingredientCategories.get('/', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const categories = await ingredientCategoryService.getAllIngredientCategories(activeKitchenId);
    return c.json(successResponse(categories), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientCategoryMessages.DB_RETRIEVE_INGREDIENT_CATEGORIES_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/v1/ingredient-categories/:id
 */
ingredientCategories.get('/:id', async (c: Context) => {
  try {
    const numericId = parsePositiveIntId(c.req.param('id'));
    if (numericId === null) {
      return c.json(
        errorResponse(IngredientCategoryMessages.INVALID_ID),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const category = await ingredientCategoryService.getIngredientCategoryById(
      numericId,
      activeKitchenId,
    );
    if (!category) {
      return c.json(
        errorResponse(IngredientCategoryMessages.NOT_FOUND),
        HttpStatusCode.NOT_FOUND,
      );
    }
    return c.json(successResponse(category), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientCategoryMessages.DB_RETRIEVE_INGREDIENT_CATEGORY_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * POST /api/v1/ingredient-categories
 */
ingredientCategories.post('/', async (c: Context) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json(
      errorResponse(IngredientCategoryMessages.INVALID_BODY),
      HttpStatusCode.BAD_REQUEST,
    );
  }

  const validation = validateCreateIngredientCategoryDTO(rawBody);
  if (!validation.valid) {
    return c.json(errorResponse(validation.error), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user')?.userId;
    const created = await ingredientCategoryService.createIngredientCategory(
      validation.data,
      activeKitchenId,
      userId,
    );
    return c.json(successResponse(created), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientCategoryMessages.DB_CREATE_INGREDIENT_CATEGORY_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * PUT /api/v1/ingredient-categories/:id
 */
ingredientCategories.put('/:id', async (c: Context) => {
  const numericId = parsePositiveIntId(c.req.param('id'));
  if (numericId === null) {
    return c.json(
      errorResponse(IngredientCategoryMessages.INVALID_ID),
      HttpStatusCode.BAD_REQUEST,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json(
      errorResponse(IngredientCategoryMessages.INVALID_BODY),
      HttpStatusCode.BAD_REQUEST,
    );
  }

  const validation = validateUpdateIngredientCategoryDTO(rawBody);
  if (!validation.valid) {
    return c.json(errorResponse(validation.error), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user')?.userId;
    const updated = await ingredientCategoryService.updateIngredientCategory(
      numericId,
      validation.data,
      activeKitchenId,
      userId,
    );
    return c.json(successResponse(updated), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientCategoryMessages.DB_UPDATE_INGREDIENT_CATEGORY_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * DELETE /api/v1/ingredient-categories/:id
 */
ingredientCategories.delete('/:id', async (c: Context) => {
  const numericId = parsePositiveIntId(c.req.param('id'));
  if (numericId === null) {
    return c.json(
      errorResponse(IngredientCategoryMessages.INVALID_ID),
      HttpStatusCode.BAD_REQUEST,
    );
  }

  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    await ingredientCategoryService.deleteIngredientCategory(numericId, activeKitchenId);
    return c.json(successResponse({ deleted: true }), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientCategoryMessages.DB_DELETE_INGREDIENT_CATEGORY_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

export default ingredientCategories;
