import { TestBed } from '@angular/core/testing';
import { provideAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientCategory } from '@models/ingredient-category.model';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { EditIngredientCategoryPageComponent } from './edit-ingredient-category-page.component';

const MOCK_TRANSLATIONS = {
  nav: { back: 'Back' },
  itemEditor: {
    loadErrorTitle: 'Could not load',
    loadErrorDescription: 'Please try again.',
    retry: 'Retry',
  },
  categoryForm: {
    editTitle: 'Edit category',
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
    saveChanges: 'Save changes',
    updated: 'Updated "{{name}}".',
    invalidId: 'Invalid category ID.',
    loadFailed: 'Category could not be found.',
    saveError: 'Could not save category.',
    duplicateError: 'A category with this name already exists.',
  },
};

describe('EditIngredientCategoryPageComponent', () => {
  async function setup(options: {
    id?: string;
    getById?: ReturnType<typeof vi.fn>;
    update?: ReturnType<typeof vi.fn>;
  }) {
    const id = options.id ?? '5';
    const category: IngredientCategory = {
      id: 5,
      name: 'Seafood',
      icon: '🐟',
      color: '#0284c7',
      description: 'Fish and shellfish',
    };
    const mockCategoryService = {
      getIngredientCategoryById: options.getById ?? vi.fn().mockReturnValue(of(category)),
      updateIngredientCategory: options.update ?? vi.fn().mockReturnValue(of(category)),
    };
    const mockRouter = { navigate: vi.fn().mockResolvedValue(true) };
    const mockToast = { showSuccess: vi.fn(), showError: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: MOCK_TRANSLATIONS },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
        EditIngredientCategoryPageComponent,
      ],
      providers: [
        provideAnimations(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id }) } },
        },
        { provide: Router, useValue: mockRouter },
        { provide: IngredientCategoryService, useValue: mockCategoryService },
        { provide: ToastService, useValue: mockToast },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(EditIngredientCategoryPageComponent);
    fixture.detectChanges();
    return {
      fixture,
      component: fixture.componentInstance,
      mockCategoryService,
      mockRouter,
      mockToast,
    };
  }

  it('redirects with error toast for an invalid category id', async () => {
    const { mockCategoryService, mockRouter, mockToast } = await setup({ id: 'abc' });

    expect(mockToast.showError).toHaveBeenCalledWith('Invalid category ID.');
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
    expect(mockCategoryService.getIngredientCategoryById).not.toHaveBeenCalled();
  });

  it('loads and populates the existing category into the form', async () => {
    const { component, mockCategoryService } = await setup({});

    expect(mockCategoryService.getIngredientCategoryById).toHaveBeenCalledWith(5);
    expect(component.isLoading()).toBe(false);
    expect(component.categoryForm.getRawValue()).toEqual({
      name: 'Seafood',
      icon: '🐟',
      color: '#0284c7',
      description: 'Fish and shellfish',
    });
    expect(component.selectedIcon()).toBe('🐟');
    expect(component.selectedColor()).toBe('#0284c7');
  });

  it('redirects with toast on 404 when loading category', async () => {
    const { component, mockRouter, mockToast } = await setup({
      getById: vi.fn().mockReturnValue(throwError(() => ({ status: 404 }))),
    });

    expect(mockToast.showError).toHaveBeenCalledWith('Category could not be found.');
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
    expect(component.loadFailed()).toBe(false);
  });

  it('shows retry empty state on non-404 load errors and retries successfully', async () => {
    const getById = vi.fn().mockReturnValue(throwError(() => ({ status: 500 })));
    const { fixture, component, mockRouter } = await setup({ getById });

    expect(component.loadFailed()).toBe(true);
    expect(mockRouter.navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('pantry-empty-state')).toBeTruthy();

    getById.mockReturnValue(of({ id: 5, name: 'Seafood' }));
    component.retryLoad();
    fixture.detectChanges();

    expect(getById).toHaveBeenCalledTimes(2);
    expect(component.loadFailed()).toBe(false);
    expect(component.isLoading()).toBe(false);
    expect(component.categoryForm.controls.name.value).toBe('Seafood');
  });

  it('sends null when optional emoji, color, and description are cleared', async () => {
    const { component, mockCategoryService, mockRouter, mockToast } = await setup({});

    component.clearEmoji();
    component.clearColor();
    component.categoryForm.controls.description.setValue('   ');
    component.categoryForm.controls.name.setValue('  Fresh Seafood  ');

    component.onSubmit();

    expect(mockCategoryService.updateIngredientCategory).toHaveBeenCalledWith(5, {
      name: 'Fresh Seafood',
      icon: null,
      color: null,
      description: null,
    });
    expect(mockToast.showSuccess).toHaveBeenCalledWith('Updated "Fresh Seafood".');
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
  });

  it('shows duplicate error alert on 409 update error', async () => {
    const { fixture, component, mockRouter } = await setup({
      update: vi.fn().mockReturnValue(throwError(() => ({ status: 409 }))),
    });

    component.onSubmit();
    fixture.detectChanges();

    expect(component.submitError()).toBe('A category with this name already exists.');
    expect(mockRouter.navigate).not.toHaveBeenCalled();
    const alertEl = fixture.nativeElement.querySelector('pantry-alert [role="alert"]');
    expect(alertEl?.textContent).toContain('A category with this name already exists.');
  });

  it('navigates to /inventory/groups on cancel', async () => {
    const { component, mockRouter } = await setup({});
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
  });
});
