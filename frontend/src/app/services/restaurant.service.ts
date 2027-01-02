import { HttpClient, HttpParams } from '@angular/common/http';
import { effect, inject, Injectable, signal } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import {
  CreateRestaurantDishDTO,
  CreateRestaurantDTO,
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
  UpdateRestaurantDishDTO,
  UpdateRestaurantDTO,
} from '@models/restaurant.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';

export interface DeleteOrArchiveResult {
  archived?: boolean;
  deleted?: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class RestaurantService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService, { optional: true });
  private readonly apiUrl = '/api/v1/restaurants';

  readonly restaurants = signal<RestaurantDTO[]>([]);

  private lastKitchenId: string | null = null;

  constructor() {
    if (this.authService) {
      effect(() => {
        const kitchenId = this.authService?.activeKitchen()?.id ?? null;
        if (this.lastKitchenId !== null && this.lastKitchenId !== kitchenId) {
          this.restaurants.set([]);
        }
        this.lastKitchenId = kitchenId;
      });
    }
  }

  list(includeArchived = false): Observable<RestaurantDTO[]> {
    const params = includeArchived ? new HttpParams().set('includeArchived', 'true') : undefined;
    return this.http.get<ApiResponse<RestaurantDTO[]>>(this.apiUrl, { params }).pipe(
      mapResponseData<RestaurantDTO[]>(),
      tap((items) => {
        if (!includeArchived) {
          this.restaurants.set(items);
        }
      }),
    );
  }

  getById(id: string): Observable<RestaurantDTO> {
    return this.http
      .get<ApiResponse<RestaurantDTO>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<RestaurantDTO>());
  }

  create(dto: CreateRestaurantDTO): Observable<RestaurantDTO> {
    return this.http.post<ApiResponse<RestaurantDTO>>(this.apiUrl, dto).pipe(
      mapResponseData<RestaurantDTO>(),
      tap((created) => {
        this.upsertCache(created);
      }),
    );
  }

  update(id: string, dto: UpdateRestaurantDTO): Observable<RestaurantDTO> {
    return this.http.put<ApiResponse<RestaurantDTO>>(`${this.apiUrl}/${id}`, dto).pipe(
      mapResponseData<RestaurantDTO>(),
      tap((updated) => {
        if (updated.archived) {
          this.restaurants.update((curr) => curr.filter((r) => r.id !== id));
        } else {
          this.upsertCache(updated);
        }
      }),
    );
  }

  deleteOrArchive(id: string): Observable<DeleteOrArchiveResult> {
    return this.http.delete<ApiResponse<DeleteOrArchiveResult>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<DeleteOrArchiveResult>(),
      tap(() => {
        this.restaurants.update((curr) => curr.filter((r) => r.id !== id));
      }),
    );
  }

  restore(id: string): Observable<RestaurantDTO> {
    return this.http.post<ApiResponse<RestaurantDTO>>(`${this.apiUrl}/${id}/restore`, {}).pipe(
      mapResponseData<RestaurantDTO>(),
      tap((restored) => {
        this.upsertCache(restored);
      }),
    );
  }

  listOrders(id: string, limit = 10): Observable<RestaurantOrderSummaryDTO[]> {
    const params = new HttpParams().set('limit', String(limit));
    return this.http
      .get<ApiResponse<RestaurantOrderSummaryDTO[]>>(`${this.apiUrl}/${id}/orders`, { params })
      .pipe(mapResponseData<RestaurantOrderSummaryDTO[]>());
  }

  listDishes(restaurantId: string, includeArchived = false): Observable<RestaurantDishDTO[]> {
    const params = includeArchived ? new HttpParams().set('includeArchived', 'true') : undefined;
    return this.http
      .get<ApiResponse<RestaurantDishDTO[]>>(`${this.apiUrl}/${restaurantId}/dishes`, { params })
      .pipe(mapResponseData<RestaurantDishDTO[]>());
  }

  createDish(restaurantId: string, dto: CreateRestaurantDishDTO): Observable<RestaurantDishDTO> {
    return this.http
      .post<ApiResponse<RestaurantDishDTO>>(`${this.apiUrl}/${restaurantId}/dishes`, dto)
      .pipe(mapResponseData<RestaurantDishDTO>());
  }

  updateDish(
    restaurantId: string,
    dishId: string,
    dto: UpdateRestaurantDishDTO,
  ): Observable<RestaurantDishDTO> {
    return this.http
      .put<ApiResponse<RestaurantDishDTO>>(`${this.apiUrl}/${restaurantId}/dishes/${dishId}`, dto)
      .pipe(mapResponseData<RestaurantDishDTO>());
  }

  deleteOrArchiveDish(restaurantId: string, dishId: string): Observable<DeleteOrArchiveResult> {
    return this.http
      .delete<ApiResponse<DeleteOrArchiveResult>>(`${this.apiUrl}/${restaurantId}/dishes/${dishId}`)
      .pipe(mapResponseData<DeleteOrArchiveResult>());
  }

  private upsertCache(restaurant: RestaurantDTO): void {
    this.restaurants.update((curr) => {
      const idx = curr.findIndex((r) => r.id === restaurant.id);
      if (idx === -1) {
        return [...curr, restaurant];
      }
      return curr.map((r) => (r.id === restaurant.id ? restaurant : r));
    });
  }
}
