import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Canonical page header with optional flush-left back link/button, title, subtitle,
 * metadata slot (`[headerMeta]`), and trailing action slot (`[headerActions]`).
 */
@Component({
  selector: 'pantry-page-header',
  standalone: true,
  imports: [RouterLink],
  host: { class: 'block w-full min-w-0' },
  template: `
    @if (backLabel()) {
      <div class="w-full">
        @if (backLink() !== null) {
          <a
            [routerLink]="backLink()"
            [attr.aria-label]="backAriaLabel() || backLabel()"
            [class]="backControlClass()">
            <i class="pi pi-arrow-left text-xs" aria-hidden="true"></i>
            <span>{{ backLabel() }}</span>
          </a>
        } @else {
          <button
            type="button"
            [disabled]="backDisabled()"
            [attr.aria-label]="backAriaLabel() || backLabel()"
            (click)="backClick.emit()"
            [class]="backControlClass()">
            <i class="pi pi-arrow-left text-xs" aria-hidden="true"></i>
            <span>{{ backLabel() }}</span>
          </button>
        }
      </div>
    }

    <div [class]="containerClass()">
      <header class="page-header">
        <div class="min-w-0">
          <h1 class="type-page-title text-surface-900 dark:text-white">{{ title() }}</h1>
          @if (subtitle()) {
            <p class="mt-1 text-sm text-surface-600 dark:text-surface-300">{{ subtitle() }}</p>
          }
          <div class="mt-2 empty:hidden">
            <ng-content select="[headerMeta]" />
          </div>
        </div>
        <div class="page-header__actions shrink-0 empty:hidden">
          <ng-content select="[headerActions]" />
        </div>
      </header>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
  readonly backLabel = input<string>('');
  readonly backAriaLabel = input<string>('');
  readonly backLink = input<string | readonly unknown[] | null>(null);
  readonly backDisabled = input<boolean>(false);
  readonly centered = input<boolean>(false);

  readonly backClick = output<void>();

  readonly containerClass = computed(() =>
    this.centered() ? 'w-full md:w-[50vw] max-w-full mx-auto' : 'w-full min-w-0',
  );

  readonly backControlClass = () =>
    'btn-ghost -ms-3.5 hover:!bg-transparent mb-1 min-h-[42px] inline-flex items-center gap-2';
}
