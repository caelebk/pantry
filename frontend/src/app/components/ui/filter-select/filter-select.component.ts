import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SelectModule } from 'primeng/select';

export interface FilterSelectOption<T = string> {
  label: string;
  value: T;
}

@Component({
  selector: 'pantry-filter-select',
  standalone: true,
  imports: [FormsModule, SelectModule],
  template: `
    <p-select
      data-select-variant="filter"
      appendTo="body"
      styleClass="pantry-filter-select w-full"
      panelStyleClass="pantry-filter-select-overlay"
      optionLabel="label"
      optionValue="value"
      [options]="selectOptions()"
      [ngModel]="value()"
      (ngModelChange)="onValueChange($event)"
      [showClear]="defaultValue() !== null && value() !== defaultValue()"
      [filter]="filter()"
      [inputId]="inputId() || undefined"
      [ariaLabel]="ariaLabel() || label()">
      <ng-template #selectedItem let-option>
        <span class="truncate">
          <span class="text-surface-500 dark:text-surface-400 font-normal">{{ label() }}: </span>
          <span class="text-surface-900 dark:text-white font-medium">{{ option?.label }}</span>
        </span>
      </ng-template>
    </p-select>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilterSelectComponent<T = string> {
  readonly label = input.required<string>();
  readonly options = input.required<readonly FilterSelectOption<T>[]>();
  readonly value = model<T | null>(null);
  readonly defaultValue = input<T | null>(null);
  readonly filter = input<boolean>(false);
  readonly inputId = input<string>('');
  readonly ariaLabel = input<string>('');

  readonly selectOptions = computed(() => [...this.options()]);

  onValueChange(next: T | null): void {
    const fallback = this.defaultValue();
    if (next === null && fallback !== null) {
      this.value.set(fallback);
      return;
    }
    this.value.set(next);
  }
}
