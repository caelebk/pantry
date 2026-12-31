import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { DialogModule } from 'primeng/dialog';

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl';

const DIALOG_WIDTHS: Record<DialogSize, string> = {
  sm: '24rem',
  md: '28rem',
  lg: '36rem',
  xl: '45rem',
};

/**
 * Canonical modal dialog wrapper around PrimeNG `p-dialog`.
 * Enforces consistent viewport-safe sizing, body portal rendering, focus containment,
 * and a standard body/footer slot layout.
 */
@Component({
  selector: 'pantry-dialog',
  standalone: true,
  imports: [DialogModule],
  template: `
    <p-dialog
      [header]="header()"
      [(visible)]="visible"
      [modal]="true"
      [draggable]="false"
      [resizable]="false"
      [closable]="closable()"
      [closeOnEscape]="closeOnEscape()"
      [dismissableMask]="dismissableMask()"
      [blockScroll]="blockScroll()"
      [closeAriaLabel]="closeAriaLabel()"
      [styleClass]="styleClass()"
      appendTo="body"
      [style]="dialogStyle()"
      (onShow)="shown.emit()"
      (onHide)="hidden.emit()">
      <div class="min-w-0">
        <ng-content />
      </div>
      <div
        class="flex flex-wrap items-center justify-end gap-3 pt-4 mt-5 border-t border-surface-200/75 dark:border-white/10 empty:hidden">
        <ng-content select="[dialogFooter]" />
      </div>
    </p-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DialogComponent {
  readonly header = input<string>('');
  readonly visible = model<boolean>(false);
  readonly size = input<DialogSize>('md');
  readonly closable = input<boolean>(true);
  readonly closeOnEscape = input<boolean>(true);
  readonly dismissableMask = input<boolean>(false);
  readonly blockScroll = input<boolean>(true);
  readonly closeAriaLabel = input<string>('Close');
  readonly styleClass = input<string>('');

  readonly shown = output<void>();
  readonly hidden = output<void>();

  readonly dialogStyle = computed(() => ({
    width: `min(${DIALOG_WIDTHS[this.size()]}, calc(100vw - 2rem))`,
    maxHeight: 'calc(100dvh - 2rem)',
  }));
}
