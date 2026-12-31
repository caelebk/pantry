import { DiningOrderDTO, DiningOrderInput } from './dining.model.ts';

export interface MealPlanDTO {
  id: string;
  day: string;
  plannedDate: string;
  mealType: string;
  recipeId?: string;
  recipeName: string;
  diningOrder?: DiningOrderDTO | null;
  prepTimeMinutes: number | null;
  calories: number | null;
  servings: number | null;
  cooked: boolean;
  cookedAt?: string | null;
  missingIngredients: string[];
  tags: string[];
  createdAt?: string;
}

export interface CreateMealPlanDTO {
  day?: string;
  plannedDate?: string;
  mealType: string;
  recipeId?: string;
  recipeName?: string;
  diningOrder?: DiningOrderInput | null;
  prepTimeMinutes?: number | null;
  calories?: number | null;
  servings?: number | null;
  cooked?: boolean;
  cookedAt?: string | null;
  missingIngredients?: string[];
  tags?: string[];
}

export interface UpdateMealPlanDTO {
  day?: string;
  plannedDate?: string;
  mealType?: string;
  recipeId?: string;
  recipeName?: string;
  diningOrder?: DiningOrderInput | null;
  prepTimeMinutes?: number | null;
  calories?: number | null;
  servings?: number | null;
  cooked?: boolean;
  cookedAt?: string | null;
  missingIngredients?: string[];
  tags?: string[];
}

export interface MealPlanQueryFilters {
  startDate?: string;
  endDate?: string;
  cooked?: boolean;
}
