import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../public/i18n/en.json';
import { ToastService } from './toast.service';

describe('ToastService', () => {
  let service: ToastService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
      providers: [ToastService],
    });
    service = TestBed.inject(ToastService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should add success toast', async () => {
    service.showSuccess('Operation completed', 'Success');

    const toasts = await firstValueFrom(service.getToasts());
    expect(toasts.length).toBe(1);
    expect(toasts[0].type).toBe('success');
    expect(toasts[0].message).toBe('Operation completed');
  });

  it('should default titles to the translated common keys', async () => {
    service.showSuccess('a');
    service.showError('b');
    service.showWarning('c');
    service.showInfo('d');
    service.showInfo('e', 'Custom');

    const toasts = await firstValueFrom(service.getToasts());
    expect(toasts.map((t) => t.title)).toEqual([
      translations.common.success,
      translations.common.error,
      translations.common.warning,
      translations.common.info,
      'Custom',
    ]);
  });

  it('should add and remove toast by id', async () => {
    service.showInfo('Notice item', 'Info');

    const toastsBefore = await firstValueFrom(service.getToasts());
    expect(toastsBefore.length).toBe(1);
    const toastId = toastsBefore[0].id;

    service.remove(toastId);

    const toastsAfter = await firstValueFrom(service.getToasts());
    expect(toastsAfter.length).toBe(0);
  });
});

describe('toast lifetimes', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
    });
  });

  it('uses per-type default lifetimes and keeps errors persistent', async () => {
    vi.useFakeTimers();
    try {
      const service = TestBed.inject(ToastService);
      service.showError('Save failed');
      service.showWarning('Heads up');
      service.showInfo('Notice');
      service.showSuccess('Saved');
      service.show({
        type: 'info',
        message: 'Removed',
        action: { label: 'Undo', onClick: vi.fn() },
      });

      // Success & plain info dismiss at 4000ms
      vi.advanceTimersByTime(3999);
      expect((await firstValueFrom(service.getToasts())).length).toBe(5);
      vi.advanceTimersByTime(1);
      expect((await firstValueFrom(service.getToasts())).map((t) => t.message)).toEqual([
        'Save failed',
        'Heads up',
        'Removed',
      ]);

      // Action toast dismisses at 5000ms
      vi.advanceTimersByTime(1000);
      expect((await firstValueFrom(service.getToasts())).map((t) => t.message)).toEqual([
        'Save failed',
        'Heads up',
      ]);

      // Warning dismisses at 6000ms
      vi.advanceTimersByTime(1000);
      expect((await firstValueFrom(service.getToasts())).map((t) => t.message)).toEqual([
        'Save failed',
      ]);

      // Error persists until manually dismissed
      vi.advanceTimersByTime(60000);
      expect((await firstValueFrom(service.getToasts())).map((t) => t.type)).toEqual(['error']);
    } finally {
      vi.useRealTimers();
    }
  });
});
