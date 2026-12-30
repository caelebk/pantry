import { HttpClient } from '@angular/common/http';
import { inject, Injectable, Injector } from '@angular/core';
import {
  BarcodeLookupResponseDTO,
  IngredientBarcodeDTO,
  SaveBarcodeMappingDTO,
} from '@models/barcode.model';
import { ApiResponse } from '@models/http.model';
import { IngredientGroup } from '@models/ingredient-group.model';
import {
  CreateIngredientDTO,
  Ingredient,
  IngredientDTO,
  IngredientShelfLife,
  IngredientShelfLifeDTO,
  LowStockIngredientDTO,
  SuggestedExpiryDTO,
  UpdateIngredientDTO,
} from '@models/ingredient.model';
import { SubstitutionSuggestion } from '@models/inventory.models';
import { Unit } from '@models/unit.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { forkJoin, Observable } from 'rxjs';
import { map, shareReplay, tap } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';
import { IngredientGroupService } from './ingredient-group.service';
import { ItemService } from './item.service';
import { UnitService } from './unit.service';

import { IngredientItemDTO } from '@models/items.model';

@Injectable({
  providedIn: 'root',
})
export class IngredientService {
  private readonly http = inject(HttpClient);
  private readonly injector = inject(Injector);
  private readonly authService = inject(AuthService);
  private readonly ingredientGroupService = inject(IngredientGroupService);
  private readonly unitService = inject(UnitService);
  private readonly apiUrl = '/api/v1/ingredients';
  private ingredientsCache$?: Observable<Ingredient[]>;
  private cacheKitchenId?: string;

  private get activeKitchenId(): string {
    return this.authService.activeKitchen()?.id ?? '';
  }

  getIngredients(): Observable<Ingredient[]> {
    const kitchenId = this.activeKitchenId;
    if (!this.ingredientsCache$ || this.cacheKitchenId !== kitchenId) {
      this.cacheKitchenId = kitchenId;
      this.ingredientsCache$ = forkJoin({
        ingredients: this.http
          .get<ApiResponse<IngredientDTO[]>>(this.apiUrl)
          .pipe(mapResponseData<IngredientDTO[]>()),
        groups: this.ingredientGroupService.getIngredientGroups(),
        units: this.unitService.getUnits(),
      }).pipe(
        map(({ ingredients, groups, units }) => {
          const groupMap = new Map(groups.map((g: IngredientGroup) => [g.id, g]));
          const unitMap = new Map(units.map((u: Unit) => [u.id, u]));

          return ingredients.map((dto: IngredientDTO) =>
            this.mapDtoToIngredient(dto, groupMap, unitMap),
          );
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
    }
    return this.ingredientsCache$;
  }

  getIngredientById(id: string): Observable<Ingredient> {
    return forkJoin({
      ingredient: this.http
        .get<ApiResponse<IngredientDTO>>(`${this.apiUrl}/${id}`)
        .pipe(mapResponseData<IngredientDTO>()),
      groups: this.ingredientGroupService.getIngredientGroups(),
      units: this.unitService.getUnits(),
    }).pipe(
      map(({ ingredient, groups, units }) => {
        const groupMap = new Map(groups.map((g: IngredientGroup) => [g.id, g]));
        const unitMap = new Map(units.map((u: Unit) => [u.id, u]));
        return this.mapDtoToIngredient(ingredient, groupMap, unitMap);
      }),
    );
  }

  private mapDtoToIngredient(
    dto: IngredientDTO,
    groupMap: Map<number, IngredientGroup>,
    unitMap: Map<number, Unit>,
  ): Ingredient {
    const groupObj = dto.ingredientGroupId ? groupMap.get(dto.ingredientGroupId) : undefined;
    const shelfLives: IngredientShelfLife[] | undefined = dto.shelfLives?.map(
      (s: IngredientShelfLifeDTO) => ({
        id: s.id,
        locationId: s.locationId,
        locationName: s.locationName,
        shelfLifeDays: s.shelfLifeDays,
        createdAt: s.createdAt ? new Date(s.createdAt) : undefined,
        updatedAt: s.updatedAt ? new Date(s.updatedAt) : undefined,
      }),
    );

    return {
      id: dto.id,
      name: dto.name,
      ingredientGroup: groupObj,
      category: groupObj,
      defaultUnit: dto.defaultUnitId ? unitMap.get(dto.defaultUnitId) : undefined,
      parLevelQuantity: dto.parLevelQuantity ?? null,
      parLevelUnit: dto.parLevelUnitId ? unitMap.get(dto.parLevelUnitId) : undefined,
      shelfLives,
      createdAt: dto.createdAt ? new Date(dto.createdAt) : undefined,
      updatedAt: dto.updatedAt ? new Date(dto.updatedAt) : undefined,
      createdBy: dto.createdBy,
      updatedBy: dto.updatedBy,
    };
  }

  getLowStockIngredients(): Observable<LowStockIngredientDTO[]> {
    return this.http
      .get<ApiResponse<LowStockIngredientDTO[]>>(`${this.apiUrl}/low-stock`)
      .pipe(mapResponseData<LowStockIngredientDTO[]>());
  }

  getSuggestedExpiry(
    ingredientId: string,
    locationId: number,
    baseDate?: string,
  ): Observable<SuggestedExpiryDTO | null> {
    const params: Record<string, string> = { locationId: String(locationId) };
    if (baseDate) {
      params['baseDate'] = baseDate;
    }
    return this.http
      .get<ApiResponse<SuggestedExpiryDTO | null>>(
        `${this.apiUrl}/${ingredientId}/suggested-expiry`,
        {
          params,
        },
      )
      .pipe(mapResponseData<SuggestedExpiryDTO | null>());
  }

  createIngredient(dto: CreateIngredientDTO): Observable<IngredientDTO> {
    return this.http.post<ApiResponse<IngredientDTO>>(this.apiUrl, dto).pipe(
      mapResponseData<IngredientDTO>(),
      tap(() => this.clearIngredientsCache()),
    );
  }

  updateIngredient(id: string, dto: UpdateIngredientDTO): Observable<IngredientDTO> {
    return this.http.put<ApiResponse<IngredientDTO>>(`${this.apiUrl}/${id}`, dto).pipe(
      mapResponseData<IngredientDTO>(),
      tap(() => this.clearIngredientsCache()),
    );
  }

  deleteIngredient(id: string): Observable<boolean> {
    return this.http.delete<ApiResponse<boolean>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<boolean>(),
      tap(() => this.clearIngredientsCache()),
    );
  }

  getSubstitutions(id: string): Observable<SubstitutionSuggestion[]> {
    return this.http
      .get<ApiResponse<SubstitutionSuggestion[]>>(`${this.apiUrl}/${id}/substitutions`)
      .pipe(mapResponseData<SubstitutionSuggestion[]>());
  }

  getItemsByIngredientId(id: string): Observable<IngredientItemDTO[]> {
    return this.http
      .get<ApiResponse<IngredientItemDTO[]>>(`${this.apiUrl}/${id}/items`)
      .pipe(mapResponseData<IngredientItemDTO[]>());
  }

  reconcileIngredientUnit(
    id: string,
    newDefaultUnitId: number,
    items: { id: string; quantity: number }[],
  ): Observable<IngredientDTO> {
    return this.http
      .post<ApiResponse<IngredientDTO>>(`${this.apiUrl}/${id}/reconcile-units`, {
        newDefaultUnitId,
        items,
      })
      .pipe(
        mapResponseData<IngredientDTO>(),
        tap(() => {
          this.clearIngredientsCache();
          try {
            this.injector.get(ItemService, null, { optional: true })?.invalidateCache();
          } catch {
            // Ignore in isolated unit test environments without ItemService
          }
        }),
      );
  }

  lookupBarcode(code: string): Observable<BarcodeLookupResponseDTO> {
    const encoded = encodeURIComponent(code.trim());
    return this.http
      .get<ApiResponse<BarcodeLookupResponseDTO>>(`${this.apiUrl}/by-barcode/${encoded}`)
      .pipe(mapResponseData<BarcodeLookupResponseDTO>());
  }

  saveBarcodeMapping(
    ingredientId: string,
    dto: SaveBarcodeMappingDTO,
  ): Observable<IngredientBarcodeDTO> {
    return this.http
      .post<
        ApiResponse<IngredientBarcodeDTO>
      >(`${this.apiUrl}/${encodeURIComponent(ingredientId)}/barcodes`, dto)
      .pipe(mapResponseData<IngredientBarcodeDTO>());
  }

  invalidateCache(): void {
    this.clearIngredientsCache();
  }

  private clearIngredientsCache(): void {
    this.ingredientsCache$ = undefined;
  }
}
