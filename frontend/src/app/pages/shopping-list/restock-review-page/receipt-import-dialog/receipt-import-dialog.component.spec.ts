import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { MediaService } from '@services/media.service';
import {
  ParseReceiptResponse,
  ReceiptImportCandidate,
  ReceiptImportService,
} from '@services/receipt-import.service';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../../public/i18n/en.json';
import { ReceiptImportDialogComponent } from './receipt-import-dialog.component';

const RECEIPT_IMPORT_TRANSLATIONS = {
  SCAN_BUTTON: 'Scan receipt / haul',
  DIALOG_TITLE: 'Scan receipt or grocery haul',
  DIALOG_DESCRIPTION:
    'Upload a photo of a grocery receipt or countertop haul to extract items and add them to restock review.',
  PHOTO_LABEL: 'Receipt or grocery haul photo',
  PHOTO_HINT: 'Supports JPEG, PNG, or WebP images up to 5 MB.',
  SCAN_PHOTO: 'Scan photo',
  SCANNING: 'Scanning photo for grocery items...',
  SCAN_ANOTHER: 'Scan another photo',
  CANCEL: 'Cancel',
  NO_ITEMS_TITLE: 'No grocery items detected',
  NO_ITEMS_DESCRIPTION: 'Try a clearer, well-lit photo of your receipt or grocery haul.',
  SUMMARY_ONE: 'Found 1 item ({{selected}} selected)',
  SUMMARY_OTHER: 'Found {{total}} items ({{selected}} selected)',
  SELECT_ALL: 'Select all',
  DESELECT_ALL: 'Deselect all',
  SELECT_ITEM_ARIA: 'Include {{name}} in restock review',
  MATCHED_INGREDIENT: 'Matched: {{name}}',
  NEW_INGREDIENT: 'New ingredient',
  EXPIRES_ON: 'Suggested expiry: {{date}}',
  ADD_TO_REVIEW: 'Add {{count}} to review',
  PARSE_ERROR: 'Could not scan this photo. Check your AI provider settings and try again.',
  DRAFT_NOTE: 'Imported from receipt: {{rawName}}',
  IMPORTED_TOAST_ONE: 'Added 1 item from receipt to restock review.',
  IMPORTED_TOAST_OTHER: 'Added {{count}} items from receipt to restock review.',
  IMPORTED_TOAST_TITLE: 'Items added',
};

describe('ReceiptImportDialogComponent', () => {
  let fixture: ComponentFixture<ReceiptImportDialogComponent>;
  let component: ReceiptImportDialogComponent;
  let mockReceiptImportService: { parseReceipt: ReturnType<typeof vi.fn> };
  let mockMediaService: {
    uploadPhoto: ReturnType<typeof vi.fn>;
    deletePhoto: ReturnType<typeof vi.fn>;
    getObjectUrl: ReturnType<typeof vi.fn>;
  };

  const sampleCandidates: ReceiptImportCandidate[] = [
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
    {
      rawName: 'Artisan Sourdough Loaf',
      quantity: 1,
      unitId: 1,
      unitName: 'piece',
      unitShortName: 'pc',
      ingredientId: null,
      ingredientName: null,
      ingredientGroupName: null,
      matchConfidence: 0,
      locationId: 1,
      locationName: 'Pantry',
      suggestedExpirationDate: null,
      shelfLifeDays: null,
    },
  ];

  beforeEach(async () => {
    mockReceiptImportService = {
      parseReceipt: vi.fn(),
    };
    mockMediaService = {
      uploadPhoto: vi.fn(() =>
        of({
          id: 'media-receipt-1',
          url: '/api/v1/media/media-receipt-1',
          mimeType: 'image/jpeg',
          byteSize: 128,
          createdAt: '2026-12-12T00:00:00.000Z',
        }),
      ),
      deletePhoto: vi.fn(() => of(undefined)),
      getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)),
    };

    await TestBed.configureTestingModule({
      imports: [
        ReceiptImportDialogComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: { ...translations, RECEIPT_IMPORT: RECEIPT_IMPORT_TRANSLATIONS } },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: ReceiptImportService, useValue: mockReceiptImportService },
        { provide: MediaService, useValue: mockMediaService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ReceiptImportDialogComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.componentRef.setInput('visible', false);
    fixture.detectChanges();
    fixture.destroy();
  });

  const openDialogWithPhoto = () => {
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();

    const fileInput = document.body.querySelector(
      'pantry-photo-picker input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'receipt.jpg', {
      type: 'image/jpeg',
    });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };

  it('uploads photo via pantry-photo-picker, displays spinner while parsing, and renders parsed candidates', () => {
    const parse$ = new Subject<ParseReceiptResponse>();
    mockReceiptImportService.parseReceipt.mockReturnValue(parse$);

    openDialogWithPhoto();
    expect(component.photoId()).toBe('media-receipt-1');

    const scanBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Scan photo'),
    ) as HTMLButtonElement;
    expect(scanBtn).toBeDefined();
    expect(scanBtn.disabled).toBe(false);
    scanBtn.click();
    fixture.detectChanges();

    expect(mockReceiptImportService.parseReceipt).toHaveBeenCalledWith({
      mediaId: 'media-receipt-1',
    });
    expect(component.isParsing()).toBe(true);
    expect(document.body.querySelector('pantry-spinner')).not.toBeNull();

    parse$.next({
      candidates: sampleCandidates,
      providerId: 'prov-1',
      providerName: 'OpenAI Vision',
      modelId: 'gpt-4o-mini',
    });
    parse$.complete();
    fixture.detectChanges();

    expect(component.isParsing()).toBe(false);
    expect(document.body.textContent).toContain('Whole Milk');
    expect(document.body.textContent).toContain('Artisan Sourdough Loaf');
    expect(document.body.textContent).toContain('2026-12-19');
  });

  it('displays pantry-alert when ReceiptImportService returns an error', () => {
    mockReceiptImportService.parseReceipt.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: {
              status: 'error',
              message:
                'No AI provider configured for this kitchen. Configure a vision-capable provider in Assistant settings.',
            },
          }),
      ),
    );

    openDialogWithPhoto();
    component.scanPhoto();
    fixture.detectChanges();

    expect(component.isParsing()).toBe(false);
    const alert = document.body.querySelector('pantry-alert') as HTMLElement;
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain('No AI provider configured for this kitchen');
  });

  it('shows empty state when zero items are detected in the photo', () => {
    mockReceiptImportService.parseReceipt.mockReturnValue(
      of({
        candidates: [],
        providerId: 'prov-1',
        providerName: 'OpenAI Vision',
        modelId: 'gpt-4o-mini',
      }),
    );

    openDialogWithPhoto();
    component.scanPhoto();
    fixture.detectChanges();

    expect(document.body.querySelector('pantry-empty-state')).not.toBeNull();
    expect(document.body.textContent).toContain('No grocery items detected');
  });

  it('emits only selected confirmed candidates and closes dialog', () => {
    mockReceiptImportService.parseReceipt.mockReturnValue(
      of({
        candidates: sampleCandidates,
        providerId: 'prov-1',
        providerName: 'OpenAI Vision',
        modelId: 'gpt-4o-mini',
      }),
    );

    const emitted: ReceiptImportCandidate[][] = [];
    component.candidatesConfirmed.subscribe((c) => emitted.push(c));

    openDialogWithPhoto();
    component.scanPhoto();
    fixture.detectChanges();

    component.toggleRow(1, false);
    fixture.detectChanges();

    component.confirmSelection();
    fixture.detectChanges();

    expect(emitted.length).toBe(1);
    expect(emitted[0]).toEqual([sampleCandidates[0]]);
    expect(component.visible()).toBe(false);
  });
});
