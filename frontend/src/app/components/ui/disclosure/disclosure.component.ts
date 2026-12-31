import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';

export type DisclosureVariant = 'ghost' | 'card';

let nextDisclosureId = 0;

/**
 * Accessible disclosure / collapsible section with a 42px trigger and a bounded
 * `grid-template-rows` reveal animation respecting `prefers-reduced-motion`.
 */
@Component({
  selector: 'pantry-disclosure',
  standalone: true,
  host: { class: 'block w-full' },
  template: `
    <div [class]="wrapperClasses()">
      <button
        type="button"
        [attr.aria-expanded]="open()"
        [attr.aria-controls]="panelId"
        (click)="toggle()"
        [class]="triggerClasses()">
        <span class="min-w-0 flex items-center gap-2">
          <span class="text-sm font-medium text-surface-800 dark:text-surface-100 truncate">
            {{ label() }}
          </span>
          @if (meta()) {
            <span class="type-meta text-surface-500 dark:text-surface-400 shrink-0">
              {{ meta() }}
            </span>
          }
        </span>
        <i
          class="pi pi-chevron-down text-xs text-surface-500 dark:text-surface-400 shrink-0 pantry-disclosure-chevron"
          [class.rotate-180]="open()"
          aria-hidden="true"></i>
      </button>

      <div
        [id]="panelId"
        class="pantry-disclosure-panel"
        [class.pantry-disclosure-panel--open]="open()"
        [attr.aria-hidden]="!open()">
        <div class="pantry-disclosure-inner">
          <div [class]="contentClasses()">
            <ng-content />
          </div>
        </div>
      </div>
    </div>
  `,
  styles: `
    .pantry-disclosure-panel {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      transition:
        grid-template-rows var(--motion-duration-state, 220ms)
          var(--motion-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
        opacity var(--motion-duration-control, 180ms) ease;
    }

    .pantry-disclosure-panel--open {
      grid-template-rows: 1fr;
      opacity: 1;
    }

    .pantry-disclosure-inner {
      overflow: hidden;
      min-height: 0;
    }

    .pantry-disclosure-chevron {
      transition: transform var(--motion-duration-control, 180ms)
        var(--motion-ease-standard, cubic-bezier(0.2, 0, 0, 1));
    }

    @media (prefers-reduced-motion: reduce) {
      .pantry-disclosure-panel,
      .pantry-disclosure-chevron {
        transition: none;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DisclosureComponent {
  readonly label = input.required<string>();
  readonly meta = input<string>('');
  readonly open = model<boolean>(false);
  readonly variant = input<DisclosureVariant>('ghost');

  readonly panelId = `pantry-disclosure-panel-${nextDisclosureId++}`;

  readonly wrapperClasses = computed(() =>
    this.variant() === 'card'
      ? 'rounded-2xl border border-surface-200/80 dark:border-white/10 bg-white/75 dark:bg-surface-900/50 overflow-hidden'
      : 'w-full',
  );

  readonly triggerClasses = computed(() => {
    const base =
      'w-full min-h-[42px] flex items-center justify-between gap-3 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded-xl transition-colors';
    return this.variant() === 'card'
      ? `${base} px-4 py-2.5 hover:bg-surface-100/70 dark:hover:bg-white/5`
      : `${base} px-2 py-1.5 hover:bg-surface-100/60 dark:hover:bg-white/5`;
  });

  readonly contentClasses = computed(() =>
    this.variant() === 'card' ? 'px-4 pb-4 pt-1' : 'px-2 pb-2 pt-1',
  );

  toggle(): void {
    this.open.update((value) => !value);
  }
}
