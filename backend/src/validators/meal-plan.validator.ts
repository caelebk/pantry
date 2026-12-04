import {
  CreateMealPlanDTO,
  MealPlanQueryFilters,
  UpdateMealPlanDTO,
} from '../models/data-models/meal-plan.model.ts';
import { isNonEmptyString } from '../utils/validators.ts';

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

/** Validates payload for creating a meal plan entry. */
export function isValidCreateMealPlanDTO(data: Partial<CreateMealPlanDTO>): boolean {
  if (!data || typeof data !== 'object') return false;
  if (!isNonEmptyString(data.recipeName || '')) return false;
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
