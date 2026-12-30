import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { provideAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientCategory } from '@models/ingredient-category.model';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ToastService } from '@services/toast.service';
import { of, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AddIngredientGroupPageComponent } from './add-ingredient-group-page.component';

describe('AddIngredientGroupPageComponent', () => {
  let component: AddIngredientGroupPageComponent;
  let fixture: ComponentFixture<AddIngredientGroupPageComponent>;
  let mockRouter: { navigate: ReturnType<typeof vi.fn> };
  let mockIngredientGroupService: { createIngredientGroup: ReturnType<typeof vi.fn> };
  let mockIngredientCategoryService: { getIngredientCategories: ReturnType<typeof vi.fn> };
  let mockIngredientService: {
    getIngredients: ReturnType<typeof vi.fn>;
    createIngredient: ReturnType<typeof vi.fn>;
    updateIngredient: ReturnType<typeof vi.fn>;
  };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  const mockCategories: IngredientCategory[] = [
    { id: 1, name: 'Fiber & Produce' },
    { id: 2, name: 'Protein & Dairy' },
  ];

  const mockIngredients = [
    {
      id: 'ing-1',
      name: 'Spaghetti',
      ingredientGroup: { id: 10, name: 'Pasta' },
    },
    {
      id: 'ing-2',
      name: 'Chicken Breast',
      ingredientGroup: { id: 20, name: 'Meat' },
    },
    { id: 'ing-3', name: 'Fettuccine', ingredientGroup: undefined },
  ];

  async function setup(queryParams: Record<string, string> = {}): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
        AddIngredientGroupPageComponent,
        ReactiveFormsModule,
      ],
      providers: [
        provideAnimations(),
        { provide: Router, useValue: mockRouter },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
        },
        {
          provide: IngredientGroupService,
          useValue: mockIngredientGroupService,
        },
        {
          provide: IngredientCategoryService,
          useValue: mockIngredientCategoryService,
        },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: ToastService, useValue: mockToastService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AddIngredientGroupPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    mockRouter = { navigate: vi.fn() };
    mockIngredientGroupService = {
      createIngredientGroup: vi.fn(() => of({ id: 100, name: 'Pasta & Grains' })),
    };
    mockIngredientCategoryService = {
      getIngredientCategories: vi.fn(() => of(mockCategories)),
    };
    mockIngredientService = {
      getIngredients: vi.fn(() => of(mockIngredients)),
      createIngredient: vi.fn(() => of({ id: 'new-1', name: 'Rigatoni', ingredientGroupId: 100 })),
      updateIngredient: vi.fn(() => of({ id: 'ing-1', name: 'Spaghetti', ingredientGroupId: 100 })),
    };
    mockToastService = { showSuccess: vi.fn(), showError: vi.fn() };
  });

  it('should create and load initial categories and ingredients', async () => {
    await setup();
    expect(component).toBeTruthy();
    expect(component.ingredientCategories().length).toBe(2);
    expect(component.existingIngredients().length).toBe(3);
    expect(component.groupForm.get('ingredientCategory')?.value).toBeNull();
  });

  it('should pre-select parent category from categoryId query param', async () => {
    await setup({ categoryId: '2' });
    expect(component.groupForm.get('ingredientCategory')?.value).toEqual(mockCategories[1]);
  });

  it('should ignore invalid or unmatched categoryId query params', async () => {
    await setup({ categoryId: '999' });
    expect(component.groupForm.get('ingredientCategory')?.value).toBeNull();
  });

  it('should not overwrite a user-modified parent category when categories load', async () => {
    const categories$ = new Subject<IngredientCategory[]>();
    mockIngredientCategoryService.getIngredientCategories.mockReturnValue(categories$);
    await setup({ categoryId: '2' });

    const control = component.groupForm.get('ingredientCategory');
    control?.setValue(mockCategories[0]);
    control?.markAsDirty();
    categories$.next(mockCategories);

    expect(control?.value).toEqual(mockCategories[0]);
  });

  it('should compute autocomplete suggestions based on query', async () => {
    await setup();
    component.onInputChange('Spag');
    expect(component.suggestions().length).toBe(1);
    expect(component.suggestions()[0].name).toBe('Spaghetti');

    component.onInputChange('chick');
    expect(component.suggestions().length).toBe(1);
    expect(component.suggestions()[0].name).toBe('Chicken Breast');

    component.onInputChange('nonexistent');
    expect(component.suggestions().length).toBe(0);
  });

  it('should select an existing ingredient from suggestions', async () => {
    await setup();
    component.onInputChange('Spag');
    const sug = component.suggestions()[0];

    component.selectSuggestion(sug);

    expect(component.initialIngredients().length).toBe(1);
    expect(component.initialIngredients()[0]).toEqual({
      name: 'Spaghetti',
      existingId: 'ing-1',
      isExisting: true,
      groupName: 'Pasta',
    });
    expect(component.newIngredientInput()).toBe('');
  });

  it('should add a new ingredient by name if no match exists', async () => {
    await setup();
    component.onInputChange('Farfalle');
    component.addIngredient();

    expect(component.initialIngredients().length).toBe(1);
    expect(component.initialIngredients()[0]).toEqual({
      name: 'Farfalle',
      isExisting: false,
    });
  });

  it('should prevent adding duplicate ingredient names', async () => {
    await setup();
    component.onInputChange('Farfalle');
    component.addIngredient();

    component.onInputChange('Farfalle');
    component.addIngredient();

    expect(component.initialIngredients().length).toBe(1);
    expect(mockToastService.showError).toHaveBeenCalledWith(
      '"Farfalle" is already in the ingredients list.',
    );
  });

  it('should remove an ingredient from the selection list', async () => {
    await setup();
    component.onInputChange('Farfalle');
    component.addIngredient();
    expect(component.initialIngredients().length).toBe(1);

    component.removeIngredient(0);
    expect(component.initialIngredients().length).toBe(0);
  });

  it('should submit form and create group with both new and existing ingredients', async () => {
    await setup();
    component.groupForm.patchValue({
      name: 'Italian Pastas',
      ingredientCategory: mockCategories[0],
    });

    // Add 1 existing ingredient and 1 new ingredient
    component.onInputChange('Spag');
    component.selectSuggestion(component.suggestions()[0]);

    component.onInputChange('Penne');
    component.addIngredient();

    component.onSubmit();

    expect(mockIngredientGroupService.createIngredientGroup).toHaveBeenCalledWith({
      name: 'Italian Pastas',
      ingredientCategoryId: 1,
    });
    expect(mockIngredientService.updateIngredient).toHaveBeenCalledWith('ing-1', {
      ingredientGroupId: 100,
    });
    expect(mockIngredientService.createIngredient).toHaveBeenCalledWith({
      name: 'Penne',
      ingredientGroupId: 100,
      defaultUnitId: 1,
    });
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
  });

  it('should navigate to /inventory/groups on cancel', async () => {
    await setup();
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups']);
  });
});
