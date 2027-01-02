import {
  ChargeKind,
  DiningOrderChargeDTO,
  DiningOrderInput,
  DiningOrderItemDTO,
  DiningOrderSource,
  OrderType,
} from '../models/data-models/dining.model.ts';

export const VALID_ORDER_TYPES = ['restaurant', 'takeout', 'delivery'] as const;

export const VALID_CHARGE_KINDS = [
  'tax',
  'tip',
  'delivery_fee',
  'service_fee',
  'small_order_fee',
  'bag_fee',
  'utensil_fee',
  'discount',
  'adjustment',
  'other',
] as const;

export const VALID_DINING_ORDER_SOURCES = ['manual', 'receipt_scan'] as const;

export const DINING_NAME_MAX_LENGTH = 120;
export const DINING_NOTES_MAX_LENGTH = 1000;
export const DINING_MAX_CENTS = 10_000_000;
export const DINING_MIN_QUANTITY = 1;
export const DINING_MAX_QUANTITY = 99;
export const DINING_MAX_ITEMS = 50;
export const DINING_MAX_CHARGES = 20;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validates a trimmed name between 1 and 120 characters. */
export function isValidDiningName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= DINING_NAME_MAX_LENGTH;
}

/** Validates an integer amount in cents between 0 and 10,000,000. */
export function isValidCents(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= DINING_MAX_CENTS
  );
}

function isOptionalNonEmptyId(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'string' && value.trim().length > 0;
}

/** Validates an order type against restaurant, takeout, delivery. */
export function isValidOrderType(value: unknown): value is OrderType {
  return typeof value === 'string' && (VALID_ORDER_TYPES as readonly string[]).includes(value);
}

/** Validates a charge kind against allowed dining charge kinds. */
export function isValidChargeKind(value: unknown): value is ChargeKind {
  return typeof value === 'string' && (VALID_CHARGE_KINDS as readonly string[]).includes(value);
}

/** Validates a dining order source against manual, receipt_scan. */
export function isValidDiningOrderSource(value: unknown): value is DiningOrderSource {
  return (
    typeof value === 'string' &&
    (VALID_DINING_ORDER_SOURCES as readonly string[]).includes(value)
  );
}

/** Validates a single dining order dish item payload. */
export function isValidDiningOrderItem(value: unknown): value is DiningOrderItemDTO {
  if (!isPlainObject(value)) return false;
  if (!isOptionalNonEmptyId(value.id)) return false;
  if (!isOptionalNonEmptyId(value.dishId)) return false;
  if (!isValidDiningName(value.name)) return false;
  if (!isValidCents(value.unitPriceCents)) return false;
  if (
    typeof value.quantity !== 'number' ||
    !Number.isInteger(value.quantity) ||
    value.quantity < DINING_MIN_QUANTITY ||
    value.quantity > DINING_MAX_QUANTITY
  ) {
    return false;
  }
  return true;
}

/** Validates a single dining order charge row payload. */
export function isValidDiningOrderCharge(value: unknown): value is DiningOrderChargeDTO {
  if (!isPlainObject(value)) return false;
  if (!isOptionalNonEmptyId(value.id)) return false;
  if (!isValidChargeKind(value.kind)) return false;

  if (value.kind === 'other') {
    if (!isValidDiningName(value.label)) return false;
  } else if (value.label !== undefined && value.label !== null) {
    if (typeof value.label !== 'string' || value.label.trim().length > DINING_NAME_MAX_LENGTH) {
      return false;
    }
  }

  if (!isValidCents(value.amountCents)) return false;

  if (value.ratePercent !== undefined && value.ratePercent !== null) {
    if (
      typeof value.ratePercent !== 'number' ||
      !Number.isFinite(value.ratePercent) ||
      value.ratePercent < 0 ||
      value.ratePercent > 100
    ) {
      return false;
    }
  }

  return true;
}

/** Validates a nested diningOrder input payload. */
export function isValidDiningOrderInput(value: unknown): value is DiningOrderInput {
  if (!isPlainObject(value)) return false;
  if (!isOptionalNonEmptyId(value.restaurantId)) return false;
  if (!isValidDiningName(value.restaurantName)) return false;
  if (!isValidOrderType(value.orderType)) return false;
  if (!isOptionalNonEmptyId(value.deliveryProviderId)) return false;
  if (value.isDirectDelivery !== undefined && typeof value.isDirectDelivery !== 'boolean') {
    return false;
  }

  if (value.items !== undefined) {
    if (!Array.isArray(value.items) || value.items.length > DINING_MAX_ITEMS) return false;
    if (!value.items.every(isValidDiningOrderItem)) return false;
  }

  if (value.charges !== undefined) {
    if (!Array.isArray(value.charges) || value.charges.length > DINING_MAX_CHARGES) return false;
    if (!value.charges.every(isValidDiningOrderCharge)) return false;
  }

  if (value.totalCents !== undefined && value.totalCents !== null) {
    if (!isValidCents(value.totalCents)) return false;
  }

  if (!isOptionalNonEmptyId(value.receiptPhotoId)) return false;

  if (value.source !== undefined && !isValidDiningOrderSource(value.source)) return false;

  if (value.notes !== undefined && value.notes !== null) {
    if (typeof value.notes !== 'string' || value.notes.length > DINING_NOTES_MAX_LENGTH) {
      return false;
    }
  }

  return true;
}
