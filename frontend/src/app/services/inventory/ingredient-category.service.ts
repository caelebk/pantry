import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import {
  CreateIngredientCategoryPayload,
  IngredientCategory,
  UpdateIngredientCategoryPayload,
} from '@models/ingredient-category.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable, throwError } from 'rxjs';
import { catchError, shareReplay, tap } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';

@Injectable({
  providedIn: 'root',
})
export class IngredientCategoryService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly apiUrl = '/api/v1/ingredient-categories';
  private categoriesCache$?: Observable<IngredientCategory[]>;
  private cacheKitchenId?: string;

  private get activeKitchenId(): string {
    return this.authService.activeKitchen()?.id ?? '';
  }

  invalidateCache(): void {
    this.categoriesCache$ = undefined;
  }

  getIngredientCategories(): Observable<IngredientCategory[]> {
    const kitchenId = this.activeKitchenId;
    if (!this.categoriesCache$ || this.cacheKitchenId !== kitchenId) {
      this.cacheKitchenId = kitchenId;
      this.categoriesCache$ = this.http.get<ApiResponse<IngredientCategory[]>>(this.apiUrl).pipe(
        mapResponseData<IngredientCategory[]>(),
        catchError((err) => {
          this.categoriesCache$ = undefined;
          return throwError(() => err);
        }),
        shareReplay(1),
      );
    }
    return this.categoriesCache$;
  }

  getIngredientCategoryById(id: number): Observable<IngredientCategory> {
    return this.http
      .get<ApiResponse<IngredientCategory>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<IngredientCategory>());
  }

  createIngredientCategory(
    payload: CreateIngredientCategoryPayload,
  ): Observable<IngredientCategory> {
    return this.http.post<ApiResponse<IngredientCategory>>(this.apiUrl, payload).pipe(
      mapResponseData<IngredientCategory>(),
      tap(() => this.invalidateCache()),
    );
  }

  updateIngredientCategory(
    id: number,
    payload: UpdateIngredientCategoryPayload,
  ): Observable<IngredientCategory> {
    return this.http.put<ApiResponse<IngredientCategory>>(`${this.apiUrl}/${id}`, payload).pipe(
      mapResponseData<IngredientCategory>(),
      tap(() => this.invalidateCache()),
    );
  }

  deleteIngredientCategory(id: number): Observable<{ deleted: boolean }> {
    return this.http.delete<ApiResponse<{ deleted: boolean }>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<{ deleted: boolean }>(),
      tap(() => this.invalidateCache()),
    );
  }
}
