/**
 * Ingredient Category Database Schema
 */
export interface IngredientCategoryRow {
  id: number;
  kitchen_id: string;
  name: string;
  icon: string | null;
  color: string | null;
  description: string | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  updated_by?: string | null;
}

// Legacy Aliases
export type NutrientGroupRow = IngredientCategoryRow;
export type NutrientTypeRow = IngredientCategoryRow;
