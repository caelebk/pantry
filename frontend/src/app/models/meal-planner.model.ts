import { DiningOrderDTO } from './dining.model';

export type DayOfWeek =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';
export type MealType = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snacks';
export type MealPlannerViewMode = 'week' | 'history';
export type MealHistoryFilter = 'all' | 'cooked' | 'uncooked';

export interface PlannedMeal {
  id: string;
  day: DayOfWeek;
  plannedDate: string;
  mealType: MealType;
  recipeId: string;
  recipeName: string;
  diningOrder?: DiningOrderDTO | null;
  recipeImage?: string;
  prepTimeMinutes?: number | null;
  calories?: number | null;
  servings?: number | null;
  cooked: boolean;
  cookedAt?: string | null;
  missingIngredients: string[];
  tags?: string[];
  createdAt?: string;
}

export interface MealPlanDay {
  day: DayOfWeek;
  dateStr: string;
  meals: PlannedMeal[];
  totalCalories?: number;
}
