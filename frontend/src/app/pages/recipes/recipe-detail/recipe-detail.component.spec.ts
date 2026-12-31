import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Recipe } from '@models/recipe.model';
import { UnitType } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { MediaService } from '@services/media.service';
import { RecipeService } from '@services/recipe.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { RecipeDetailComponent } from './recipe-detail.component';

describe('RecipeDetailComponent deleteRecipe', () => {
  let component: RecipeDetailComponent;
  let confirm: ReturnType<typeof vi.fn>;
  let deleteRecipe: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;
  let showError: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    confirm = vi.fn();
    deleteRecipe = vi.fn(() => of(undefined));
    navigate = vi.fn();
    showError = vi.fn();
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: {} },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({}) } } },
        { provide: Router, useValue: { navigate } },
        { provide: RecipeService, useValue: { deleteRecipe } },
        { provide: IngredientService, useValue: {} },
        { provide: UnitService, useValue: { getUnits: vi.fn(() => of([])) } },
        { provide: ItemService, useValue: { invalidateCache: vi.fn() } },
        { provide: LocationService, useValue: { getLocations: vi.fn(() => of([])) } },
        {
          provide: ShoppingListService,
          useValue: { createItem: vi.fn(), loadItemsFromBackend: vi.fn() },
        },
        { provide: ConfirmDialogService, useValue: { confirm } },
        { provide: ToastService, useValue: { showError } },
        { provide: AuthService, useValue: { isEditorOrOwner: signal(true) } },
      ],
    });
    component = TestBed.createComponent(RecipeDetailComponent).componentInstance;
    component.recipe = { id: 'r1', name: 'Pasta' } as Recipe;
  });

  it('does not delete when the confirmation is cancelled', async () => {
    confirm.mockResolvedValue(false);
    await component.deleteRecipe();
    expect(deleteRecipe).not.toHaveBeenCalled();
  });

  it('asks for confirmation with translated copy', async () => {
    confirm.mockResolvedValue(false);
    await component.deleteRecipe();
    expect(confirm).toHaveBeenCalledWith({
      title: 'recipeDetail.deleteConfirmTitle',
      message: 'recipeDetail.deleteConfirmMessage',
      acceptLabel: 'recipeDetail.deleteRecipe',
      destructive: true,
    });
  });

  it('deletes and navigates to /recipes when confirmed', async () => {
    confirm.mockResolvedValue(true);
    await component.deleteRecipe();
    expect(deleteRecipe).toHaveBeenCalledWith('r1');
    expect(navigate).toHaveBeenCalledWith(['/recipes']);
  });

  it('shows an error toast when the delete fails', async () => {
    confirm.mockResolvedValue(true);
    deleteRecipe.mockReturnValue(throwError(() => new Error('boom')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await component.deleteRecipe();
    expect(showError).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('RecipeDetailComponent simplified view and cook checklist', () => {
  let fixture: ComponentFixture<RecipeDetailComponent>;
  let component: RecipeDetailComponent;
  let mockRecipeService: {
    getRecipeById: ReturnType<typeof vi.fn>;
    deleteRecipe: ReturnType<typeof vi.fn>;
    previewCook: ReturnType<typeof vi.fn>;
    cookRecipe: ReturnType<typeof vi.fn>;
  };
  let mockItemService: {
    getItems: ReturnType<typeof vi.fn>;
    invalidateCache: ReturnType<typeof vi.fn>;
  };

  const sampleRecipe: Recipe = {
    id: 'r1',
    name: 'Garlic Herb Pasta',
    description: 'Simple weeknight pasta.',
    servings: 4,
    prepTime: 10,
    cookTime: 20,
    difficultyId: 1,
    createdAt: new Date('2026-01-01'),
    createdBy: { id: 'u1', username: 'chef' },
    ingredients: [
      { ingredientId: 'ing-1', quantity: 200, unitId: 1, ingredientOrder: 1 },
      { ingredientId: 'ing-2', quantity: 2, unitId: 2, ingredientOrder: 2 },
    ],
    steps: [
      { stepNumber: 1, instructionText: 'Boil salted water.' },
      { stepNumber: 2, instructionText: 'Toss pasta with garlic oil.', timerSeconds: 60 },
    ],
  };

  beforeEach(() => {
    mockRecipeService = {
      getRecipeById: vi.fn(() => of(sampleRecipe)),
      deleteRecipe: vi.fn(() => of(undefined)),
      previewCook: vi.fn(() =>
        of({
          recipeId: 'r1',
          recipeName: 'Garlic Herb Pasta',
          baseServings: 4,
          servingsMultiplier: 1,
          deductions: [],
          missingIngredients: [],
        }),
      ),
      cookRecipe: vi.fn(),
    };
    mockItemService = {
      getItems: vi.fn(() =>
        of([
          {
            id: 'item-1',
            ingredientId: 'ing-1',
            name: 'Spaghetti',
            quantity: 500,
            unit: {
              id: 1,
              name: 'Grams',
              shortName: 'g',
              type: UnitType.Weight,
              toBaseFactor: 1,
            },
          },
        ]),
      ),
      invalidateCache: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        RecipeDetailComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ id: 'r1' }),
              queryParamMap: convertToParamMap({}),
            },
          },
        },
        {
          provide: RecipeService,
          useValue: mockRecipeService,
        },
        {
          provide: IngredientService,
          useValue: {
            getIngredients: vi.fn(() =>
              of([
                { id: 'ing-1', name: 'Spaghetti', defaultUnitId: 1 },
                { id: 'ing-2', name: 'Olive oil', defaultUnitId: 2 },
              ]),
            ),
            getSubstitutions: vi.fn(() => of([])),
          },
        },
        {
          provide: UnitService,
          useValue: {
            getUnits: vi.fn(() =>
              of([
                { id: 1, name: 'Grams', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 },
                {
                  id: 2,
                  name: 'Tablespoons',
                  shortName: 'tbsp',
                  type: UnitType.Volume,
                  toBaseFactor: 15,
                },
              ]),
            ),
          },
        },
        {
          provide: ItemService,
          useValue: mockItemService,
        },
        {
          provide: LocationService,
          useValue: { getLocations: vi.fn(() => of([{ id: 1, name: 'Pantry' }])) },
        },
        {
          provide: ShoppingListService,
          useValue: { createItem: vi.fn(), loadItemsFromBackend: vi.fn() },
        },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn() } },
        { provide: ToastService, useValue: { showError: vi.fn(), showSuccess: vi.fn() } },
        { provide: AuthService, useValue: { isEditorOrOwner: signal(true) } },
        {
          provide: MediaService,
          useValue: { getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)) },
        },
      ],
    });

    fixture = TestBed.createComponent(RecipeDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders a single-line metadata strip without nested stat cards, audit trail, or expired badges', () => {
    const el: HTMLElement = fixture.nativeElement;
    const text = el.textContent || '';
    expect(text).toContain('30 min (10 prep, 20 cook)');
    expect(text).toContain('4 servings');
    expect(text).toContain('Easy');
    expect(text).toContain('1 of 2 in stock');
    expect(text).not.toContain('@chef');
    expect(el.querySelectorAll('pantry-card[variant="sub"]').length).toBe(0);
    expect(el.querySelectorAll('pantry-badge[variant="expired"]').length).toBe(0);
  });

  it('toggles local ingredient and step check-off state and clears checks', () => {
    const key = component.ingredientRowKey(component.sortedIngredients[0], 0);
    expect(component.hasCookProgress()).toBe(false);

    component.toggleIngredientChecked(key);
    expect(component.isIngredientChecked(key)).toBe(true);
    expect(component.hasCookProgress()).toBe(true);

    component.toggleStepChecked(0);
    expect(component.isStepChecked(0)).toBe(true);

    fixture.detectChanges();
    const resetBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent?.includes('Clear checks'));
    expect(resetBtn).toBeTruthy();

    resetBtn?.click();
    fixture.detectChanges();
    expect(component.hasCookProgress()).toBe(false);
    expect(component.isIngredientChecked(key)).toBe(false);
    expect(component.isStepChecked(0)).toBe(false);
  });

  it('adds tactile press feedback on ingredient/step checks and stepCheckPop animation when step is done', () => {
    const el: HTMLElement = fixture.nativeElement;
    const ingLabel = el.querySelector('ul li label') as HTMLLabelElement;
    expect(ingLabel.classList.contains('active:scale-95')).toBe(true);
    expect(ingLabel.classList.contains('motion-reduce:transform-none')).toBe(true);

    const stepBtn = el.querySelector('ol li button') as HTMLButtonElement;
    expect(stepBtn.classList.contains('active:scale-95')).toBe(true);
    expect(stepBtn.classList.contains('motion-reduce:transform-none')).toBe(true);
    expect(stepBtn.querySelector('.step-done-badge')).toBeNull();

    stepBtn.click();
    fixture.detectChanges();
    expect(stepBtn.querySelector('.step-done-badge')).not.toBeNull();

    const scss = readFileSync(resolve(__dirname, 'recipe-detail.component.scss'), 'utf8');
    expect(scss).toContain('@keyframes stepCheckPop');
    expect(scss).toContain('scale(0.72)');
    expect(scss).toContain('180ms cubic-bezier(0.16, 1, 0.3, 1)');
    expect(scss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('renders a hero photo when photoUrl or photoId is present and omits it otherwise', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('pantry-auth-image')).toBeNull();

    component.recipe = {
      ...sampleRecipe,
      photoId: 'hero-1',
      photoUrl: '/api/v1/media/hero-1',
    };
    component['cdr'].markForCheck();
    fixture.detectChanges();

    const heroImg = el.querySelector('pantry-auth-image img') as HTMLImageElement;
    expect(heroImg).not.toBeNull();
    expect(heroImg.getAttribute('src')).toBe('blob:mock:/api/v1/media/hero-1');
  });

  it('opens the cook dialog when Mark as cooked is clicked and refreshes stock after cook', () => {
    const cookBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.getAttribute('aria-label') === 'Mark as cooked');
    expect(cookBtn).toBeTruthy();

    cookBtn!.click();
    fixture.detectChanges();

    expect(component.cookDialogVisible()).toBe(true);
    expect(mockRecipeService.previewCook).toHaveBeenCalledWith('r1', 1);

    mockItemService.getItems.mockReturnValue(of([]));
    component.onRecipeCooked();
    expect(component.inStockIngredientCount).toBe(0);
    component.cookDialogVisible.set(false);
    fixture.detectChanges();
  });

  it('auto-opens the cook dialog when openCook=true query param is present', () => {
    const route = TestBed.inject(ActivatedRoute);
    route.snapshot.queryParamMap = convertToParamMap({ openCook: 'true' });

    const newFixture = TestBed.createComponent(RecipeDetailComponent);
    newFixture.detectChanges();

    expect(newFixture.componentInstance.cookDialogVisible()).toBe(true);
    expect(mockRecipeService.previewCook).toHaveBeenCalledWith('r1', 1);
    newFixture.componentInstance.cookDialogVisible.set(false);
    newFixture.detectChanges();
  });
});
