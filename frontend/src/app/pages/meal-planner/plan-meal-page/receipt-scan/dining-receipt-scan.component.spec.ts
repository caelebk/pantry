import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { AiCapabilitiesDTO } from '@models/ai.model';
import { DiningReceiptSuggestionDTO } from '@models/dining.model';
import { MediaUploadResult } from '@models/media.model';
import { DiningReceiptService } from '@services/dining-receipt.service';
import { MediaService } from '@services/media.service';
import { DiningFormSnapshot } from '@utility/dining-form-state';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { DiningOrderFormComponent } from '../dining-order-form/dining-order-form.component';
import { DiningReceiptScanComponent } from './dining-receipt-scan.component';

const SCAN_EN = {
  dining: {
    scan: {
      button: 'Scan receipt',
      uploadingButton: 'Uploading…',
      readingButton: 'Reading receipt…',
      usesLocal: 'Uses {{name}} on this device',
      usesCloud: 'Sends the photo to {{name}}',
      uploadingAlert: 'Uploading receipt…',
      readingAlert: 'Reading receipt…',
      cancel: 'Cancel',
      filledAlertNone: "Couldn't read fields from this receipt.",
      filledAlertOne: 'Filled 1 field from your receipt.',
      filledAlert: 'Filled {{count}} fields from your receipt.',
      undo: 'Undo',
      replaceEntries: 'Replace my entries',
      dismiss: 'Dismiss',
      failedAlert: "Couldn't read this receipt. Your entries are unchanged.",
      uploadErrorAlert: "Couldn't upload this receipt photo. Try again.",
      invalidFileTypeAlert: 'Choose a JPEG, PNG, or WebP image.',
      retry: 'Retry',
      reconciliationTitle: "Receipt total doesn't match",
      reconciliationMessage: 'Receipt total is {{printed}}; items and fees add up to {{computed}}.',
      useReceiptTotal: 'Use receipt total',
      keepMine: 'Keep mine',
      receiptAdjustmentLabel: 'Receipt adjustment',
      currencyMismatch:
        'This receipt appears to be in {{printedCurrency}}; totals are saved in {{appCurrency}}.',
      currencyMismatchGeneric: 'This receipt may use a different currency than {{appCurrency}}.',
    },
  },
};

function makeSuggestion(
  overrides: Partial<DiningReceiptSuggestionDTO> = {},
): DiningReceiptSuggestionDTO {
  return {
    restaurant: {
      rawName: 'Pai Northern Thai',
      matchedRestaurantId: 'rest-1',
      matchedName: 'Pai Northern Thai',
      confidence: 0.95,
    },
    orderType: { value: 'delivery', confidence: 0.9 },
    orderedOn: { value: '2026-12-30', confidence: 0.9 },
    items: [
      {
        rawName: 'Khao soi',
        matchedDishId: 'dish-1',
        name: 'Khao soi',
        quantity: 1,
        unitPriceCents: 1800,
        confidence: 0.9,
      },
    ],
    charges: [
      { kind: 'tax', label: 'GST', amountCents: 90, ratePercent: null, confidence: 0.85 },
      { kind: 'tip', label: null, amountCents: 270, ratePercent: 15, confidence: 0.8 },
    ],
    printed: { subtotalCents: 1800, totalCents: 2160, currency: 'USD' },
    reconciliation: { computedTotalCents: 2160, differenceCents: 0 },
    warnings: [],
    providerId: 'prov-1',
    providerName: 'Ollama',
    modelId: 'llama3.2-vision',
    ...overrides,
  };
}

function makeUploadResult(id = 'media-123'): MediaUploadResult {
  return {
    id,
    url: `/api/v1/media/${id}`,
    mimeType: 'image/jpeg',
    byteSize: 1024,
    createdAt: '2026-12-30T12:00:00Z',
  };
}

function makeFakeForm(hasEntries = false) {
  const snapshot = { restaurantName: hasEntries ? 'Typed Place' : '' } as DiningFormSnapshot;
  return {
    applySuggestion: vi.fn().mockReturnValue({
      next: {},
      filled: 4,
      lowConfidence: ['restaurant', 'item:0'],
      snapshot,
    }),
    getSnapshot: vi.fn().mockReturnValue(snapshot),
    restore: vi.fn(),
    getOrderType: vi.fn().mockReturnValue('delivery'),
    getRestaurantId: vi.fn().mockReturnValue('rest-1'),
    setReceiptPhoto: vi.fn(),
    addCharge: vi.fn(),
    hasUserEntries: vi.fn().mockReturnValue(hasEntries),
  } as unknown as DiningOrderFormComponent & {
    applySuggestion: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
    getOrderType: ReturnType<typeof vi.fn>;
    getRestaurantId: ReturnType<typeof vi.fn>;
    setReceiptPhoto: ReturnType<typeof vi.fn>;
    addCharge: ReturnType<typeof vi.fn>;
    hasUserEntries: ReturnType<typeof vi.fn>;
  };
}

describe('DiningReceiptScanComponent', () => {
  let getCapabilities: ReturnType<typeof vi.fn>;
  let parse: ReturnType<typeof vi.fn>;
  let uploadPhoto: ReturnType<typeof vi.fn>;

  function setup(options: {
    capabilities?: AiCapabilitiesDTO | null;
    capabilitiesError?: boolean;
    readonly?: boolean;
    form?: ReturnType<typeof makeFakeForm> | null;
    showAlerts?: boolean;
  }) {
    const defaultCaps: AiCapabilitiesDTO = {
      vision: {
        available: true,
        providerId: 'prov-1',
        providerName: 'Ollama',
        modelId: 'llama3.2-vision',
        isLocal: true,
      },
    };

    getCapabilities = options.capabilitiesError
      ? vi.fn().mockReturnValue(throwError(() => new Error('network')))
      : vi
          .fn()
          .mockReturnValue(
            of(options.capabilities === undefined ? defaultCaps : options.capabilities),
          );
    parse = vi.fn().mockReturnValue(of(makeSuggestion()));
    uploadPhoto = vi.fn().mockReturnValue(of(makeUploadResult()));

    TestBed.configureTestingModule({
      imports: [
        DiningReceiptScanComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: SCAN_EN },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        { provide: DiningReceiptService, useValue: { getCapabilities, parse } },
        { provide: MediaService, useValue: { uploadPhoto } },
      ],
    });

    const fixture = TestBed.createComponent(DiningReceiptScanComponent);
    const component = fixture.componentInstance;
    const form = options.form === undefined ? makeFakeForm(false) : options.form;
    fixture.componentRef.setInput('form', form);
    if (options.readonly !== undefined) {
      fixture.componentRef.setInput('readonly', options.readonly);
    }
    if (options.showAlerts !== undefined) {
      fixture.componentRef.setInput('showAlerts', options.showAlerts);
    }
    fixture.detectChanges();

    const lowConfidenceEmits: string[][] = [];
    const photoUrlEmits: (string | null)[] = [];
    component.lowConfidenceFieldsChange.subscribe((fields) => lowConfidenceEmits.push(fields));
    component.receiptPhotoUrlChange.subscribe((url) => photoUrlEmits.push(url));

    return {
      fixture,
      component,
      form,
      lowConfidenceEmits,
      photoUrlEmits,
      el: fixture.nativeElement as HTMLElement,
    };
  }

  function triggerFile(
    el: HTMLElement,
    file = new File(['abc'], 'receipt.jpg', { type: 'image/jpeg' }),
  ) {
    const input = el.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    Object.defineProperty(input!, 'files', { value: [file], configurable: true });
    input!.dispatchEvent(new Event('change'));
  }

  it('hides everything when no vision-capable provider is available', () => {
    const { el } = setup({
      capabilities: {
        vision: {
          available: false,
          providerId: null,
          providerName: null,
          modelId: null,
          isLocal: null,
        },
      },
    });
    expect(el.textContent?.trim()).toBe('');
    expect(el.querySelector('button')).toBeNull();
  });

  it('hides everything and skips capabilities call when readonly is true', () => {
    const { el } = setup({ readonly: true });
    expect(getCapabilities).not.toHaveBeenCalled();
    expect(el.querySelector('button')).toBeNull();
  });

  it('hides everything when capabilities request fails', () => {
    const { el } = setup({ capabilitiesError: true });
    expect(el.querySelector('button')).toBeNull();
  });

  it('shows local provider disclosure without cloud icon when isLocal is true', () => {
    const { el } = setup({
      capabilities: {
        vision: {
          available: true,
          providerId: 'local-1',
          providerName: 'Ollama',
          modelId: 'llava',
          isLocal: true,
        },
      },
    });
    expect(el.textContent).toContain('Scan receipt');
    expect(el.querySelector('#dining-scan-provider-disclosure')).toBeNull();
    expect(el.querySelector('.pi-cloud')).toBeNull();
    expect(el.querySelector('.pi-receipt')).not.toBeNull();
  });

  it('omits provider disclosure text for cloud vision capability as well', () => {
    const { el } = setup({
      capabilities: {
        vision: {
          available: true,
          providerId: 'cloud-1',
          providerName: 'OpenAI',
          modelId: 'gpt-4o',
          isLocal: false,
        },
      },
    });
    expect(el.textContent).toContain('Scan receipt');
    expect(el.querySelector('#dining-scan-provider-disclosure')).toBeNull();
  });

  it('transitions idle -> uploading -> reading -> filled on blank form (replace mode) and emits metadata', () => {
    const upload$ = new Subject<MediaUploadResult>();
    const parse$ = new Subject<DiningReceiptSuggestionDTO>();
    const { fixture, component, form, lowConfidenceEmits, photoUrlEmits, el } = setup({});
    uploadPhoto.mockReturnValue(upload$.asObservable());
    parse.mockReturnValue(parse$.asObservable());

    expect(component.state()).toBe('idle');

    triggerFile(el);
    fixture.detectChanges();
    expect(component.state()).toBe('uploading');
    expect(el.textContent).toContain('Uploading receipt…');

    upload$.next(makeUploadResult('media-99'));
    upload$.complete();
    fixture.detectChanges();
    expect(component.state()).toBe('reading');
    expect(el.textContent).toContain('Reading receipt…');
    expect(parse).toHaveBeenCalledWith(
      { mediaId: 'media-99', orderTypeHint: 'delivery', restaurantIdHint: 'rest-1' },
      expect.any(AbortSignal),
    );

    const suggestion = makeSuggestion();
    parse$.next(suggestion);
    parse$.complete();
    fixture.detectChanges();

    expect(component.state()).toBe('filled');
    expect(form.applySuggestion).toHaveBeenCalledWith(suggestion, 'replace');
    expect(form.setReceiptPhoto).toHaveBeenCalledWith('media-99', 'receipt_scan');
    expect(lowConfidenceEmits).toEqual([['restaurant', 'item:0']]);
    expect(photoUrlEmits).toEqual(['/api/v1/media/media-99']);
    expect(el.textContent).toContain('Filled 4 fields from your receipt.');
    expect(el.textContent).toContain('Undo');
    expect(el.textContent).not.toContain('Replace my entries');
  });

  it('uses fillEmpty when user already entered values and supports Replace my entries', () => {
    const form = makeFakeForm(true);
    const { fixture, component, el } = setup({ form });
    const suggestion = makeSuggestion();
    parse.mockReturnValue(of(suggestion));

    triggerFile(el);
    fixture.detectChanges();

    expect(form.applySuggestion).toHaveBeenCalledWith(suggestion, 'fillEmpty');
    expect(el.textContent).toContain('Replace my entries');

    const replaceBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Replace my entries'),
    );
    expect(replaceBtn).toBeTruthy();
    replaceBtn!.click();
    fixture.detectChanges();

    expect(form.applySuggestion).toHaveBeenLastCalledWith(suggestion, 'replace');
    expect(component.state()).toBe('filled');
    expect(form.setReceiptPhoto).toHaveBeenLastCalledWith('media-123', 'receipt_scan');
    expect(el.textContent).not.toContain('Replace my entries');
  });

  it('Undo restores the original snapshot and clears lowConfidenceFields', () => {
    const form = makeFakeForm(true);
    const originalSnapshot = { restaurantName: 'My Typed Cafe' } as DiningFormSnapshot;
    const secondSnapshot = { restaurantName: 'Partially Filled' } as DiningFormSnapshot;
    form.applySuggestion
      .mockReturnValueOnce({
        next: {},
        filled: 2,
        lowConfidence: ['orderType'],
        snapshot: originalSnapshot,
      })
      .mockReturnValueOnce({
        next: {},
        filled: 5,
        lowConfidence: ['restaurant'],
        snapshot: secondSnapshot,
      });

    const { fixture, component, lowConfidenceEmits, photoUrlEmits, el } = setup({ form });

    triggerFile(el);
    fixture.detectChanges();

    const replaceBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Replace my entries'),
    );
    replaceBtn!.click();
    fixture.detectChanges();

    const undoBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Undo'),
    );
    expect(undoBtn).toBeTruthy();
    undoBtn!.click();
    fixture.detectChanges();

    expect(form.restore).toHaveBeenCalledWith(originalSnapshot);
    expect(lowConfidenceEmits[lowConfidenceEmits.length - 1]).toEqual([]);
    expect(photoUrlEmits[photoUrlEmits.length - 1]).toBeNull();
    expect(component.state()).toBe('idle');
  });

  it('Dismiss keeps filled values and returns to idle', () => {
    const { fixture, component, form, el } = setup({});

    triggerFile(el);
    fixture.detectChanges();
    expect(component.state()).toBe('filled');

    const dismissBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
    expect(dismissBtn).not.toBeNull();
    dismissBtn!.click();
    fixture.detectChanges();

    expect(component.state()).toBe('idle');
    expect(form.restore).not.toHaveBeenCalled();
  });

  it('Cancel during reading aborts the AbortSignal and returns to idle', () => {
    const parse$ = new Subject<DiningReceiptSuggestionDTO>();
    let capturedSignal: AbortSignal | undefined;
    const { fixture, component, form, el } = setup({});
    parse.mockImplementation((_req: unknown, signal?: AbortSignal) => {
      capturedSignal = signal;
      return parse$.asObservable();
    });

    triggerFile(el);
    fixture.detectChanges();
    expect(component.state()).toBe('reading');
    expect(capturedSignal?.aborted).toBe(false);

    const cancelBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancel'),
    );
    expect(cancelBtn).toBeTruthy();
    cancelBtn!.click();
    fixture.detectChanges();

    expect(capturedSignal?.aborted).toBe(true);
    expect(component.state()).toBe('idle');
    expect(form.applySuggestion).not.toHaveBeenCalled();
  });

  it('Cancel during uploading stops transition to reading and returns to idle', () => {
    const upload$ = new Subject<MediaUploadResult>();
    const { fixture, component, el } = setup({});
    uploadPhoto.mockReturnValue(upload$.asObservable());

    triggerFile(el);
    fixture.detectChanges();
    expect(component.state()).toBe('uploading');

    const cancelBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancel'),
    );
    cancelBtn!.click();
    fixture.detectChanges();

    expect(component.state()).toBe('idle');
    upload$.next(makeUploadResult());
    expect(parse).not.toHaveBeenCalled();
  });

  it('transitions to failed on parse error, keeps input, and Retry re-parses without re-uploading', () => {
    const form = makeFakeForm(true);
    const { fixture, component, el } = setup({ form });
    parse.mockReturnValueOnce(throwError(() => new Error('provider down')));

    triggerFile(el);
    fixture.detectChanges();

    expect(component.state()).toBe('failed');
    expect(form.applySuggestion).not.toHaveBeenCalled();
    expect(form.restore).not.toHaveBeenCalled();
    expect(el.textContent).toContain("Couldn't read this receipt");
    expect(uploadPhoto).toHaveBeenCalledTimes(1);

    const retryBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    expect(retryBtn).toBeTruthy();

    parse.mockReturnValueOnce(of(makeSuggestion()));
    retryBtn!.click();
    fixture.detectChanges();

    expect(uploadPhoto).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(component.state()).toBe('filled');
  });

  it('shows reconciliation alert for positive diff and adds adjustment on Use receipt total', () => {
    const form = makeFakeForm(false);
    const { fixture, el } = setup({ form });
    parse.mockReturnValue(
      of(
        makeSuggestion({
          printed: { subtotalCents: 4500, totalCents: 5210, currency: 'USD' },
          reconciliation: { computedTotalCents: 5085, differenceCents: 125 },
        }),
      ),
    );

    triggerFile(el);
    fixture.detectChanges();

    expect(el.textContent).toContain('Receipt total is $52.10; items and fees add up to $50.85.');

    const useBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Use receipt total'),
    );
    expect(useBtn).toBeTruthy();
    useBtn!.click();
    fixture.detectChanges();

    expect(form.addCharge).toHaveBeenCalledWith({
      kind: 'adjustment',
      label: 'Receipt adjustment',
      amountCents: 125,
      ratePercent: null,
    });
    expect(el.textContent).not.toContain('Receipt total is $52.10');
  });

  it('shows reconciliation alert for negative diff and adds discount on Use receipt total', () => {
    const form = makeFakeForm(false);
    const { fixture, el } = setup({ form });
    parse.mockReturnValue(
      of(
        makeSuggestion({
          printed: { subtotalCents: 4500, totalCents: 4800, currency: 'USD' },
          reconciliation: { computedTotalCents: 5085, differenceCents: -285 },
        }),
      ),
    );

    triggerFile(el);
    fixture.detectChanges();

    const useBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Use receipt total'),
    );
    useBtn!.click();
    fixture.detectChanges();

    expect(form.addCharge).toHaveBeenCalledWith({
      kind: 'discount',
      label: 'Receipt adjustment',
      amountCents: 285,
      ratePercent: null,
    });
  });

  it('Keep mine dismisses reconciliation alert without adding a charge', () => {
    const form = makeFakeForm(false);
    const { fixture, el } = setup({ form });
    parse.mockReturnValue(
      of(
        makeSuggestion({
          printed: { subtotalCents: 4500, totalCents: 5210, currency: 'USD' },
          reconciliation: { computedTotalCents: 5085, differenceCents: 125 },
        }),
      ),
    );

    triggerFile(el);
    fixture.detectChanges();

    const keepBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Keep mine'),
    );
    keepBtn!.click();
    fixture.detectChanges();

    expect(form.addCharge).not.toHaveBeenCalled();
    expect(el.textContent).not.toContain('Receipt total is $52.10');
  });

  it('shows currency mismatch warning when warnings includes currency_mismatch', () => {
    const { fixture, el } = setup({});
    parse.mockReturnValue(
      of(
        makeSuggestion({
          printed: { subtotalCents: 1800, totalCents: 2160, currency: 'CAD' },
          warnings: ['currency_mismatch'],
        }),
      ),
    );

    triggerFile(el);
    fixture.detectChanges();

    expect(el.textContent).toContain('CAD');
    expect(el.textContent).toContain('USD');
  });

  it('rejects unsupported file types without uploading', () => {
    const { fixture, component, el } = setup({});
    triggerFile(el, new File(['pdf'], 'receipt.pdf', { type: 'application/pdf' }));
    fixture.detectChanges();

    expect(uploadPhoto).not.toHaveBeenCalled();
    expect(component.state()).toBe('failed');
    expect(el.textContent).toContain('JPEG, PNG, or WebP');
  });

  it('does not render alerts when showAlerts is false', () => {
    const { fixture, component, el } = setup({ showAlerts: false });
    triggerFile(el);
    fixture.detectChanges();

    expect(component.state()).toBe('filled');
    expect(el.textContent).toContain('Scan receipt');
    expect(el.textContent).not.toContain('Filled 4 fields');
  });
});
