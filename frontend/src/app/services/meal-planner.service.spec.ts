import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DiningOrderDTO, DiningOrderInput } from '@models/dining.model';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import { PlannedMeal } from '@models/meal-planner.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { firstValueFrom, of, throwError } from 'rxjs';
import translations from '../../../public/i18n/en.json';
import { AuthService } from '../core/services/auth.service';
import { IngredientService } from './inventory/ingredient.service';
import { ItemService } from './inventory/item.service';
import { UnitService } from './inventory/unit.service';
import { MealPlannerService } from './meal-planner.service';
import { RecipeService } from './recipe.service';
import { ShoppingListService } from './shopping-list.service';
import { ToastService } from './toast.service';

describe('MealPlannerService', () => {
  let service: MealPlannerService;
  let httpMock: HttpTestingController;
  let mockShoppingListService: jasmine.SpyObj<ShoppingListService>;
  let mockToastService: jasmine.SpyObj<ToastService>;
  let ingredients: Ingredient[];
  let recipes: Recipe[];
  let items: IngredientItem[];
  let stockError: boolean;
  let recipeLoads: number;

  const gram = { id: 1, toBaseFactor: 1 } as Unit;
  const tuscanRecipe: Recipe = {
    id: 'rec-1',
    name: 'Tuscan Chicken',
    ingredients: [
      { ingredientId: 'ing-garlic', quantity: 2, unitId: 1 },
      { ingredientId: 'ing-cream', quantity: 100, unitId: 1 },
      { ingredientId: 'ing-salt', quantity: 5, unitId: 1 },
    ],
  };

  const mockMeal: PlannedMeal = {
    id: 'mp-1',
    day: 'Monday',
    plannedDate: '2026-11-30',
    mealType: 'Dinner',
    recipeId: 'rec-1',
    recipeName: 'Tuscan Chicken',
    prepTimeMinutes: 30,
    calories: 500,
    servings: 2,
    cooked: false,
    cookedAt: null,
    missingIngredients: ['Garlic', 'Cream'],
    tags: ['Easy'],
  };

  beforeEach(() => {
    mockShoppingListService = jasmine.createSpyObj('ShoppingListService', [
      'addMultipleItems',
      'loadItemsFromBackend',
    ]);
    Object.assign(mockShoppingListService, { items: signal([]) });
    ingredients = [
      { id: 'ing-garlic', name: 'Garlic' } as Ingredient,
      { id: 'ing-cream', name: 'Cream' } as Ingredient,
      { id: 'ing-salt', name: 'Salt' } as Ingredient,
    ];
    recipes = [tuscanRecipe];
    stockError = false;
    recipeLoads = 0;
    items = [
      { ingredientId: 'ing-garlic', quantity: 5, unit: gram } as IngredientItem,
      { ingredientId: 'ing-cream', quantity: 40, unit: gram } as IngredientItem,
      {
        ingredientId: 'ing-salt',
        quantity: 50,
        unit: gram,
        expirationDate: new Date('2000-01-01'),
      } as IngredientItem,
    ];
    mockToastService = jasmine.createSpyObj('ToastService', [
      'showSuccess',
      'showError',
      'showInfo',
    ]);

    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        MealPlannerService,
        { provide: ShoppingListService, useValue: mockShoppingListService },
        { provide: ToastService, useValue: mockToastService },
        { provide: IngredientService, useValue: { getIngredients: () => of(ingredients) } },
        {
          provide: RecipeService,
          useValue: {
            getRecipes: () => {
              recipeLoads++;
              return of(recipes);
            },
          },
        },
        {
          provide: ItemService,
          useValue: { getItems: () => (stockError ? throwError(() => new Error('x')) : of(items)) },
        },
        { provide: UnitService, useValue: { getUnits: () => of([gram]) } },
        {
          provide: AuthService,
          useValue: { activeKitchen: jasmine.createSpy().and.returnValue('kitchen-1') },
        },
      ],
    });

    service = TestBed.inject(MealPlannerService);
    service.todayDate.set('2026-11-30');
    httpMock = TestBed.inject(HttpTestingController);

    // Handle constructor GET request
    TestBed.flushEffects();
    const initReq = httpMock.expectOne('/api/v1/meal-plans');
    initReq.flush({ status: 'success', data: [mockMeal] });
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should be created and load initial meals', () => {
    expect(service).toBeTruthy();
    expect(service.meals().length).toBe(1);
    expect(service.meals()[0].recipeName).toBe('Tuscan Chicken');
  });

  it('should filter meals by day', () => {
    const mondayMeals = service.getMealsForDay('Monday');
    expect(mondayMeals.length).toBe(1);

    const tuesdayMeals = service.getMealsForDay('Tuesday');
    expect(tuesdayMeals.length).toBe(0);
  });

  it('omits unknown recipe facts from the create request', () => {
    service.addMealPlan('2026-12-01', 'Lunch', { id: 'unknown', name: 'Unknown meal' });
    const request = httpMock.expectOne('/api/v1/meal-plans');
    expect(request.request.body.plannedDate).toBe('2026-12-01');
    expect(request.request.body.day).toBe('Tuesday');
    expect(request.request.body).not.toHaveProperty('prepTimeMinutes');
    expect(request.request.body).not.toHaveProperty('calories');
    expect(request.request.body).not.toHaveProperty('servings');
    request.flush({ status: 'success', data: { ...mockMeal, id: 'new' } });
  });

  it('filters meals by exact week and ignores past uncooked meals for shopping list sync', () => {
    service.todayDate.set('2026-12-03');
    service['mealsSignal'].set([
      {
        ...mockMeal,
        id: 'past-uncooked',
        day: 'Monday',
        plannedDate: '2026-11-23',
        cooked: false,
      },
      {
        ...mockMeal,
        id: 'past-cooked',
        day: 'Tuesday',
        plannedDate: '2026-12-01',
        cooked: true,
        cookedAt: '2026-12-01T19:00:00.000Z',
      },
      {
        ...mockMeal,
        id: 'today-uncooked',
        day: 'Thursday',
        plannedDate: '2026-12-03',
        cooked: false,
      },
    ]);

    expect(service.getMealsForWeek('2026-11-30').map((m) => m.id)).toEqual([
      'past-cooked',
      'today-uncooked',
    ]);
    expect(service.getMealsForDate('2026-12-01').map((m) => m.id)).toEqual(['past-cooked']);
    expect(service.pastMeals().map((m) => m.id)).toEqual(['past-cooked', 'past-uncooked']);
    expect(service.uniqueMissingIngredients().map((i) => i.ingredientId)).toEqual([
      'ing-cream',
      'ing-salt',
    ]);

    // If only past uncooked meals exist, nothing is added to shopping list
    service['mealsSignal'].set([
      {
        ...mockMeal,
        id: 'past-uncooked',
        day: 'Monday',
        plannedDate: '2026-11-23',
        cooked: false,
      },
    ]);
    expect(service.uniqueMissingIngredients()).toEqual([]);
  });

  it.each([
    [{ prepTime: 0, cookTime: 0, servings: 0 }, 0],
    [{ prepTime: 0, cookTime: 12, servings: 3 }, 12],
    [{ prepTime: 12 }, undefined],
    [{ cookTime: 12 }, undefined],
  ])('only reports a complete total time and preserves zero values: %j', (metadata, time) => {
    service.addMealPlan('Tuesday', 'Lunch', { id: 'recipe', name: 'Meal', ...metadata } as Recipe);
    const request = httpMock.expectOne('/api/v1/meal-plans');
    expect(request.request.body.prepTimeMinutes).toBe(time);
    expect(request.request.body.servings).toBe(metadata.servings);
    request.flush({ status: 'success', data: { ...mockMeal, id: 'new' } });
  });

  it('should toggle cooked status', () => {
    service.toggleCooked('mp-1');

    const req = httpMock.expectOne('/api/v1/meal-plans/mp-1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ cooked: true });
    req.flush({ status: 'success', data: { ...mockMeal, cooked: true } });

    expect(service.meals()[0].cooked).toBeTrue();
    expect(mockToastService.showSuccess).toHaveBeenCalled();
  });

  it('computes missing ingredients from stock, including insufficient and expired', () => {
    expect(service.missingFor(mockMeal)).toEqual(['Cream', 'Salt']);
  });

  it('returns null when the recipe of a meal is unknown', () => {
    recipes = [];
    service.loadStock();
    expect(service.missingFor(mockMeal)).toBeNull();
  });

  it('reloads stock once when a planned recipe is missing from the loaded recipes', () => {
    TestBed.flushEffects();
    recipes = [];
    const before = recipeLoads;
    service.loadStock();
    TestBed.flushEffects();
    expect(recipeLoads).toBe(before + 2);
    TestBed.flushEffects();
    service.loadStock();
    TestBed.flushEffects();
    expect(recipeLoads).toBe(before + 3);
  });

  it('reports a stock load failure and shows no missing ingredients', () => {
    stockError = true;
    service.loadStock();
    expect(service.stockFailed()).toBeTrue();
    expect(service.missingFor(mockMeal)).toBeNull();
    expect(service.uniqueMissingIngredients()).toEqual([]);
  });

  it('should add missing ingredients to shopping list', () => {
    service.addMissingToShoppingList(mockMeal);

    expect(mockShoppingListService.addMultipleItems).toHaveBeenCalledWith([
      {
        name: 'Cream',
        category: 'General',
        quantity: 1,
        unit: 'pc',
        source: 'recipe_plan',
        recipeName: 'Tuscan Chicken',
        ingredientId: 'ing-cream',
      },
      {
        name: 'Salt',
        category: 'General',
        quantity: 1,
        unit: 'pc',
        source: 'recipe_plan',
        recipeName: 'Tuscan Chicken',
        ingredientId: 'ing-salt',
      },
    ]);
  });

  it('should skip ingredients already on the shopping list when syncing meals', () => {
    service.addAllMissingToShoppingList();

    const diffReq = httpMock.expectOne('/api/v1/meal-plans/shopping-diff');
    expect(diffReq.request.method).toBe('POST');
    diffReq.flush({
      status: 'success',
      data: {
        startDate: mockMeal.plannedDate,
        endDate: mockMeal.plannedDate,
        includeCooked: false,
        items: [
          {
            ingredientId: 'ing-cream',
            ingredientName: 'Cream',
            ingredientGroupId: 1,
            ingredientGroupName: 'Dairy',
            unitId: 2,
            unitName: 'milliliter',
            unitShortName: 'ml',
            requiredQuantity: 250,
            onHandQuantity: 0,
            alreadyOnListQuantity: 0,
            missingQuantity: 250,
            suggestedStoreId: null,
          },
          {
            ingredientId: 'ing-salt',
            ingredientName: 'Salt',
            ingredientGroupId: 2,
            ingredientGroupName: 'Spices',
            unitId: 1,
            unitName: 'gram',
            unitShortName: 'g',
            requiredQuantity: 5,
            onHandQuantity: 0,
            alreadyOnListQuantity: 5,
            missingQuantity: 0,
            suggestedStoreId: null,
          },
        ],
      },
    });

    const syncReq = httpMock.expectOne('/api/v1/meal-plans/sync-shopping-list');
    expect(syncReq.request.method).toBe('POST');
    expect(syncReq.request.body).toEqual({
      items: [
        {
          ingredientId: 'ing-cream',
          name: 'Cream',
          quantity: 250,
          unit: 'ml',
          category: 'Dairy',
          storeId: null,
        },
      ],
    });
    syncReq.flush({
      status: 'success',
      data: { addedCount: 1, mergedCount: 0, items: [] },
    });
  });

  it('counts each missing ingredient once and ignores cooked meals', () => {
    service['mealsSignal'].set([
      mockMeal,
      { ...mockMeal, id: 'mp-2', day: 'Tuesday' },
      { ...mockMeal, id: 'mp-3', cooked: true },
    ]);
    expect(service.uniqueMissingIngredients().map((i) => i.ingredientId)).toEqual([
      'ing-cream',
      'ing-salt',
    ]);
    service['mealsSignal'].set([{ ...mockMeal, cooked: true }]);
    expect(service.uniqueMissingIngredients()).toEqual([]);
  });

  it('calls onSuccess only after the create request succeeds', () => {
    const onSuccess = jasmine.createSpy('onSuccess');
    const onError = jasmine.createSpy('onError');
    service.addMealPlan('Tuesday', 'Lunch', tuscanRecipe, { onSuccess, onError });
    expect(onSuccess).not.toHaveBeenCalled();
    httpMock
      .expectOne('/api/v1/meal-plans')
      .flush({ status: 'success', data: { ...mockMeal, id: 'new' } });
    expect(onSuccess).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('calls onError and keeps meals when the create request fails', () => {
    const onSuccess = jasmine.createSpy('onSuccess');
    const onError = jasmine.createSpy('onError');
    service.addMealPlan('Tuesday', 'Lunch', tuscanRecipe, { onSuccess, onError });
    httpMock
      .expectOne('/api/v1/meal-plans')
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    expect(onError).toHaveBeenCalled();
    expect(mockToastService.showError).toHaveBeenCalledWith(
      translations.mealPlanner.toast.saveFailed,
    );
    expect(onSuccess).not.toHaveBeenCalled();
    expect(service.meals().length).toBe(1);
  });

  it('requests net shopping diff for a date range', () => {
    const mockDiff = {
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      mealPlanCount: 2,
      items: [
        {
          ingredientId: 'ing-1',
          ingredientName: 'Flour',
          ingredientGroupId: 1,
          ingredientGroupName: 'Baking',
          unitId: 1,
          unitName: 'gram',
          unitShortName: 'g',
          requiredQuantity: 500,
          onHandQuantity: 100,
          alreadyOnListQuantity: 0,
          missingQuantity: 400,
          suggestedStoreId: 'store-1',
        },
      ],
    };

    let result: unknown;
    service.getShoppingDiff('2026-12-07', '2026-12-13', true).subscribe((res) => {
      result = res;
    });

    const req = httpMock.expectOne('/api/v1/meal-plans/shopping-diff');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      includeCooked: true,
    });
    req.flush({ status: 'success', data: mockDiff });

    expect(result).toEqual(mockDiff);
  });

  it('commits selected items to shopping list and refreshes shopping list state', () => {
    const payload = [
      {
        name: 'Flour',
        quantity: 400,
        ingredientId: 'ing-1',
        unitId: 1,
        storeId: 'store-1',
      },
    ];
    const mockResponse = {
      addedCount: 1,
      mergedCount: 0,
      items: [
        {
          id: 'sl-1',
          ingredientId: 'ing-1',
          name: 'Flour',
          category: 'Baking',
          quantity: 400,
          unit: 'g',
          checked: false,
          storeId: 'store-1',
        },
      ],
    };

    let result: unknown;
    service.syncToShoppingList(payload).subscribe((res) => {
      result = res;
    });

    const req = httpMock.expectOne('/api/v1/meal-plans/sync-shopping-list');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ items: payload });
    req.flush({ status: 'success', data: mockResponse });

    expect(result).toEqual(mockResponse);
    expect(mockShoppingListService.loadItemsFromBackend).toHaveBeenCalledTimes(1);
  });

  describe('dining meal plans', () => {
    const sampleDiningInput: DiningOrderInput = {
      restaurantName: 'Pai Northern Thai',
      orderType: 'delivery',
      items: [{ name: 'Khao Soi', unitPriceCents: 1800, quantity: 2 }],
      charges: [
        { kind: 'delivery_fee', amountCents: 399 },
        { kind: 'tax', label: 'GST', amountCents: 200 },
        { kind: 'tip', amountCents: 540, ratePercent: 15 },
      ],
      source: 'manual',
    };

    const sampleDiningOrder: DiningOrderDTO = {
      id: 'ord-1',
      restaurantId: 'rest-1',
      restaurantName: 'Pai Northern Thai',
      orderType: 'delivery',
      orderedOn: '2026-12-04',
      items: [
        { id: 'item-1', dishId: 'dish-1', name: 'Khao Soi', unitPriceCents: 1800, quantity: 2 },
      ],
      charges: [
        { id: 'chg-1', kind: 'delivery_fee', amountCents: 399 },
        { id: 'chg-2', kind: 'tax', label: 'GST', amountCents: 200 },
        { id: 'chg-3', kind: 'tip', amountCents: 540, ratePercent: 15 },
      ],
      subtotalCents: 3600,
      chargesCents: 1139,
      totalCents: 4739,
      isTotalManual: false,
      currency: 'USD',
      receiptPhotoId: null,
      source: 'manual',
      notes: null,
    };

    const diningMeal: PlannedMeal = {
      id: 'mp-dining-1',
      day: 'Friday',
      plannedDate: '2026-12-04',
      mealType: 'Dinner',
      recipeId: '',
      recipeName: 'Pai Northern Thai',
      diningOrder: sampleDiningOrder,
      cooked: false,
      cookedAt: null,
      missingIngredients: [],
      tags: [],
    };

    it('adds a dining meal plan with nested diningOrder and no legacy tags or flat fields', async () => {
      const promise = firstValueFrom(
        service.addDiningMealPlan('2026-12-04', 'Dinner', sampleDiningInput, { cooked: true }),
      );

      const req = httpMock.expectOne('/api/v1/meal-plans');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({
        day: 'Friday',
        plannedDate: '2026-12-04',
        mealType: 'Dinner',
        recipeName: 'Pai Northern Thai',
        diningOrder: sampleDiningInput,
        cooked: true,
        missingIngredients: [],
        tags: [],
      });
      expect(req.request.body).not.toHaveProperty('diningType');
      expect(req.request.body).not.toHaveProperty('restaurantName');
      expect(req.request.body).not.toHaveProperty('dishes');
      req.flush({ status: 'success', data: { ...diningMeal, cooked: true } });

      const created = await promise;
      expect(created.id).toBe('mp-dining-1');
      expect(created.diningOrder?.totalCents).toBe(4739);
      expect(service.meals().some((m) => m.id === 'mp-dining-1')).toBeTrue();
      expect(mockToastService.showSuccess).toHaveBeenCalled();
    });

    it('gets a single meal plan by id', async () => {
      const promise = firstValueFrom(service.getMealPlan('mp-dining-1'));
      const req = httpMock.expectOne('/api/v1/meal-plans/mp-dining-1');
      expect(req.request.method).toBe('GET');
      req.flush({ status: 'success', data: diningMeal });

      const fetched = await promise;
      expect(fetched).toEqual(diningMeal);
    });

    it('updates a meal plan including diningOrder and refreshes local signal cache', async () => {
      service['mealsSignal'].set([mockMeal, diningMeal]);
      const updatedOrder: DiningOrderDTO = { ...sampleDiningOrder, notes: 'Extra spicy' };
      const updatedMeal: PlannedMeal = { ...diningMeal, diningOrder: updatedOrder };

      const promise = firstValueFrom(
        service.updateMealPlan('mp-dining-1', {
          mealType: 'Lunch',
          diningOrder: { ...sampleDiningInput, notes: 'Extra spicy' },
        }),
      );

      const req = httpMock.expectOne('/api/v1/meal-plans/mp-dining-1');
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual({
        mealType: 'Lunch',
        diningOrder: { ...sampleDiningInput, notes: 'Extra spicy' },
      });
      req.flush({ status: 'success', data: updatedMeal });

      const result = await promise;
      expect(result.diningOrder?.notes).toBe('Extra spicy');
      expect(service.meals().find((m) => m.id === 'mp-dining-1')?.diningOrder?.notes).toBe(
        'Extra spicy',
      );
    });

    it('does not reload stock when dining meals have empty recipeId', () => {
      TestBed.flushEffects();
      const before = recipeLoads;
      service['mealsSignal'].set([mockMeal, diningMeal]);
      TestBed.flushEffects();
      expect(recipeLoads).toBe(before);
    });
  });
});
