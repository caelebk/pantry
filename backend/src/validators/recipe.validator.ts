import { CreateRecipeDTO, UpdateRecipeDTO } from '../models/data-models/recipe.model.ts';
import {
  isNonEmptyString,
  isNonNegativeNumber,
  isPositiveNumber,
  isValidUUID,
} from '../utils/validators.ts';

export function isValidCreateRecipeDTO(data: Partial<CreateRecipeDTO>): boolean {
  if (!data || typeof data !== 'object') return false;
  if (!isNonEmptyString(data.name || '')) return false;

  if (data.servings !== undefined && !isPositiveNumber(data.servings)) return false;
  if (data.prepTime !== undefined && !isNonNegativeNumber(data.prepTime)) return false;
  if (data.cookTime !== undefined && !isNonNegativeNumber(data.cookTime)) return false;
  if (data.difficultyId !== undefined && !isPositiveNumber(data.difficultyId)) return false;
  if (
    data.photoId !== undefined &&
    data.photoId !== null &&
    (typeof data.photoId !== 'string' || !isValidUUID(data.photoId))
  ) {
    return false;
  }

  if (data.ingredients !== undefined) {
    if (!Array.isArray(data.ingredients)) return false;
    const seenIngredientIds = new Set<string>();
    for (const ing of data.ingredients) {
      if (!ing || typeof ing !== 'object') return false;
      if (!isValidUUID(ing.ingredientId)) return false;
      if (seenIngredientIds.has(ing.ingredientId)) return false;
      seenIngredientIds.add(ing.ingredientId);
      if (typeof ing.quantity !== 'number' || isNaN(ing.quantity) || ing.quantity <= 0) {
        return false;
      }
      if (ing.unitId !== undefined && ing.unitId !== null && !isPositiveNumber(ing.unitId)) {
        return false;
      }
    }
  }

  if (data.steps !== undefined) {
    if (!Array.isArray(data.steps)) return false;
    for (const step of data.steps) {
      if (!step || typeof step !== 'object') return false;
      const text = step.instructionText ??
        (step as unknown as { instruction_text?: string }).instruction_text;
      if (!isNonEmptyString(text || '')) return false;
    }
  }

  return true;
}

export function isValidUpdateRecipeDTO(data: Partial<UpdateRecipeDTO>): boolean {
  if (!data || typeof data !== 'object') return false;
  if (data.name !== undefined && !isNonEmptyString(data.name)) return false;
  if (data.servings !== undefined && !isPositiveNumber(data.servings)) return false;
  if (data.prepTime !== undefined && !isNonNegativeNumber(data.prepTime)) return false;
  if (data.cookTime !== undefined && !isNonNegativeNumber(data.cookTime)) return false;
  if (data.difficultyId !== undefined && data.difficultyId !== null) {
    if (!Number.isInteger(data.difficultyId) || data.difficultyId <= 0) return false;
  }
  if (data.ingredients !== undefined) {
    if (!Array.isArray(data.ingredients)) return false;
    const seenIngredientIds = new Set<string>();
    for (const ing of data.ingredients) {
      if (!isValidUUID(ing.ingredientId)) return false;
      if (seenIngredientIds.has(ing.ingredientId)) return false;
      seenIngredientIds.add(ing.ingredientId);
      if (!isPositiveNumber(ing.quantity)) return false;
    }
  }
  if (data.steps !== undefined) {
    if (!Array.isArray(data.steps)) return false;
    for (const step of data.steps) {
      const text = typeof step === 'string' ? step : step?.instructionText;
      if (!isNonEmptyString(text || '')) return false;
    }
  }
  if (
    data.photoId !== undefined &&
    data.photoId !== null &&
    (typeof data.photoId !== 'string' || !isValidUUID(data.photoId))
  ) {
    return false;
  }

  return true;
}
