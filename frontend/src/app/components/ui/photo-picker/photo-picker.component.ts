import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { PhotoSelectionChange } from '@models/media.model';
import { MediaService } from '../../../services/media.service';
import { AlertComponent } from '../alert/alert.component';
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';
import { ImageLightboxComponent } from '../image-lightbox/image-lightbox.component';
import { SpinnerComponent } from '../spinner/spinner.component';
import { AuthImageComponent } from './auth-image.component';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

@Component({
  selector: 'pantry-photo-picker',
  standalone: true,
  imports: [
    CommonModule,
    TranslocoModule,
    AlertComponent,
    SpinnerComponent,
    AuthImageComponent,
    ImageLightboxComponent,
  ],
  templateUrl: './photo-picker.component.html',
  styleUrl: './photo-picker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhotoPickerComponent {
  private readonly mediaService = inject(MediaService);
  private readonly transloco = inject(TranslocoService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  readonly photoId = model<string | null>(null);
  readonly photoUrl = model<string | null>(null);
  readonly disabled = input<boolean>(false);
  readonly label = input<string>('');
  readonly hint = input<string>('');
  readonly accept = input<string>('image/jpeg,image/png,image/webp');
  readonly allowCamera = input<boolean>(true);
  readonly deleteOnRemove = input<boolean>(false);

  readonly photoChange = output<PhotoSelectionChange>();

  readonly uploading = signal<boolean>(false);
  readonly removing = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly lightboxVisible = signal<boolean>(false);

  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private readonly cameraInput = viewChild<ElementRef<HTMLInputElement>>('cameraInput');
  private readonly sessionUploadedIds = new Set<string>();

  readonly isBusy = computed(() => this.uploading() || this.removing());
  readonly effectivePreviewUrl = computed(() => {
    const url = this.photoUrl();
    if (url) return url;
    const id = this.photoId();
    return id ? `/api/v1/media/${id}` : null;
  });
  readonly hasPhoto = computed(() => Boolean(this.photoId() || this.effectivePreviewUrl()));

  triggerFileSelect(): void {
    if (this.disabled() || this.isBusy()) return;
    this.fileInput()?.nativeElement.click();
  }

  triggerCameraCapture(): void {
    if (this.disabled() || this.isBusy()) return;
    this.cameraInput()?.nativeElement.click();
  }

  onFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';

    if (!file || this.disabled() || this.isBusy()) return;

    const mime = (file.type || '').toLowerCase().trim();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      this.errorMessage.set(this.transloco.translate('photoPicker.invalidType'));
      return;
    }

    // Allow slightly larger raw images to be compressed client-side, but reject extreme inputs early.
    if (file.size > MAX_UPLOAD_BYTES * 5) {
      this.errorMessage.set(this.transloco.translate('photoPicker.fileTooLarge'));
      return;
    }

    const previousId = this.photoId();
    this.errorMessage.set(null);
    this.uploading.set(true);

    this.mediaService.uploadPhoto(file).subscribe({
      next: (uploaded) => {
        this.uploading.set(false);
        this.sessionUploadedIds.add(uploaded.id);
        this.photoId.set(uploaded.id);
        this.photoUrl.set(uploaded.url);
        this.photoChange.emit({ photoId: uploaded.id, photoUrl: uploaded.url });

        // Clean up an unlinked upload created earlier in this session if replaced.
        if (previousId && previousId !== uploaded.id && this.sessionUploadedIds.has(previousId)) {
          this.sessionUploadedIds.delete(previousId);
          this.mediaService.deletePhoto(previousId).subscribe({ error: () => undefined });
        }
      },
      error: (err) => {
        this.uploading.set(false);
        const message =
          err?.error?.message ||
          err?.message ||
          this.transloco.translate('photoPicker.uploadError');
        this.errorMessage.set(message);
      },
    });
  }

  openLightbox(event: Event): void {
    event.stopPropagation();
    if (!this.effectivePreviewUrl() || this.uploading()) return;
    this.lightboxVisible.set(true);
  }

  async removePhoto(): Promise<void> {
    if (this.disabled() || this.isBusy()) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('photoPicker.removeConfirmTitle'),
      message: this.transloco.translate('photoPicker.removeConfirmMessage'),
      acceptLabel: this.transloco.translate('photoPicker.removePhoto'),
      destructive: true,
    });
    if (!confirmed) return;

    const currentId = this.photoId();
    this.errorMessage.set(null);

    const clearSelection = () => {
      this.photoId.set(null);
      this.photoUrl.set(null);
      this.photoChange.emit({ photoId: null, photoUrl: null });
    };

    const shouldDeleteServerAsset =
      currentId && (this.deleteOnRemove() || this.sessionUploadedIds.has(currentId));

    if (shouldDeleteServerAsset && currentId) {
      this.removing.set(true);
      this.sessionUploadedIds.delete(currentId);
      this.mediaService.deletePhoto(currentId).subscribe({
        next: () => {
          this.removing.set(false);
          clearSelection();
        },
        error: () => {
          this.removing.set(false);
          clearSelection();
        },
      });
    } else {
      clearSelection();
    }
  }
}
