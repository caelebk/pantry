import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import {
  DigestPreview,
  NotificationPreferences,
  SendTestDigestResponse,
} from '@models/notification.model';
import { NotificationService } from '@services/notification.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { Kitchen } from '../../../core/models/auth.model';
import { AuthService } from '../../../core/services/auth.service';
import { NotificationPreferencesCardComponent } from './notification-preferences-card.component';

const NOTIFICATIONS_TRANSLATIONS = {
  TITLE: 'Expiry & dinner digest',
  SUBTITLE:
    "Schedule email reminders for ingredients expiring soon and tonight's planned meals in {{kitchen}}.",
  NO_KITCHEN: 'Select a kitchen workspace to configure digest notifications.',
  LOADING: 'Loading notification preferences',
  LOAD_ERROR: 'Unable to load notification preferences. Please try again.',
  RETRY: 'Try again',
  STATUS_ENABLED: 'Scheduled',
  STATUS_DISABLED: 'Off',
  ENABLE_LABEL: 'Enable scheduled digest',
  ENABLE_HINT: 'Send a summary when items are expiring soon or meals are planned for today.',
  FREQUENCY_LABEL: 'Frequency',
  FREQUENCY_PLACEHOLDER: 'Choose frequency',
  FREQUENCY_DAILY: 'Daily',
  FREQUENCY_WEEKLY: 'Weekly',
  HOUR_LABEL: 'Delivery hour (UTC)',
  HOUR_PLACEHOLDER: 'Choose hour',
  HOUR_OPTION: '{{hour}}:00 UTC',
  EXPIRY_WINDOW_LABEL: 'Expiry lookahead (days)',
  EXPIRY_WINDOW_HINT: 'Include stock expiring within 1 to 30 days.',
  EXPIRY_WINDOW_ERROR: 'Enter a whole number between 1 and 30 days.',
  INCLUDE_DINNER_LABEL: "Include today's planned meals",
  INCLUDE_DINNER_HINT: 'Attach meals scheduled for today in this kitchen.',
  LAST_SENT: 'Last sent {{date}}',
  NEVER_SENT: 'Not sent yet',
  SAVE_BTN: 'Save preferences',
  SAVING: 'Saving...',
  SAVE_ERROR: 'Could not save notification preferences. Please check your inputs and try again.',
  SAVE_SUCCESS_TITLE: 'Preferences saved',
  SAVE_SUCCESS: 'Notification preferences updated for {{kitchen}}.',
  PREVIEW_BTN: 'Preview digest',
  HIDE_PREVIEW_BTN: 'Hide preview',
  SEND_TEST_BTN: 'Send test digest',
  TEST_SENT_TITLE: 'Test digest sent',
  TEST_SENT_MESSAGE: 'Dispatched a test digest for {{kitchen}}.',
  TEST_FAILED: 'Unable to send test digest right now. Please try again.',
  PREVIEW_TITLE: 'Digest preview',
  PREVIEW_LOADING: 'Compiling digest preview...',
  PREVIEW_ERROR: 'Unable to load digest preview. Please try again.',
  PREVIEW_EXPIRING_HEADING: 'Expiring within {{days}} days',
  PREVIEW_EXPIRING_HEADING_ONE: 'Expiring within 1 day',
  PREVIEW_EXPIRING_EMPTY: 'No ingredient items expiring in this window.',
  PREVIEW_EXPIRING_TODAY: 'Expires today',
  PREVIEW_EXPIRING_IN_ONE: 'In 1 day',
  PREVIEW_EXPIRING_IN_DAYS: 'In {{days}} days',
  PREVIEW_MEALS_HEADING: "Today's planned meals",
  PREVIEW_MEALS_EMPTY: 'No meals planned for today.',
  PREVIEW_MEAL_SERVINGS: '{{count}} servings',
  PREVIEW_MEAL_PREP: '{{minutes}}m prep',
  PREVIEW_ALL_CLEAR:
    'Nothing urgent right now — scheduled digests only send when there are expiring items or planned meals.',
  PREVIEW_CLOSE_ARIA: 'Close digest preview',
};

describe('NotificationPreferencesCardComponent', () => {
  let fixture: ComponentFixture<NotificationPreferencesCardComponent>;
  let component: NotificationPreferencesCardComponent;
  let activeKitchenSignal: ReturnType<typeof signal<Kitchen | null>>;
  let mockNotificationService: {
    getPreferences: ReturnType<typeof vi.fn>;
    updatePreferences: ReturnType<typeof vi.fn>;
    getDigestPreview: ReturnType<typeof vi.fn>;
    sendTestDigest: ReturnType<typeof vi.fn>;
  };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  const samplePrefs: NotificationPreferences = {
    id: 'pref-1',
    userId: 'user-1',
    kitchenId: 'kitchen-1',
    digestEnabled: false,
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
        label: 'Fresh Spinach',
        quantity: 200,
        unitName: 'gram',
        unitShortName: 'g',
        locationName: 'Fridge',
        expirationDate: '2026-12-13T08:00:00.000Z',
        daysUntilExpiry: 1,
      },
    ],
    tonightMeals: [
      {
        id: 'mp-1',
        mealType: 'Dinner',
        recipeId: 'rec-1',
        recipeName: 'Spinach Pasta',
        plannedDate: '2026-12-12',
        servings: 2,
        prepTimeMinutes: 25,
        cooked: false,
      },
    ],
    subject: "[Pantry] Main Kitchen: 1 expiring item & today's meals",
    textBody: 'Digest body',
    hasContent: true,
  };

  beforeEach(() => {
    activeKitchenSignal = signal<Kitchen | null>({
      id: 'kitchen-1',
      name: 'Main Kitchen',
      role: 'owner',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    mockNotificationService = {
      getPreferences: vi.fn(() => of(samplePrefs)),
      updatePreferences: vi.fn((dto) => of({ ...samplePrefs, ...dto })),
      getDigestPreview: vi.fn(() => of(samplePreview)),
      sendTestDigest: vi.fn(() =>
        of<SendTestDigestResponse>({ sent: true, preview: samplePreview }),
      ),
    };

    mockToastService = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        NotificationPreferencesCardComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              ...translations,
              NOTIFICATIONS: NOTIFICATIONS_TRANSLATIONS,
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: AuthService, useValue: { activeKitchen: activeKitchenSignal } },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: ToastService, useValue: mockToastService },
      ],
    });

    fixture = TestBed.createComponent(NotificationPreferencesCardComponent);
    component = fixture.componentInstance;
  });

  it('loads preferences for active kitchen and renders controls', () => {
    fixture.detectChanges();
    expect(mockNotificationService.getPreferences).toHaveBeenCalledTimes(1);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Expiry & dinner digest');
    expect(el.textContent).toContain('Main Kitchen');
    expect(el.textContent).toContain('Off');
    expect(component.form.value).toEqual({
      digestEnabled: false,
      digestFrequency: 'daily',
      digestHour: 8,
      expiryWindowDays: 3,
      includeTonightDinner: true,
    });
  });

  it('saves updated preferences and shows success toast', () => {
    fixture.detectChanges();
    component.form.patchValue({
      digestEnabled: true,
      digestFrequency: 'weekly',
      digestHour: 17,
      expiryWindowDays: 7,
      includeTonightDinner: false,
    });
    fixture.detectChanges();

    component.onSave();
    fixture.detectChanges();

    expect(mockNotificationService.updatePreferences).toHaveBeenCalledWith({
      digestEnabled: true,
      digestFrequency: 'weekly',
      digestHour: 17,
      expiryWindowDays: 7,
      includeTonightDinner: false,
    });
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Scheduled');
  });

  it('expands preview panel and renders expiring items and tonight meals', () => {
    fixture.detectChanges();
    const previewBtn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-testid="preview-digest-btn"]',
    );
    expect(previewBtn).not.toBeNull();

    previewBtn?.click();
    fixture.detectChanges();

    expect(mockNotificationService.getDigestPreview).toHaveBeenCalledTimes(1);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Fresh Spinach');
    expect(text).toContain('Spinach Pasta');
  });

  it('sends test digest, expands preview, and shows confirmation', () => {
    fixture.detectChanges();
    const testBtn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-testid="send-test-digest-btn"]',
    );
    expect(testBtn).not.toBeNull();

    testBtn?.click();
    fixture.detectChanges();

    expect(mockNotificationService.sendTestDigest).toHaveBeenCalledTimes(1);
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(component.previewExpanded()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Fresh Spinach');
  });

  it('shows inline danger alert when saving preferences fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockNotificationService.updatePreferences.mockReturnValue(
      throwError(() => ({ error: { message: 'Server error' } })),
    );
    fixture.detectChanges();

    component.onSave();
    fixture.detectChanges();

    expect(component.saveError()).toBe('Server error');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Server error');
    expect(mockToastService.showError).toHaveBeenCalled();
  });

  it('shows no-kitchen message when activeKitchen is null', () => {
    activeKitchenSignal.set(null);
    fixture.detectChanges();

    expect(mockNotificationService.getPreferences).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Select a kitchen workspace to configure digest notifications.',
    );
  });

  it('reloads preferences and closes stale preview when activeKitchen changes', () => {
    fixture.detectChanges();
    component.onTogglePreview();
    fixture.detectChanges();
    expect(component.previewExpanded()).toBe(true);

    activeKitchenSignal.set({
      id: 'kitchen-2',
      name: 'Cabin Kitchen',
      role: 'editor',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    fixture.detectChanges();

    expect(mockNotificationService.getPreferences).toHaveBeenCalledTimes(2);
    expect(component.previewExpanded()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Cabin Kitchen');
  });

  it('validates expiryWindowDays range and blocks invalid save', () => {
    fixture.detectChanges();
    component.form.controls.expiryWindowDays.setValue(45);
    component.form.controls.expiryWindowDays.markAsTouched();
    fixture.detectChanges();

    expect(component.form.invalid).toBe(true);
    component.onSave();
    expect(mockNotificationService.updatePreferences).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter a whole number between 1 and 30 days.',
    );
  });

  it('renders all-clear preview state when digest has no expiring items or planned meals', () => {
    mockNotificationService.getDigestPreview.mockReturnValue(
      of({
        ...samplePreview,
        expiringItems: [],
        tonightMeals: [],
        hasContent: false,
      }),
    );
    fixture.detectChanges();

    component.onTogglePreview();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain(
      'Nothing urgent right now — scheduled digests only send when there are expiring items or planned meals.',
    );
    expect(text).toContain('No ingredient items expiring in this window.');
    expect(text).toContain('No meals planned for today.');
  });
});
