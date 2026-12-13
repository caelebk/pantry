import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  ImportedRecipeDraftDTO,
  ImportRecipeRequestDTO,
  RecipeImportMode,
  RecipeImportService,
} from '@services/recipe-import.service';
import {
  AlertComponent,
  FormFieldComponent,
  PhotoPickerComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SpinnerComponent,
} from '@ui';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { Subscription } from 'rxjs';

@Component({
  selector: 'pantry-import-recipe-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    DialogModule,
    InputTextModule,
    AlertComponent,
    FormFieldComponent,
    PhotoPickerComponent,
    SegmentedControlComponent,
    SpinnerComponent,
  ],
  templateUrl: './import-recipe-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportRecipeDialogComponent {
  private readonly recipeImportService = inject(RecipeImportService);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly visible = input<boolean>(false);
  readonly visibleChange = output<boolean>();
  readonly imported = output<ImportedRecipeDraftDTO>();

  readonly mode = signal<RecipeImportMode>('url');
  readonly urlInput = signal<string>('');
  readonly photoId = signal<string | null>(null);
  readonly photoUrl = signal<string | null>(null);
  readonly validationAttempted = signal<boolean>(false);
  readonly isImporting = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);

  private wasVisible = false;
  private importSub?: Subscription;
  private readonly translationsReady = toSignal(this.transloco.selectTranslation());

  readonly modeOptions = computed<SegmentedOption<RecipeImportMode>[]>(() => {
    this.translationsReady();
    return [
      {
        value: 'url',
        label: this.transloco.translate('RECIPE_IMPORT.MODE_URL'),
        icon: 'pi pi-link',
      },
      {
        value: 'photo',
        label: this.transloco.translate('RECIPE_IMPORT.MODE_PHOTO'),
        icon: 'pi pi-camera',
      },
    ];
  });

  readonly urlError = computed(() => {
    this.translationsReady();
    if (!this.validationAttempted() || this.mode() !== 'url') return '';
    const trimmed = this.urlInput().trim();
    if (!trimmed) {
      return this.transloco.translate('RECIPE_IMPORT.URL_REQUIRED');
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return this.transloco.translate('RECIPE_IMPORT.URL_INVALID');
      }
      return '';
    } catch {
      return this.transloco.translate('RECIPE_IMPORT.URL_INVALID');
    }
  });

  readonly photoError = computed(() => {
    this.translationsReady();
    if (!this.validationAttempted() || this.mode() !== 'photo') return '';
    return this.photoId() ? '' : this.transloco.translate('RECIPE_IMPORT.PHOTO_REQUIRED');
  });

  constructor() {
    effect(() => {
      const isVisible = this.visible();
      if (isVisible && !this.wasVisible) {
        this.wasVisible = true;
        untracked(() => this.resetState());
      } else if (!isVisible && this.wasVisible) {
        this.wasVisible = false;
        this.importSub?.unsubscribe();
      }
    });
  }

  private resetState(): void {
    this.importSub?.unsubscribe();
    this.mode.set('url');
    this.urlInput.set('');
    this.photoId.set(null);
    this.photoUrl.set(null);
    this.validationAttempted.set(false);
    this.isImporting.set(false);
    this.errorMessage.set(null);
  }

  onModeChange(nextMode: RecipeImportMode | undefined): void {
    if (!nextMode || this.isImporting()) return;
    this.mode.set(nextMode);
    this.validationAttempted.set(false);
    this.errorMessage.set(null);
  }

  submitImport(): void {
    if (this.isImporting()) return;

    this.errorMessage.set(null);
    this.validationAttempted.set(true);

    let request: ImportRecipeRequestDTO;
    if (this.mode() === 'url') {
      if (this.urlError()) return;
      request = {
        mode: 'url',
        url: this.urlInput().trim(),
      };
    } else {
      const mediaId = this.photoId();
      if (!mediaId) return;
      request = {
        mode: 'photo',
        mediaId,
      };
    }

    this.isImporting.set(true);
    this.importSub?.unsubscribe();
    this.importSub = this.recipeImportService
      .importRecipe(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (draft) => {
          this.isImporting.set(false);
          this.imported.emit(draft);
          this.visibleChange.emit(false);
          void this.router.navigate(['/recipes/new'], {
            state: { importedDraft: draft },
          });
        },
        error: (err) => {
          this.isImporting.set(false);
          const message =
            err?.error?.message ||
            err?.message ||
            this.transloco.translate('RECIPE_IMPORT.IMPORT_ERROR');
          this.errorMessage.set(message);
        },
      });
  }

  onDialogVisibleChange(nextVisible: boolean): void {
    if (!nextVisible && this.isImporting()) return;
    this.visibleChange.emit(nextVisible);
  }

  closeDialog(): void {
    if (this.isImporting()) return;
    this.visibleChange.emit(false);
  }
}
