import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CheckboxModule } from 'primeng/checkbox';

export type CheckboxRowVariant = 'default' | 'in-cart';

/**
 * Accessible checkbox row wrapping PrimeNG `p-checkbox` with a 42px minimum touch target.
 * Supports optional label/hint text or projected label content.
 */
@Component({
  selector: 'pantry-checkbox-row',
  standalone: true,
  imports: [FormsModule, CheckboxModule],
  host: { class: 'inline-block' },
  template: `
    <label
      class="inline-flex min-h-[42px] items-center gap-2.5 select-none"
      [class.cursor-pointer]="!disabled()"
      [class.cursor-not-allowed]="disabled()"
      [class.opacity-60]="disabled()"
      [attr.for]="inputId() || null">
      <p-checkbox
        [binary]="true"
        [inputId]="inputId() || undefined"
        [disabled]="disabled()"
        [styleClass]="checkboxStyleClass()"
        [(ngModel)]="checked" />
      <span class="min-w-0 flex flex-col">
        @if (label()) {
          <span class="text-sm font-medium text-surface-800 dark:text-surface-100 leading-snug">
            {{ label() }}
          </span>
        } @else {
          <ng-content />
        }
        @if (hint()) {
          <span class="type-meta text-surface-500 dark:text-surface-400">
            {{ hint() }}
          </span>
        }
      </span>
    </label>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckboxRowComponent {
  readonly checked = model<boolean>(false);
  readonly label = input<string>('');
  readonly hint = input<string>('');
  readonly disabled = input<boolean>(false);
  readonly variant = input<CheckboxRowVariant>('default');
  readonly inputId = input<string>('');

  readonly checkboxStyleClass = computed(() =>
    this.variant() === 'in-cart' ? 'checkbox-in-cart' : '',
  );
}
