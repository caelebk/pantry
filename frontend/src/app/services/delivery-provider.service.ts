import { HttpClient, HttpParams } from '@angular/common/http';
import { effect, inject, Injectable, signal } from '@angular/core';
import {
  CreateDeliveryProviderDTO,
  DeliveryProviderDTO,
  RestaurantDeliveryProviderDTO,
  UpdateDeliveryProviderDTO,
  UpsertRestaurantDeliveryProviderDTO,
} from '@models/delivery-provider.model';
import { ApiResponse } from '@models/http.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';
import { DeleteOrArchiveResult } from './restaurant.service';

@Injectable({
  providedIn: 'root',
})
export class DeliveryProviderService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService, { optional: true });
  private readonly apiUrl = '/api/v1/delivery-providers';
  private readonly restaurantsUrl = '/api/v1/restaurants';

  readonly providers = signal<DeliveryProviderDTO[]>([]);

  private lastKitchenId: string | null = null;

  constructor() {
    if (this.authService) {
      effect(() => {
        const kitchenId = this.authService?.activeKitchen()?.id ?? null;
        if (this.lastKitchenId !== null && this.lastKitchenId !== kitchenId) {
          this.providers.set([]);
        }
        this.lastKitchenId = kitchenId;
      });
    }
  }

  list(includeArchived = false): Observable<DeliveryProviderDTO[]> {
    const params = includeArchived ? new HttpParams().set('includeArchived', 'true') : undefined;
    return this.http.get<ApiResponse<DeliveryProviderDTO[]>>(this.apiUrl, { params }).pipe(
      mapResponseData<DeliveryProviderDTO[]>(),
      tap((items) => {
        if (!includeArchived) {
          this.providers.set(items);
        }
      }),
    );
  }

  getById(id: string): Observable<DeliveryProviderDTO> {
    return this.http
      .get<ApiResponse<DeliveryProviderDTO>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<DeliveryProviderDTO>());
  }

  create(dto: CreateDeliveryProviderDTO): Observable<DeliveryProviderDTO> {
    return this.http.post<ApiResponse<DeliveryProviderDTO>>(this.apiUrl, dto).pipe(
      mapResponseData<DeliveryProviderDTO>(),
      tap((created) => {
        this.upsertCache(created);
      }),
    );
  }

  update(id: string, dto: UpdateDeliveryProviderDTO): Observable<DeliveryProviderDTO> {
    return this.http.put<ApiResponse<DeliveryProviderDTO>>(`${this.apiUrl}/${id}`, dto).pipe(
      mapResponseData<DeliveryProviderDTO>(),
      tap((updated) => {
        if (updated.archived) {
          this.providers.update((curr) => curr.filter((p) => p.id !== id));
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
        this.providers.update((curr) => curr.filter((p) => p.id !== id));
      }),
    );
  }

  restore(id: string): Observable<DeliveryProviderDTO> {
    return this.http
      .post<ApiResponse<DeliveryProviderDTO>>(`${this.apiUrl}/${id}/restore`, {})
      .pipe(
        mapResponseData<DeliveryProviderDTO>(),
        tap((restored) => {
          this.upsertCache(restored);
        }),
      );
  }

  listForRestaurant(restaurantId: string): Observable<RestaurantDeliveryProviderDTO[]> {
    return this.http
      .get<
        ApiResponse<RestaurantDeliveryProviderDTO[]>
      >(`${this.restaurantsUrl}/${restaurantId}/delivery-providers`)
      .pipe(mapResponseData<RestaurantDeliveryProviderDTO[]>());
  }

  upsertForRestaurant(
    restaurantId: string,
    providerId: string,
    dto: UpsertRestaurantDeliveryProviderDTO,
  ): Observable<RestaurantDeliveryProviderDTO> {
    return this.http
      .put<
        ApiResponse<RestaurantDeliveryProviderDTO>
      >(`${this.restaurantsUrl}/${restaurantId}/delivery-providers/${providerId}`, dto)
      .pipe(mapResponseData<RestaurantDeliveryProviderDTO>());
  }

  removeFromRestaurant(restaurantId: string, providerId: string): Observable<{ removed: boolean }> {
    return this.http
      .delete<
        ApiResponse<{ removed: boolean }>
      >(`${this.restaurantsUrl}/${restaurantId}/delivery-providers/${providerId}`)
      .pipe(mapResponseData<{ removed: boolean }>());
  }

  private upsertCache(provider: DeliveryProviderDTO): void {
    this.providers.update((curr) => {
      const idx = curr.findIndex((p) => p.id === provider.id);
      if (idx === -1) {
        return [...curr, provider];
      }
      return curr.map((p) => (p.id === provider.id ? provider : p));
    });
  }
}
