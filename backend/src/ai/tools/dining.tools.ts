/**
 * Dining domain tools (Restaurants, Dishes, Delivery Providers, and Provider Links)
 * for AI Assistant & MCP Server.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import {
  DeliveryProviderDTO,
  SubscriptionStatus,
} from '../../models/data-models/delivery-provider.model.ts';
import { RestaurantDTO } from '../../models/data-models/restaurant.model.ts';
import { deliveryProviderService } from '../../services/delivery-provider.service.ts';
import { restaurantDishService } from '../../services/restaurant-dish.service.ts';
import { restaurantService } from '../../services/restaurant.service.ts';
import { calculateStringSimilarity } from '../../utils/similarity.ts';
import { isValidUUID } from '../../utils/validators.ts';
import {
  isValidCreateDeliveryProviderDTO,
  isValidUpdateDeliveryProviderDTO,
  isValidUpsertRestaurantDeliveryProviderDTO,
} from '../../validators/delivery-provider.validator.ts';
import {
  DINING_MAX_CENTS,
  DINING_NAME_MAX_LENGTH,
  isValidOrderType,
  VALID_ORDER_TYPES,
} from '../../validators/dining-order.validator.ts';
import {
  isValidCreateRestaurantDishDTO,
  isValidCreateRestaurantDTO,
  isValidUpdateRestaurantDishDTO,
  isValidUpdateRestaurantDTO,
} from '../../validators/restaurant.validator.ts';
import { ToolDefinition } from './tool-registry.ts';

const VALID_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  'none',
  'active',
  'expiring',
  'expired',
];

const DEFAULT_ORDER_LIMIT = 10;
const MAX_ORDER_LIMIT = 50;
const FUZZY_THRESHOLD = 0.72;
const FUZZY_MARGIN = 0.15;

function normalizeForLookup(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function assertUUID(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isValidUUID(value.trim())) {
    throw new AppError(400, `${field} must be a valid UUID.`);
  }
  return value.trim();
}

function pickDefinedFields(
  args: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (args[key] !== undefined) {
      result[key] = args[key];
    }
  }
  return result;
}

interface NamedEntity {
  id: string;
  name: string;
  archived: boolean;
}

function findEntityByName<T extends NamedEntity>(
  entities: T[],
  rawName: string,
  label: string,
  nameField: string,
): T {
  const query = normalizeForLookup(rawName);
  const exact = entities.find((item) => normalizeForLookup(item.name) === query);
  if (exact) return exact;

  const ranked = entities
    .map((item) => ({ item, score: calculateStringSimilarity(query, item.name) }))
    .filter((entry) => entry.score >= FUZZY_THRESHOLD)
    .sort((a, b) => b.score - a.score);

  if (
    ranked.length === 1 ||
    (ranked.length > 1 && ranked[0].score - ranked[1].score >= FUZZY_MARGIN)
  ) {
    return ranked[0].item;
  }

  if (ranked.length > 1) {
    throw new AppError(
      400,
      `Ambiguous ${nameField} "${rawName}". Closest ${label} matches: ${
        ranked.slice(0, 4).map((r) => `${r.item.name} (id=${r.item.id})`).join(', ')
      }.`,
    );
  }

  throw new AppError(404, `${label} "${rawName}" not found in this kitchen.`);
}

function resolveFromList<T extends NamedEntity>(
  entities: T[],
  rawName: string,
  label: string,
  nameField: string,
): T {
  const active = entities.filter((e) => !e.archived);
  const archived = entities.filter((e) => e.archived);
  const query = normalizeForLookup(rawName);

  const exactActive = active.find((e) => normalizeForLookup(e.name) === query);
  if (exactActive) return exactActive;

  const exactArchived = archived.find((e) => normalizeForLookup(e.name) === query);
  if (exactArchived) return exactArchived;

  if (active.length > 0) {
    try {
      return findEntityByName(active, rawName, label, nameField);
    } catch (error) {
      if (!(error instanceof AppError && error.statusCode === 404)) {
        throw error;
      }
    }
  }

  if (archived.length > 0) {
    return findEntityByName(archived, rawName, label, nameField);
  }

  throw new AppError(404, `${label} "${rawName}" not found in this kitchen.`);
}

async function resolveRestaurant(
  kitchenId: string,
  input: { id?: unknown; name?: unknown },
  idField = 'restaurantId',
  nameField = 'restaurantName',
): Promise<RestaurantDTO> {
  if (input.id !== undefined && input.id !== null && String(input.id).trim() !== '') {
    const id = assertUUID(input.id, idField);
    const restaurant = await restaurantService.getById(id, kitchenId);
    if (!restaurant) {
      throw new AppError(404, `Restaurant "${id}" not found in this kitchen.`);
    }
    return restaurant;
  }

  if (typeof input.name === 'string' && input.name.trim()) {
    const all = await restaurantService.list(kitchenId, { includeArchived: true });
    return resolveFromList(all, input.name.trim(), 'Restaurant', nameField);
  }

  throw new AppError(400, `Either ${idField} or ${nameField} is required.`);
}

async function resolveDeliveryProvider(
  kitchenId: string,
  input: { id?: unknown; name?: unknown },
  idField = 'providerId',
  nameField = 'providerName',
): Promise<DeliveryProviderDTO> {
  if (input.id !== undefined && input.id !== null && String(input.id).trim() !== '') {
    const id = assertUUID(input.id, idField);
    const provider = await deliveryProviderService.getById(id, kitchenId);
    if (!provider) {
      throw new AppError(404, `Delivery provider "${id}" not found in this kitchen.`);
    }
    return provider;
  }

  if (typeof input.name === 'string' && input.name.trim()) {
    const all = await deliveryProviderService.list(kitchenId, { includeArchived: true });
    return resolveFromList(all, input.name.trim(), 'Delivery provider', nameField);
  }

  throw new AppError(400, `Either ${idField} or ${nameField} is required.`);
}

const DELIVERY_PROVIDER_FIELDS = [
  'name',
  'subscriptionName',
  'hasSubscription',
  'subscriptionStartsOn',
  'subscriptionExpiresOn',
  'subscriptionAutoRenew',
  'defaultDeliveryFeeCents',
  'defaultServiceFeePercent',
] as const;

const DELIVERY_PROVIDER_OPTIONAL_PROPERTIES = {
  subscriptionName: {
    type: ['string', 'null'],
    description: 'Subscription plan name (e.g. "DashPass", "Uber One")',
    maxLength: DINING_NAME_MAX_LENGTH,
  },
  hasSubscription: { type: 'boolean' },
  subscriptionStartsOn: { type: ['string', 'null'], description: 'ISO date YYYY-MM-DD' },
  subscriptionExpiresOn: { type: ['string', 'null'], description: 'ISO date YYYY-MM-DD' },
  subscriptionAutoRenew: { type: 'boolean' },
  defaultDeliveryFeeCents: {
    type: ['integer', 'null'],
    minimum: 0,
    maximum: DINING_MAX_CENTS,
  },
  defaultServiceFeePercent: {
    type: ['number', 'null'],
    minimum: 0,
    maximum: 100,
  },
};

const RESTAURANT_FIELDS = [
  'name',
  'offersDineIn',
  'offersTakeout',
  'offersDelivery',
  'offersDirectDelivery',
  'directDeliveryFeeCents',
  'directDeliveryUrl',
] as const;

export const diningTools: ToolDefinition[] = [
  {
    name: 'list_restaurants',
    description:
      'List restaurants in the active kitchen. Optional filters: includeArchived (boolean), search (substring match on name), orderType (restaurant | takeout | delivery).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        includeArchived: { type: 'boolean' },
        search: { type: 'string' },
        orderType: { type: 'string', enum: [...VALID_ORDER_TYPES] },
      },
    },
    execute: async (args, ctx) => {
      const includeArchived = Boolean(args.includeArchived);
      if (args.orderType !== undefined && !isValidOrderType(args.orderType)) {
        throw new AppError(
          400,
          `orderType must be one of: ${VALID_ORDER_TYPES.join(', ')}.`,
        );
      }

      let restaurants = await restaurantService.list(ctx.kitchenId, { includeArchived });
      if (typeof args.search === 'string' && args.search.trim()) {
        const query = args.search.trim().toLocaleLowerCase();
        restaurants = restaurants.filter((r) => r.name.toLocaleLowerCase().includes(query));
      }
      if (args.orderType !== undefined) {
        const orderType = args.orderType;
        restaurants = restaurants.filter(
          (r) => r.fulfillment[orderType].status === 'available',
        );
      }
      return { count: restaurants.length, restaurants };
    },
  },
  {
    name: 'get_restaurant',
    description:
      'Fetch full details for a single restaurant by UUID (id) or name (case-insensitive / similarity lookup).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Restaurant UUID' },
        name: { type: 'string', description: 'Restaurant name' },
      },
    },
    execute: async (args, ctx) => {
      return await resolveRestaurant(
        ctx.kitchenId,
        { id: args.id, name: args.name },
        'id',
        'name',
      );
    },
  },
  {
    name: 'create_restaurant',
    description:
      'Create a new restaurant in the active kitchen. Deduplicates case-insensitively against active restaurants.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          minLength: 1,
          maxLength: DINING_NAME_MAX_LENGTH,
          description: 'Restaurant name (1-120 characters)',
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const payload = { name: args.name };
      if (!isValidCreateRestaurantDTO(payload)) {
        throw new AppError(400, 'Valid restaurant name (1-120 characters) is required.');
      }

      const normalized = normalizeForLookup(payload.name);
      const existing = await restaurantService.list(ctx.kitchenId, { includeArchived: false });
      const duplicate = existing.find((r) => normalizeForLookup(r.name) === normalized);
      if (duplicate) {
        return { alreadyExisted: true, restaurant: duplicate };
      }

      return await restaurantService.create(ctx.kitchenId, ctx.userId, { name: payload.name });
    },
  },
  {
    name: 'update_restaurant',
    description:
      'Update a restaurant name, fulfillment options (dine-in, takeout, delivery), or direct delivery settings. Identify by id or restaurantName.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name lookup' },
        name: { type: 'string', minLength: 1, maxLength: DINING_NAME_MAX_LENGTH },
        offersDineIn: { type: ['boolean', 'null'] },
        offersTakeout: { type: ['boolean', 'null'] },
        offersDelivery: { type: ['boolean', 'null'] },
        offersDirectDelivery: { type: 'boolean' },
        directDeliveryFeeCents: {
          type: ['integer', 'null'],
          minimum: 0,
          maximum: DINING_MAX_CENTS,
        },
        directDeliveryUrl: { type: ['string', 'null'] },
      },
    },
    execute: async (args, ctx) => {
      const restaurant = await resolveRestaurant(
        ctx.kitchenId,
        { id: args.id, name: args.restaurantName },
        'id',
        'restaurantName',
      );
      const payload = pickDefinedFields(args, RESTAURANT_FIELDS);
      if (!isValidUpdateRestaurantDTO(payload)) {
        throw new AppError(400, 'Invalid restaurant update payload.');
      }
      const updated = await restaurantService.update(
        restaurant.id,
        ctx.kitchenId,
        ctx.userId,
        payload,
      );
      if (!updated) {
        throw new AppError(404, `Restaurant "${restaurant.id}" not found in this kitchen.`);
      }
      return updated;
    },
  },
  {
    name: 'archive_or_delete_restaurant',
    description:
      'Archive a restaurant if it is referenced by dining orders, otherwise permanently delete it.',
    accessLevel: 'destructive',
    summarize: (args) => `Archive or delete restaurant ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Restaurant UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const result = await restaurantService.deleteOrArchive(id, ctx.kitchenId, ctx.userId);
      if (!result) {
        throw new AppError(404, `Restaurant "${id}" not found in this kitchen.`);
      }
      return { id, ...result };
    },
  },
  {
    name: 'restore_restaurant',
    description: 'Restore an archived restaurant by UUID.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Restaurant UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const restored = await restaurantService.restore(id, ctx.kitchenId, ctx.userId);
      if (!restored) {
        throw new AppError(404, `Restaurant "${id}" not found in this kitchen.`);
      }
      return restored;
    },
  },
  {
    name: 'list_restaurant_orders',
    description:
      'List recent dining orders for a restaurant (identified by restaurantId or restaurantName).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_ORDER_LIMIT,
          description:
            `Max orders to return (default ${DEFAULT_ORDER_LIMIT}, max ${MAX_ORDER_LIMIT})`,
        },
      },
    },
    execute: async (args, ctx) => {
      let limit = DEFAULT_ORDER_LIMIT;
      if (args.limit !== undefined) {
        if (
          typeof args.limit !== 'number' ||
          !Number.isInteger(args.limit) ||
          args.limit < 1
        ) {
          throw new AppError(400, 'limit must be a positive integer.');
        }
        limit = Math.min(args.limit, MAX_ORDER_LIMIT);
      }

      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const orders = await restaurantService.listOrders(restaurant.id, ctx.kitchenId, limit);
      return { count: orders.length, orders };
    },
  },
  {
    name: 'list_restaurant_dishes',
    description:
      'List dishes saved for a restaurant (identified by restaurantId or restaurantName). Optional filters: includeArchived, search.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        includeArchived: { type: 'boolean' },
        search: { type: 'string' },
      },
    },
    execute: async (args, ctx) => {
      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const includeArchived = Boolean(args.includeArchived);
      let dishes = await restaurantDishService.listDishes(restaurant.id, ctx.kitchenId, {
        includeArchived,
      });
      if (typeof args.search === 'string' && args.search.trim()) {
        const query = args.search.trim().toLocaleLowerCase();
        dishes = dishes.filter((d) => d.name.toLocaleLowerCase().includes(query));
      }
      return { count: dishes.length, dishes };
    },
  },
  {
    name: 'create_restaurant_dish',
    description:
      'Create a saved dish for a restaurant with optional per-order-type prices and per-delivery-provider prices (integer cents).',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        name: { type: 'string', minLength: 1, maxLength: DINING_NAME_MAX_LENGTH },
        prices: {
          type: 'object',
          description: 'Optional prices in integer cents keyed by order type',
          properties: {
            restaurant: { type: 'integer', minimum: 0, maximum: DINING_MAX_CENTS },
            takeout: { type: 'integer', minimum: 0, maximum: DINING_MAX_CENTS },
            delivery: { type: 'integer', minimum: 0, maximum: DINING_MAX_CENTS },
          },
          additionalProperties: false,
        },
        providerPrices: {
          type: 'object',
          description: 'Optional prices in integer cents keyed by delivery provider UUID',
          additionalProperties: { type: 'integer', minimum: 0, maximum: DINING_MAX_CENTS },
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const payload = pickDefinedFields(args, ['name', 'prices', 'providerPrices']);
      if (!isValidCreateRestaurantDishDTO(payload)) {
        throw new AppError(400, 'Invalid dish payload.');
      }
      return await restaurantDishService.createDish(restaurant.id, ctx.kitchenId, payload);
    },
  },
  {
    name: 'update_restaurant_dish',
    description:
      'Update a restaurant dish name, per-order-type prices, or per-provider prices (pass null to clear a price entry).',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        dishId: { type: 'string', description: 'Dish UUID' },
        name: { type: 'string', minLength: 1, maxLength: DINING_NAME_MAX_LENGTH },
        prices: {
          type: 'object',
          properties: {
            restaurant: { type: ['integer', 'null'], minimum: 0, maximum: DINING_MAX_CENTS },
            takeout: { type: ['integer', 'null'], minimum: 0, maximum: DINING_MAX_CENTS },
            delivery: { type: ['integer', 'null'], minimum: 0, maximum: DINING_MAX_CENTS },
          },
          additionalProperties: false,
        },
        providerPrices: {
          type: 'object',
          additionalProperties: {
            type: ['integer', 'null'],
            minimum: 0,
            maximum: DINING_MAX_CENTS,
          },
        },
      },
      required: ['dishId'],
    },
    execute: async (args, ctx) => {
      const dishId = assertUUID(args.dishId, 'dishId');
      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const payload = pickDefinedFields(args, ['name', 'prices', 'providerPrices']);
      if (!isValidUpdateRestaurantDishDTO(payload)) {
        throw new AppError(400, 'Invalid dish update payload.');
      }
      return await restaurantDishService.updateDish(
        dishId,
        restaurant.id,
        ctx.kitchenId,
        payload,
      );
    },
  },
  {
    name: 'delete_or_archive_restaurant_dish',
    description:
      'Archive a restaurant dish if it is referenced by dining order items, otherwise permanently delete it.',
    accessLevel: 'destructive',
    summarize: (args) =>
      `Delete or archive dish ${args.dishId} from restaurant ${
        args.restaurantId ?? args.restaurantName
      }`,
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        dishId: { type: 'string', description: 'Dish UUID' },
      },
      required: ['dishId'],
    },
    execute: async (args, ctx) => {
      const dishId = assertUUID(args.dishId, 'dishId');
      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const result = await restaurantDishService.deleteOrArchiveDish(
        dishId,
        restaurant.id,
        ctx.kitchenId,
      );
      return { restaurantId: restaurant.id, dishId, ...result };
    },
  },
  {
    name: 'list_delivery_providers',
    description:
      'List delivery providers in the active kitchen. Optional filters: includeArchived (boolean), subscriptionStatus (none | active | expiring | expired), search.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        includeArchived: { type: 'boolean' },
        subscriptionStatus: { type: 'string', enum: [...VALID_SUBSCRIPTION_STATUSES] },
        search: { type: 'string' },
      },
    },
    execute: async (args, ctx) => {
      const includeArchived = Boolean(args.includeArchived);
      if (
        args.subscriptionStatus !== undefined &&
        (typeof args.subscriptionStatus !== 'string' ||
          !(VALID_SUBSCRIPTION_STATUSES as readonly string[]).includes(args.subscriptionStatus))
      ) {
        throw new AppError(
          400,
          `subscriptionStatus must be one of: ${VALID_SUBSCRIPTION_STATUSES.join(', ')}.`,
        );
      }

      let providers = await deliveryProviderService.list(ctx.kitchenId, { includeArchived });
      if (args.subscriptionStatus !== undefined) {
        providers = providers.filter((p) => p.subscriptionStatus === args.subscriptionStatus);
      }
      if (typeof args.search === 'string' && args.search.trim()) {
        const query = args.search.trim().toLocaleLowerCase();
        providers = providers.filter((p) => p.name.toLocaleLowerCase().includes(query));
      }
      return { count: providers.length, deliveryProviders: providers };
    },
  },
  {
    name: 'get_delivery_provider',
    description:
      'Fetch full details for a single delivery provider by UUID (id) or name (case-insensitive / similarity lookup).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Delivery provider UUID' },
        name: { type: 'string', description: 'Delivery provider name' },
      },
    },
    execute: async (args, ctx) => {
      return await resolveDeliveryProvider(
        ctx.kitchenId,
        { id: args.id, name: args.name },
        'id',
        'name',
      );
    },
  },
  {
    name: 'create_delivery_provider',
    description:
      'Create a new delivery provider with optional subscription and default fee settings. Deduplicates case-insensitively against active providers.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: DINING_NAME_MAX_LENGTH },
        ...DELIVERY_PROVIDER_OPTIONAL_PROPERTIES,
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const payload = pickDefinedFields(args, DELIVERY_PROVIDER_FIELDS);
      if (!isValidCreateDeliveryProviderDTO(payload)) {
        throw new AppError(400, 'Invalid delivery provider payload.');
      }

      const normalized = normalizeForLookup(payload.name);
      const existing = await deliveryProviderService.list(ctx.kitchenId, {
        includeArchived: false,
      });
      const duplicate = existing.find((p) => normalizeForLookup(p.name) === normalized);
      if (duplicate) {
        return { alreadyExisted: true, deliveryProvider: duplicate };
      }

      return await deliveryProviderService.create(ctx.kitchenId, ctx.userId, payload);
    },
  },
  {
    name: 'update_delivery_provider',
    description:
      'Update a delivery provider name, subscription settings, or default fees. Identify by id or providerName.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Delivery provider UUID' },
        providerName: { type: 'string', description: 'Delivery provider name lookup' },
        name: { type: 'string', minLength: 1, maxLength: DINING_NAME_MAX_LENGTH },
        ...DELIVERY_PROVIDER_OPTIONAL_PROPERTIES,
      },
    },
    execute: async (args, ctx) => {
      const provider = await resolveDeliveryProvider(
        ctx.kitchenId,
        { id: args.id, name: args.providerName },
        'id',
        'providerName',
      );
      const payload = pickDefinedFields(args, DELIVERY_PROVIDER_FIELDS);
      if (!isValidUpdateDeliveryProviderDTO(payload)) {
        throw new AppError(400, 'Invalid delivery provider payload.');
      }
      const updated = await deliveryProviderService.update(
        provider.id,
        ctx.kitchenId,
        ctx.userId,
        payload,
      );
      if (!updated) {
        throw new AppError(404, `Delivery provider "${provider.id}" not found in this kitchen.`);
      }
      return updated;
    },
  },
  {
    name: 'archive_or_delete_delivery_provider',
    description:
      'Archive a delivery provider if it is linked to restaurants or referenced by dining orders, otherwise permanently delete it.',
    accessLevel: 'destructive',
    summarize: (args) => `Archive or delete delivery provider ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Delivery provider UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const result = await deliveryProviderService.deleteOrArchive(id, ctx.kitchenId, ctx.userId);
      if (!result) {
        throw new AppError(404, `Delivery provider "${id}" not found in this kitchen.`);
      }
      return { id, ...result };
    },
  },
  {
    name: 'restore_delivery_provider',
    description: 'Restore an archived delivery provider by UUID.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Delivery provider UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const restored = await deliveryProviderService.restore(id, ctx.kitchenId, ctx.userId);
      if (!restored) {
        throw new AppError(404, `Delivery provider "${id}" not found in this kitchen.`);
      }
      return restored;
    },
  },
  {
    name: 'link_restaurant_delivery_provider',
    description:
      'Link (or update the link between) a restaurant and a delivery provider with optional fee, subscription waiver, minimum subtotal, and menu URL.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        providerId: { type: 'string', description: 'Delivery provider UUID' },
        providerName: { type: 'string', description: 'Delivery provider name' },
        deliveryFeeCents: {
          type: ['integer', 'null'],
          minimum: 0,
          maximum: DINING_MAX_CENTS,
        },
        waivedBySubscription: { type: 'boolean' },
        waiverMinSubtotalCents: {
          type: ['integer', 'null'],
          minimum: 0,
          maximum: DINING_MAX_CENTS,
        },
        menuUrl: { type: ['string', 'null'] },
      },
    },
    execute: async (args, ctx) => {
      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const provider = await resolveDeliveryProvider(ctx.kitchenId, {
        id: args.providerId,
        name: args.providerName,
      });
      const payload = pickDefinedFields(args, [
        'deliveryFeeCents',
        'waivedBySubscription',
        'waiverMinSubtotalCents',
        'menuUrl',
      ]);
      if (!isValidUpsertRestaurantDeliveryProviderDTO(payload)) {
        throw new AppError(400, 'Invalid restaurant delivery provider payload.');
      }
      return await deliveryProviderService.upsertForRestaurant(
        restaurant.id,
        provider.id,
        ctx.kitchenId,
        payload,
      );
    },
  },
  {
    name: 'unlink_restaurant_delivery_provider',
    description: 'Remove the link between a restaurant and a delivery provider.',
    accessLevel: 'destructive',
    summarize: (args) =>
      `Unlink delivery provider ${args.providerId ?? args.providerName} from restaurant ${
        args.restaurantId ?? args.restaurantName
      }`,
    inputSchema: {
      type: 'object',
      properties: {
        restaurantId: { type: 'string', description: 'Restaurant UUID' },
        restaurantName: { type: 'string', description: 'Restaurant name' },
        providerId: { type: 'string', description: 'Delivery provider UUID' },
        providerName: { type: 'string', description: 'Delivery provider name' },
      },
    },
    execute: async (args, ctx) => {
      const restaurant = await resolveRestaurant(ctx.kitchenId, {
        id: args.restaurantId,
        name: args.restaurantName,
      });
      const provider = await resolveDeliveryProvider(ctx.kitchenId, {
        id: args.providerId,
        name: args.providerName,
      });
      const removed = await deliveryProviderService.removeFromRestaurant(
        restaurant.id,
        provider.id,
        ctx.kitchenId,
      );
      if (!removed) {
        throw new AppError(404, 'Delivery provider link not found.');
      }
      return { removed: true, restaurantId: restaurant.id, providerId: provider.id };
    },
  },
];
