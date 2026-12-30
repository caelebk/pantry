/**
 * Ingredient Category Data Models
 */

export interface IngredientCategoryDTO {
  id: number;
  name: string;
  icon?: string;
  color?: string;
  description?: string;
}

export interface CreateIngredientCategoryDTO {
  name: string;
  icon?: string;
  color?: string;
  description?: string;
}

export interface UpdateIngredientCategoryDTO {
  name?: string;
  icon?: string | null;
  color?: string | null;
  description?: string | null;
}

// Legacy Aliases
export type NutrientGroupDTO = IngredientCategoryDTO;
export type NutrientTypeDTO = IngredientCategoryDTO;
