import { IngredientItemDTO } from './ingredient-item.model.ts';
import { LowStockIngredientDTO } from './ingredient.model.ts';

export interface CookPreviewRequestDTO {
  servingsMultiplier?: number;
}

export interface CookPreviewItemDTO {
  ingredientId: string;
  ingredientName: string;
  requiredQuantity: number;
  requiredUnitId: number | null;
  requiredUnitName: string;
  requiredUnitShortName?: string;
  itemId: string;
  itemLabel: string;
  locationId: number;
  locationName?: string;
  expirationDate: string | null;
  availableQuantity: number;
  deductQuantity: number;
  itemUnitId: number;
  itemUnitName: string;
  itemUnitShortName?: string;
  selected: boolean;
}

export interface CookMissingIngredientDTO {
  ingredientId: string;
  ingredientName: string;
  requiredQuantity: number;
  coveredQuantity: number;
  shortfallQuantity: number;
  unitId: number | null;
  unitName: string;
  unitShortName?: string;
  reason: 'missing' | 'insufficient' | 'unconvertible';
}

export interface CookPreviewResponseDTO {
  recipeId: string;
  recipeName: string;
  baseServings: number | null;
  servingsMultiplier: number;
  deductions: CookPreviewItemDTO[];
  missingIngredients: CookMissingIngredientDTO[];
}

export interface CookDeductionInputDTO {
  itemId: string;
  quantity: number;
}

export interface CookLeftoverInputDTO {
  enabled: boolean;
  label?: string;
  quantity?: number;
  unitId?: number;
  locationId?: number;
  expirationDate?: string | null;
  ingredientId?: string | null;
}

export interface CookRecipeRequestDTO {
  servingsMultiplier?: number;
  deductions: CookDeductionInputDTO[];
  mealPlanId?: string | null;
  leftover?: CookLeftoverInputDTO | null;
}

export interface CookAppliedDeductionDTO {
  itemId: string;
  ingredientId: string | null;
  label: string;
  deductedQuantity: number;
  remainingQuantity: number;
  deleted: boolean;
  unitId: number;
}

export interface CookRecipeResponseDTO {
  logId: string;
  recipeId: string;
  mealPlanId: string | null;
  servingsMultiplier: number;
  cookedAt: string;
  deductions: CookAppliedDeductionDTO[];
  leftoverItem: IngredientItemDTO | null;
  lowStockIngredients: LowStockIngredientDTO[];
}
