import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';
import {
  CreateDeliveryProviderDTO,
  UpdateDeliveryProviderDTO,
} from '../models/data-models/delivery-provider.model.ts';
import { deliveryProviderService } from '../services/delivery-provider.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import {
  isValidCreateDeliveryProviderDTO,
  isValidUpdateDeliveryProviderDTO,
} from '../validators/delivery-provider.validator.ts';

const deliveryProviders = new Hono();
deliveryProviders.use('*', authMiddleware);
deliveryProviders.use('*', requireEditorForMutations);

function handleRouteError(c: Context, error: unknown, fallbackMessage: string) {
  if (error instanceof SyntaxError) {
    return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
  }
  if (error instanceof AppError) {
    return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
  }
  console.error(fallbackMessage, error);
  return c.json(errorResponse(fallbackMessage), HttpStatusCode.INTERNAL_SERVER_ERROR);
}

deliveryProviders.get('/', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(
      successResponse(await deliveryProviderService.list(kitchenId, { includeArchived })),
      HttpStatusCode.OK,
    );
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch delivery providers.');
  }
});

deliveryProviders.get('/:id', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const provider = await deliveryProviderService.getById(c.req.param('id')!, kitchenId);
    if (!provider) {
      return c.json(errorResponse('Delivery provider not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(provider), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch delivery provider.');
  }
});

deliveryProviders.post('/', async (c: Context) => {
  try {
    const body = await c.req.json<CreateDeliveryProviderDTO>();
    if (!isValidCreateDeliveryProviderDTO(body)) {
      return c.json(
        errorResponse('Invalid delivery provider payload.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    return c.json(
      successResponse(await deliveryProviderService.create(kitchenId, userId, body)),
      HttpStatusCode.CREATED,
    );
  } catch (error) {
    return handleRouteError(c, error, 'Failed to create delivery provider.');
  }
});

deliveryProviders.put('/:id', async (c: Context) => {
  try {
    const body = await c.req.json<UpdateDeliveryProviderDTO>();
    if (!isValidUpdateDeliveryProviderDTO(body)) {
      return c.json(
        errorResponse('Invalid delivery provider payload.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const updated = await deliveryProviderService.update(
      c.req.param('id')!,
      kitchenId,
      userId,
      body,
    );
    if (!updated) {
      return c.json(errorResponse('Delivery provider not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(updated), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to update delivery provider.');
  }
});

deliveryProviders.delete('/:id', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const result = await deliveryProviderService.deleteOrArchive(
      c.req.param('id')!,
      kitchenId,
      userId,
    );
    if (!result) {
      return c.json(errorResponse('Delivery provider not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(result), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to delete delivery provider.');
  }
});

deliveryProviders.post('/:id/restore', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const restored = await deliveryProviderService.restore(c.req.param('id')!, kitchenId, userId);
    if (!restored) {
      return c.json(errorResponse('Delivery provider not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(restored), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to restore delivery provider.');
  }
});

export default deliveryProviders;
