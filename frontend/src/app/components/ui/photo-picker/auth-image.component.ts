import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { MediaService } from '../../../services/media.service';
import { SpinnerComponent } from '../spinner/spinner.component';

@Component({
  selector: 'pantry-auth-image',
  standalone: true,
  imports: [CommonModule, SpinnerComponent],
  host: { class: 'block h-full w-full' },
  template: `
    @if (blobUrl(); as resolvedUrl) {
      <img
        [src]="resolvedUrl"
        [alt]="alt()"
        [class]="imgClass()"
        loading="lazy"
        decoding="async"
        (error)="onImageError()" />
    } @else if (isLoading()) {
      <div
        class="flex h-full w-full items-center justify-center bg-surface-100 dark:bg-surface-800">
        <pantry-spinner [announce]="false" size="sm" color="surface" />
      </div>
    } @else {
      <div
        class="flex h-full w-full items-center justify-center bg-surface-100 dark:bg-surface-800 text-surface-400 dark:text-surface-500"
        aria-hidden="true">
        <i [class]="fallbackIcon() + ' text-xl'"></i>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthImageComponent {
  private readonly mediaService = inject(MediaService);

  readonly src = input<string | null | undefined>(null);
  readonly alt = input<string>('');
  readonly fallbackIcon = input<string>('pi pi-image');
  readonly imgClass = input<string>('w-full h-full object-cover');

  readonly blobUrl = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly hasError = signal<boolean>(false);

  constructor() {
    effect((onCleanup) => {
      const source = this.src()?.trim() || null;
      this.blobUrl.set(null);
      this.hasError.set(false);

      if (!source) {
        this.isLoading.set(false);
        return;
      }

      this.isLoading.set(true);
      const sub = this.mediaService.getObjectUrl(source).subscribe({
        next: (objectUrl) => {
          this.blobUrl.set(objectUrl);
          this.isLoading.set(false);
        },
        error: () => {
          this.hasError.set(true);
          this.isLoading.set(false);
        },
      });

      onCleanup(() => sub.unsubscribe());
    });
  }

  onImageError(): void {
    this.blobUrl.set(null);
    this.hasError.set(true);
    this.isLoading.set(false);
  }
}
