import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';

@Component({
  selector: 'pantry-quantity-stepper',
  standalone: true,
  template: `
    <div
      class="inline-flex items-center gap-1 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/70 dark:bg-surface-800/70 p-0.5"
      [class.opacity-60]="disabled()">
      <button
        type="button"
        class="btn-icon-sm"
        [disabled]="disabled() || value() <= min()"
        [attr.aria-label]="decrementLabel()"
        (click)="stepBy(-1)">
        <i class="pi pi-minus text-xs" aria-hidden="true"></i>
      </button>
      <span
        class="min-w-10 px-1.5 text-center text-sm font-medium tabular-nums text-surface-900 dark:text-white select-none">
        {{ value() }}
        @if (unit()) {
          <span class="ml-0.5 text-xs font-normal text-surface-500 dark:text-surface-400">{{
            unit()
          }}</span>
        }
      </span>
      <button
        type="button"
        class="btn-icon-sm"
        [disabled]="disabled() || value() >= max()"
        [attr.aria-label]="incrementLabel()"
        (click)="stepBy(1)">
        <i class="pi pi-plus text-xs" aria-hidden="true"></i>
      </button>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuantityStepperComponent {
  readonly value = model<number>(1);
  readonly min = input<number>(0);
  readonly max = input<number>(999);
  readonly step = input<number>(1);
  readonly unit = input<string>('');
  readonly disabled = input<boolean>(false);
  readonly decrementLabel = input<string>('Decrease quantity');
  readonly incrementLabel = input<string>('Increase quantity');

  stepBy(direction: -1 | 1): void {
    if (this.disabled()) {
      return;
    }
    const raw = this.value() + direction * this.step();
    const rounded = Math.round(raw * 1000) / 1000;
    const clamped = Math.min(this.max(), Math.max(this.min(), rounded));
    this.value.set(clamped);
  }
}
