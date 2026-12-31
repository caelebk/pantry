import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, input, model, untracked } from '@angular/core';
import { DialogModule } from 'primeng/dialog';
import { AuthImageComponent } from '../photo-picker/auth-image.component';

@Component({
  selector: 'pantry-image-lightbox',
  standalone: true,
  imports: [CommonModule, DialogModule, AuthImageComponent],
  template: `
    <p-dialog
      [(visible)]="visible"
      [modal]="true"
      [dismissableMask]="true"
      [closeOnEscape]="true"
      [draggable]="false"
      [resizable]="false"
      [header]="title()"
      appendTo="body"
      styleClass="w-[94vw] max-w-4xl"
      (onHide)="onDialogHide()">
      @if (visible() && src(); as imageUrl) {
        <div
          class="flex items-center justify-center min-h-[200px] max-h-[78vh] rounded-xl overflow-hidden bg-surface-100/70 dark:bg-surface-900/70 p-2">
          <pantry-auth-image
            [src]="imageUrl"
            [alt]="alt() || title()"
            imgClass="max-h-[74vh] w-auto max-w-full object-contain mx-auto rounded-lg" />
        </div>
        @if (caption(); as captionText) {
          <p class="type-meta text-surface-600 dark:text-surface-300 mt-3 text-center">
            {{ captionText }}
          </p>
        }
      }
    </p-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageLightboxComponent {
  readonly visible = model<boolean>(false);
  readonly src = input<string | null | undefined>(null);
  readonly alt = input<string>('');
  readonly title = input<string>('');
  readonly caption = input<string | null | undefined>(null);
  readonly returnFocusTo = input<HTMLElement | null>(null);

  private capturedOpener: HTMLElement | null = null;

  constructor() {
    effect(() => {
      const isOpen = this.visible();
      untracked(() => {
        if (isOpen) {
          const active = typeof document !== 'undefined' ? document.activeElement : null;
          this.capturedOpener = active instanceof HTMLElement ? active : null;
        }
      });
    });
  }

  onDialogHide(): void {
    const target = this.returnFocusTo() ?? this.capturedOpener;
    this.capturedOpener = null;
    if (!target) return;

    setTimeout(() => {
      if (target.isConnected && !target.closest('[inert]')) {
        target.focus();
      }
    }, 0);
  }
}
