import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { AiVisionCapabilityDTO } from '@models/ai.model';
import { DiningReceiptSuggestionDTO, ParseDiningReceiptRequestDTO } from '@models/dining.model';
import { DiningReceiptService } from '@services/dining-receipt.service';
import { MediaService } from '@services/media.service';
import { SpinnerComponent } from '@ui';
import { formatCents } from '@utility/dining';
import { DiningFormSnapshot } from '@utility/dining-form-state';
import { Subscription, take } from 'rxjs';
import { APP_CURRENCY } from '../../../../core/config/currency';
import { DiningOrderFormComponent } from '../dining-order-form/dining-order-form.component';
import { DiningReceiptScanAlertsComponent } from './dining-receipt-scan-alerts.component';

export type ReceiptScanState = 'idle' | 'uploading' | 'reading' | 'filled' | 'failed';

export interface ReceiptReconciliationState {
  printedTotalCents: number;
  computedTotalCents: number;
  differenceCents: number;
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

@Component({
  selector: 'pantry-dining-receipt-scan',
  standalone: true,
  imports: [CommonModule, TranslocoModule, SpinnerComponent, DiningReceiptScanAlertsComponent],
  templateUrl: './dining-receipt-scan.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiningReceiptScanComponent implements OnInit {
  private readonly diningReceiptService = inject(DiningReceiptService);
  private readonly mediaService = inject(MediaService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  readonly form = input<DiningOrderFormComponent | null>(null);
  readonly readonly = input<boolean>(false);
  /** Set false when alerts are rendered separately in the orderStatusAlert slot. */
  readonly showAlerts = input<boolean>(true);

  readonly lowConfidenceFieldsChange = output<string[]>();
  readonly receiptPhotoUrlChange = output<string | null>();

  readonly appCurrency = APP_CURRENCY;
  readonly self = this;

  readonly visionCapability = signal<AiVisionCapabilityDTO | null>(null);
  readonly state = signal<ReceiptScanState>('idle');
  readonly filledCount = signal<number>(0);
  readonly errorMessage = signal<string | null>(null);
  readonly uploadedMediaId = signal<string | null>(null);
  readonly uploadedPhotoUrl = signal<string | null>(null);
  readonly initialFillMode = signal<'fillEmpty' | 'replace' | null>(null);
  readonly snapshot = signal<DiningFormSnapshot | null>(null);
  readonly lastSuggestion = signal<DiningReceiptSuggestionDTO | null>(null);
  readonly reconciliation = signal<ReceiptReconciliationState | null>(null);
  readonly reconciliationDismissed = signal<boolean>(false);
  readonly currencyMismatch = signal<boolean>(false);
  readonly printedCurrency = signal<string | null>(null);

  private activeSub?: Subscription;
  private activeAbortController?: AbortController;

  readonly isAvailable = computed<boolean>(() => {
    if (this.readonly()) return false;
    return this.visionCapability()?.available === true;
  });

  readonly isBusy = computed<boolean>(() => {
    const s = this.state();
    return s === 'uploading' || s === 'reading';
  });

  readonly canReplaceEntries = computed<boolean>(
    () =>
      this.state() === 'filled' &&
      this.initialFillMode() === 'fillEmpty' &&
      this.lastSuggestion() !== null,
  );

  readonly canRetry = computed<boolean>(
    () => this.state() === 'failed' && this.uploadedMediaId() !== null,
  );

  readonly showReconciliationAlert = computed<boolean>(() => {
    const rec = this.reconciliation();
    return (
      this.state() === 'filled' &&
      !this.reconciliationDismissed() &&
      rec !== null &&
      rec.differenceCents !== 0
    );
  });

  readonly hasVisibleAlerts = computed<boolean>(
    () => this.isAvailable() && this.state() !== 'idle',
  );

  readonly formattedPrintedTotal = computed<string>(() => {
    const rec = this.reconciliation();
    return formatCents(rec?.printedTotalCents ?? 0, APP_CURRENCY);
  });

  readonly formattedComputedTotal = computed<string>(() => {
    const rec = this.reconciliation();
    return formatCents(rec?.computedTotalCents ?? 0, APP_CURRENCY);
  });

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.abortInFlight();
    });

    if (this.readonly()) {
      this.visionCapability.set(null);
      return;
    }

    this.diningReceiptService
      .getCapabilities()
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (caps) => {
          this.visionCapability.set(caps?.vision ?? null);
        },
        error: () => {
          this.visionCapability.set(null);
        },
      });
  }

  openFilePicker(): void {
    if (!this.isAvailable() || this.isBusy()) return;
    const inputEl = this.fileInput()?.nativeElement;
    if (inputEl) {
      inputEl.value = '';
      inputEl.click();
    }
  }

  onFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement | null;
    const file = inputEl?.files?.[0];
    if (inputEl) {
      inputEl.value = '';
    }
    if (!file || !this.isAvailable()) return;

    this.abortInFlight();
    this.resetFeedbackState();

    const mime = (file.type || '').toLowerCase().trim();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      this.uploadedMediaId.set(null);
      this.uploadedPhotoUrl.set(null);
      this.errorMessage.set(this.transloco.translate('dining.scan.invalidFileTypeAlert'));
      this.state.set('failed');
      return;
    }

    const controller = new AbortController();
    this.activeAbortController = controller;
    this.uploadedMediaId.set(null);
    this.uploadedPhotoUrl.set(null);
    this.state.set('uploading');

    this.activeSub = this.mediaService
      .uploadPhoto(file)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (uploaded) => {
          if (controller.signal.aborted) return;
          this.uploadedMediaId.set(uploaded.id);
          this.uploadedPhotoUrl.set(uploaded.url);
          this.runParse(uploaded.id);
        },
        error: () => {
          if (controller.signal.aborted) return;
          this.errorMessage.set(this.transloco.translate('dining.scan.uploadErrorAlert'));
          this.state.set('failed');
        },
      });
  }

  cancel(): void {
    if (!this.isBusy()) return;
    this.abortInFlight();
    this.state.set('idle');
  }

  retry(): void {
    const mediaId = this.uploadedMediaId();
    if (!mediaId || this.isBusy() || !this.isAvailable()) return;
    this.runParse(mediaId);
  }

  undo(): void {
    const targetForm = this.form();
    const savedSnapshot = this.snapshot();
    if (targetForm && savedSnapshot) {
      targetForm.restore(savedSnapshot);
    }
    this.lowConfidenceFieldsChange.emit([]);
    this.receiptPhotoUrlChange.emit(null);
    this.resetFeedbackState();
    this.state.set('idle');
  }

  replaceEntries(): void {
    const targetForm = this.form();
    const suggestion = this.lastSuggestion();
    const mediaId = this.uploadedMediaId();
    if (!targetForm || !suggestion) return;

    const result = targetForm.applySuggestion(suggestion, 'replace');
    if (mediaId) {
      targetForm.setReceiptPhoto(mediaId, 'receipt_scan');
    }
    this.filledCount.set(result.filled);
    this.initialFillMode.set('replace');
    this.lowConfidenceFieldsChange.emit(result.lowConfidence);
  }

  dismiss(): void {
    this.resetFeedbackState();
    this.state.set('idle');
  }

  useReceiptTotal(): void {
    const targetForm = this.form();
    const rec = this.reconciliation();
    if (!targetForm || !rec || rec.differenceCents === 0) return;

    targetForm.addCharge({
      kind: rec.differenceCents > 0 ? 'adjustment' : 'discount',
      label: this.transloco.translate('dining.scan.receiptAdjustmentLabel'),
      amountCents: Math.abs(rec.differenceCents),
      ratePercent: null,
    });
    this.reconciliationDismissed.set(true);
  }

  keepMine(): void {
    this.reconciliationDismissed.set(true);
  }

  private runParse(mediaId: string): void {
    this.abortInFlight();
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.errorMessage.set(null);
    this.state.set('reading');

    const targetForm = this.form();
    const restaurantIdHint = targetForm?.getRestaurantId();
    const request: ParseDiningReceiptRequestDTO = {
      mediaId,
      ...(targetForm ? { orderTypeHint: targetForm.getOrderType() } : {}),
      ...(restaurantIdHint ? { restaurantIdHint } : {}),
    };

    this.activeSub = this.diningReceiptService
      .parse(request, controller.signal)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (suggestion) => {
          if (controller.signal.aborted) return;
          this.handleSuggestion(suggestion, mediaId);
        },
        error: (err: unknown) => {
          if (
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === 'AbortError')
          ) {
            return;
          }
          this.errorMessage.set(this.transloco.translate('dining.scan.failedAlert'));
          this.state.set('failed');
        },
      });
  }

  private handleSuggestion(suggestion: DiningReceiptSuggestionDTO, mediaId: string): void {
    this.lastSuggestion.set(suggestion);

    const targetForm = this.form();
    if (targetForm) {
      const mode: 'fillEmpty' | 'replace' = targetForm.hasUserEntries() ? 'fillEmpty' : 'replace';
      const result = targetForm.applySuggestion(suggestion, mode);
      targetForm.setReceiptPhoto(mediaId, 'receipt_scan');
      this.initialFillMode.set(mode);
      this.snapshot.set(result.snapshot);
      this.filledCount.set(result.filled);
      this.lowConfidenceFieldsChange.emit(result.lowConfidence);
      this.receiptPhotoUrlChange.emit(this.uploadedPhotoUrl());
    }

    const warnings = suggestion.warnings ?? [];
    this.currencyMismatch.set(warnings.includes('currency_mismatch'));
    this.printedCurrency.set(suggestion.printed?.currency ?? null);

    const diff = suggestion.reconciliation?.differenceCents ?? null;
    if (diff !== null && diff !== 0) {
      const computedTotal = suggestion.reconciliation.computedTotalCents;
      const printedTotal = suggestion.printed?.totalCents ?? computedTotal + diff;
      this.reconciliation.set({
        printedTotalCents: printedTotal,
        computedTotalCents: computedTotal,
        differenceCents: diff,
      });
      this.reconciliationDismissed.set(false);
    } else {
      this.reconciliation.set(null);
      this.reconciliationDismissed.set(true);
    }

    this.state.set('filled');
  }

  private resetFeedbackState(): void {
    this.errorMessage.set(null);
    this.filledCount.set(0);
    this.initialFillMode.set(null);
    this.snapshot.set(null);
    this.lastSuggestion.set(null);
    this.reconciliation.set(null);
    this.reconciliationDismissed.set(true);
    this.currencyMismatch.set(false);
    this.printedCurrency.set(null);
  }

  private abortInFlight(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = undefined;
    }
    if (this.activeSub) {
      this.activeSub.unsubscribe();
      this.activeSub = undefined;
    }
  }
}
