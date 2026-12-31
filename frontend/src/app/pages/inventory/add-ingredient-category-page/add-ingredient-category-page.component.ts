import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
} from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  CATEGORY_ACCENT_COLORS,
  CATEGORY_EMOJI_PRESETS,
  CreateIngredientCategoryPayload,
} from '@models/ingredient-category.model';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { ToastService } from '@services/toast.service';
import { AlertComponent, CardComponent, FormFieldComponent, SpinnerComponent } from '@ui';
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
  selector: 'pantry-add-ingredient-category-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoPipe,
    InputTextModule,
    AlertComponent,
    CardComponent,
    FormFieldComponent,
    SpinnerComponent,
  ],
  templateUrl: './add-ingredient-category-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddIngredientCategoryPageComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly ingredientCategoryService = inject(IngredientCategoryService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  public readonly emojiPresets = CATEGORY_EMOJI_PRESETS;
  public readonly accentColors = CATEGORY_ACCENT_COLORS;

  public readonly categoryForm = this.fb.group({
    name: this.fb.nonNullable.control('', [trimmedLengthValidator(2, 80)]),
    icon: this.fb.nonNullable.control(''),
    color: this.fb.nonNullable.control(''),
    description: this.fb.nonNullable.control(''),
  });

  public readonly selectedIcon = signal<string>('');
  public readonly selectedColor = signal<string>('');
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

    const payload: CreateIngredientCategoryPayload = {
      name,
      ...(icon ? { icon } : {}),
      ...(color ? { color } : {}),
      ...(description ? { description } : {}),
    };

    this.isSubmitting.set(true);
    this.ingredientCategoryService.createIngredientCategory(payload).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.toastService.showSuccess(this.transloco.translate('categoryForm.created', { name }));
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
