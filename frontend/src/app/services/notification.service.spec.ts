import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  DigestPreview,
  NotificationPreferences,
  SendTestDigestResponse,
} from '@models/notification.model';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotificationService } from './notification.service';

describe('NotificationService', () => {
  let service: NotificationService;
  let httpMock: HttpTestingController;

  const samplePrefs: NotificationPreferences = {
    id: 'pref-1',
    userId: 'user-1',
    kitchenId: 'kitchen-1',
    digestEnabled: true,
    digestFrequency: 'daily',
    digestHour: 8,
    expiryWindowDays: 3,
    includeTonightDinner: true,
    lastSentAt: null,
  };

  const samplePreview: DigestPreview = {
    kitchenId: 'kitchen-1',
    kitchenName: 'Main Kitchen',
    generatedAt: '2026-12-12T08:00:00.000Z',
    expiryWindowDays: 3,
    includeTonightDinner: true,
    expiringItems: [
      {
        id: 'item-1',
        label: 'Whole Milk',
        quantity: 1,
        unitName: 'liter',
        unitShortName: 'L',
        locationName: 'Fridge',
        expirationDate: '2026-12-14T00:00:00.000Z',
        daysUntilExpiry: 2,
      },
    ],
    tonightMeals: [
      {
        id: 'mp-1',
        mealType: 'Dinner',
        recipeId: 'rec-1',
        recipeName: 'Tuscan Chicken',
        plannedDate: '2026-12-12',
        servings: 4,
        prepTimeMinutes: 30,
        cooked: false,
      },
    ],
    subject: "[Pantry] Main Kitchen: 1 expiring item & today's meals",
    textBody: 'Pantry Digest...',
    hasContent: true,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), NotificationService],
    });
    service = TestBed.inject(NotificationService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('fetches notification preferences', async () => {
    const promise = firstValueFrom(service.getPreferences());
    const req = httpMock.expectOne('/api/v1/notifications/preferences');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: samplePrefs });

    expect(await promise).toEqual(samplePrefs);
  });

  it('updates notification preferences', async () => {
    const promise = firstValueFrom(
      service.updatePreferences({
        digestEnabled: true,
        digestFrequency: 'weekly',
        digestHour: 18,
        expiryWindowDays: 5,
        includeTonightDinner: false,
      }),
    );
    const req = httpMock.expectOne('/api/v1/notifications/preferences');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({
      digestEnabled: true,
      digestFrequency: 'weekly',
      digestHour: 18,
      expiryWindowDays: 5,
      includeTonightDinner: false,
    });
    req.flush({
      status: 'success',
      data: {
        ...samplePrefs,
        digestFrequency: 'weekly',
        digestHour: 18,
        expiryWindowDays: 5,
        includeTonightDinner: false,
      },
    });

    const result = await promise;
    expect(result.digestFrequency).toBe('weekly');
    expect(result.digestHour).toBe(18);
  });

  it('fetches digest preview', async () => {
    const promise = firstValueFrom(service.getDigestPreview());
    const req = httpMock.expectOne('/api/v1/notifications/digest-preview');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: samplePreview });

    expect(await promise).toEqual(samplePreview);
  });

  it('dispatches a test digest', async () => {
    const responsePayload: SendTestDigestResponse = { sent: true, preview: samplePreview };
    const promise = firstValueFrom(service.sendTestDigest());
    const req = httpMock.expectOne('/api/v1/notifications/send-test-digest');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});
    req.flush({ status: 'success', data: responsePayload });

    expect(await promise).toEqual(responsePayload);
  });
});
