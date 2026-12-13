import {
  CookPreviewRequestDTO,
  CookRecipeRequestDTO,
} from '../models/data-models/cooking.model.ts';
import { isNonEmptyString, isValidDate, isValidUUID } from '../utils/validators.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isValidCookPreviewDTO(data: unknown): data is CookPreviewRequestDTO {
  if (!isPlainObject(data)) return false;
  if (data.servingsMultiplier !== undefined && !isFinitePositive(data.servingsMultiplier)) {
    return false;
  }
  return true;
}

export function isValidCookRecipeDTO(data: unknown): data is CookRecipeRequestDTO {
  if (!isPlainObject(data)) return false;

  if (data.servingsMultiplier !== undefined && !isFinitePositive(data.servingsMultiplier)) {
    return false;
  }

  if (!Array.isArray(data.deductions)) return false;
  for (const item of data.deductions) {
    if (!isPlainObject(item)) return false;
    if (typeof item.itemId !== 'string' || !isValidUUID(item.itemId)) return false;
    if (!isFinitePositive(item.quantity)) return false;
  }

  if (data.mealPlanId !== undefined && data.mealPlanId !== null) {
    if (typeof data.mealPlanId !== 'string' || !isNonEmptyString(data.mealPlanId)) {
      return false;
    }
  }

  if (data.leftover !== undefined && data.leftover !== null) {
    if (!isPlainObject(data.leftover)) return false;
    if (typeof data.leftover.enabled !== 'boolean') return false;

    if (data.leftover.enabled) {
      if (
        data.leftover.label !== undefined &&
        data.leftover.label !== null &&
        typeof data.leftover.label !== 'string'
      ) {
        return false;
      }
      if (!isFinitePositive(data.leftover.quantity)) return false;
      if (!isPositiveInteger(data.leftover.unitId)) return false;
      if (!isPositiveInteger(data.leftover.locationId)) return false;

      if (
        data.leftover.expirationDate !== undefined &&
        data.leftover.expirationDate !== null &&
        data.leftover.expirationDate !== ''
      ) {
        if (typeof data.leftover.expirationDate !== 'string') return false;
        if (!isValidDate(data.leftover.expirationDate)) return false;
      }

      if (data.leftover.ingredientId !== undefined && data.leftover.ingredientId !== null) {
        if (
          typeof data.leftover.ingredientId !== 'string' ||
          !isValidUUID(data.leftover.ingredientId)
        ) {
          return false;
        }
      }
    }
  }

  return true;
}
