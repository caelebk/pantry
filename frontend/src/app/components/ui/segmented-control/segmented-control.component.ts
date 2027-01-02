import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  model,
  NgZone,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';

export interface SegmentedOption<T = string> {
  value: T;
  label: string;
  icon?: string;
  disabled?: boolean;
}

/** Single-select radio group. Two-way bind with `[(value)]`. Arrow keys move and select. */
@Component({
  selector: 'pantry-segmented-control',
  standalone: true,
  template: `
    <div
      #track
      role="radiogroup"
      [attr.aria-label]="ariaLabel()"
      [attr.aria-labelledby]="ariaLabelledBy()"
      class="relative inline-flex items-center gap-0.5 p-0 rounded-xl bg-surface-100 dark:bg-surface-800 ring-1 ring-inset ring-surface-200 dark:ring-surface-700">
      @if (pillWidth() > 0) {
        <span
          aria-hidden="true"
          data-testid="segmented-pill"
          class="pointer-events-none absolute inset-y-0 left-0 rounded-xl bg-primary-700 border border-primary-700 motion-reduce:transition-none"
          [class.transition-[transform,width]]="pillAnimated()"
          [class.duration-[220ms]]="pillAnimated()"
          [class.ease-[cubic-bezier(0.16,1,0.3,1)]]="pillAnimated()"
          [style.transform]="'translate3d(' + pillLeft() + 'px, 0, 0)'"
          [style.width.px]="pillWidth()"></span>
      }
      @for (option of options(); track option.value; let i = $index) {
        <button
          #optionBtn
          type="button"
          role="radio"
          [attr.aria-checked]="isSelected(option.value)"
          [attr.tabindex]="tabIndexFor(i)"
          [disabled]="disabled() || !!option.disabled"
          (click)="select(option.value)"
          (keydown)="onKeydown($event, i)"
          [class]="optionClasses(isSelected(option.value))">
          @if (option.icon) {
            <i [class]="option.icon" aria-hidden="true"></i>
          }
          <span>{{ option.label }}</span>
        </button>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SegmentedControlComponent<T = string> {
  options = input.required<SegmentedOption<T>[]>();
  value = model<T | undefined>(undefined);
  disabled = input<boolean>(false);
  ariaLabel = input<string>();
  ariaLabelledBy = input<string>();

  private readonly track = viewChild<ElementRef<HTMLElement>>('track');
  private readonly optionButtons = viewChildren<ElementRef<HTMLButtonElement>>('optionBtn');
  private readonly destroyRef = inject(DestroyRef);
  private readonly ngZone = inject(NgZone);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly selectedIndex = computed(() =>
    this.options().findIndex((o) => o.value === this.value()),
  );

  /** The selected option is the tab stop; with no selection the first enabled option is. */
  private activeIndex = computed(() => {
    const index = this.selectedIndex();
    if (index !== -1 && !this.options()[index]?.disabled) return index;
    const firstEnabled = this.options().findIndex((o) => !o.disabled);
    return firstEnabled === -1 ? 0 : firstEnabled;
  });

  private readonly pillRect = signal<{ left: number; width: number }>({ left: 0, width: 0 });
  readonly pillLeft = computed(() => this.pillRect().left);
  readonly pillWidth = computed(() => this.pillRect().width);
  readonly pillAnimated = signal(false);
  private rafId: number | null = null;

  constructor() {
    effect(() => {
      this.selectedIndex();
      this.optionButtons();
      this.measurePill();
    });

    afterNextRender(() => {
      this.measurePill();
      const trackEl = this.track()?.nativeElement;
      if (trackEl && typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => {
          this.ngZone.run(() => this.measurePill());
        });
        observer.observe(trackEl);
        this.destroyRef.onDestroy(() => observer.disconnect());
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(this.rafId);
      }
    });
  }

  private measurePill(): void {
    const idx = this.selectedIndex();
    const btn = idx >= 0 ? this.optionButtons()[idx]?.nativeElement : undefined;
    const next =
      btn && btn.offsetWidth > 0
        ? { left: btn.offsetLeft, width: btn.offsetWidth }
        : { left: 0, width: 0 };

    const prev = this.pillRect();
    if (prev.left !== next.left || prev.width !== next.width) {
      this.pillRect.set(next);
    }

    if (next.width > 0 && !this.pillAnimated() && this.rafId === null) {
      if (typeof requestAnimationFrame !== 'undefined') {
        this.rafId = requestAnimationFrame(() => {
          this.rafId = null;
          this.ngZone.run(() => this.pillAnimated.set(true));
        });
      } else {
        this.pillAnimated.set(true);
      }
    }
  }

  isSelected(value: T): boolean {
    return value === this.value();
  }

  tabIndexFor(index: number): number {
    return index === this.activeIndex() ? 0 : -1;
  }

  select(value: T): void {
    const opt = this.options().find((o) => o.value === value);
    if (!this.disabled() && !opt?.disabled) {
      this.value.set(value);
    }
  }

  onKeydown(event: KeyboardEvent, index: number): void {
    const opts = this.options();
    const count = opts.length;
    if (count === 0) return;

    const findNextEnabled = (start: number, step: 1 | -1): number => {
      for (let offset = 1; offset <= count; offset++) {
        const candidate = (start + step * offset + count) % count;
        if (!opts[candidate].disabled) return candidate;
      }
      return -1;
    };

    let target = -1;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        target = findNextEnabled(index, 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        target = findNextEnabled(index, -1);
        break;
      case 'Home':
        target = opts.findIndex((o) => !o.disabled);
        break;
      case 'End':
        for (let i = count - 1; i >= 0; i--) {
          if (!opts[i].disabled) {
            target = i;
            break;
          }
        }
        break;
      default:
        return;
    }
    if (target < 0) return;
    event.preventDefault();
    this.select(opts[target].value);
    const buttons = this.host.nativeElement.querySelectorAll<HTMLElement>('[role="radio"]');
    buttons[target]?.focus();
  }

  optionClasses(selected: boolean): string {
    const base =
      'relative z-10 inline-flex items-center justify-center gap-2 min-h-[42px] px-3 whitespace-nowrap shrink-0 rounded-xl text-sm font-medium cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-60';
    if (selected) {
      const fallbackHighlight =
        this.pillWidth() === 0 ? 'bg-primary-700 border-primary-700' : 'border-transparent';
      return `${base} border ${fallbackHighlight} text-white font-semibold`;
    }
    return `${base} border border-transparent text-surface-600 dark:text-surface-300 hover:bg-surface-200/50 dark:hover:bg-white/10`;
  }
}
