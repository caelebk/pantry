import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { of } from 'rxjs';
import { vi } from 'vitest';
import en from '../../../../public/i18n/en.json';
import { AuthService } from '../../core/services/auth.service';
import { IngredientService } from '../../services/inventory/ingredient.service';
import { ItemService } from '../../services/inventory/item.service';
import { UnitService } from '../../services/inventory/unit.service';
import { RecipeService } from '../../services/recipe.service';
import { ToastService } from '../../services/toast.service';
import { RecipesComponent } from './recipes.component';

describe('RecipesComponent', () => {
  let component: RecipesComponent;
  let fixture: ComponentFixture<RecipesComponent>;
  let mockRecipeService: {
    getRecipes: ReturnType<typeof vi.fn>;
    deleteRecipe: ReturnType<typeof vi.fn>;
  };
  let mockItemService: { getItems: ReturnType<typeof vi.fn> };
  let mockUnitService: { getUnits: ReturnType<typeof vi.fn> };
  let mockIngredientService: { getIngredients: ReturnType<typeof vi.fn> };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };
  let mockRouter: unknown;

  const mockRecipe: Recipe = {
    id: 'rec-1',
    name: 'Tuscan Chicken',
    description: 'Creamy chicken dish',
    servings: 4,
    prepTime: 10,
    cookTime: 20,
    difficulty: 'Easy',
    ingredients: [],
    steps: [],
  };

  beforeEach(() => {
    mockRecipeService = {
      getRecipes: vi.fn().mockReturnValue(of([mockRecipe])),
      deleteRecipe: vi.fn(),
    };
    mockItemService = { getItems: vi.fn().mockReturnValue(of([])) };
    mockUnitService = { getUnits: vi.fn().mockReturnValue(of([])) };
    mockIngredientService = { getIngredients: vi.fn().mockReturnValue(of([])) };
    mockToastService = { showSuccess: vi.fn(), showError: vi.fn() };

    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              ...en,
              RECIPE_IMPORT: {
                IMPORT_BUTTON: 'Import recipe',
                IMPORT_BUTTON_SHORT: 'Import',
                DIALOG_TITLE: 'Import recipe',
                MODE_ARIA: 'Recipe import source',
                MODE_URL: 'From URL',
                MODE_PHOTO: 'From photo',
                URL_LABEL: 'Recipe URL',
                URL_PLACEHOLDER: 'https://example.com/recipes/tuscan-chicken',
                URL_HINT:
                  'Reads structured recipe metadata when available, or extracts it with your AI endpoint.',
                URL_REQUIRED: 'Enter a recipe URL to import.',
                URL_INVALID: 'Enter a valid http:// or https:// URL.',
                PHOTO_LABEL: 'Cookbook or recipe photo',
                PHOTO_HINT:
                  "Upload or snap a clear photo of a recipe page. Uses your kitchen's vision AI model.",
                PHOTO_REQUIRED: 'Upload or take a photo of the recipe first.',
                IMPORTING_URL: 'Importing recipe...',
                IMPORTING_PHOTO: 'Reading recipe photo...',
                IMPORT_SUBMIT: 'Import draft',
                CANCEL: 'Cancel',
                IMPORT_ERROR:
                  'Could not import a recipe from this source. Check your input and try again.',
              },
              recipes: {
                ...en.recipes,
                browse: {
                  ...en.recipes.browse,
                  useItUp: 'Use it up',
                  useItUpChipAria: 'Sort by recipes that use expiring ingredients first',
                  useItUpBadgeOne: 'Uses 1 expiring item',
                  useItUpBadgeOther: 'Uses {{count}} expiring items',
                },
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: ItemService, useValue: mockItemService },
        { provide: UnitService, useValue: mockUnitService },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: ToastService, useValue: mockToastService },
        provideRouter([]),
        { provide: AuthService, useValue: { activeKitchen: vi.fn().mockReturnValue('kitchen-1') } },
      ],
    });

    mockRouter = TestBed.inject(Router);
    vi.spyOn(mockRouter as Router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(RecipesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => vi.useRealTimers());

  it('should create recipes component and load data', () => {
    expect(component).toBeTruthy();
    expect(component.recipes.length).toBe(1);
    expect(component.recipes[0].name).toBe('Tuscan Chicken');
  });

  it('should filter recipes by search query', () => {
    component.searchQuery = 'Tuscan';
    const filtered = component.filteredRecipes;
    expect(filtered.length).toBe(1);

    component.searchQuery = 'NonExistent';
    const empty = component.filteredRecipes;
    expect(empty.length).toBe(0);
  });

  it('provides a Use it up sort chip that prioritizes expiring-ingredient recipes and renders badges', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));

    const recipeFresh: Recipe = {
      id: 'rec-fresh',
      name: 'Alpha Fresh Rice',
      ingredients: [{ ingredientId: 'ing-rice', quantity: 100, unitId: 1 }],
    };
    const recipeRescueOne: Recipe = {
      id: 'rec-one',
      name: 'Beta Tomato Salad',
      ingredients: [{ ingredientId: 'ing-tomato', quantity: 100, unitId: 1 }],
    };
    const recipeRescueTwo: Recipe = {
      id: 'rec-two',
      name: 'Zucchini Rescue Stir Fry',
      ingredients: [
        { ingredientId: 'ing-spinach', quantity: 100, unitId: 1 },
        { ingredientId: 'ing-tomato', quantity: 100, unitId: 1 },
      ],
    };

    mockUnitService.getUnits.mockReturnValue(
      of([{ id: 1, name: 'gram', shortName: 'g', toBaseFactor: 1 } as Unit]),
    );
    mockItemService.getItems.mockReturnValue(
      of([
        {
          id: 'item-spinach',
          ingredientId: 'ing-spinach',
          name: 'Spinach',
          quantity: 200,
          unit: { id: 1, toBaseFactor: 1 },
          expirationDate: new Date('2026-10-04T12:00:00Z'),
        },
        {
          id: 'item-tomato',
          ingredientId: 'ing-tomato',
          name: 'Tomato',
          quantity: 200,
          unit: { id: 1, toBaseFactor: 1 },
          expirationDate: new Date('2026-10-08T12:00:00Z'),
        },
        {
          id: 'item-rice',
          ingredientId: 'ing-rice',
          name: 'Rice',
          quantity: 500,
          unit: { id: 1, toBaseFactor: 1 },
          expirationDate: new Date('2026-10-25T12:00:00Z'),
        },
      ] as Item[]),
    );
    mockRecipeService.getRecipes.mockReturnValue(
      of([recipeFresh, recipeRescueOne, recipeRescueTwo]),
    );

    component.loadData();
    fixture.detectChanges();

    // Default sort is availability (all 3 are 100% -> alphabetical A-Z)
    expect(component.filteredRecipes.map((r) => r.name)).toEqual([
      'Alpha Fresh Rice',
      'Beta Tomato Salad',
      'Zucchini Rescue Stir Fry',
    ]);

    const chip = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Use it up'),
    );
    expect(chip).toBeDefined();
    expect(chip?.getAttribute('aria-pressed')).toBe('false');

    expect(component.sortOptions.some((o) => (o.value as string) === 'use_it_up')).toBe(false);
    expect(component.useItUp).toBe(false);
    expect(component.sortBy).toBe('availability');

    chip!.click();
    fixture.detectChanges();

    expect(component.useItUp).toBe(true);
    expect(component.sortBy).toBe('availability');
    expect(chip?.getAttribute('aria-pressed')).toBe('true');
    expect(component.filteredRecipes.map((r) => r.name)).toEqual([
      'Zucchini Rescue Stir Fry',
      'Beta Tomato Salad',
      'Alpha Fresh Rice',
    ]);

    const badges = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('pantry-recipe-card pantry-badge'),
    ).map((el) => el.textContent?.trim());
    expect(badges).toEqual(['Uses 2 expiring items', 'Uses 1 expiring item']);

    expect(component.hasActiveFilters).toBe(true);
    chip!.click();
    fixture.detectChanges();
    expect(component.useItUp).toBe(false);
    expect(component.sortBy).toBe('availability');
    expect(chip?.getAttribute('aria-pressed')).toBe('false');
  });

  it('excludes expired and >7d items from Use it up sort and badge display', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));

    mockUnitService.getUnits.mockReturnValue(
      of([{ id: 1, name: 'gram', shortName: 'g', toBaseFactor: 1 } as Unit]),
    );
    mockItemService.getItems.mockReturnValue(
      of([
        {
          id: 'item-expired',
          ingredientId: 'ing-spinach',
          name: 'Expired Spinach',
          quantity: 100,
          unit: { id: 1, toBaseFactor: 1 },
          expirationDate: new Date('2026-10-01T12:00:00Z'),
        },
        {
          id: 'item-fresh',
          ingredientId: 'ing-rice',
          name: 'Fresh Rice',
          quantity: 500,
          unit: { id: 1, toBaseFactor: 1 },
          expirationDate: new Date('2026-10-20T12:00:00Z'),
        },
      ] as Item[]),
    );
    mockRecipeService.getRecipes.mockReturnValue(
      of([
        {
          id: 'r-spinach',
          name: 'Spinach Salad',
          ingredients: [{ ingredientId: 'ing-spinach', quantity: 50, unitId: 1 }],
        },
        {
          id: 'r-rice',
          name: 'Rice Bowl',
          ingredients: [{ ingredientId: 'ing-rice', quantity: 100, unitId: 1 }],
        },
      ] as Recipe[]),
    );

    component.loadData();
    component.useItUp = true;
    fixture.detectChanges();

    const badges = (fixture.nativeElement as HTMLElement).querySelectorAll(
      'pantry-recipe-card pantry-badge',
    );
    expect(badges.length).toBe(0);
    // Rice Bowl (100% available) still outranks Spinach Salad (0% available)
    expect(component.filteredRecipes.map((r) => r.name)).toEqual(['Rice Bowl', 'Spinach Salad']);
  });

  it('opens the import recipe dialog when Import recipe is clicked', () => {
    const importBtn = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((btn) => btn.textContent?.includes('Import recipe'));
    expect(importBtn).toBeDefined();
    expect(importBtn?.classList.contains('btn-secondary')).toBe(true);
    expect(component.displayImportDialog()).toBe(false);

    importBtn!.click();
    fixture.detectChanges();

    expect(component.displayImportDialog()).toBe(true);
    expect(document.body.textContent).toContain('Import draft');
  });
});
