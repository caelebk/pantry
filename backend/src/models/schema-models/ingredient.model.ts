/**
 * Ingredient Database Schema (SQLite returns dates as strings)
 */
export interface IngredientRow {
  id: string; // UUID
  name: string;
  ingredient_group_id: number | null;
  default_unit_id: number | null;
  par_level_quantity?: number | null;
  par_level_unit_id?: number | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
}

export interface IngredientShelfLifeRow {
  id: string;
  kitchen_id: string;
  ingredient_id: string;
  location_id: number;
  location_name?: string | null;
  shelf_life_days: number;
  created_at: string;
  updated_at: string;
}
