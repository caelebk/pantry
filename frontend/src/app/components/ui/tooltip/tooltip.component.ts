import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right';

let nextTooltipId = 0;

/**
 * Lightweight accessible tooltip wrapper (`<pantry-tooltip text="...">`).
 * Shows on pointer hover and keyboard focus-within, hides on leave, blur, or Escape.
 */
@Component({
  selector: 'pantry-tooltip',
  standalone: true,
  host: {
    class: 'relative inline-flex items-center',
    '(mouseenter)': 'show()',
    '(mouseleave)': 'hide()',
    '(focusin)': 'show()',
    '(focusout)': 'hide()',
    '(keydown.escape)': 'hide()',
  },
  template: `
    <ng-content />
    @if (visible() && !disabled() && text()) {
      <span [id]="tooltipId" role="tooltip" [class]="panelClasses()">
        {{ text() }}
      </span>
    }
  `,
  styles: `
    @keyframes pantryTooltipIn {
      from {
        opacity: 0;
        transform: scale(0.96);
      }
      to {
        opacity: 1;
        transform: scale(1);
      }
    }

    .pantry-tooltip-panel {
      animation: pantryTooltipIn var(--motion-duration-instant, 120ms)
        var(--motion-ease-enter, cubic-bezier(0.16, 1, 0.3, 1)) both;
    }

    @media (prefers-reduced-motion: reduce) {
      .pantry-tooltip-panel {
        animation: none;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TooltipComponent {
  readonly text = input.required<string>();
  readonly position = input<TooltipPosition>('top');
  readonly disabled = input<boolean>(false);

  readonly tooltipId = `pantry-tooltip-${nextTooltipId++}`;
  readonly visible = signal(false);

  readonly panelClasses = computed(() => {
    const positionMap: Record<TooltipPosition, string> = {
      top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
      bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
      left: 'right-full top-1/2 -translate-y-1/2 mr-2',
      right: 'left-full top-1/2 -translate-y-1/2 ml-2',
    };
    return [
      'pantry-tooltip-panel',
      'pointer-events-none absolute z-50 whitespace-nowrap rounded-lg px-2.5 py-1.5',
      'type-meta font-medium',
      'bg-surface-900 text-white border border-surface-700/80 shadow-lg',
      'dark:bg-surface-700 dark:text-surface-50 dark:border-white/15',
      positionMap[this.position()],
    ].join(' ');
  });

  show(): void {
    if (!this.disabled() && this.text()) {
      this.visible.set(true);
    }
  }

  hide(): void {
    this.visible.set(false);
  }
}
