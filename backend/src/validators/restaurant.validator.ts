import { OrderType } from '../models/data-models/dining.model.ts';
import {
  CreateRestaurantDishDTO,
  CreateRestaurantDTO,
  UpdateRestaurantDishDTO,
  UpdateRestaurantDTO,
} from '../models/data-models/restaurant.model.ts';
import { isValidCents, isValidDiningName, isValidOrderType } from './dining-order.validator.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validates payload for creating a restaurant. */
export function isValidCreateRestaurantDTO(data: unknown): data is CreateRestaurantDTO {
  if (!isPlainObject(data)) return false;
  return isValidDiningName(data.name);
}

/** Validates payload for updating (renaming) a restaurant. */
export function isValidUpdateRestaurantDTO(data: unknown): data is UpdateRestaurantDTO {
  if (!isPlainObject(data)) return false;
  return isValidDiningName(data.name);
}

/** Validates a dish price map keyed by order type with integer cent values. */
export function isValidDishPrices(value: unknown): value is Partial<Record<OrderType, number>> {
  if (!isPlainObject(value)) return false;
  for (const [key, cents] of Object.entries(value)) {
    if (!isValidOrderType(key)) return false;
    if (!isValidCents(cents)) return false;
  }
  return true;
}

/** Validates payload for creating a restaurant dish. */
export function isValidCreateRestaurantDishDTO(data: unknown): data is CreateRestaurantDishDTO {
  if (!isPlainObject(data)) return false;
  if (!isValidDiningName(data.name)) return false;
  if (data.prices !== undefined && !isValidDishPrices(data.prices)) return false;
  return true;
}

/** Validates payload for updating a restaurant dish name and/or prices. */
export function isValidUpdateRestaurantDishDTO(data: unknown): data is UpdateRestaurantDishDTO {
  if (!isPlainObject(data)) return false;
  if (data.name === undefined && data.prices === undefined) return false;
  if (data.name !== undefined && !isValidDiningName(data.name)) return false;
  if (data.prices !== undefined && !isValidDishPrices(data.prices)) return false;
  return true;
}
