import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoModule } from '@jsverse/transloco';
import { AlertComponent } from '@ui';
import type { DiningReceiptScanComponent } from './dining-receipt-scan.component';

@Component({
  selector: 'pantry-dining-receipt-scan-alerts',
  standalone: true,
  imports: [CommonModule, TranslocoModule, AlertComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (scanner().hasVisibleAlerts()) {
      <div class="space-y-3" *transloco="let t">
        @if (scanner().state() === 'uploading') {
          <pantry-alert variant="info">
            <div class="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
              <span class="leading-5">{{ t('dining.scan.uploadingAlert') }}</span>
              <button
                type="button"
                class="btn-ghost -my-1.5 -me-1 shrink-0"
                (click)="scanner().cancel()">
                {{ t('dining.scan.cancel') }}
              </button>
            </div>
          </pantry-alert>
        } @else if (scanner().state() === 'reading') {
          <pantry-alert variant="info">
            <div class="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
              <span class="leading-5">{{ t('dining.scan.readingAlert') }}</span>
              <button
                type="button"
                class="btn-ghost -my-1.5 -me-1 shrink-0"
                (click)="scanner().cancel()">
                {{ t('dining.scan.cancel') }}
              </button>
            </div>
          </pantry-alert>
        } @else if (scanner().state() === 'filled') {
          <pantry-alert
            variant="success"
            [dismissible]="true"
            [dismissLabel]="t('dining.scan.dismiss')"
            (dismissed)="scanner().dismiss()">
            <div class="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
              <span class="leading-5">
                @if (scanner().filledCount() === 0) {
                  {{ t('dining.scan.filledAlertNone') }}
                } @else if (scanner().filledCount() === 1) {
                  {{ t('dining.scan.filledAlertOne') }}
                } @else {
                  {{ t('dining.scan.filledAlert', { count: scanner().filledCount() }) }}
                }
              </span>
              <div class="flex flex-wrap items-center gap-1 -my-1.5 shrink-0">
                @if (scanner().canReplaceEntries()) {
                  <button type="button" class="btn-ghost" (click)="scanner().replaceEntries()">
                    {{ t('dining.scan.replaceEntries') }}
                  </button>
                }
                <button type="button" class="btn-ghost" (click)="scanner().undo()">
                  <i class="pi pi-undo text-xs" aria-hidden="true"></i>
                  <span>{{ t('dining.scan.undo') }}</span>
                </button>
              </div>
            </div>
          </pantry-alert>

          @if (scanner().currencyMismatch()) {
            <pantry-alert variant="warning">
              @if (scanner().printedCurrency(); as currency) {
                {{
                  t('dining.scan.currencyMismatch', {
                    printedCurrency: currency,
                    appCurrency: scanner().appCurrency,
                  })
                }}
              } @else {
                {{
                  t('dining.scan.currencyMismatchGeneric', {
                    appCurrency: scanner().appCurrency,
                  })
                }}
              }
            </pantry-alert>
          }

          @if (scanner().showReconciliationAlert()) {
            <pantry-alert variant="warning" [title]="t('dining.scan.reconciliationTitle')">
              <div class="space-y-2.5">
                <p>
                  {{
                    t('dining.scan.reconciliationMessage', {
                      printed: scanner().formattedPrintedTotal(),
                      computed: scanner().formattedComputedTotal(),
                    })
                  }}
                </p>
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" class="btn-secondary" (click)="scanner().useReceiptTotal()">
                    {{ t('dining.scan.useReceiptTotal') }}
                  </button>
                  <button type="button" class="btn-ghost" (click)="scanner().keepMine()">
                    {{ t('dining.scan.keepMine') }}
                  </button>
                </div>
              </div>
            </pantry-alert>
          }
        } @else if (scanner().state() === 'failed') {
          <pantry-alert
            variant="danger"
            [dismissible]="true"
            [dismissLabel]="t('dining.scan.dismiss')"
            (dismissed)="scanner().dismiss()">
            <div class="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
              <span class="leading-5">{{
                scanner().errorMessage() || t('dining.scan.failedAlert')
              }}</span>
              @if (scanner().canRetry()) {
                <button
                  type="button"
                  class="btn-ghost -my-1.5 -me-1 shrink-0"
                  (click)="scanner().retry()">
                  {{ t('dining.scan.retry') }}
                </button>
              }
            </div>
          </pantry-alert>
        }
      </div>
    }
  `,
})
export class DiningReceiptScanAlertsComponent {
  readonly scanner = input.required<DiningReceiptScanComponent>();
}
