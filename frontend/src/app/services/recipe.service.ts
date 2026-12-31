import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  CookPreviewResponseDTO,
  CookRecipeRequestDTO,
  CookRecipeResponseDTO,
} from '@models/cooking.model';
import { ApiResponse } from '@models/http.model';
import { AvailableRecipe, CreateRecipeDTO, Recipe, RecipeSortMode } from '@models/recipe.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable, throwError } from 'rxjs';
import { catchError, shareReplay, tap } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';

@Injectable({
  providedIn: 'root',
})
export class RecipeService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly apiUrl = '/api/v1/recipes';

  private recipesCache$?: Observable<Recipe[]>;
  private availableRecipesCache$?: Observable<Recipe[]>;
  private recipesCacheKitchenId?: string;
  private availableRecipesCacheKitchenId?: string;

  private get activeKitchenId(): string {
    return this.authService.activeKitchen()?.id ?? '';
  }

  getRecipes(): Observable<Recipe[]> {
    const kitchenId = this.activeKitchenId;
    if (!this.recipesCache$ || this.recipesCacheKitchenId !== kitchenId) {
      this.recipesCacheKitchenId = kitchenId;
      this.recipesCache$ = this.http.get<ApiResponse<Recipe[]>>(this.apiUrl).pipe(
        mapResponseData<Recipe[]>(),
        catchError((err) => {
          this.recipesCache$ = undefined;
          return throwError(() => err);
        }),
        shareReplay(1),
      );
    }
    return this.recipesCache$;
  }

  getAvailableRecipes(sort?: RecipeSortMode): Observable<AvailableRecipe[]> {
    if (sort) {
      return this.http
        .get<ApiResponse<AvailableRecipe[]>>(`${this.apiUrl}/available`, { params: { sort } })
        .pipe(mapResponseData<AvailableRecipe[]>());
    }
    const kitchenId = this.activeKitchenId;
    if (!this.availableRecipesCache$ || this.availableRecipesCacheKitchenId !== kitchenId) {
      this.availableRecipesCacheKitchenId = kitchenId;
      this.availableRecipesCache$ = this.http
        .get<ApiResponse<AvailableRecipe[]>>(`${this.apiUrl}/available`)
        .pipe(
          mapResponseData<AvailableRecipe[]>(),
          catchError((err) => {
            this.availableRecipesCache$ = undefined;
            return throwError(() => err);
          }),
          shareReplay(1),
        );
    }
    return this.availableRecipesCache$;
  }

  getRecipeById(id: string): Observable<Recipe> {
    return this.http
      .get<ApiResponse<Recipe>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<Recipe>());
  }

  invalidateCache(): void {
    this.clearCache();
  }

  private clearCache(): void {
    this.recipesCache$ = undefined;
    this.availableRecipesCache$ = undefined;
  }

  createRecipe(dto: CreateRecipeDTO): Observable<Recipe> {
    return this.http.post<ApiResponse<Recipe>>(this.apiUrl, dto).pipe(
      mapResponseData<Recipe>(),
      tap(() => this.clearCache()),
    );
  }

  updateRecipe(id: string, dto: CreateRecipeDTO): Observable<Recipe> {
    return this.http.put<ApiResponse<Recipe>>(`${this.apiUrl}/${id}`, dto).pipe(
      mapResponseData<Recipe>(),
      tap(() => this.clearCache()),
    );
  }

  deleteRecipe(id: string): Observable<boolean> {
    return this.http.delete<ApiResponse<boolean>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<boolean>(),
      tap(() => this.clearCache()),
    );
  }

  previewCook(recipeId: string, servingsMultiplier = 1): Observable<CookPreviewResponseDTO> {
    return this.http
      .post<ApiResponse<CookPreviewResponseDTO>>(`${this.apiUrl}/${recipeId}/cook-preview`, {
        servingsMultiplier,
      })
      .pipe(mapResponseData<CookPreviewResponseDTO>());
  }

  clearAvailableRecipesCache(): void {
    this.availableRecipesCache$ = undefined;
  }

  cookRecipe(recipeId: string, payload: CookRecipeRequestDTO): Observable<CookRecipeResponseDTO> {
    return this.http
      .post<ApiResponse<CookRecipeResponseDTO>>(`${this.apiUrl}/${recipeId}/cook`, payload)
      .pipe(
        mapResponseData<CookRecipeResponseDTO>(),
        tap(() => {
          this.availableRecipesCache$ = undefined;
        }),
      );
  }
}
