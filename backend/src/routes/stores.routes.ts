import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { CreateStoreDTO, UpdateStoreDTO } from '../models/data-models/store.model.ts';
import { storeService } from '../services/store.service.ts';
import { shoppingListEvents } from '../services/shopping-list-events.service.ts';
import { authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { validateStoreGroupOrder } from '../validators/store.validator.ts';

const stores = new Hono();
stores.use('*', authMiddleware);
stores.use('*', requireEditorForMutations);

stores.get('/', async (c: Context) => {
  const kitchenId = c.get('activeKitchenId') || '';
  return c.json(successResponse(await storeService.list(kitchenId)), HttpStatusCode.OK);
});

stores.post('/', async (c: Context) => {
  try {
    const body = await c.req.json<CreateStoreDTO>();
    if (!body?.name?.trim()) {
      return c.json(errorResponse('Store name is required'), HttpStatusCode.BAD_REQUEST);
    }
    return c.json(
      successResponse(await storeService.create(body, c.get('activeKitchenId') || '')),
      HttpStatusCode.CREATED,
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    const message = error instanceof Error ? error.message : '';
    if (message.includes('UNIQUE')) {
      return c.json(
        errorResponse('A store with that name already exists.'),
        HttpStatusCode.CONFLICT,
      );
    }
    console.error('Error creating store:', error);
    return c.json(errorResponse('Failed to create store.'), HttpStatusCode.INTERNAL_SERVER_ERROR);
  }
});

stores.get('/:id/group-order', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const order = await storeService.getStoreGroupOrder(c.req.param('id')!, kitchenId);
    return c.json(successResponse(order), HttpStatusCode.OK);
  } catch (error) {
    if (error instanceof AppError) {
      return c.json(
        errorResponse(error.message),
        error.statusCode as ContentfulStatusCode,
      );
    }
    console.error('Error fetching store aisle order:', error);
    return c.json(
      errorResponse('Failed to load store aisle order'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

stores.put('/:id/group-order', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const body = await c.req.json();
    const validation = validateStoreGroupOrder(body);
    if (!validation.isValid || !validation.groupIds) {
      return c.json(
        errorResponse(validation.errors[0] || 'Invalid aisle order payload', validation.errors),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const updated = await storeService.updateStoreGroupOrder(
      c.req.param('id')!,
      kitchenId,
      validation.groupIds,
    );
    return c.json(successResponse(updated), HttpStatusCode.OK);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
    }
    if (error instanceof AppError) {
      return c.json(
        errorResponse(error.message),
        error.statusCode as ContentfulStatusCode,
      );
    }
    console.error('Error updating store aisle order:', error);
    return c.json(
      errorResponse('Failed to update store aisle order'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

stores.put('/:id', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const updated = await storeService.update(
      c.req.param('id')!,
      await c.req.json<UpdateStoreDTO>(),
      activeKitchenId,
    );
    if (updated) {
      shoppingListEvents.publish(activeKitchenId, {
        type: 'updated',
        updatedAt: new Date().toISOString(),
      });
      return c.json(successResponse(updated), HttpStatusCode.OK);
    }
    return c.json(errorResponse('Store not found'), HttpStatusCode.NOT_FOUND);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    const message = error instanceof Error ? error.message : '';
    if (message.includes('UNIQUE')) {
      return c.json(
        errorResponse('A store with that name already exists.'),
        HttpStatusCode.CONFLICT,
      );
    }
    console.error('Error updating store:', error);
    return c.json(errorResponse('Failed to update store.'), HttpStatusCode.INTERNAL_SERVER_ERROR);
  }
});

export default stores;
