import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
} from '@models/restaurant.model';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Kitchen } from '../core/models/auth.model';
import { AuthService } from '../core/services/auth.service';
import { RestaurantService } from './restaurant.service';

describe('RestaurantService', () => {
  let service: RestaurantService;
  let httpMock: HttpTestingController;
  let activeKitchen: ReturnType<typeof signal<Kitchen | null>>;

  const mockRestaurant: RestaurantDTO = {
    id: 'rest-1',
    name: 'Pai Northern Thai',
    archived: false,
    dishCount: 3,
    orderCount: 5,
    lastOrderedOn: '2026-12-20',
  };

  const mockDish: RestaurantDishDTO = {
    id: 'dish-1',
    restaurantId: 'rest-1',
    name: 'Khao Soi',
    archived: false,
    prices: { delivery: 1800, restaurant: 1600 },
  };

  const mockOrder: RestaurantOrderSummaryDTO = {
    id: 'ord-1',
    mealPlanId: 'mp-1',
    plannedDate: '2026-12-20',
    mealType: 'Dinner',
    restaurantId: 'rest-1',
    restaurantName: 'Pai Northern Thai',
    orderType: 'delivery',
    orderedOn: '2026-12-20',
    items: [],
    charges: [],
    subtotalCents: 1800,
    chargesCents: 600,
    totalCents: 2400,
    isTotalManual: false,
    currency: 'USD',
    receiptPhotoId: null,
    source: 'manual',
    notes: null,
  };

  beforeEach(() => {
    activeKitchen = signal<Kitchen | null>({ id: 'kitchen-1' } as Kitchen);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        RestaurantService,
        { provide: AuthService, useValue: { activeKitchen } },
      ],
    });

    service = TestBed.inject(RestaurantService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('lists active restaurants and updates the signal cache', async () => {
    const promise = firstValueFrom(service.list());
    const req = httpMock.expectOne('/api/v1/restaurants');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: [mockRestaurant] });

    expect(await promise).toEqual([mockRestaurant]);
    expect(service.restaurants()).toEqual([mockRestaurant]);
  });

  it('lists restaurants including archived without polluting active cache', async () => {
    service.restaurants.set([mockRestaurant]);
    const archived: RestaurantDTO = { ...mockRestaurant, id: 'rest-2', archived: true };

    const promise = firstValueFrom(service.list(true));
    const req = httpMock.expectOne('/api/v1/restaurants?includeArchived=true');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: [mockRestaurant, archived] });

    expect(await promise).toEqual([mockRestaurant, archived]);
    expect(service.restaurants()).toEqual([mockRestaurant]);
  });

  it('gets a restaurant by id', async () => {
    const promise = firstValueFrom(service.getById('rest-1'));
    const req = httpMock.expectOne('/api/v1/restaurants/rest-1');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: mockRestaurant });

    expect(await promise).toEqual(mockRestaurant);
  });

  it('creates a restaurant and adds it to the cache', async () => {
    const promise = firstValueFrom(service.create({ name: 'Pai Northern Thai' }));
    const req = httpMock.expectOne('/api/v1/restaurants');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ name: 'Pai Northern Thai' });
    req.flush({ status: 'success', data: mockRestaurant });

    expect(await promise).toEqual(mockRestaurant);
    expect(service.restaurants()).toEqual([mockRestaurant]);
  });

  it('updates a restaurant and updates it in the cache', async () => {
    service.restaurants.set([mockRestaurant]);
    const updated = { ...mockRestaurant, name: 'Pai Downtown' };

    const promise = firstValueFrom(service.update('rest-1', { name: 'Pai Downtown' }));
    const req = httpMock.expectOne('/api/v1/restaurants/rest-1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ name: 'Pai Downtown' });
    req.flush({ status: 'success', data: updated });

    expect(await promise).toEqual(updated);
    expect(service.restaurants()).toEqual([updated]);
  });

  it('deletes or archives a restaurant and removes it from the active cache', async () => {
    service.restaurants.set([mockRestaurant]);

    const promise = firstValueFrom(service.deleteOrArchive('rest-1'));
    const req = httpMock.expectOne('/api/v1/restaurants/rest-1');
    expect(req.request.method).toBe('DELETE');
    req.flush({ status: 'success', data: { archived: true } });

    expect(await promise).toEqual({ archived: true });
    expect(service.restaurants()).toEqual([]);
  });

  it('restores an archived restaurant and adds it back to the cache', async () => {
    const promise = firstValueFrom(service.restore('rest-1'));
    const req = httpMock.expectOne('/api/v1/restaurants/rest-1/restore');
    expect(req.request.method).toBe('POST');
    req.flush({ status: 'success', data: mockRestaurant });

    expect(await promise).toEqual(mockRestaurant);
    expect(service.restaurants()).toEqual([mockRestaurant]);
  });

  it('lists recent orders for a restaurant with default and custom limit', async () => {
    const p1 = firstValueFrom(service.listOrders('rest-1'));
    const req1 = httpMock.expectOne('/api/v1/restaurants/rest-1/orders?limit=10');
    expect(req1.request.method).toBe('GET');
    req1.flush({ status: 'success', data: [mockOrder] });
    expect(await p1).toEqual([mockOrder]);

    const p2 = firstValueFrom(service.listOrders('rest-1', 5));
    const req2 = httpMock.expectOne('/api/v1/restaurants/rest-1/orders?limit=5');
    req2.flush({ status: 'success', data: [] });
    expect(await p2).toEqual([]);
  });

  it('performs full dish CRUD for a restaurant', async () => {
    const listP = firstValueFrom(service.listDishes('rest-1'));
    const listReq = httpMock.expectOne('/api/v1/restaurants/rest-1/dishes');
    expect(listReq.request.method).toBe('GET');
    listReq.flush({ status: 'success', data: [mockDish] });
    expect(await listP).toEqual([mockDish]);

    const listArchP = firstValueFrom(service.listDishes('rest-1', true));
    const listArchReq = httpMock.expectOne(
      '/api/v1/restaurants/rest-1/dishes?includeArchived=true',
    );
    listArchReq.flush({ status: 'success', data: [mockDish] });
    expect(await listArchP).toEqual([mockDish]);

    const createP = firstValueFrom(
      service.createDish('rest-1', { name: 'Khao Soi', prices: { delivery: 1800 } }),
    );
    const createReq = httpMock.expectOne('/api/v1/restaurants/rest-1/dishes');
    expect(createReq.request.method).toBe('POST');
    expect(createReq.request.body).toEqual({ name: 'Khao Soi', prices: { delivery: 1800 } });
    createReq.flush({ status: 'success', data: mockDish });
    expect(await createP).toEqual(mockDish);

    const updateP = firstValueFrom(
      service.updateDish('rest-1', 'dish-1', { prices: { takeout: 1550 } }),
    );
    const updateReq = httpMock.expectOne('/api/v1/restaurants/rest-1/dishes/dish-1');
    expect(updateReq.request.method).toBe('PUT');
    expect(updateReq.request.body).toEqual({ prices: { takeout: 1550 } });
    updateReq.flush({ status: 'success', data: mockDish });
    expect(await updateP).toEqual(mockDish);

    const delP = firstValueFrom(service.deleteOrArchiveDish('rest-1', 'dish-1'));
    const delReq = httpMock.expectOne('/api/v1/restaurants/rest-1/dishes/dish-1');
    expect(delReq.request.method).toBe('DELETE');
    delReq.flush({ status: 'success', data: { deleted: true } });
    expect(await delP).toEqual({ deleted: true });
  });

  it('clears cached restaurants when active kitchen changes', () => {
    service.restaurants.set([mockRestaurant]);
    TestBed.flushEffects();
    activeKitchen.set({ id: 'kitchen-2' } as Kitchen);
    TestBed.flushEffects();

    expect(service.restaurants()).toEqual([]);
  });
});
