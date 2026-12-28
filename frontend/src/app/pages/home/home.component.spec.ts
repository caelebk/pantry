import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { UnitType } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { RecipeService } from '@services/recipe.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { HomeComponent } from './home.component';

describe('HomeComponent', () => {
  let component: HomeComponent;
  let mockItemService: {
    getItems: ReturnType<typeof vi.fn>;
    removeItem?: ReturnType<typeof vi.fn>;
  };
  let mockIngredientService: {
    getLowStockIngredients: ReturnType<typeof vi.fn>;
  };
  let mockShoppingListService: {
    createItem: ReturnType<typeof vi.fn>;
    loadItemsFromBackend: ReturnType<typeof vi.fn>;
  };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
    showInfo: ReturnType<typeof vi.fn>;
  };
  let mockRecipeService: {
    getAvailableRecipes: ReturnType<typeof vi.fn>;
    getRecipes: ReturnType<typeof vi.fn>;
  };
  let mockUnitService: {
    getUnits: ReturnType<typeof vi.fn>;
  };
  const mockAuthService = {
    activeKitchen: signal<{ id: string; name: string } | null>({ id: 'k1', name: 'Chef Central' }),
  };

  beforeEach(() => {
    mockAuthService.activeKitchen.set({ id: 'k1', name: 'Chef Central' });
    mockItemService = { getItems: vi.fn().mockReturnValue(of([])) };
    mockIngredientService = { getLowStockIngredients: vi.fn().mockReturnValue(of([])) };
    mockShoppingListService = {
      createItem: vi.fn().mockReturnValue(of({ id: 'shop-1' })),
      loadItemsFromBackend: vi.fn(),
    };
    mockRecipeService = {
      getAvailableRecipes: vi.fn().mockReturnValue(of([])),
      getRecipes: vi.fn().mockReturnValue(of([])),
    };
    mockUnitService = {
      getUnits: vi.fn().mockReturnValue(of([])),
    };
    const mockLocationService = { getLocations: vi.fn().mockReturnValue(of([])) };
    mockToastService = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
      showInfo: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ItemService, useValue: mockItemService },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: ShoppingListService, useValue: mockShoppingListService },
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: UnitService, useValue: mockUnitService },
        { provide: LocationService, useValue: mockLocationService },
        { provide: ToastService, useValue: mockToastService },
        { provide: AuthService, useValue: mockAuthService },
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation(
      {
        home: {
          myKitchen: 'My kitchen',
          cookSpotlight: {
            title: 'Recipes available',
            almostReadyTitle: 'Almost ready',
            missingOne: 'Missing 1 ingredient',
            missingOther: 'Missing {{ count }} ingredients',
            useItUpHint: 'Top picks prioritize ingredients expiring soon',
          },
          locations: {
            title: 'Storage locations',
            items: '{{ count }} items',
            items_one: '{{ count }} item',
            noDistribution: 'No location distribution available',
          },
          overview: {
            expiredCallout: 'Expired stock: {{ count }}',
            expiredDescription: 'Review expired stock and update your inventory.',
            reviewExpired: 'Review expired items',
            soonCallout: 'Expiring soon: {{ count }}',
            soonDescription:
              'These ingredient items expire within seven days. Plan your next meal.',
          },
          recipe: {
            browseAll: 'Browse recipes',
          },
          removeConfirm: { title: 'Remove item', message: 'Remove "{{ name }}" from inventory?' },
        },
        recipes: {
          browse: {
            useItUpBadgeOne: 'Uses 1 expiring item',
            useItUpBadgeOther: 'Uses {{count}} expiring items',
          },
        },
        HOME: {
          LOW_STOCK: {
            TITLE: 'Running low',
            COUNT_LABEL: '{{ count }} staples',
            COUNT_ONE: '1 staple',
            CURRENT_VS_PAR: '{{ current }} / {{ par }} {{ unit }} on hand',
            ON_LIST: 'On shopping list',
            ADD_TO_LIST: 'Add to shopping list',
            ADDED_TOAST_TITLE: 'Shopping list',
            ADDED_TOAST_MESSAGE: 'Added "{{ name }}" to your shopping list.',
            ALREADY_ON_LIST_MESSAGE: '"{{ name }}" is already on your shopping list.',
            ADD_FAILED_MESSAGE: 'Failed to add "{{ name }}" to your shopping list.',
          },
        },
      },
      'en',
    );

    component = TestBed.runInInjectionContext(() => new HomeComponent());
  });

  it('should create home component and display active kitchen name', () => {
    expect(component).toBeTruthy();
    expect(component.totalItemsCount()).toBe(0);
    expect(component.kitchenName()).toBe('Chef Central');
  });

  it('should fallback to default kitchen name if active kitchen is null', () => {
    mockAuthService.activeKitchen.set(null);
    expect(component.kitchenName()).toBe('My kitchen');
  });

  it('distinguishes load failure from a first-use kitchen and supports retry', () => {
    mockItemService.getItems.mockReturnValue(throwError(() => new Error('offline')));
    component.fetchData();
    expect(component.loadFailed()).toBe(true);
    expect(component.isLoading()).toBe(false);
    mockItemService.getItems.mockReturnValue(of([]));
    component.fetchData();
    expect(component.loadFailed()).toBe(false);
    expect(component.totalItemsCount()).toBe(0);
  });

  it('removes an item only after the confirm dialog resolves true', async () => {
    const confirmDialog = TestBed.inject(ConfirmDialogService);
    const confirmSpy = vi.spyOn(confirmDialog, 'confirm');
    mockItemService.removeItem = vi.fn().mockReturnValue(of(undefined));
    const target = { id: 'a', name: 'Milk' } as Item;

    confirmSpy.mockResolvedValueOnce(false);
    await component.onRemoveItem(target);
    expect(mockItemService.removeItem).not.toHaveBeenCalled();

    confirmSpy.mockResolvedValueOnce(true);
    await component.onRemoveItem(target);
    expect(confirmSpy).toHaveBeenLastCalledWith(expect.objectContaining({ destructive: true }));
    expect(mockItemService.removeItem).toHaveBeenCalledWith(target);
  });

  it('uses the canonical stock routes', () => {
    const navigateSpy = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.onNavigateToAddItem();
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/items/new']);
    component.onNavigateToInventory();
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('limits the Home attention window to seven days', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
    mockItemService.getItems.mockReturnValue(
      of([
        { id: 'soon', expirationDate: new Date('2026-10-09T12:00:00Z') },
        { id: 'later', expirationDate: new Date('2026-10-13T12:00:00Z') },
      ] as Item[]),
    );
    component.fetchData();
    expect(component.soonToExpireItems().map((item) => item.id)).toEqual(['soon']);
    vi.useRealTimers();
  });

  it('omits the redundant top expired banner when expired items are shown in the Expired items card below', () => {
    const expiredItem: Item = {
      id: 'exp-1',
      name: 'Baby spinach',
      quantity: 1,
      unit: { id: 1, name: 'bunch', shortName: 'bunch', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 1, name: 'Fridge' },
      purchaseDate: new Date('2020-01-01'),
      expirationDate: new Date('2020-01-02'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([expiredItem]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('pantry-alert')).toBeNull();
    expect(element.querySelector('pantry-items-container')).not.toBeNull();
  });

  it('renders storage location rows as links filtered by locationId', () => {
    const item: Item = {
      id: 'loc-1',
      name: 'Baby spinach',
      quantity: 1,
      unit: { id: 1, name: 'bunch', shortName: 'bunch', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 7, name: 'Fridge' },
      purchaseDate: new Date('2026-10-01'),
      expirationDate: new Date('2027-01-02'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([item]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const locationLink = element.querySelector(
      'pantry-location-overview-container a[href="/inventory/items?locationId=7"]',
    );
    expect(locationLink).not.toBeNull();
    expect(locationLink?.textContent).toContain('Fridge');
  });

  it('keeps the Browse recipes button in the alert when only expiring soon items exist', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
    const soonItem: Item = {
      id: 'soon-1',
      name: 'Greek yogurt',
      quantity: 1,
      unit: { id: 1, name: 'cup', shortName: 'cup', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 1, name: 'Fridge' },
      purchaseDate: new Date('2026-10-01T12:00:00Z'),
      expirationDate: new Date('2026-10-05T12:00:00Z'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([soonItem]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const alert = (fixture.nativeElement as HTMLElement).querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('Expiring soon: 1');
    const buttons = Array.from(alert?.querySelectorAll('button') ?? []);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain('Browse recipes');
    vi.useRealTimers();
  });

  it('stretches the stock and recipes columns to equal height', () => {
    const expiredItem: Item = {
      id: 'exp-1',
      name: 'Baby spinach',
      quantity: 1,
      unit: { id: 1, name: 'bunch', shortName: 'bunch', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 1, name: 'Fridge' },
      purchaseDate: new Date('2020-01-01'),
      expirationDate: new Date('2020-01-02'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([expiredItem]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const grid = root.querySelector('.lg\\:grid-cols-2');
    expect(grid?.classList.contains('items-stretch')).toBe(true);
    expect(grid?.classList.contains('items-start')).toBe(false);
    const recipesContainer = root.querySelector('pantry-cookable-recipes-container');
    expect(recipesContainer?.classList.contains('h-full')).toBe(true);
  });

  it('hides the Running low section when no low-stock staples exist', () => {
    mockIngredientService.getLowStockIngredients.mockReturnValue(of([]));
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Running low');
  });

  it('renders Running low staples, disables items already on the shopping list, and supports one-tap add', () => {
    const lowStock: LowStockIngredientDTO[] = [
      {
        ingredientId: 'ing-milk',
        ingredientName: 'Whole Milk',
        parLevelQuantity: 2,
        parLevelUnitId: 7,
        parLevelUnitName: 'liter',
        parLevelUnitShortName: 'l',
        ingredientGroupName: 'Dairy',
        currentQuantity: 0.5,
        deficitQuantity: 1.5,
        alreadyOnShoppingList: false,
      },
      {
        ingredientId: 'ing-eggs',
        ingredientName: 'Large Eggs',
        parLevelQuantity: 12,
        parLevelUnitId: 1,
        parLevelUnitName: 'piece',
        parLevelUnitShortName: 'pc',
        ingredientGroupName: 'Eggs',
        currentQuantity: 0,
        deficitQuantity: 12,
        alreadyOnShoppingList: true,
      },
    ];
    mockIngredientService.getLowStockIngredients.mockReturnValue(of(lowStock));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Running low');
    expect(root.textContent).toContain('Whole Milk');
    expect(root.textContent).toContain('0.5 / 2 l on hand');
    expect(root.textContent).toContain('Large Eggs');
    expect(root.textContent).toContain('On shopping list');

    const buttons = Array.from(root.querySelectorAll('button')) as HTMLButtonElement[];
    const milkBtn = buttons.find(
      (b) => b.textContent?.includes('Add to shopping list') && !b.disabled,
    );
    expect(milkBtn).toBeDefined();

    const disabledBtns = buttons.filter((b) => b.disabled);
    expect(disabledBtns.length).toBeGreaterThanOrEqual(1);

    milkBtn!.click();
    fixture.detectChanges();

    expect(mockShoppingListService.createItem).toHaveBeenCalledWith({
      ingredientId: 'ing-milk',
      name: 'Whole Milk',
      category: 'Dairy',
      quantity: 1.5,
      unit: 'l',
      source: 'low_stock',
    });
    expect(mockShoppingListService.loadItemsFromBackend).toHaveBeenCalled();
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(
      fixture.componentInstance.lowStockIngredients().find((x) => x.ingredientId === 'ing-milk')
        ?.alreadyOnShoppingList,
    ).toBe(true);
    expect(milkBtn!.disabled).toBe(true);
  });

  it('surfaces expiry-rescuing cookable recipes on Home with accessible use-it-up badges', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));

    mockItemService.getItems.mockReturnValue(
      of([
        {
          id: 'item-1',
          ingredientId: 'ing-spinach',
          name: 'Baby spinach',
          quantity: 200,
          unit: { id: 1, name: 'g', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 },
          location: { id: 1, name: 'Fridge' },
          purchaseDate: new Date('2026-10-01T12:00:00Z'),
          expirationDate: new Date('2026-10-05T12:00:00Z'),
          notes: '',
        },
        {
          id: 'item-2',
          ingredientId: 'ing-rice',
          name: 'Jasmine rice',
          quantity: 500,
          unit: { id: 1, name: 'g', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 },
          location: { id: 2, name: 'Pantry' },
          purchaseDate: new Date('2026-09-01T12:00:00Z'),
          expirationDate: new Date('2027-01-01T12:00:00Z'),
          notes: '',
        },
      ] as Item[]),
    );
    mockRecipeService.getAvailableRecipes.mockReturnValue(
      of([
        {
          id: 'r-fresh',
          name: 'Plain Rice',
          ingredients: [{ ingredientId: 'ing-rice', quantity: 100, unitId: 1 }],
        },
        {
          id: 'r-rescue',
          name: 'Spinach Rice Bowl',
          ingredients: [
            { ingredientId: 'ing-spinach', quantity: 100, unitId: 1 },
            { ingredientId: 'ing-rice', quantity: 100, unitId: 1 },
          ],
        },
      ] as Recipe[]),
    );

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const spotlight = (fixture.nativeElement as HTMLElement).querySelector(
      'pantry-cookable-recipes-container',
    );
    const titles = Array.from(spotlight?.querySelectorAll('a.recipe-row h4') ?? []).map((el) =>
      el.textContent?.trim(),
    );
    expect(titles).toEqual(['Spinach Rice Bowl', 'Plain Rice']);
    const badges = spotlight?.querySelectorAll('pantry-badge') ?? [];
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent?.trim()).toContain('Uses 1 expiring item');
    vi.useRealTimers();
  });

  it('loads all recipes and units to show almost-ready recipes without failing Home when auxiliary calls error', () => {
    const unit = { id: 1, name: 'g', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 };
    mockItemService.getItems.mockReturnValue(
      of([
        {
          id: 'item-1',
          ingredientId: 'ing-rice',
          name: 'Jasmine rice',
          quantity: 500,
          unit,
          location: { id: 2, name: 'Pantry' },
          purchaseDate: new Date('2026-09-01T12:00:00Z'),
          expirationDate: new Date('2027-06-01T12:00:00Z'),
          notes: '',
        },
      ] as Item[]),
    );
    mockRecipeService.getAvailableRecipes.mockReturnValue(of([]));
    mockRecipeService.getRecipes.mockReturnValue(
      of([
        {
          id: 'r-almost',
          name: 'Garlic Fried Rice',
          ingredients: [
            { ingredientId: 'ing-rice', quantity: 100, unitId: 1 },
            { ingredientId: 'ing-garlic', quantity: 10, unitId: 1 },
          ],
        },
      ] as Recipe[]),
    );
    mockUnitService.getUnits.mockReturnValue(of([unit]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const spotlight = (fixture.nativeElement as HTMLElement).querySelector(
      'pantry-cookable-recipes-container',
    );
    expect(spotlight?.textContent).toContain('Almost ready');
    expect(spotlight?.textContent).toContain('Garlic Fried Rice');
    expect(spotlight?.textContent).toContain('Missing 1 ingredient');

    mockRecipeService.getRecipes.mockReturnValue(throwError(() => new Error('unavailable')));
    mockUnitService.getUnits.mockReturnValue(throwError(() => new Error('unavailable')));
    component.fetchData();
    expect(component.loadFailed()).toBe(false);
  });
});
