import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ParseReceiptResponse, ReceiptImportService } from './receipt-import.service';

describe('ReceiptImportService', () => {
  let service: ReceiptImportService;
  let httpMock: HttpTestingController;

  const mockResponse: ParseReceiptResponse = {
    providerId: 'prov-1',
    providerName: 'OpenAI Vision',
    modelId: 'gpt-4o-mini',
    candidates: [
      {
        rawName: 'Organic Whole Milk',
        quantity: 2,
        unitId: 3,
        unitName: 'liter',
        unitShortName: 'l',
        ingredientId: 'ing-milk',
        ingredientName: 'Whole Milk',
        ingredientGroupName: 'Dairy',
        matchConfidence: 0.92,
        locationId: 2,
        locationName: 'Fridge',
        suggestedExpirationDate: '2026-12-19',
        shelfLifeDays: 7,
      },
    ],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [ReceiptImportService],
    });

    service = TestBed.inject(ReceiptImportService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should POST mediaId to /api/v1/ai/parse-receipt and unwrap response data', async () => {
    const promise = firstValueFrom(service.parseReceipt({ mediaId: 'media-123' }));

    const req = httpMock.expectOne('/api/v1/ai/parse-receipt');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ mediaId: 'media-123' });
    req.flush({ status: 'success', data: mockResponse });

    const res = await promise;
    expect(res).toEqual(mockResponse);
    expect(res.candidates.length).toBe(1);
    expect(res.candidates[0].ingredientId).toBe('ing-milk');
  });

  it('should forward base64 payload and providerId when specified', async () => {
    const promise = firstValueFrom(
      service.parseReceipt({
        imageBase64: '/9j/4AAQ',
        mimeType: 'image/jpeg',
        providerId: 'prov-2',
      }),
    );

    const req = httpMock.expectOne('/api/v1/ai/parse-receipt');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      imageBase64: '/9j/4AAQ',
      mimeType: 'image/jpeg',
      providerId: 'prov-2',
    });
    req.flush({ status: 'success', data: { ...mockResponse, candidates: [] } });

    const res = await promise;
    expect(res.candidates).toEqual([]);
  });
});
