export interface RecipeIngredientDTO {
  recipeId?: string;
  ingredientId: string;
  quantity: number;
  unitId?: number | null;
  ingredientOrder?: number;
}

export interface RecipeStepDTO {
  id?: string;
  recipeId?: string;
  stepNumber: number;
  instructionText: string;
  imageUrl?: string;
  timerSeconds?: number;
  textareaHeight?: number;
}

import { UserAudit } from '@models/audit.model';

export type RecipeSortMode = 'use_it_up' | 'availability' | 'name';

export interface Recipe {
  id: string;
  name: string;
  description?: string;
  difficultyId?: number;
  difficulty?: string;
  servings?: number;
  prepTime?: number;
  cookTime?: number;
  imageUrl?: string;
  photoId?: string | null;
  photoUrl?: string | null;
  tags?: string[];
  ingredients?: RecipeIngredientDTO[];
  steps?: RecipeStepDTO[];
  expiringMatchCount?: number;
  soonestExpiringDays?: number | null;
  useItUpScore?: number;
  createdAt?: Date;
  updatedAt?: Date;
  createdBy?: UserAudit;
  updatedBy?: UserAudit;
}

export type AvailableRecipe = Recipe;

export interface CreateRecipeDTO {
  name: string;
  description?: string;
  difficultyId?: number;
  servings?: number;
  prepTime?: number;
  cookTime?: number;
  imageUrl?: string;
  photoId?: string | null;
  ingredients?: {
    ingredientId: string;
    quantity: number;
    unitId?: number;
  }[];
  steps?: {
    stepNumber: number;
    instructionText: string;
    timerSeconds?: number;
  }[];
}
