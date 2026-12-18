import { ShoppingListItemDTO } from './shopping-list.model.ts';

export interface MealPlanShoppingDiffRequestDTO {
  startDate: string;
  endDate: string;
  includeCooked?: boolean;
}

export interface MealPlanShoppingDiffItemDTO {
  ingredientId: string;
  ingredientName: string;
  ingredientGroupId: number | null;
  ingredientGroupName: string | null;
  unitId: number | null;
  unitName: string;
  unitShortName?: string;
  requiredQuantity: number;
  onHandQuantity: number;
  alreadyOnListQuantity: number;
  missingQuantity: number;
  suggestedStoreId: string | null;
}

export interface MealPlanShoppingDiffResponseDTO {
  startDate: string;
  endDate: string;
  mealPlanCount: number;
  items: MealPlanShoppingDiffItemDTO[];
}

export interface MealPlanSyncShoppingListItemDTO {
  name: string;
  quantity: number;
  ingredientId?: string | null;
  unitId?: number | null;
  unitName?: string | null;
  category?: string | null;
  storeId?: string | null;
}

export interface MealPlanSyncShoppingListRequestDTO {
  items: MealPlanSyncShoppingListItemDTO[];
}

export interface MealPlanSyncShoppingListResponseDTO {
  addedCount: number;
  mergedCount: number;
  items: ShoppingListItemDTO[];
}
