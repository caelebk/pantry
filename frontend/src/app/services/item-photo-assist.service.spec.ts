import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AiCapabilitiesDTO } from '@models/ai.model';
import { ItemPhotoSuggestionDTO } from '@models/item-photo-suggestion.model';
import { firstValueFrom } from 'rxjs';
import { Kitchen } from '../core/models/auth.model';
import { AuthService } from '../core/services/auth.service';
import { ItemPhotoAssistService } from './item-photo-assist.service';

describe('ItemPhotoAssistService', () => {
  let service: ItemPhotoAssistService;
  let httpMock: HttpTestingController;
  let activeKitchen: ReturnType<typeof signal<Kitchen | null>>;

  const mockCapabilities: AiCapabilitiesDTO = {
    vision: {
      available: true,
      providerId: 'prov-1',
      providerName: 'Local Ollama',
      modelId: 'llava:13b',
      isLocal: true,
    },
  };

  const mockSuggestion: ItemPhotoSuggestionDTO = {
    productName: 'Organic Whole Milk',
    quantity: 1,
    unitId: 2,
    locationId: 1,
    ingredient: {
      id: 'ing-milk',
      name: 'Whole Milk',
      ingredientGroupName: 'Dairy',
      confidence: 0.92,
    },
    alternatives: [],
    newIngredient: null,
    printedExpirationDate: '2026-12-31',
    estimatedExpirationDate: null,
    provider: {
      id: 'prov-1',
      name: 'Local Ollama',
      modelId: 'llava:13b',
      isLocal: true,
    },
  };

  beforeEach(() => {
    activeKitchen = signal<Kitchen | null>({ id: 'kitchen-1' } as Kitchen);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ItemPhotoAssistService,
        {
          provide: AuthService,
          useValue: { activeKitchen },
        },
      ],
    });

    service = TestBed.inject(ItemPhotoAssistService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('fetches capabilities from GET /api/v1/ai/capabilities and caches per kitchen', async () => {
    const first = firstValueFrom(service.getCapabilities());
    const req = httpMock.expectOne('/api/v1/ai/capabilities');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: mockCapabilities });

    expect(await first).toEqual(mockCapabilities);

    // Second call in same kitchen hits cache (no new HTTP request)
    const second = await firstValueFrom(service.getCapabilities());
    expect(second).toEqual(mockCapabilities);
    httpMock.expectNone('/api/v1/ai/capabilities');
  });

  it('refetches capabilities when active kitchen changes', async () => {
    const first = firstValueFrom(service.getCapabilities());
    httpMock
      .expectOne('/api/v1/ai/capabilities')
      .flush({ status: 'success', data: mockCapabilities });
    expect((await first).vision.available).toBe(true);

    activeKitchen.set({ id: 'kitchen-2' } as Kitchen);

    const unavailable: AiCapabilitiesDTO = {
      vision: {
        available: false,
        providerId: null,
        providerName: null,
        modelId: null,
        isLocal: null,
      },
    };

    const second = firstValueFrom(service.getCapabilities());
    const req2 = httpMock.expectOne('/api/v1/ai/capabilities');
    expect(req2.request.method).toBe('GET');
    req2.flush({ status: 'success', data: unavailable });

    expect(await second).toEqual(unavailable);
  });

  it('clears cache when invalidateCapabilities() is called', async () => {
    const first = firstValueFrom(service.getCapabilities());
    httpMock
      .expectOne('/api/v1/ai/capabilities')
      .flush({ status: 'success', data: mockCapabilities });
    await first;

    service.invalidateCapabilities();

    const second = firstValueFrom(service.getCapabilities());
    httpMock
      .expectOne('/api/v1/ai/capabilities')
      .flush({ status: 'success', data: mockCapabilities });
    expect(await second).toEqual(mockCapabilities);
  });

  it('does not cache failed capability requests', async () => {
    const first = firstValueFrom(service.getCapabilities()).catch((err) => err);
    httpMock
      .expectOne('/api/v1/ai/capabilities')
      .flush('Server error', { status: 500, statusText: 'Internal Server Error' });
    await first;

    const retry = firstValueFrom(service.getCapabilities());
    httpMock
      .expectOne('/api/v1/ai/capabilities')
      .flush({ status: 'success', data: mockCapabilities });
    expect(await retry).toEqual(mockCapabilities);
  });

  it('posts mediaId to /api/v1/ai/analyze-item-photo without providerId when omitted', async () => {
    const resultPromise = firstValueFrom(service.analyzePhoto('media-123'));
    const req = httpMock.expectOne('/api/v1/ai/analyze-item-photo');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ mediaId: 'media-123' });
    req.flush({ status: 'success', data: mockSuggestion });

    expect(await resultPromise).toEqual(mockSuggestion);
  });

  it('includes providerId in analyzePhoto request body when provided', async () => {
    const resultPromise = firstValueFrom(service.analyzePhoto('media-456', 'prov-99'));
    const req = httpMock.expectOne('/api/v1/ai/analyze-item-photo');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ mediaId: 'media-456', providerId: 'prov-99' });
    req.flush({ status: 'success', data: mockSuggestion });

    expect(await resultPromise).toEqual(mockSuggestion);
  });
});
