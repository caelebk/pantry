import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type ProgressBarVariant = 'primary' | 'fresh' | 'expiring' | 'expired';
export type ProgressBarSize = 'sm' | 'md' | 'lg';

const VARIANT_CLASSES: Record<ProgressBarVariant, string> = {
  primary: 'bg-primary-700 dark:bg-primary-500',
  fresh: 'bg-emerald-600 dark:bg-emerald-500',
  expiring: 'bg-amber-500 dark:bg-amber-400',
  expired: 'bg-rose-600 dark:bg-rose-500',
};

const SIZE_CLASSES: Record<ProgressBarSize, string> = {
  sm: 'h-1.5',
  md: 'h-2',
  lg: 'h-2.5',
};

@Component({
  selector: 'pantry-progress-bar',
  standalone: true,
  template: `
    <div
      class="progress-track"
      [class]="sizeClass()"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      [attr.aria-valuenow]="clampedValue()"
      [attr.aria-label]="ariaLabel() || null">
      <div
        class="h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none"
        [class]="fillClass()"
        [style.width.%]="clampedValue()"></div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgressBarComponent {
  readonly value = input<number>(0);
  readonly variant = input<ProgressBarVariant>('fresh');
  readonly size = input<ProgressBarSize>('md');
  readonly ariaLabel = input<string>('');

  readonly clampedValue = computed(() => Math.min(100, Math.max(0, this.value())));
  readonly sizeClass = computed(() => SIZE_CLASSES[this.size()]);
  readonly fillClass = computed(() => VARIANT_CLASSES[this.variant()]);
}
