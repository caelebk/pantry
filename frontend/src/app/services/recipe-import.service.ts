import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable } from 'rxjs';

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

@Injectable({
  providedIn: 'root',
})
export class RecipeImportService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/v1/ai/import-recipe';

  importRecipe(request: ImportRecipeRequestDTO): Observable<ImportedRecipeDraftDTO> {
    return this.http
      .post<ApiResponse<ImportedRecipeDraftDTO>>(this.apiUrl, request)
      .pipe(mapResponseData<ImportedRecipeDraftDTO>());
  }
}
