import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StoreService } from './store.service';

describe('StoreService', () => {
  let service: StoreService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), StoreService],
    });
    service = TestBed.inject(StoreService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('fetches group order for a store', async () => {
    const promise = firstValueFrom(service.getGroupOrder('store-1'));
    const req = httpMock.expectOne('/api/v1/stores/store-1/group-order');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: ['12', '3', '7'] });

    expect(await promise).toEqual(['12', '3', '7']);
  });

  it('updates group order for a store', async () => {
    const promise = firstValueFrom(service.updateGroupOrder('store-1', ['7', '12']));
    const req = httpMock.expectOne('/api/v1/stores/store-1/group-order');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ groupIds: ['7', '12'] });
    req.flush({ status: 'success', data: ['7', '12'] });

    expect(await promise).toEqual(['7', '12']);
  });
});
