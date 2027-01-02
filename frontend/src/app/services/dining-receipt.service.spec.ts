import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AiCapabilitiesDTO } from '@models/ai.model';
import { DiningReceiptSuggestionDTO } from '@models/dining.model';
import { firstValueFrom, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiningReceiptService } from './dining-receipt.service';
import { ItemPhotoAssistService } from './item-photo-assist.service';

describe('DiningReceiptService', () => {
  let service: DiningReceiptService;
  let httpMock: HttpTestingController;
  let mockPhotoAssist: { getCapabilities: ReturnType<typeof vi.fn> };

  const mockCapabilities: AiCapabilitiesDTO = {
    vision: {
      available: true,
      providerId: 'prov-1',
      providerName: 'Local Ollama',
      modelId: 'llava:13b',
      isLocal: true,
    },
  };

  const mockSuggestion: DiningReceiptSuggestionDTO = {
    restaurant: {
      rawName: 'Pai Northern Thai',
      matchedRestaurantId: 'rest-1',
      matchedName: 'Pai Northern Thai',
      confidence: 0.94,
    },
    orderType: { value: 'delivery', confidence: 0.9 },
    orderedOn: { value: '2026-12-20', confidence: 0.88 },
    items: [
      {
        rawName: 'Khao Soi',
        matchedDishId: 'dish-1',
        name: 'Khao Soi',
        quantity: 2,
        unitPriceCents: 1800,
        confidence: 0.91,
      },
    ],
    charges: [{ kind: 'tax', label: 'GST', amountCents: 270, ratePercent: null, confidence: 0.9 }],
    printed: { subtotalCents: 3600, totalCents: 3870, currency: 'USD' },
    reconciliation: { computedTotalCents: 3870, differenceCents: 0 },
    warnings: [],
    providerId: 'prov-1',
    providerName: 'Local Ollama',
    modelId: 'llava:13b',
  };

  beforeEach(() => {
    mockPhotoAssist = {
      getCapabilities: vi.fn().mockReturnValue(of(mockCapabilities)),
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        DiningReceiptService,
        { provide: ItemPhotoAssistService, useValue: mockPhotoAssist },
      ],
    });

    service = TestBed.inject(DiningReceiptService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('delegates getCapabilities() to ItemPhotoAssistService', async () => {
    const result = await firstValueFrom(service.getCapabilities());
    expect(mockPhotoAssist.getCapabilities).toHaveBeenCalledTimes(1);
    expect(result).toEqual(mockCapabilities);
  });

  it('posts parse request to /api/v1/ai/parse-dining-receipt and unwraps data', async () => {
    const promise = firstValueFrom(
      service.parse({
        mediaId: 'media-1',
        orderTypeHint: 'delivery',
        restaurantIdHint: 'rest-1',
      }),
    );

    const req = httpMock.expectOne('/api/v1/ai/parse-dining-receipt');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      mediaId: 'media-1',
      orderTypeHint: 'delivery',
      restaurantIdHint: 'rest-1',
    });
    req.flush({ status: 'success', data: mockSuggestion });

    expect(await promise).toEqual(mockSuggestion);
  });

  it('cancels the HTTP request when the provided AbortSignal aborts', async () => {
    const controller = new AbortController();
    const promise = firstValueFrom(
      service.parse({ mediaId: 'media-abort' }, controller.signal),
    ).catch((err: unknown) => err);

    const req = httpMock.expectOne('/api/v1/ai/parse-dining-receipt');
    controller.abort();

    expect(req.cancelled).toBe(true);
    const err = await promise;
    expect(err).toBeInstanceOf(DOMException);
    expect((err as DOMException).name).toBe('AbortError');
  });

  it('errors immediately without sending a request if AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const err = await firstValueFrom(
      service.parse({ mediaId: 'media-already-aborted' }, controller.signal),
    ).catch((e: unknown) => e);

    httpMock.expectNone('/api/v1/ai/parse-dining-receipt');
    expect(err).toBeInstanceOf(DOMException);
    expect((err as DOMException).name).toBe('AbortError');
  });
});
