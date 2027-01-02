import {
  CreateDeliveryProviderDTO,
  UpdateDeliveryProviderDTO,
  UpsertRestaurantDeliveryProviderDTO,
} from '../models/data-models/delivery-provider.model.ts';
import {
  DINING_NAME_MAX_LENGTH,
  isValidCents,
  isValidDiningName,
} from './dining-order.validator.ts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_URL_LENGTH = 500;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validates an optional YYYY-MM-DD date string (or null). */
export function isValidOptionalIsoDate(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Validates an optional http/https URL string (or null/empty). */
export function isValidOptionalHttpUrl(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidOptionalFeeCents(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return isValidCents(value);
}

function isValidOptionalPercent(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function isValidOptionalShortText(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  return typeof value === 'string' && value.trim().length <= DINING_NAME_MAX_LENGTH;
}

function areDatesOrdered(startsOn: unknown, expiresOn: unknown): boolean {
  if (
    typeof startsOn === 'string' &&
    startsOn.length > 0 &&
    typeof expiresOn === 'string' &&
    expiresOn.length > 0
  ) {
    return startsOn <= expiresOn;
  }
  return true;
}

/** Validates payload for creating a delivery provider. */
export function isValidCreateDeliveryProviderDTO(
  data: unknown,
): data is CreateDeliveryProviderDTO {
  if (!isPlainObject(data)) return false;
  if (!isValidDiningName(data.name)) return false;
  if (!isValidOptionalShortText(data.subscriptionName)) return false;
  if (data.hasSubscription !== undefined && typeof data.hasSubscription !== 'boolean') return false;
  if (!isValidOptionalIsoDate(data.subscriptionStartsOn)) return false;
  if (!isValidOptionalIsoDate(data.subscriptionExpiresOn)) return false;
  if (!areDatesOrdered(data.subscriptionStartsOn, data.subscriptionExpiresOn)) return false;
  if (
    data.subscriptionAutoRenew !== undefined &&
    typeof data.subscriptionAutoRenew !== 'boolean'
  ) {
    return false;
  }
  if (!isValidOptionalFeeCents(data.defaultDeliveryFeeCents)) return false;
  if (!isValidOptionalPercent(data.defaultServiceFeePercent)) return false;
  return true;
}

/** Validates payload for updating a delivery provider. */
export function isValidUpdateDeliveryProviderDTO(
  data: unknown,
): data is UpdateDeliveryProviderDTO {
  if (!isPlainObject(data)) return false;
  const hasAny = data.name !== undefined ||
    data.subscriptionName !== undefined ||
    data.hasSubscription !== undefined ||
    data.subscriptionStartsOn !== undefined ||
    data.subscriptionExpiresOn !== undefined ||
    data.subscriptionAutoRenew !== undefined ||
    data.defaultDeliveryFeeCents !== undefined ||
    data.defaultServiceFeePercent !== undefined;
  if (!hasAny) return false;
  if (data.name !== undefined && !isValidDiningName(data.name)) return false;
  if (!isValidOptionalShortText(data.subscriptionName)) return false;
  if (data.hasSubscription !== undefined && typeof data.hasSubscription !== 'boolean') return false;
  if (!isValidOptionalIsoDate(data.subscriptionStartsOn)) return false;
  if (!isValidOptionalIsoDate(data.subscriptionExpiresOn)) return false;
  if (!areDatesOrdered(data.subscriptionStartsOn, data.subscriptionExpiresOn)) return false;
  if (
    data.subscriptionAutoRenew !== undefined &&
    typeof data.subscriptionAutoRenew !== 'boolean'
  ) {
    return false;
  }
  if (!isValidOptionalFeeCents(data.defaultDeliveryFeeCents)) return false;
  if (!isValidOptionalPercent(data.defaultServiceFeePercent)) return false;
  return true;
}

/** Validates payload for linking/updating a delivery provider on a restaurant. */
export function isValidUpsertRestaurantDeliveryProviderDTO(
  data: unknown,
): data is UpsertRestaurantDeliveryProviderDTO {
  if (!isPlainObject(data)) return false;
  if (!isValidOptionalFeeCents(data.deliveryFeeCents)) return false;
  if (
    data.waivedBySubscription !== undefined &&
    typeof data.waivedBySubscription !== 'boolean'
  ) {
    return false;
  }
  if (!isValidOptionalFeeCents(data.waiverMinSubtotalCents)) return false;
  if (!isValidOptionalHttpUrl(data.menuUrl)) return false;
  return true;
}
