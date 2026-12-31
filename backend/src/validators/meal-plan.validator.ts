import {
  CreateMealPlanDTO,
  MealPlanQueryFilters,
  UpdateMealPlanDTO,
} from '../models/data-models/meal-plan.model.ts';
import {
  MealPlanShoppingDiffRequestDTO,
  MealPlanSyncShoppingListRequestDTO,
} from '../models/data-models/meal-plan-sync.model.ts';
import { isNonEmptyString } from '../utils/validators.ts';
import { isValidDiningOrderInput } from './dining-order.validator.ts';

export const VALID_DAYS_OF_WEEK = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export const VALID_MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'] as const;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Validates a local calendar date formatted strictly as YYYY-MM-DD. */
export function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

/** Validates a weekday name against Monday-Sunday. */
export function isValidDayOfWeek(value: unknown): value is (typeof VALID_DAYS_OF_WEEK)[number] {
  return typeof value === 'string' &&
    (VALID_DAYS_OF_WEEK as readonly string[]).includes(value);
}

/** Validates a meal type against Breakfast, Lunch, Dinner, Snacks. */
export function isValidMealType(value: unknown): value is (typeof VALID_MEAL_TYPES)[number] {
  return typeof value === 'string' && (VALID_MEAL_TYPES as readonly string[]).includes(value);
}

function isOptionalNonNegativeNumber(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function hasTruthyRecipeId(recipeId: unknown): boolean {
  return typeof recipeId === 'string' && recipeId.trim().length > 0;
}

/** Validates payload for creating a meal plan entry. */
export function isValidCreateMealPlanDTO(data: Partial<CreateMealPlanDTO>): boolean {
  if (!data || typeof data !== 'object') return false;

  const hasRecipeId = hasTruthyRecipeId(data.recipeId);
  const hasDiningOrder = data.diningOrder !== undefined && data.diningOrder !== null;
  if (hasRecipeId && hasDiningOrder) return false;

  if (hasDiningOrder) {
    if (!isValidDiningOrderInput(data.diningOrder)) return false;
    if (
      data.recipeName !== undefined &&
      data.recipeName !== null &&
      typeof data.recipeName !== 'string'
    ) {
      return false;
    }
  } else {
    if (!isNonEmptyString(data.recipeName || '')) return false;
  }

  if (!isValidMealType(data.mealType)) return false;

  const hasDate = data.plannedDate !== undefined;
  const hasDay = data.day !== undefined;
  if (!hasDate && !hasDay) return false;
  if (hasDate && !isValidCalendarDate(data.plannedDate)) return false;
  if (hasDay && !isValidDayOfWeek(data.day)) return false;

  if (!isOptionalNonNegativeNumber(data.prepTimeMinutes)) return false;
  if (!isOptionalNonNegativeNumber(data.calories)) return false;
  if (!isOptionalNonNegativeNumber(data.servings)) return false;
  if (data.cooked !== undefined && typeof data.cooked !== 'boolean') return false;

  return true;
}

/** Validates payload for updating a meal plan entry. */
export function isValidUpdateMealPlanDTO(data: Partial<UpdateMealPlanDTO>): boolean {
  if (!data || typeof data !== 'object') return false;

  const hasRecipeId = hasTruthyRecipeId(data.recipeId);
  const hasDiningOrder = data.diningOrder !== undefined && data.diningOrder !== null;
  if (hasRecipeId && hasDiningOrder) return false;

  if (hasDiningOrder && !isValidDiningOrderInput(data.diningOrder)) return false;
  if (data.recipeName !== undefined && !isNonEmptyString(data.recipeName)) return false;
  if (data.mealType !== undefined && !isValidMealType(data.mealType)) return false;
  if (data.plannedDate !== undefined && !isValidCalendarDate(data.plannedDate)) return false;
  if (data.day !== undefined && !isValidDayOfWeek(data.day)) return false;
  if (!isOptionalNonNegativeNumber(data.prepTimeMinutes)) return false;
  if (!isOptionalNonNegativeNumber(data.calories)) return false;
  if (!isOptionalNonNegativeNumber(data.servings)) return false;
  if (data.cooked !== undefined && typeof data.cooked !== 'boolean') return false;

  return true;
}

/** Parses and validates GET /api/v1/meal-plans query filters. */
export function parseMealPlanQueryFilters(query: {
  startDate?: string;
  endDate?: string;
  cooked?: string;
}): MealPlanQueryFilters | null {
  const filters: MealPlanQueryFilters = {};

  if (query.startDate !== undefined && query.startDate !== '') {
    if (!isValidCalendarDate(query.startDate)) return null;
    filters.startDate = query.startDate;
  }
  if (query.endDate !== undefined && query.endDate !== '') {
    if (!isValidCalendarDate(query.endDate)) return null;
    filters.endDate = query.endDate;
  }
  if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
    return null;
  }
  if (query.cooked !== undefined && query.cooked !== '') {
    if (query.cooked !== 'true' && query.cooked !== 'false') return null;
    filters.cooked = query.cooked === 'true';
  }

  return filters;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validates payload for POST /api/v1/meal-plans/shopping-diff. */
export function isValidShoppingDiffRequestDTO(
  data: unknown,
): data is MealPlanShoppingDiffRequestDTO {
  if (!isPlainObject(data)) return false;
  if (!isValidCalendarDate(data.startDate)) return false;
  if (!isValidCalendarDate(data.endDate)) return false;
  if (data.startDate > data.endDate) return false;
  if (data.includeCooked !== undefined && typeof data.includeCooked !== 'boolean') {
    return false;
  }
  return true;
}

/** Validates payload for POST /api/v1/meal-plans/sync-shopping-list. */
export function isValidSyncShoppingListRequestDTO(
  data: unknown,
): data is MealPlanSyncShoppingListRequestDTO {
  if (!isPlainObject(data)) return false;
  if (!Array.isArray(data.items) || data.items.length === 0) return false;

  for (const item of data.items) {
    if (!isPlainObject(item)) return false;
    if (typeof item.name !== 'string' || !isNonEmptyString(item.name)) return false;
    if (
      typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0
    ) {
      return false;
    }

    if (item.ingredientId !== undefined && item.ingredientId !== null) {
      if (typeof item.ingredientId !== 'string' || !isNonEmptyString(item.ingredientId)) {
        return false;
      }
    }

    if (item.unitId !== undefined && item.unitId !== null) {
      if (typeof item.unitId !== 'number' || !Number.isInteger(item.unitId) || item.unitId <= 0) {
        return false;
      }
    }

    if (item.storeId !== undefined && item.storeId !== null) {
      if (typeof item.storeId !== 'string' || !isNonEmptyString(item.storeId)) {
        return false;
      }
    }

    if (item.unitName !== undefined && item.unitName !== null) {
      if (typeof item.unitName !== 'string') return false;
    }

    if (item.category !== undefined && item.category !== null) {
      if (typeof item.category !== 'string') return false;
    }
  }

  return true;
}
