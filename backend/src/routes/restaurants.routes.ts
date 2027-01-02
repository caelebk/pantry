import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { UpsertRestaurantDeliveryProviderDTO } from '../models/data-models/delivery-provider.model.ts';
import {
  CreateRestaurantDishDTO,
  CreateRestaurantDTO,
  UpdateRestaurantDishDTO,
  UpdateRestaurantDTO,
} from '../models/data-models/restaurant.model.ts';
import { deliveryProviderService } from '../services/delivery-provider.service.ts';
import { restaurantDishService } from '../services/restaurant-dish.service.ts';
import { restaurantService } from '../services/restaurant.service.ts';
import { authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { isValidUpsertRestaurantDeliveryProviderDTO } from '../validators/delivery-provider.validator.ts';
import {
  isValidCreateRestaurantDishDTO,
  isValidCreateRestaurantDTO,
  isValidUpdateRestaurantDishDTO,
  isValidUpdateRestaurantDTO,
} from '../validators/restaurant.validator.ts';

const restaurants = new Hono();
restaurants.use('*', authMiddleware);
restaurants.use('*', requireEditorForMutations);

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

restaurants.get('/', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(
      successResponse(await restaurantService.list(kitchenId, { includeArchived })),
      HttpStatusCode.OK,
    );
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch restaurants.');
  }
});

restaurants.get('/:id', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const restaurant = await restaurantService.getById(c.req.param('id')!, kitchenId);
    if (!restaurant) {
      return c.json(errorResponse('Restaurant not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(restaurant), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch restaurant.');
  }
});

restaurants.post('/', async (c: Context) => {
  try {
    const body = await c.req.json<CreateRestaurantDTO>();
    if (!isValidCreateRestaurantDTO(body)) {
      return c.json(
        errorResponse('Valid restaurant name (1-120 characters) is required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    return c.json(
      successResponse(await restaurantService.create(kitchenId, userId, body)),
      HttpStatusCode.CREATED,
    );
  } catch (error) {
    return handleRouteError(c, error, 'Failed to create restaurant.');
  }
});

restaurants.put('/:id', async (c: Context) => {
  try {
    const body = await c.req.json<UpdateRestaurantDTO>();
    if (!isValidUpdateRestaurantDTO(body)) {
      return c.json(
        errorResponse('Invalid restaurant update payload.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const updated = await restaurantService.update(c.req.param('id')!, kitchenId, userId, body);
    if (!updated) {
      return c.json(errorResponse('Restaurant not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(updated), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to update restaurant.');
  }
});

restaurants.delete('/:id', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const result = await restaurantService.deleteOrArchive(c.req.param('id')!, kitchenId, userId);
    if (!result) {
      return c.json(errorResponse('Restaurant not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(result), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to delete restaurant.');
  }
});

restaurants.post('/:id/restore', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const restored = await restaurantService.restore(c.req.param('id')!, kitchenId, userId);
    if (!restored) {
      return c.json(errorResponse('Restaurant not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse(restored), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to restore restaurant.');
  }
});

restaurants.get('/:id/orders', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const rawLimit = c.req.query('limit');
    let limit = 10;
    if (rawLimit !== undefined && rawLimit !== '') {
      const parsed = Number(rawLimit);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return c.json(
          errorResponse('Limit must be a positive integer.'),
          HttpStatusCode.BAD_REQUEST,
        );
      }
      limit = parsed;
    }
    const orders = await restaurantService.listOrders(c.req.param('id')!, kitchenId, limit);
    return c.json(successResponse(orders), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch restaurant orders.');
  }
});

restaurants.get('/:id/dishes', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const includeArchived = c.req.query('includeArchived') === 'true';
    const dishes = await restaurantDishService.listDishes(c.req.param('id')!, kitchenId, {
      includeArchived,
    });
    return c.json(successResponse(dishes), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch restaurant dishes.');
  }
});

restaurants.post('/:id/dishes', async (c: Context) => {
  try {
    const body = await c.req.json<CreateRestaurantDishDTO>();
    if (!isValidCreateRestaurantDishDTO(body)) {
      return c.json(errorResponse('Invalid dish payload.'), HttpStatusCode.BAD_REQUEST);
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const created = await restaurantDishService.createDish(c.req.param('id')!, kitchenId, body);
    return c.json(successResponse(created), HttpStatusCode.CREATED);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to create restaurant dish.');
  }
});

restaurants.put('/:id/dishes/:dishId', async (c: Context) => {
  try {
    const body = await c.req.json<UpdateRestaurantDishDTO>();
    if (!isValidUpdateRestaurantDishDTO(body)) {
      return c.json(errorResponse('Invalid dish update payload.'), HttpStatusCode.BAD_REQUEST);
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const updated = await restaurantDishService.updateDish(
      c.req.param('dishId')!,
      c.req.param('id')!,
      kitchenId,
      body,
    );
    return c.json(successResponse(updated), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to update restaurant dish.');
  }
});

restaurants.delete('/:id/dishes/:dishId', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const result = await restaurantDishService.deleteOrArchiveDish(
      c.req.param('dishId')!,
      c.req.param('id')!,
      kitchenId,
    );
    return c.json(successResponse(result), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to delete restaurant dish.');
  }
});

restaurants.get('/:id/delivery-providers', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const providers = await deliveryProviderService.listForRestaurant(
      c.req.param('id')!,
      kitchenId,
    );
    return c.json(successResponse(providers), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to fetch restaurant delivery providers.');
  }
});

restaurants.put('/:id/delivery-providers/:providerId', async (c: Context) => {
  try {
    const body = await c.req.json<UpsertRestaurantDeliveryProviderDTO>();
    if (!isValidUpsertRestaurantDeliveryProviderDTO(body)) {
      return c.json(
        errorResponse('Invalid restaurant delivery provider payload.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const kitchenId = c.get('activeKitchenId') || '';
    const linked = await deliveryProviderService.upsertForRestaurant(
      c.req.param('id')!,
      c.req.param('providerId')!,
      kitchenId,
      body,
    );
    return c.json(successResponse(linked), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to link delivery provider to restaurant.');
  }
});

restaurants.delete('/:id/delivery-providers/:providerId', async (c: Context) => {
  try {
    const kitchenId = c.get('activeKitchenId') || '';
    const removed = await deliveryProviderService.removeFromRestaurant(
      c.req.param('id')!,
      c.req.param('providerId')!,
      kitchenId,
    );
    if (!removed) {
      return c.json(
        errorResponse('Delivery provider link not found.'),
        HttpStatusCode.NOT_FOUND,
      );
    }
    return c.json(successResponse({ removed: true }), HttpStatusCode.OK);
  } catch (error) {
    return handleRouteError(c, error, 'Failed to remove delivery provider from restaurant.');
  }
});

export default restaurants;
