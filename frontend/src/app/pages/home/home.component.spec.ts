import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { DeliveryProviderDTO } from '@models/delivery-provider.model';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { PlannedMeal } from '@models/meal-planner.model';
import { Recipe } from '@models/recipe.model';
import { ShoppingItem } from '@models/shopping-list.model';
import { UnitType } from '@models/unit.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { MealPlannerService } from '@services/meal-planner.service';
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
    items: ReturnType<typeof signal<ShoppingItem[]>>;
    createItem: ReturnType<typeof vi.fn>;
    loadItemsFromBackend: ReturnType<typeof vi.fn>;
  };
  let mockMealPlannerService: {
    meals: ReturnType<typeof signal<PlannedMeal[]>>;
    todayDate: ReturnType<typeof signal<string>>;
    missingFor: ReturnType<typeof vi.fn>;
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
  let mockDeliveryProviderService: {
    list: ReturnType<typeof vi.fn>;
  };
  let mockUnitService: {
    getUnits: ReturnType<typeof vi.fn>;
  };
  const mockAuthService = {
    activeKitchen: signal<{ id: string; name: string } | null>({ id: 'k1', name: 'Chef Central' }),
    isEditorOrOwner: signal(true),
  };

  beforeEach(() => {
    mockAuthService.activeKitchen.set({ id: 'k1', name: 'Chef Central' });
    mockAuthService.isEditorOrOwner.set(true);
    mockItemService = { getItems: vi.fn().mockReturnValue(of([])) };
    mockIngredientService = { getLowStockIngredients: vi.fn().mockReturnValue(of([])) };
    mockShoppingListService = {
      items: signal<ShoppingItem[]>([]),
      createItem: vi.fn().mockReturnValue(of({ id: 'shop-1' })),
      loadItemsFromBackend: vi.fn(),
    };
    mockMealPlannerService = {
      meals: signal<PlannedMeal[]>([]),
      todayDate: signal('2027-01-01'),
      missingFor: vi.fn().mockReturnValue(null),
    };
    mockRecipeService = {
      getAvailableRecipes: vi.fn().mockReturnValue(of([])),
      getRecipes: vi.fn().mockReturnValue(of([])),
    };
    mockDeliveryProviderService = {
      list: vi.fn().mockReturnValue(of([])),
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
        { provide: MealPlannerService, useValue: mockMealPlannerService },
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: DeliveryProviderService, useValue: mockDeliveryProviderService },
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
          subscriptions: {
            singleExpiredTitle: 'Delivery subscription expired',
            singleExpiringTitle: 'Delivery subscription expiring soon',
            multiAttentionTitle: '{{ count }} delivery subscriptions need attention',
            multiExpiringTitle: '{{ count }} delivery subscriptions expiring soon',
            expiredOn: '{{ name }} expired on {{ date }}.',
            expiredNoDate: '{{ name }} has expired.',
            expiresOn: '{{ name }} expires on {{ date }}.',
            expiringSoon: '{{ name }} expires soon.',
            reviewOne: 'Review subscription',
            review: 'Review',
            manageAll: 'Manage delivery providers',
          },
          actions: {
            planMeal: 'Plan meal',
            addItem: 'Add item',
          },
          restock: {
            readyOne: '1 checked item ready to restock',
            readyOther: '{{ count }} checked items ready to restock',
            description: 'Move purchased shopping list items into your inventory.',
            cta: 'Restock now',
          },
          status: {
            ariaLabel: 'Kitchen status',
            inStock: 'In stock',
            allFresh: 'All fresh',
            noItems: 'No items yet',
            expiredAndExpiring: '{{ expired }} expired · {{ expiring }} expiring',
            expiredOnly: '{{ count }} expired',
            expiringOnly: '{{ count }} expiring soon',
            mealsToday: 'Meals today',
            weekPlannedOne: '1 planned this week',
            weekPlannedOther: '{{ count }} planned this week',
            nonePlannedWeek: 'Nothing planned this week',
            toBuy: 'To buy',
            checkedReady: '{{ count }} checked · restock',
            storesOne: '1 store',
            storesOther: '{{ count }} stores',
            allCaughtUp: 'List is clear',
            diningMonth: 'Dining ({{ month }})',
            ordersOne: '1 order',
            ordersOther: '{{ count }} orders',
            noOrdersMonth: 'No orders this month',
          },
          todayMeals: {
            title: "Today's meals",
            openPlanner: 'Open planner',
            planMeal: 'Plan a meal',
            emptyHint: 'Nothing planned for today yet.',
            cooked: 'Cooked',
            logged: 'Logged',
            ready: 'In stock',
            missingOne: 'Missing 1',
            missingOther: 'Missing {{ count }}',
            orderTypes: {
              restaurant: 'Dine-in',
              takeout: 'Takeout',
              delivery: 'Delivery',
            },
          },
          shopping: {
            title: 'Shopping list',
            openList: 'Open list',
            addItem: 'Add item',
            emptyTitle: 'List is clear',
            emptyDescription: 'Nothing left to pick up right now.',
            moreItems: '+{{ count }} more on list',
            checkedFooterOne: '1 checked item ready to restock',
            checkedFooterOther: '{{ count }} checked items ready to restock',
            restockCta: 'Restock',
          },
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

  it('omits the redundant top Expiring soon banner when expiring items are shown in the Stock card below', () => {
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
    expect(alert).toBeNull();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('pantry-items-container'),
    ).not.toBeNull();
    vi.useRealTimers();
  });

  it('uses a unified glass-card status ledger and an asymmetric 8/4 desktop grid without nested scroll traps', () => {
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
    const ledger = root.querySelector('[aria-label="Kitchen status"]');
    expect(ledger?.classList.contains('glass-card')).toBe(true);
    expect(ledger?.classList.contains('rounded-2xl')).toBe(true);
    expect(ledger?.classList.contains('overflow-hidden')).toBe(true);
    expect(ledger?.classList.contains('border-y')).toBe(false);

    const grid = root.querySelector('.lg\\:grid-cols-12');
    expect(grid).not.toBeNull();
    expect(grid?.classList.contains('items-start')).toBe(true);

    const primaryCol = grid?.querySelector('.lg\\:col-span-8');
    expect(primaryCol?.querySelector('pantry-today-meals-container')).not.toBeNull();
    expect(primaryCol?.querySelector('pantry-cookable-recipes-container')).not.toBeNull();

    const rail = grid?.querySelector('.lg\\:col-span-4');
    expect(rail?.querySelector('pantry-items-container')).not.toBeNull();
    expect(rail?.querySelector('pantry-shopping-overview-container')).not.toBeNull();
    expect(rail?.querySelector('pantry-location-overview-container')).not.toBeNull();

    expect(root.querySelector('.lg\\:max-h-\\[480px\\]')).toBeNull();
    expect(root.querySelector('.lg\\:overflow-y-auto')).toBeNull();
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

  it('omits subscription alert when delivery providers have only none or active subscriptions', () => {
    const providers: DeliveryProviderDTO[] = [
      {
        id: 'prov-none',
        name: 'Skip',
        subscriptionName: null,
        hasSubscription: false,
        subscriptionStartsOn: null,
        subscriptionExpiresOn: null,
        subscriptionAutoRenew: false,
        subscriptionStatus: 'none',
        subscriptionActive: false,
        defaultDeliveryFeeCents: null,
        defaultServiceFeePercent: null,
        archived: false,
        restaurantCount: 0,
      },
      {
        id: 'prov-active',
        name: 'DoorDash',
        subscriptionName: 'DashPass',
        hasSubscription: true,
        subscriptionStartsOn: '2026-01-01',
        subscriptionExpiresOn: '2027-01-05',
        subscriptionAutoRenew: true,
        subscriptionStatus: 'active',
        subscriptionActive: true,
        defaultDeliveryFeeCents: 0,
        defaultServiceFeePercent: null,
        archived: false,
        restaurantCount: 2,
      },
    ];
    mockDeliveryProviderService.list.mockReturnValue(of(providers));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('pantry-alert')).toBeNull();
  });

  it('shows a warning alert for a single expiring delivery subscription even when pantry is empty', () => {
    const expiring: DeliveryProviderDTO = {
      id: 'prov-uber',
      name: 'Uber Eats',
      subscriptionName: 'Uber One',
      hasSubscription: true,
      subscriptionStartsOn: '2026-12-01',
      subscriptionExpiresOn: '2027-01-05',
      subscriptionAutoRenew: false,
      subscriptionStatus: 'expiring',
      subscriptionActive: true,
      defaultDeliveryFeeCents: 299,
      defaultServiceFeePercent: null,
      archived: false,
      restaurantCount: 1,
    };
    mockDeliveryProviderService.list.mockReturnValue(of([expiring]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const alert = (fixture.nativeElement as HTMLElement).querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert?.querySelector('[role="status"]')).not.toBeNull();
    expect(alert?.textContent).toContain('Delivery subscription expiring soon');
    expect(alert?.textContent).toContain('Uber One (Uber Eats)');
    const link = alert?.querySelector('a[href="/dining/providers/prov-uber/edit"]');
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain('Review subscription');
    expect(link?.classList.contains('btn-ghost')).toBe(true);
    expect(link?.classList.contains('btn-secondary')).toBe(false);
    expect(link?.hasAttribute('alertActions') || link?.hasAttribute('alertactions')).toBe(true);
  });

  it('shows a danger alert listing expired before expiring subscriptions with individual and manage-all links', () => {
    const expiring: DeliveryProviderDTO = {
      id: 'prov-uber',
      name: 'Uber Eats',
      subscriptionName: 'Uber One',
      hasSubscription: true,
      subscriptionStartsOn: '2026-12-01',
      subscriptionExpiresOn: '2027-01-05',
      subscriptionAutoRenew: false,
      subscriptionStatus: 'expiring',
      subscriptionActive: true,
      defaultDeliveryFeeCents: 299,
      defaultServiceFeePercent: null,
      archived: false,
      restaurantCount: 1,
    };
    const expired: DeliveryProviderDTO = {
      id: 'prov-dash',
      name: 'DoorDash',
      subscriptionName: 'DashPass',
      hasSubscription: true,
      subscriptionStartsOn: '2026-11-01',
      subscriptionExpiresOn: '2026-12-28',
      subscriptionAutoRenew: false,
      subscriptionStatus: 'expired',
      subscriptionActive: false,
      defaultDeliveryFeeCents: 399,
      defaultServiceFeePercent: null,
      archived: false,
      restaurantCount: 2,
    };
    mockDeliveryProviderService.list.mockReturnValue(of([expiring, expired]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const alert = (fixture.nativeElement as HTMLElement).querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert?.querySelector('[role="alert"]')).not.toBeNull();
    expect(alert?.textContent).toContain('2 delivery subscriptions need attention');

    const items = Array.from(alert?.querySelectorAll('li') ?? []);
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('DashPass (DoorDash)');
    expect(items[0].querySelector('a[href="/dining/providers/prov-dash/edit"]')).not.toBeNull();
    expect(items[1].textContent).toContain('Uber One (Uber Eats)');
    expect(items[1].querySelector('a[href="/dining/providers/prov-uber/edit"]')).not.toBeNull();
    const manageLink = alert?.querySelector('a[href="/dining/providers"]');
    expect(manageLink?.textContent).toContain('Manage delivery providers');
    expect(manageLink?.classList.contains('btn-ghost')).toBe(true);
    expect(manageLink?.classList.contains('btn-secondary')).toBe(false);
    expect(
      manageLink?.hasAttribute('alertActions') || manageLink?.hasAttribute('alertactions'),
    ).toBe(true);
  });

  it('does not fail Home when delivery providers fail to load', () => {
    mockDeliveryProviderService.list.mockReturnValue(throwError(() => new Error('unavailable')));
    component.fetchData();
    expect(component.loadFailed()).toBe(false);
    expect(component.subscriptionAlerts()).toEqual([]);
  });

  it('renders a 4-tile app status strip covering Inventory, Meal plan, Shopping, and Dining', () => {
    mockItemService.getItems.mockReturnValue(
      of([
        {
          id: 'i1',
          name: 'Milk',
          quantity: 1,
          unit: { id: 1, name: 'L', shortName: 'L', type: UnitType.Volume, toBaseFactor: 1000 },
          location: { id: 1, name: 'Fridge' },
          purchaseDate: new Date('2026-12-25'),
          expirationDate: new Date('2027-02-01'),
          notes: '',
        },
      ] as Item[]),
    );
    mockShoppingListService.items.set([
      { id: 's1', name: 'Eggs', category: 'Dairy', quantity: 12, unit: 'pc', checked: false },
      { id: 's2', name: 'Bread', category: 'Bakery', quantity: 1, unit: 'loaf', checked: true },
    ]);
    mockMealPlannerService.meals.set([
      {
        id: 'm1',
        day: 'Friday',
        plannedDate: '2027-01-01',
        mealType: 'Dinner',
        recipeId: '',
        recipeName: 'Corner Cafe',
        cooked: true,
        missingIngredients: [],
        diningOrder: {
          id: 'ord-1',
          restaurantId: 'rest-1',
          restaurantName: 'Corner Cafe',
          orderType: 'takeout',
          orderedOn: '2027-01-01',
          items: [],
          charges: [],
          subtotalCents: 3000,
          chargesCents: 250,
          totalCents: 3250,
          isTotalManual: false,
          currency: 'USD',
          receiptPhotoId: null,
          source: 'manual',
          notes: null,
        },
      },
      {
        id: 'm2',
        day: 'Saturday',
        plannedDate: '2027-01-02',
        mealType: 'Lunch',
        recipeId: 'rec-1',
        recipeName: 'Pasta',
        cooked: false,
        missingIngredients: [],
      },
    ]);

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const strip = (fixture.nativeElement as HTMLElement).querySelector(
      '[aria-label="Kitchen status"]',
    );
    expect(strip).not.toBeNull();
    expect(strip?.querySelector('a[href="/inventory/items"]')?.textContent).toContain('1');
    expect(strip?.querySelector('a[href="/meal-planner"]')?.textContent).toContain('1');
    expect(strip?.querySelector('a[href="/shopping-list"]')?.textContent).toContain('1');
    expect(strip?.querySelector('a[href="/shopping-list"]')?.textContent).toContain(
      '1 checked · restock',
    );
    expect(strip?.querySelector('a[href="/dining"]')?.textContent).toContain('$32.50');
    expect(strip?.querySelector('a[href="/dining"]')?.textContent).toContain('1 order');

    const expectedCells = [
      { href: '/inventory/items', icon: '.pi-box' },
      { href: '/meal-planner', icon: '.pi-calendar' },
      { href: '/shopping-list', icon: '.pi-shopping-cart' },
      { href: '/dining', icon: '.pi-receipt' },
    ];
    for (const { href, icon } of expectedCells) {
      const cell = strip?.querySelector(`a[href="${href}"]`);
      expect(cell).not.toBeNull();
      expect(cell?.querySelector(icon)).not.toBeNull();
      expect(cell?.querySelector('.type-label')).not.toBeNull();
      expect(cell?.querySelector('.type-value.tabular-nums')).not.toBeNull();
      expect(cell?.querySelector('.pi-arrow-up-right')).not.toBeNull();
    }

    const shoppingDot = strip?.querySelector('a[href="/shopping-list"] [data-status-dot="fresh"]');
    expect(shoppingDot).not.toBeNull();
    expect(shoppingDot?.classList.contains('w-1.5')).toBe(true);
    expect(shoppingDot?.classList.contains('h-1.5')).toBe(true);
    expect(shoppingDot?.classList.contains('rounded-full')).toBe(true);
  });

  it('renders semantic status dots in the Inventory ledger cell for fresh, expiring, expired, and empty states', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));
      const baseItem: Omit<Item, 'id' | 'expirationDate'> = {
        name: 'Milk',
        quantity: 1,
        unit: { id: 1, name: 'L', shortName: 'L', type: UnitType.Volume, toBaseFactor: 1000 },
        location: { id: 1, name: 'Fridge' },
        purchaseDate: new Date('2026-12-25T12:00:00Z'),
        notes: '',
      };

      const cases: {
        items: Item[];
        expectedDot: 'fresh' | 'expiring' | 'expired' | null;
      }[] = [
        { items: [], expectedDot: null },
        {
          items: [{ ...baseItem, id: 'fresh-1', expirationDate: new Date('2027-02-01T12:00:00Z') }],
          expectedDot: 'fresh',
        },
        {
          items: [{ ...baseItem, id: 'soon-1', expirationDate: new Date('2027-01-04T12:00:00Z') }],
          expectedDot: 'expiring',
        },
        {
          items: [{ ...baseItem, id: 'exp-1', expirationDate: new Date('2026-12-30T12:00:00Z') }],
          expectedDot: 'expired',
        },
        {
          items: [
            { ...baseItem, id: 'exp-1', expirationDate: new Date('2026-12-30T12:00:00Z') },
            { ...baseItem, id: 'soon-1', expirationDate: new Date('2027-01-04T12:00:00Z') },
          ],
          expectedDot: 'expired',
        },
      ];

      for (const { items, expectedDot } of cases) {
        mockItemService.getItems.mockReturnValue(of(items));
        const fixture = TestBed.createComponent(HomeComponent);
        fixture.detectChanges();

        const inventoryCell = (fixture.nativeElement as HTMLElement).querySelector(
          '[aria-label="Kitchen status"] a[href="/inventory/items"]',
        );
        expect(inventoryCell).not.toBeNull();

        const dot = inventoryCell?.querySelector('[data-status-dot]');
        if (expectedDot === null) {
          expect(dot).toBeNull();
        } else {
          expect(dot).not.toBeNull();
          expect(dot?.getAttribute('data-status-dot')).toBe(expectedDot);
          expect(dot?.classList.contains('w-1.5')).toBe(true);
          expect(dot?.classList.contains('h-1.5')).toBe(true);
          expect(dot?.classList.contains('rounded-full')).toBe(true);
        }
        fixture.destroy();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a ready-to-restock info alert with inline ghost action only when shopping items are checked', () => {
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
      'checked item ready to restock',
    );

    mockShoppingListService.items.set([
      { id: 's1', name: 'Apples', category: 'Produce', quantity: 4, unit: 'pc', checked: true },
    ]);
    fixture.detectChanges();

    const alert = (fixture.nativeElement as HTMLElement).querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('1 checked item ready to restock');
    const restockLink = alert?.querySelector('a[href="/shopping-list/restock"]');
    expect(restockLink).not.toBeNull();
    expect(restockLink?.classList.contains('btn-ghost')).toBe(true);
    expect(restockLink?.textContent).toContain('Restock now');
  });

  it('keeps Today meals and Shopping list visible even when pantry has 0 items', () => {
    mockItemService.getItems.mockReturnValue(of([]));
    mockShoppingListService.items.set([
      { id: 's1', name: 'Coffee', category: 'Pantry', quantity: 1, unit: 'bag', checked: false },
    ]);
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('pantry-today-meals-container')).not.toBeNull();
    expect(root.querySelector('pantry-shopping-overview-container')).not.toBeNull();
    expect(root.textContent).toContain('Coffee');
  });

  it('renders header quick actions for editors and hides them for viewers', () => {
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const header = (fixture.nativeElement as HTMLElement).querySelector('.page-header');
    expect(header?.querySelector('a[href="/meal-planner/new"]')?.textContent).toContain(
      'Plan meal',
    );
    expect(header?.querySelector('a[href="/inventory/items/new"]')?.textContent).toContain(
      'Add item',
    );

    mockAuthService.isEditorOrOwner.set(false);
    fixture.detectChanges();
    expect(header?.querySelector('a[href="/meal-planner/new"]')).toBeNull();
    expect(header?.querySelector('a[href="/inventory/items/new"]')).toBeNull();
  });
});
