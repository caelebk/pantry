import { ShoppingItem } from './shopping-list.model';

export interface MealPlanShoppingDiffRequest {
  startDate: string;
  endDate: string;
  includeCooked?: boolean;
}

export interface MealPlanShoppingDiffItem {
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

export interface MealPlanShoppingDiffResponse {
  startDate: string;
  endDate: string;
  mealPlanCount: number;
  items: MealPlanShoppingDiffItem[];
}

export interface MealPlanSyncShoppingListItem {
  name: string;
  quantity: number;
  ingredientId?: string | null;
  unitId?: number | null;
  unitName?: string | null;
  category?: string | null;
  storeId?: string | null;
}

export interface MealPlanSyncShoppingListRequest {
  items: MealPlanSyncShoppingListItem[];
}

export interface MealPlanSyncShoppingListResponse {
  addedCount: number;
  mergedCount: number;
  items: ShoppingItem[];
}
