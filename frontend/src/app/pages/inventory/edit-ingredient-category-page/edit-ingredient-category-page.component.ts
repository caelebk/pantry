import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  CATEGORY_ACCENT_COLORS,
  CATEGORY_EMOJI_PRESETS,
  UpdateIngredientCategoryPayload,
} from '@models/ingredient-category.model';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  CardComponent,
  EmptyStateComponent,
  FormFieldComponent,
  SkeletonComponent,
  SpinnerComponent,
} from '@ui';
import { InputTextModule } from 'primeng/inputtext';

function trimmedLengthValidator(minLength: number, maxLength: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const trimmed = typeof control.value === 'string' ? control.value.trim() : '';
    if (trimmed.length === 0) {
      return { required: true };
    }
    if (trimmed.length < minLength) {
      return { minlength: { requiredLength: minLength, actualLength: trimmed.length } };
    }
    if (trimmed.length > maxLength) {
      return { maxlength: { requiredLength: maxLength, actualLength: trimmed.length } };
    }
    return null;
  };
}

@Component({
  selector: 'pantry-edit-ingredient-category-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoPipe,
    InputTextModule,
    AlertComponent,
    CardComponent,
    EmptyStateComponent,
    FormFieldComponent,
    SkeletonComponent,
    SpinnerComponent,
  ],
  templateUrl: './edit-ingredient-category-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditIngredientCategoryPageComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly ingredientCategoryService = inject(IngredientCategoryService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  public readonly emojiPresets = CATEGORY_EMOJI_PRESETS;
  public readonly accentColors = CATEGORY_ACCENT_COLORS;

  public readonly categoryId = signal<number | null>(null);
  public readonly categoryForm = this.fb.group({
    name: this.fb.nonNullable.control('', [trimmedLengthValidator(2, 80)]),
    icon: this.fb.nonNullable.control(''),
    color: this.fb.nonNullable.control(''),
    description: this.fb.nonNullable.control(''),
  });

  public readonly selectedIcon = signal<string>('');
  public readonly selectedColor = signal<string>('');
  public readonly isLoading = signal<boolean>(true);
  public readonly loadFailed = signal<boolean>(false);
  public readonly isSubmitting = signal<boolean>(false);
  public readonly submitError = signal<string | null>(null);

  constructor() {
    this.categoryForm.controls.icon.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => this.selectedIcon.set(value.trim()));

    this.categoryForm.controls.color.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => this.selectedColor.set(value));
  }

  ngOnInit(): void {
    const idParam = this.route.snapshot.paramMap.get('id');
    const id = Number(idParam);
    if (!id || !Number.isInteger(id) || id <= 0) {
      this.toastService.showError(this.transloco.translate('categoryForm.invalidId'));
      this.router.navigate(['/inventory/groups']);
      return;
    }

    this.categoryId.set(id);
    this.loadCategory(id);
  }

  retryLoad(): void {
    const id = this.categoryId();
    if (!id) return;
    this.loadFailed.set(false);
    this.isLoading.set(true);
    this.loadCategory(id);
  }

  private loadCategory(id: number): void {
    this.ingredientCategoryService.getIngredientCategoryById(id).subscribe({
      next: (category) => {
        this.categoryForm.setValue({
          name: category.name ?? '',
          icon: category.icon ?? '',
          color: category.color ?? '',
          description: category.description ?? '',
        });
        this.isLoading.set(false);
      },
      error: (err: { status?: number }) => {
        if (err?.status === 404) {
          this.toastService.showError(this.transloco.translate('categoryForm.loadFailed'));
          this.router.navigate(['/inventory/groups']);
          return;
        }
        this.isLoading.set(false);
        this.loadFailed.set(true);
      },
    });
  }

  selectEmoji(emoji: string): void {
    this.categoryForm.controls.icon.setValue(emoji);
    this.categoryForm.controls.icon.markAsDirty();
  }

  clearEmoji(): void {
    this.categoryForm.controls.icon.setValue('');
    this.categoryForm.controls.icon.markAsDirty();
  }

  selectColor(hex: string): void {
    this.categoryForm.controls.color.setValue(hex);
    this.categoryForm.controls.color.markAsDirty();
  }

  clearColor(): void {
    this.categoryForm.controls.color.setValue('');
    this.categoryForm.controls.color.markAsDirty();
  }

  onSubmit(): void {
    const id = this.categoryId();
    if (!id) return;

    this.submitError.set(null);
    if (this.categoryForm.invalid) {
      this.categoryForm.markAllAsTouched();
      return;
    }

    const raw = this.categoryForm.getRawValue();
    const name = raw.name.trim();
    const icon = raw.icon.trim();
    const color = raw.color.trim();
    const description = raw.description.trim();

    const payload: UpdateIngredientCategoryPayload = {
      name,
      icon: icon || null,
      color: color || null,
      description: description || null,
    };

    this.isSubmitting.set(true);
    this.ingredientCategoryService.updateIngredientCategory(id, payload).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.toastService.showSuccess(this.transloco.translate('categoryForm.updated', { name }));
        this.router.navigate(['/inventory/groups']);
      },
      error: (err: { status?: number }) => {
        this.isSubmitting.set(false);
        const key = err?.status === 409 ? 'categoryForm.duplicateError' : 'categoryForm.saveError';
        this.submitError.set(this.transloco.translate(key));
      },
    });
  }

  onCancel(): void {
    this.router.navigate(['/inventory/groups']);
  }
}
