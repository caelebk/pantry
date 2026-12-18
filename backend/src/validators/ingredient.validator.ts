import {
  CreateIngredientDTO,
  ShelfLifeInputDTO,
  UpdateIngredientDTO,
} from '../models/data-models/ingredient.model.ts';
import { isNonEmptyString, isPositiveNumber, isValidUUID } from '../utils/validators.ts';

function isValidOptionalPositiveNumber(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isValidOptionalPositiveInteger(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isValidShelfLivesInput(shelfLives: unknown): shelfLives is ShelfLifeInputDTO[] {
  if (shelfLives === undefined) return true;
  if (!Array.isArray(shelfLives)) return false;

  const seenLocations = new Set<number>();
  for (const entry of shelfLives) {
    if (!entry || typeof entry !== 'object') return false;
    const { locationId, shelfLifeDays } = entry as {
      locationId?: unknown;
      shelfLifeDays?: unknown;
    };
    if (typeof locationId !== 'number' || !Number.isInteger(locationId) || locationId <= 0) {
      return false;
    }
    if (
      typeof shelfLifeDays !== 'number' || !Number.isInteger(shelfLifeDays) || shelfLifeDays <= 0
    ) {
      return false;
    }
    if (seenLocations.has(locationId)) {
      return false;
    }
    seenLocations.add(locationId);
  }
  return true;
}

/**
 * Validate Create Ingredient (using IngredientDTO for now)
 */
export function isValidCreateIngredientDTO(data: Partial<CreateIngredientDTO>): boolean {
  if (!data) return false;
  if (!isNonEmptyString(data.name || '')) return false;

  if (data.ingredientGroupId !== undefined && !isPositiveNumber(data.ingredientGroupId)) {
    return false;
  }
  if (data.defaultUnitId === undefined || !isPositiveNumber(data.defaultUnitId)) return false;

  if (!isValidOptionalPositiveNumber(data.parLevelQuantity)) return false;
  if (!isValidOptionalPositiveInteger(data.parLevelUnitId)) return false;
  if (!isValidShelfLivesInput(data.shelfLives)) return false;

  return true;
}

/**
 * Validate Update Ingredient
 */
export function isValidUpdateIngredientDTO(data: Partial<UpdateIngredientDTO>): boolean {
  if (!data) return false;
  // For update, name must be string if provided, but usually PUT replaces the resource or we just validate what's there.
  // Assuming strict requirements similar to Create for now, or just validating properties if they exist.

  if (data.name !== undefined && !isNonEmptyString(data.name)) return false;
  if (
    data.ingredientGroupId !== undefined && data.ingredientGroupId !== null &&
    (!Number.isInteger(data.ingredientGroupId) || !isPositiveNumber(data.ingredientGroupId))
  ) {
    return false;
  }
  if (data.defaultUnitId !== undefined && !isPositiveNumber(data.defaultUnitId)) return false;

  if (!isValidOptionalPositiveNumber(data.parLevelQuantity)) return false;
  if (!isValidOptionalPositiveInteger(data.parLevelUnitId)) return false;
  if (!isValidShelfLivesInput(data.shelfLives)) return false;

  return true;
}

/**
 * Validate Reconcile Units DTO
 */
export function isValidReconcileUnitsDTO(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const body = data as { newDefaultUnitId?: unknown; items?: unknown };

  if (typeof body.newDefaultUnitId !== 'number' || !isPositiveNumber(body.newDefaultUnitId)) {
    return false;
  }
  if (!Array.isArray(body.items)) return false;

  for (const item of body.items) {
    if (!item || typeof item !== 'object') return false;
    const { id, quantity } = item as { id?: unknown; quantity?: unknown };
    if (typeof id !== 'string' || !isValidUUID(id)) return false;
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) return false;
  }

  return true;
}
