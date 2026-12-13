import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { ReceiptImportCandidate, ReceiptImportService } from '@services/receipt-import.service';
import {
  AlertComponent,
  BadgeComponent,
  EmptyStateComponent,
  PhotoPickerComponent,
  SpinnerComponent,
} from '@ui';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { Subscription } from 'rxjs';

export interface SelectableReceiptRow {
  id: string;
  candidate: ReceiptImportCandidate;
  selected: boolean;
}

@Component({
  selector: 'pantry-receipt-import-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    CheckboxModule,
    DialogModule,
    AlertComponent,
    BadgeComponent,
    EmptyStateComponent,
    PhotoPickerComponent,
    SpinnerComponent,
  ],
  templateUrl: './receipt-import-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceiptImportDialogComponent {
  private readonly receiptImportService = inject(ReceiptImportService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly visible = model<boolean>(false);
  readonly candidatesConfirmed = output<ReceiptImportCandidate[]>();

  readonly photoId = signal<string | null>(null);
  readonly photoUrl = signal<string | null>(null);
  readonly isParsing = signal<boolean>(false);
  readonly parseError = signal<string | null>(null);
  readonly hasScanned = signal<boolean>(false);
  readonly rows = signal<SelectableReceiptRow[]>([]);

  private wasVisible = false;
  private parseSub?: Subscription;

  readonly selectedCount = computed(() => this.rows().filter((r) => r.selected).length);

  readonly allSelected = computed(() => {
    const list = this.rows();
    return list.length > 0 && list.every((r) => r.selected);
  });

  constructor() {
    effect(() => {
      const isVisible = this.visible();
      if (isVisible && !this.wasVisible) {
        this.wasVisible = true;
        untracked(() => this.resetState());
      } else if (!isVisible && this.wasVisible) {
        this.wasVisible = false;
        this.parseSub?.unsubscribe();
        this.isParsing.set(false);
      }
    });
  }

  private resetState(): void {
    this.parseSub?.unsubscribe();
    this.photoId.set(null);
    this.photoUrl.set(null);
    this.isParsing.set(false);
    this.parseError.set(null);
    this.hasScanned.set(false);
    this.rows.set([]);
  }

  onPhotoChange(): void {
    this.parseError.set(null);
    this.hasScanned.set(false);
    this.rows.set([]);
  }

  scanPhoto(): void {
    const mediaId = this.photoId();
    if (!mediaId || this.isParsing()) return;

    this.parseSub?.unsubscribe();
    this.isParsing.set(true);
    this.parseError.set(null);

    this.parseSub = this.receiptImportService
      .parseReceipt({ mediaId })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.isParsing.set(false);
          this.hasScanned.set(true);
          this.rows.set(
            (response.candidates || []).map((candidate, index) => ({
              id: `${index}-${candidate.rawName}`,
              candidate,
              selected: true,
            })),
          );
        },
        error: (err) => {
          this.isParsing.set(false);
          const apiMsg =
            err?.error && typeof err.error === 'object' && typeof err.error.message === 'string'
              ? err.error.message
              : null;
          const fallbackMsg =
            typeof err?.message === 'string' && !err.message.startsWith('Http failure response')
              ? err.message
              : null;
          this.parseError.set(
            apiMsg || fallbackMsg || this.transloco.translate('RECEIPT_IMPORT.PARSE_ERROR'),
          );
        },
      });
  }

  resetScanResults(): void {
    if (this.isParsing()) return;
    this.hasScanned.set(false);
    this.rows.set([]);
    this.parseError.set(null);
  }

  toggleAll(): void {
    const next = !this.allSelected();
    this.rows.update((curr) => curr.map((row) => ({ ...row, selected: next })));
  }

  toggleRow(index: number, selected: boolean): void {
    this.rows.update((curr) =>
      curr.map((row, idx) => (idx === index ? { ...row, selected } : row)),
    );
  }

  confirmSelection(): void {
    const confirmed = this.rows()
      .filter((row) => row.selected)
      .map((row) => row.candidate);
    if (confirmed.length === 0) return;
    this.candidatesConfirmed.emit(confirmed);
    this.visible.set(false);
  }

  onDialogVisibleChange(nextVisible: boolean): void {
    if (!nextVisible && this.isParsing()) {
      this.visible.set(true);
      return;
    }
    this.visible.set(nextVisible);
  }

  closeDialog(): void {
    if (this.isParsing()) return;
    this.visible.set(false);
  }
}
