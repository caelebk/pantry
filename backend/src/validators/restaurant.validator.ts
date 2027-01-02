import { OrderType } from '../models/data-models/dining.model.ts';
import {
  CreateRestaurantDishDTO,
  CreateRestaurantDTO,
  UpdateRestaurantDishDTO,
  UpdateRestaurantDTO,
} from '../models/data-models/restaurant.model.ts';
import { isValidOptionalHttpUrl } from './delivery-provider.validator.ts';
import { isValidCents, isValidDiningName, isValidOrderType } from './dining-order.validator.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isOptionalNullableBoolean(value: unknown): boolean {
  return value === undefined || value === null || typeof value === 'boolean';
}

/** Validates payload for creating a restaurant. */
export function isValidCreateRestaurantDTO(data: unknown): data is CreateRestaurantDTO {
  if (!isPlainObject(data)) return false;
  return isValidDiningName(data.name);
}

/** Validates payload for updating a restaurant (name, fulfillment options, direct delivery). */
export function isValidUpdateRestaurantDTO(data: unknown): data is UpdateRestaurantDTO {
  if (!isPlainObject(data)) return false;
  const hasAny = data.name !== undefined ||
    data.offersDineIn !== undefined ||
    data.offersTakeout !== undefined ||
    data.offersDelivery !== undefined ||
    data.offersDirectDelivery !== undefined ||
    data.directDeliveryFeeCents !== undefined ||
    data.directDeliveryUrl !== undefined;
  if (!hasAny) return false;
  if (data.name !== undefined && !isValidDiningName(data.name)) return false;
  if (!isOptionalNullableBoolean(data.offersDineIn)) return false;
  if (!isOptionalNullableBoolean(data.offersTakeout)) return false;
  if (!isOptionalNullableBoolean(data.offersDelivery)) return false;
  if (
    data.offersDirectDelivery !== undefined &&
    typeof data.offersDirectDelivery !== 'boolean'
  ) {
    return false;
  }
  if (
    data.directDeliveryFeeCents !== undefined &&
    data.directDeliveryFeeCents !== null &&
    !isValidCents(data.directDeliveryFeeCents)
  ) {
    return false;
  }
  if (!isValidOptionalHttpUrl(data.directDeliveryUrl)) return false;
  return true;
}

/** Validates a dish price map keyed by order type with integer cent values. */
export function isValidDishPrices(
  value: unknown,
  allowNull = false,
): value is Partial<Record<OrderType, number | null>> {
  if (!isPlainObject(value)) return false;
  for (const [key, cents] of Object.entries(value)) {
    if (!isValidOrderType(key)) return false;
    if (allowNull && cents === null) continue;
    if (!isValidCents(cents)) return false;
  }
  return true;
}

/** Validates a dish per-provider price map keyed by provider ID with integer cent values. */
export function isValidProviderPrices(
  value: unknown,
  allowNull = false,
): value is Record<string, number | null> {
  if (!isPlainObject(value)) return false;
  for (const [providerId, cents] of Object.entries(value)) {
    if (typeof providerId !== 'string' || providerId.trim().length === 0) return false;
    if (allowNull && cents === null) continue;
    if (!isValidCents(cents)) return false;
  }
  return true;
}

/** Validates payload for creating a restaurant dish. */
export function isValidCreateRestaurantDishDTO(data: unknown): data is CreateRestaurantDishDTO {
  if (!isPlainObject(data)) return false;
  if (!isValidDiningName(data.name)) return false;
  if (data.prices !== undefined && !isValidDishPrices(data.prices)) return false;
  if (data.providerPrices !== undefined && !isValidProviderPrices(data.providerPrices)) {
    return false;
  }
  return true;
}

/** Validates payload for updating a restaurant dish name and/or prices. */
export function isValidUpdateRestaurantDishDTO(data: unknown): data is UpdateRestaurantDishDTO {
  if (!isPlainObject(data)) return false;
  if (data.name === undefined && data.prices === undefined && data.providerPrices === undefined) {
    return false;
  }
  if (data.name !== undefined && !isValidDiningName(data.name)) return false;
  if (data.prices !== undefined && !isValidDishPrices(data.prices, true)) return false;
  if (data.providerPrices !== undefined && !isValidProviderPrices(data.providerPrices, true)) {
    return false;
  }
  return true;
}
