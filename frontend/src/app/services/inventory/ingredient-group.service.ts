import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import { IngredientGroup } from '@models/ingredient-group.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable, throwError } from 'rxjs';
import { catchError, shareReplay, tap } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';

export interface CreateIngredientGroupDTO {
  name: string;
  ingredientCategoryId?: number;
}

export interface UpdateIngredientGroupDTO {
  name?: string;
  ingredientCategoryId?: number | null;
}

@Injectable({
  providedIn: 'root',
})
export class IngredientGroupService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly apiUrl = '/api/v1/ingredient-groups';
  private groupsCache$?: Observable<IngredientGroup[]>;
  private cacheKitchenId?: string;

  private get activeKitchenId(): string {
    return this.authService.activeKitchen()?.id ?? '';
  }

  getIngredientGroups(): Observable<IngredientGroup[]> {
    const kitchenId = this.activeKitchenId;
    if (!this.groupsCache$ || this.cacheKitchenId !== kitchenId) {
      this.cacheKitchenId = kitchenId;
      this.groupsCache$ = this.http.get<ApiResponse<IngredientGroup[]>>(this.apiUrl).pipe(
        mapResponseData<IngredientGroup[]>(),
        catchError((err) => {
          this.groupsCache$ = undefined;
          return throwError(() => err);
        }),
        shareReplay(1),
      );
    }
    return this.groupsCache$;
  }

  getIngredientGroupById(id: number): Observable<IngredientGroup> {
    return this.http
      .get<ApiResponse<IngredientGroup>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<IngredientGroup>());
  }

  createIngredientGroup(dto: CreateIngredientGroupDTO): Observable<IngredientGroup> {
    return this.http.post<ApiResponse<IngredientGroup>>(this.apiUrl, dto).pipe(
      mapResponseData<IngredientGroup>(),
      tap(() => {
        this.groupsCache$ = undefined;
      }),
    );
  }

  updateIngredientGroup(id: number, dto: UpdateIngredientGroupDTO): Observable<IngredientGroup> {
    return this.http.put<ApiResponse<IngredientGroup>>(`${this.apiUrl}/${id}`, dto).pipe(
      mapResponseData<IngredientGroup>(),
      tap(() => {
        this.groupsCache$ = undefined;
      }),
    );
  }

  invalidateCache(): void {
    this.groupsCache$ = undefined;
  }

  deleteIngredientGroup(id: number): Observable<boolean> {
    return this.http.delete<ApiResponse<boolean>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<boolean>(),
      tap(() => {
        this.groupsCache$ = undefined;
      }),
    );
  }
}
