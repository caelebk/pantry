import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideAnimations } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { CATEGORY_ACCENT_COLORS, CATEGORY_EMOJI_PRESETS } from '@models/ingredient-category.model';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AddIngredientCategoryPageComponent } from './add-ingredient-category-page.component';

const MOCK_TRANSLATIONS = {
  nav: { back: 'Back' },
  categoryForm: {
    addTitle: 'Add category',
    detailsSectionTitle: 'Category details',
    name: 'Name',
    namePlaceholder: 'e.g. Seafood',
    nameError: 'Enter a name between 2 and 80 characters.',
    emoji: 'Emoji icon',
    emojiHint: 'Pick a preset or type your own emoji.',
    emojiPlaceholder: 'e.g. 🐟',
    clearEmoji: 'Clear emoji',
    emojiPresetsLabel: 'Emoji presets',
    selectEmoji: 'Select {{emoji}}',
    color: 'Accent color',
    colorHint: 'Choose a subtle accent color.',
    colorSwatchesLabel: 'Accent color swatches',
    selectColor: 'Select {{name}}',
    clearColor: 'No accent color',
    description: 'Description',
    descriptionPlaceholder: 'Optional notes',
    cancel: 'Cancel',
    saveCategory: 'Save category',
    created: 'Created "{{name}}".',
    saveError: 'Could not save category.',
    duplicateError: 'A category with this name already exists.',
  },
};

describe('AddIngredientCategoryPageComponent', () => {
  let component: AddIngredientCategoryPageComponent;
  let fixture: ComponentFixture<AddIngredientCategoryPageComponent>;
  let mockRouter: { navigate: ReturnType<typeof vi.fn> };
  let mockCategoryService: { createIngredientCategory: ReturnType<typeof vi.fn> };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    mockRouter = { navigate: vi.fn().mockResolvedValue(true) };
    mockCategoryService = {
      createIngredientCategory: vi.fn().mockReturnValue(of({ id: 10, name: 'Seafood' })),
    };
    mockToastService = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: MOCK_TRANSLATIONS },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
        AddIngredientCategoryPageComponent,
      ],
      providers: [
        provideAnimations(),
        { provide: Router, useValue: mockRouter },
        { provide: IngredientCategoryService, useValue: mockCategoryService },
        { provide: ToastService, useValue: mockToastService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AddIngredientCategoryPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create with preset emojis and non-status accent colors', () => {
    expect(component).toBeTruthy();
    expect(component.emojiPresets.length).toBe(CATEGORY_EMOJI_PRESETS.length);
    expect(component.accentColors.length).toBe(CATEGORY_ACCENT_COLORS.length);
  });

  it('should validate required, minLength, whitespace-only, and maxLength on name', () => {
    component.onSubmit();
    expect(mockCategoryService.createIngredientCategory).not.toHaveBeenCalled();
    expect(component.categoryForm.controls.name.touched).toBe(true);
    expect(component.categoryForm.controls.name.errors).toEqual({ required: true });

    component.categoryForm.controls.name.setValue('   ');
    expect(component.categoryForm.controls.name.errors).toEqual({ required: true });

    component.categoryForm.controls.name.setValue('A');
    expect(component.categoryForm.controls.name.hasError('minlength')).toBe(true);

    component.categoryForm.controls.name.setValue('a'.repeat(81));
    expect(component.categoryForm.controls.name.hasError('maxlength')).toBe(true);

    component.categoryForm.controls.name.setValue('Seafood');
    expect(component.categoryForm.controls.name.valid).toBe(true);
  });

  it('should select and clear a preset emoji and update aria-pressed', () => {
    const emoji = '🐟';
    const presetButtons = Array.from(
      fixture.nativeElement.querySelectorAll('[aria-label="Emoji presets"] button'),
    ) as HTMLButtonElement[];
    const fishButton = presetButtons.find((btn) => btn.textContent?.trim() === emoji);
    expect(fishButton).toBeTruthy();

    fishButton!.click();
    fixture.detectChanges();

    expect(component.selectedIcon()).toBe(emoji);
    expect(component.categoryForm.controls.icon.value).toBe(emoji);
    expect(fishButton!.getAttribute('aria-pressed')).toBe('true');

    const clearBtn = fixture.nativeElement.querySelector(
      'button[aria-label="Clear emoji"]',
    ) as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();
    clearBtn.click();
    fixture.detectChanges();

    expect(component.selectedIcon()).toBe('');
    expect(component.categoryForm.controls.icon.value).toBe('');
  });

  it('should allow typing a custom emoji directly into the input', () => {
    const input = fixture.nativeElement.querySelector('#add-category-emoji') as HTMLInputElement;
    input.value = '🥑';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(component.categoryForm.controls.icon.value).toBe('🥑');
    expect(component.selectedIcon()).toBe('🥑');
  });

  it('should select and clear an accent color swatch', () => {
    const indigo = CATEGORY_ACCENT_COLORS.find((c) => c.name === 'Indigo')!;
    const swatchButtons = Array.from(
      fixture.nativeElement.querySelectorAll('[aria-label="Accent color swatches"] button'),
    ) as HTMLButtonElement[];
    const indigoBtn = swatchButtons.find(
      (btn) => btn.getAttribute('aria-label') === 'Select Indigo',
    );
    expect(indigoBtn).toBeTruthy();

    indigoBtn!.click();
    fixture.detectChanges();

    expect(component.selectedColor()).toBe(indigo.hex);
    expect(indigoBtn!.getAttribute('aria-pressed')).toBe('true');

    component.clearColor();
    fixture.detectChanges();
    expect(component.selectedColor()).toBe('');
    expect(indigoBtn!.getAttribute('aria-pressed')).toBe('false');
  });

  it('should submit trimmed payload, show success toast, and navigate to /inventory/groups', () => {
    component.categoryForm.setValue({
      name: '  Seafood  ',
      icon: '🐟',
      color: '#0284c7',
      description: '  Fresh and frozen fish  ',
    });

    component.onSubmit();

    expect(mockCategoryService.createIngredientCategory).toHaveBeenCalledWith({
      name: 'Seafood',
      icon: '🐟',
      color: '#0284c7',
      description: 'Fresh and frozen fish',
    });
    expect(mockToastService.showSuccess).toHaveBeenCalledWith('Created "Seafood".');
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
  });

  it('should omit empty optional fields on submit', () => {
    component.categoryForm.setValue({
      name: 'Dry Goods',
      icon: '   ',
      color: '',
      description: '  ',
    });

    component.onSubmit();

    expect(mockCategoryService.createIngredientCategory).toHaveBeenCalledWith({
      name: 'Dry Goods',
    });
  });

  it('should display duplicate error alert on 409 response', () => {
    mockCategoryService.createIngredientCategory.mockReturnValue(
      throwError(() => ({ status: 409 })),
    );
    component.categoryForm.controls.name.setValue('Seafood');

    component.onSubmit();
    fixture.detectChanges();

    expect(component.isSubmitting()).toBe(false);
    expect(component.submitError()).toBe('A category with this name already exists.');
    const alertEl = fixture.nativeElement.querySelector('pantry-alert [role="alert"]');
    expect(alertEl?.textContent).toContain('A category with this name already exists.');
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });

  it('should display generic save error alert on non-409 response', () => {
    mockCategoryService.createIngredientCategory.mockReturnValue(
      throwError(() => ({ status: 500 })),
    );
    component.categoryForm.controls.name.setValue('Seafood');

    component.onSubmit();
    fixture.detectChanges();

    expect(component.submitError()).toBe('Could not save category.');
  });

  it('should navigate to /inventory/groups on cancel', () => {
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
  });
});
