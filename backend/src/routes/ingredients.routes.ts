import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { IngredientMessages } from '../messages/ingredient.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CreateIngredientDTO,
  UpdateIngredientDTO,
} from '../models/data-models/ingredient.model.ts';
import { ingredientService } from '../services/ingredients.service.ts';
import { ingredientItemService } from '../services/ingredient-item.service.ts';
import { barcodeService } from '../services/barcode.service.ts';
import { shelfLifeService } from '../services/shelf-life.service.ts';
import { substitutionService } from '../services/substitution.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { isValidUUID } from '../utils/validators.ts';
import { isValidSaveBarcodeMappingDTO } from '../validators/barcode.validator.ts';
import {
  isValidCreateIngredientDTO,
  isValidReconcileUnitsDTO,
  isValidUpdateIngredientDTO,
} from '../validators/ingredient.validator.ts';

import { authMiddleware } from '../middleware/auth.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';

const ingredients = new Hono();
ingredients.use('*', authMiddleware);
ingredients.use('*', requireEditorForMutations);

/**
 * GET /api/v1/ingredients
 * @summary Get all ingredients
 */
ingredients.get('/', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const ingredients = await ingredientService.getAllIngredients(activeKitchenId);
    return c.json(successResponse(ingredients), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientMessages.DB_RETRIEVE_ITEMS_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/v1/ingredients/low-stock
 * @summary Get staple ingredients whose usable stock is below their par level
 */
ingredients.get('/low-stock', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const lowStock = await shelfLifeService.getLowStockIngredients(activeKitchenId);
    return c.json(successResponse(lowStock), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to retrieve low-stock ingredients.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/v1/ingredients/by-barcode/:code
 * @summary Lookup an ingredient barcode in kitchen memory or OpenFoodFacts
 */
ingredients.get('/by-barcode/:code', async (c: Context) => {
  try {
    const code = c.req.param('code')!;
    const activeKitchenId = c.get('activeKitchenId') || '';
    const result = await barcodeService.lookupByBarcode(code, activeKitchenId);
    return c.json(successResponse(result), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to look up barcode.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/v1/ingredients/:id
 * @summary Get ingredient by ID
 */
ingredients.get('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const ingredient = await ingredientService.getIngredientById(id, activeKitchenId);
    if (!ingredient) {
      return c.json(errorResponse(IngredientMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(ingredient), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientMessages.DB_RETRIEVE_ITEM_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/v1/ingredients/:id/suggested-expiry?locationId=<id>&baseDate=<YYYY-MM-DD>
 * @summary Get suggested expiration date for an ingredient at a storage location
 */
ingredients.get('/:id/suggested-expiry', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const locationIdRaw = c.req.query('locationId');
    const locationId = locationIdRaw ? Number(locationIdRaw) : NaN;
    if (!locationIdRaw || !Number.isInteger(locationId) || locationId <= 0) {
      return c.json(
        errorResponse('Valid positive integer locationId query parameter is required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const baseDate = c.req.query('baseDate');
    const activeKitchenId = c.get('activeKitchenId') || '';
    const suggestion = await shelfLifeService.getSuggestedExpiryDate(
      id,
      locationId,
      activeKitchenId,
      baseDate || undefined,
    );
    return c.json(successResponse(suggestion), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to calculate suggested expiration date.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * POST /api/v1/ingredients
 * @summary Create a new ingredient
 */
ingredients.post('/', async (c: Context) => {
  try {
    const body = await c.req.json<CreateIngredientDTO>();
    if (!isValidCreateIngredientDTO(body)) {
      return c.json(errorResponse(IngredientMessages.INVALID_BODY), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const ingredient = await ingredientService.createIngredient(body, activeKitchenId, userId);
    return c.json(successResponse(ingredient), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientMessages.DB_CREATE_ITEM_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * PUT /api/v1/ingredients/:id
 * @summary Update an existing ingredient
 */
ingredients.put('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const body = await c.req.json<UpdateIngredientDTO>();
    if (!isValidUpdateIngredientDTO(body)) {
      return c.json(errorResponse(IngredientMessages.INVALID_BODY), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const ingredient = await ingredientService.updateIngredient(id, activeKitchenId, body, userId);
    if (!ingredient) {
      return c.json(errorResponse(IngredientMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(ingredient), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse(IngredientMessages.DB_UPDATE_ITEM_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * DELETE /api/ingredients/:id
 * @summary Delete an ingredient
 * @param {string} id.path - The ID of the ingredient to delete
 * @returns {object} 200 - Confirmation of deletion
 * @returns {object} 404 - Ingredient not found
 * @example response - 200 - success
 * {
 *   "status": "200",
 *   "data": true
 * }
 */
ingredients.delete('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const checkIngredient = await ingredientService.getIngredientById(id, activeKitchenId);
    if (!checkIngredient) {
      return c.json(errorResponse(IngredientMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }

    const ingredient = await ingredientService.deleteIngredient(id, activeKitchenId);
    return c.json(successResponse(ingredient), HttpStatusCode.OK);
  } catch (_error: unknown) {
    return c.json(
      errorResponse(IngredientMessages.DB_DELETE_ITEM_ERROR),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/ingredients/:id/substitutions
 * @summary Get smart substitution suggestions for an ingredient
 * @param {string} id.path - The ID of the ingredient to find substitutions for
 * @returns {object} 200 - Array of substitution suggestions ranked by relevance
 */
ingredients.get('/:id/substitutions', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const ingredient = await ingredientService.getIngredientById(id, activeKitchenId);
    if (!ingredient) {
      return c.json(errorResponse(IngredientMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }

    const substitutions = await substitutionService.getSubstitutions(id, activeKitchenId);
    return c.json(successResponse(substitutions), HttpStatusCode.OK);
  } catch (_error: unknown) {
    return c.json(
      errorResponse('Failed to retrieve substitution suggestions.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/ingredients/:id/items
 * @summary Get all ingredient items tied to an ingredient
 */
ingredients.get('/:id/items', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const items = await ingredientService.getItemsByIngredientId(id, activeKitchenId);
    return c.json(
      successResponse(items.map((item) => ingredientItemService.mapItemRowToItem(item))),
      HttpStatusCode.OK,
    );
  } catch (_error: unknown) {
    return c.json(
      errorResponse('Failed to retrieve items for ingredient.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * POST /api/ingredients/:id/reconcile-units
 * @summary Reconcile ingredient default unit and associated ingredient item measures
 */
ingredients.post('/:id/reconcile-units', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const body = await c.req.json<{
      newDefaultUnitId: number;
      items: Array<{ id: string; quantity: number }>;
    }>();

    if (!isValidReconcileUnitsDTO(body)) {
      return c.json(errorResponse(IngredientMessages.INVALID_BODY), HttpStatusCode.BAD_REQUEST);
    }

    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const updated = await ingredientService.reconcileIngredientUnit(
      id,
      activeKitchenId,
      body.newDefaultUnitId,
      body.items,
      userId,
    );
    if (!updated) {
      return c.json(errorResponse(IngredientMessages.NOT_FOUND), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(updated), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to reconcile ingredient units.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * GET /api/v1/ingredients/:id/barcodes
 * @summary List saved barcode mappings for an ingredient
 */
ingredients.get('/:id/barcodes', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const barcodes = await barcodeService.listBarcodesForIngredient(id, activeKitchenId);
    return c.json(successResponse(barcodes), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to retrieve barcode mappings.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * POST /api/v1/ingredients/:id/barcodes
 * @summary Upsert a barcode mapping for an ingredient in the active kitchen
 */
ingredients.post('/:id/barcodes', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    if (!isValidUUID(id)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const body = await c.req.json();
    if (!isValidSaveBarcodeMappingDTO(body)) {
      return c.json(
        errorResponse('Invalid barcode mapping payload.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const saved = await barcodeService.saveBarcodeMapping(activeKitchenId, id, body);
    return c.json(successResponse(saved), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to save barcode mapping.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

/**
 * DELETE /api/v1/ingredients/:id/barcodes/:barcodeId
 * @summary Delete a barcode mapping for an ingredient in the active kitchen
 */
ingredients.delete('/:id/barcodes/:barcodeId', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    const barcodeId = c.req.param('barcodeId')!;
    if (!isValidUUID(id) || !isValidUUID(barcodeId)) {
      return c.json(errorResponse(IngredientMessages.INVALID_ID), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const deleted = await barcodeService.deleteBarcodeMapping(barcodeId, id, activeKitchenId);
    if (!deleted) {
      return c.json(errorResponse('Barcode mapping not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(true), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    return c.json(
      errorResponse('Failed to delete barcode mapping.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

export default ingredients;
