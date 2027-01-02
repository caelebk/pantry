import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DiningOrderDTO } from '@models/dining.model';
import { PlannedMeal } from '@models/meal-planner.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { RecipeService } from '@services/recipe.service';
import { StoreService } from '@services/store.service';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../public/i18n/en.json';
import { MealPlannerComponent } from './meal-planner.component';

const mergedTranslations = {
  ...translations,
  dining: {
    ...translations.dining,
    weekly: {
      eaten: 'Eaten',
      markAsEaten: 'Mark as eaten',
      markAsNotEaten: 'Mark as not eaten',
      markEaten: 'Mark {{name}} as eaten',
      markNotEaten: 'Mark {{name}} as not eaten',
      edit: 'Edit',
      editMeal: 'Edit {{name}}',
      estimateAmount: '· {{prefix}} {{amount}}',
      actualAmount: '· {{amount}}',
    },
  },
};

const sampleDiningOrder = (overrides: Partial<DiningOrderDTO> = {}): DiningOrderDTO => ({
  id: 'ord-1',
  restaurantId: 'rest-1',
  restaurantName: 'Pai Northern Thai',
  orderType: 'delivery',
  orderedOn: '2026-11-30',
  items: [],
  charges: [],
  subtotalCents: 4000,
  chargesCents: 500,
  totalCents: 4500,
  isTotalManual: false,
  currency: 'USD',
  receiptPhotoId: null,
  source: 'manual',
  notes: null,
  ...overrides,
});

describe('MealPlannerComponent', () => {
  let component: MealPlannerComponent;
  let mockMealPlannerService: {
    days: string[];
    todayDate: ReturnType<typeof signal<string>>;
    meals: () => PlannedMeal[];
    pastMeals: () => PlannedMeal[];
    uniqueMissingIngredients: () => { ingredientId: string; name: string }[];
    stockFailed: () => boolean;
    isLoading: () => boolean;
    missingByMealId: () => Map<string, { ingredientId: string; name: string }[]> | null;
    missingFor: (meal: PlannedMeal) => string[] | null;
    getRecipeById: (id: string) => undefined;
    loadStock: ReturnType<typeof vi.fn>;
    loadMealsFromBackend: ReturnType<typeof vi.fn>;
    addMealPlan: ReturnType<typeof vi.fn>;
    removeMealPlan: ReturnType<typeof vi.fn>;
    toggleCooked: ReturnType<typeof vi.fn>;
    addMissingToShoppingList: ReturnType<typeof vi.fn>;
    addAllMissingToShoppingList: ReturnType<typeof vi.fn>;
    getShoppingDiff: ReturnType<typeof vi.fn>;
    syncToShoppingList: ReturnType<typeof vi.fn>;
  };
  let mockRecipeService: unknown;
  let mockStoreService: { getStores: ReturnType<typeof vi.fn> };
  let mockRouter: Router;
  let meals: PlannedMeal[];
  let stock: Map<string, { ingredientId: string; name: string }[]> | null;

  const mockMeal: PlannedMeal = {
    id: 'mp-1',
    day: 'Monday',
    plannedDate: '2026-11-30',
    mealType: 'Dinner',
    recipeId: 'rec-1',
    recipeName: 'Salad',
    prepTimeMinutes: 15,
    calories: 250,
    servings: 2,
    cooked: false,
    cookedAt: null,
    missingIngredients: ['Lettuce'],
    tags: ['Fresh'],
  };

  beforeEach(() => {
    meals = [
      mockMeal,
      { ...mockMeal, id: 'mp-2', day: 'Tuesday', plannedDate: '2026-12-01' },
      {
        ...mockMeal,
        id: 'mp-past',
        day: 'Wednesday',
        plannedDate: '2026-11-25',
        recipeName: 'Roast Chicken',
        cooked: true,
        cookedAt: '2026-11-25T18:30:00.000Z',
      },
    ];
    stock = new Map([
      ['mp-1', [{ ingredientId: 'ing-lettuce', name: 'Lettuce' }]],
      ['mp-2', []],
      ['mp-past', []],
    ]);
    mockMealPlannerService = {
      days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      todayDate: signal('2026-11-30'),
      meals: () => meals,
      pastMeals: () => meals.filter((m) => m.cooked || m.plannedDate < '2026-11-30'),
      uniqueMissingIngredients: () => [{ ingredientId: 'ing-lettuce', name: 'Lettuce' }],
      stockFailed: () => false,
      isLoading: () => false,
      missingByMealId: () => stock,
      missingFor: (meal: PlannedMeal) => stock?.get(meal.id)?.map((m) => m.name) ?? null,
      getRecipeById: () => undefined,
      loadStock: vi.fn(),
      loadMealsFromBackend: vi.fn(),
      addMealPlan: vi.fn(),
      removeMealPlan: vi.fn(),
      toggleCooked: vi.fn(),
      addMissingToShoppingList: vi.fn(),
      addAllMissingToShoppingList: vi.fn(),
      getShoppingDiff: vi.fn().mockReturnValue(
        of({
          startDate: '2026-11-30',
          endDate: '2026-12-06',
          mealPlanCount: 1,
          items: [],
        }),
      ),
      syncToShoppingList: vi.fn(),
    };
    mockStoreService = {
      getStores: vi.fn().mockReturnValue(of([])),
    };

    mockRecipeService = {
      getRecipes: vi.fn().mockReturnValue(of([])),
      getAvailableRecipes: vi.fn().mockReturnValue(of([])),
      previewCook: vi.fn().mockReturnValue(
        of({
          recipeId: 'rec-1',
          recipeName: 'Salad',
          baseServings: 2,
          servingsMultiplier: 1,
          deductions: [],
          missingIngredients: [],
        }),
      ),
      cookRecipe: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: mergedTranslations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MealPlannerService, useValue: mockMealPlannerService },
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: StoreService, useValue: mockStoreService },
        provideRouter([]),
      ],
    });

    mockRouter = TestBed.inject(Router);
    vi.spyOn(mockRouter, 'navigate').mockResolvedValue(true);

    component = TestBed.runInInjectionContext(() => new MealPlannerComponent());
    component.selectedWeekStart.set('2026-11-30');
  });

  it('should create meal planner component scoped to the selected week', () => {
    expect(component).toBeTruthy();
    expect(component.totalPlannedCount()).toBe(2);
    expect(component.missingItemsCount()).toBe(1);
  });

  it('navigates across weeks and back to today', () => {
    component.previousWeek();
    expect(component.selectedWeekStart()).toBe('2026-11-23');
    expect(component.totalPlannedCount()).toBe(1);

    component.nextWeek();
    expect(component.selectedWeekStart()).toBe('2026-11-30');

    component.nextWeek();
    expect(component.selectedWeekStart()).toBe('2026-12-07');
    component.goToToday();
    expect(component.selectedWeekStart()).toBe('2026-11-30');
  });

  it('refreshes stock when the page is entered', () => {
    component.ngOnInit();
    expect(mockMealPlannerService.loadStock).toHaveBeenCalledTimes(1);
  });

  it('should navigate to plan meal page with date and type query params', () => {
    component.openAddModal({ date: '2026-12-01', day: 'Tuesday', mealType: 'Lunch' });
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/meal-planner/new'], {
      queryParams: { date: '2026-12-01', type: 'Lunch' },
    });
  });

  it('omits the type query param when no meal type is given', () => {
    component.openAddModal({ date: '2026-12-04', day: 'Friday' });
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/meal-planner/new'], {
      queryParams: { date: '2026-12-04' },
    });
  });

  it('counts non-cooked upcoming meals in the week with missing ingredients', () => {
    expect(component.missingMealsCount()).toBe(1);
  });

  it('ignores cooked meals when counting meals with missing ingredients', () => {
    meals = [{ ...mockMeal, cooked: true }];
    const fresh = TestBed.runInInjectionContext(() => new MealPlannerComponent());
    fresh.selectedWeekStart.set('2026-11-30');
    expect(fresh.missingMealsCount()).toBe(0);
  });

  it('ignores dining meals for missing counts and never opens Cook mode for them', () => {
    const diningMeal: PlannedMeal = {
      ...mockMeal,
      id: 'mp-dining',
      recipeId: '',
      recipeName: 'Pai Northern Thai',
      diningOrder: sampleDiningOrder(),
    };
    meals = [diningMeal];
    stock = new Map([['mp-dining', [{ ingredientId: 'ing-1', name: 'Garlic' }]]]);
    const fresh = TestBed.runInInjectionContext(() => new MealPlannerComponent());
    fresh.selectedWeekStart.set('2026-11-30');
    expect(fresh.missingItemsCount()).toBe(0);
    expect(fresh.missingMealsCount()).toBe(0);

    fresh.onCookButtonClick(diningMeal);
    expect(fresh.cookDialogVisible()).toBe(false);
    expect(mockMealPlannerService.toggleCooked).toHaveBeenCalledWith('mp-dining');

    mockMealPlannerService.toggleCooked.mockClear();
    fresh.openCookDialog({ ...diningMeal, recipeId: 'legacy-str' });
    expect(fresh.cookDialogVisible()).toBe(false);
    expect(mockMealPlannerService.toggleCooked).toHaveBeenCalledWith('mp-dining');
  });

  it('filters past meals by status and search query and supports planAgain', () => {
    meals = [
      {
        ...mockMeal,
        id: 'past-cooked',
        plannedDate: '2026-11-25',
        recipeName: 'Roast Chicken',
        recipeId: 'rec-roast',
        mealType: 'Dinner',
        cooked: true,
      },
      {
        ...mockMeal,
        id: 'past-uncooked',
        plannedDate: '2026-11-24',
        recipeName: 'Berry Oatmeal',
        recipeId: 'rec-oat',
        mealType: 'Breakfast',
        cooked: false,
      },
    ];
    const fresh = TestBed.runInInjectionContext(() => new MealPlannerComponent());
    fresh.viewMode.set('history');
    expect(fresh.filteredPastMeals().length).toBe(2);

    fresh.historyFilter.set('cooked');
    expect(fresh.filteredPastMeals().map((m) => m.id)).toEqual(['past-cooked']);

    fresh.historyFilter.set('uncooked');
    expect(fresh.filteredPastMeals().map((m) => m.id)).toEqual(['past-uncooked']);

    fresh.historyFilter.set('all');
    fresh.historySearch.set('roast');
    expect(fresh.filteredPastMeals().map((m) => m.id)).toEqual(['past-cooked']);

    fresh.planAgain(meals[0]);
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/meal-planner/new'], {
      queryParams: { recipeId: 'rec-roast', type: 'Dinner' },
    });
  });

  describe('rendering', () => {
    const render = (weekStart = '2026-11-30') => {
      const fixture = TestBed.createComponent(MealPlannerComponent);
      fixture.componentInstance.selectedWeekStart.set(weekStart);
      fixture.detectChanges();
      return { fixture, el: fixture.nativeElement as HTMLElement };
    };

    it('shows the meal count, missing summary footer, and single Sync action', () => {
      const { el } = render();
      expect(el.querySelector('h1')?.textContent).toContain('Meal planner');
      expect(el.textContent).toContain('2 meals planned');
      expect(el.textContent).toContain('1 ingredient missing across 1 meal');
      expect(el.textContent).not.toContain('Add to shopping list');
      const syncButtons = Array.from(el.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === 'Shop' || b.textContent?.includes('Add to shopping list'),
      );
      expect(syncButtons).toHaveLength(1);
    });

    it('shows a quiet in-stock line when nothing is missing', () => {
      stock = new Map([
        ['mp-1', []],
        ['mp-2', []],
      ]);
      const { el } = render();
      expect(el.textContent).toContain('Everything planned is in stock');
      expect(el.textContent).not.toContain('Add to shopping list');
    });

    it('hides the footer when stock is unknown', () => {
      stock = null;
      const { el } = render();
      expect(el.textContent).not.toContain('Add to shopping list');
      expect(el.textContent).not.toContain('Everything planned is in stock');
    });

    it('describes an empty week', () => {
      meals = [];
      stock = new Map();
      const { el } = render();
      expect(el.textContent).toContain('Nothing planned this week');
      expect(el.textContent).not.toContain('Everything planned is in stock');
    });

    it('renders the minimalist week switcher with arrows and week range label', () => {
      const { el } = render('2026-11-30');
      const prevBtn = el.querySelector('[aria-label="Previous week"]') as HTMLButtonElement;
      const nextBtn = el.querySelector('[aria-label="Next week"]') as HTMLButtonElement;
      const currentWeekBtn = el.querySelector(
        '[aria-label="Jump to current week"]',
      ) as HTMLButtonElement;
      expect(prevBtn?.className).toBe('btn-icon-sm');
      expect(nextBtn?.className).toBe('btn-icon-sm');
      expect(currentWeekBtn?.textContent?.trim()).toBe('Nov 30 – Dec 6, 2026');
    });

    it('renders past meals history view when switched to Past meals', () => {
      const { fixture, el } = render();
      fixture.componentInstance.viewMode.set('history');
      fixture.detectChanges();
      expect(el.textContent).toContain('Roast Chicken');
      expect(el.textContent).toContain('Plan again');
    });

    it('opens CookRecipeDialog with mealPlanId when cooking a planned meal with recipeId and refreshes on cooked', () => {
      const { fixture, el } = render('2026-11-30');
      const cookBtn = el.querySelector('[aria-label="Mark Salad as cooked"]') as HTMLButtonElement;
      expect(cookBtn).toBeTruthy();

      cookBtn.click();
      fixture.detectChanges();

      expect(fixture.componentInstance.cookDialogVisible()).toBe(true);
      expect(fixture.componentInstance.cookingMeal()?.id).toBe('mp-1');
      expect(
        (mockRecipeService as { previewCook: ReturnType<typeof vi.fn> }).previewCook,
      ).toHaveBeenCalledWith('rec-1', 2);

      mockMealPlannerService.loadStock.mockClear();
      mockMealPlannerService.loadMealsFromBackend.mockClear();
      fixture.componentInstance.onMealCooked();
      expect(mockMealPlannerService.loadMealsFromBackend).toHaveBeenCalledTimes(1);
      expect(mockMealPlannerService.loadStock).toHaveBeenCalledTimes(1);

      fixture.componentInstance.onCookDialogVisibleChange(false);
      fixture.detectChanges();
    });

    it('opens the MealPlanSyncDialog from the toolbar Sync button for the displayed week', () => {
      const { fixture, el } = render('2026-11-30');
      const syncBtn = Array.from(el.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Shop',
      );
      expect(syncBtn).toBeTruthy();

      syncBtn!.click();
      fixture.detectChanges();

      expect(fixture.componentInstance.syncDialogVisible()).toBe(true);
      expect(mockMealPlannerService.getShoppingDiff).toHaveBeenCalledWith(
        '2026-11-30',
        '2026-12-06',
        false,
      );

      mockMealPlannerService.loadStock.mockClear();
      fixture.componentInstance.onShoppingListSynced();
      expect(mockMealPlannerService.loadStock).toHaveBeenCalledTimes(1);

      fixture.componentInstance.onSyncDialogVisibleChange(false);
      fixture.detectChanges();
    });
  });
});
