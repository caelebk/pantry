/**
 * Recipe Import DTOs (URL JSON-LD / AI extraction and Cookbook Photo AI extraction).
 */

export type RecipeImportMode = 'url' | 'photo';
export type RecipeImportExtractionMethod = 'json_ld' | 'ai_url' | 'ai_photo';
export type RecipeDifficultyLabel = 'Easy' | 'Medium' | 'Hard';

export interface ImportRecipeRequestDTO {
  mode: RecipeImportMode;
  url?: string;
  mediaId?: string;
  providerId?: string;
}

export interface ImportedRecipeIngredientDTO {
  rawText: string;
  quantity: number | null;
  unitId: number | null;
  unitName: string | null;
  ingredientId: string | null;
  ingredientName: string | null;
  matchConfidence: number;
  suggestedNewIngredientName: string | null;
}

export interface ImportedRecipeDraftDTO {
  name: string;
  description: string;
  servings: number | null;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  difficulty: RecipeDifficultyLabel | null;
  sourceUrl?: string;
  photoId?: string;
  ingredients: ImportedRecipeIngredientDTO[];
  steps: string[];
  extractionMethod: RecipeImportExtractionMethod;
}
