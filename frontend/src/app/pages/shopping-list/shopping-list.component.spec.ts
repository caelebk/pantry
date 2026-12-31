import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import { ShoppingItem } from '@models/shopping-list.model';
import { Store } from '@models/store.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { MealPlannerService } from '@services/meal-planner.service';
import { ShoppingListOfflineService } from '@services/shopping-list-offline.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { of } from 'rxjs';
import { afterEach, vi } from 'vitest';
import { Kitchen } from '../../core/models/auth.model';
import { AuthService } from '../../core/services/auth.service';

import translations from '../../../../public/i18n/en.json';
import { ShoppingListComponent } from './shopping-list.component';

const item = (
  overrides: Partial<ShoppingItem> & Pick<ShoppingItem, 'id' | 'name'>,
): ShoppingItem => ({
  category: 'Dairy',
  quantity: 1,
  unit: 'pcs',
  checked: false,
  source: 'manual',
  ...overrides,
});

const mockTranslations = {
  ...translations,
  SHOPPING_SYNC: {
    OFFLINE_TITLE: 'Offline mode',
    OFFLINE_MESSAGE:
      'You are offline. Checkoffs are saved locally and will sync when you reconnect.',
    OFFLINE_PENDING_ONE: 'You are offline. 1 pending checkoff will sync when you reconnect.',
    OFFLINE_PENDING_MANY:
      'You are offline. {{count}} pending checkoffs will sync when you reconnect.',
    SYNCING_TITLE: 'Syncing checkoffs',
    SYNCING_ONE: 'Syncing 1 pending checkoff...',
    SYNCING_MANY: 'Syncing {{count}} pending checkoffs...',
    UNGROUPED: 'Other',
  },
};

describe('ShoppingListComponent', () => {
  let items: ReturnType<typeof signal<ShoppingItem[]>>;
  let toggleItem: ReturnType<typeof vi.fn>;
  let addItem: ReturnType<typeof vi.fn>;
  let updateItemQuantity: ReturnType<typeof vi.fn>;
  let removeItem: ReturnType<typeof vi.fn>;
  let clearChecked: ReturnType<typeof vi.fn>;
  let clearCartItems: ReturnType<typeof vi.fn>;
  let connectStream: ReturnType<typeof vi.fn>;
  let disconnectStream: ReturnType<typeof vi.fn>;
  let toastShow: ReturnType<typeof vi.fn>;
  let confirm: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;
  let isOnlineSignal: WritableSignal<boolean>;
  let pendingCountSignal: WritableSignal<number>;
  let isSyncingSignal: WritableSignal<boolean>;
  let activeKitchenSignal: WritableSignal<Kitchen | null>;
  let mockStoreService: {
    getStores: ReturnType<typeof vi.fn>;
  };
  let fixture: ComponentFixture<ShoppingListComponent>;
  let component: ShoppingListComponent;

  const setup = (
    initial: ShoppingItem[],
    isLoading = false,
    confirmResult = true,
    options?: {
      stores?: Store[];
      online?: boolean;
      pendingCount?: number;
      isSyncing?: boolean;
      kitchen?: Kitchen | null;
      ingredients?: Ingredient[];
      ingredientItems?: IngredientItem[];
    },
  ) => {
    items = signal(initial);
    toggleItem = vi.fn();
    addItem = vi.fn();
    updateItemQuantity = vi.fn();
    removeItem = vi.fn();
    clearChecked = vi.fn();
    clearCartItems = vi.fn();
    disconnectStream = vi.fn();
    connectStream = vi.fn().mockReturnValue(disconnectStream);
    toastShow = vi.fn();
    confirm = vi.fn().mockResolvedValue(confirmResult);
    navigate = vi.fn();
    isOnlineSignal = signal(options?.online ?? true);
    pendingCountSignal = signal(options?.pendingCount ?? 0);
    isSyncingSignal = signal(options?.isSyncing ?? false);
    activeKitchenSignal = signal(options?.kitchen ?? null);
    mockStoreService = {
      getStores: vi.fn().mockReturnValue(of(options?.stores ?? [])),
    };

    TestBed.configureTestingModule({
      imports: [
        ShoppingListComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: mockTranslations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        {
          provide: ShoppingListService,
          useValue: {
            items,
            isLoading: signal(isLoading),
            toggleItem,
            addItem,
            updateItemQuantity,
            removeItem,
            clearChecked,
            clearCartItems,
            connectStream,
          },
        },
        {
          provide: MealPlannerService,
          useValue: {
            addAllMissingToShoppingList: vi.fn(),
            todayDate: () => '2026-12-30',
            meals: signal([
              { id: 'm1', plannedDate: '2026-12-31', cooked: false, recipeName: 'Pasta' },
            ]),
            getShoppingDiff: vi.fn().mockReturnValue(
              of({
                startDate: '2026-12-31',
                endDate: '2026-12-31',
                mealPlanCount: 1,
                items: [],
              }),
            ),
            syncToShoppingList: vi
              .fn()
              .mockReturnValue(of({ addedCount: 0, mergedCount: 0, items: [] })),
          },
        },
        { provide: ConfirmDialogService, useValue: { confirm } },
        { provide: StoreService, useValue: mockStoreService },
        {
          provide: IngredientService,
          useValue: { getIngredients: vi.fn().mockReturnValue(of(options?.ingredients ?? [])) },
        },
        {
          provide: ItemService,
          useValue: {
            getIngredientItems: vi.fn().mockReturnValue(of(options?.ingredientItems ?? [])),
          },
        },
        {
          provide: ToastService,
          useValue: {
            show: toastShow,
            showSuccess: vi.fn(),
            showError: vi.fn(),
            showInfo: vi.fn(),
          },
        },
        {
          provide: ShoppingListOfflineService,
          useValue: {
            isOnline: isOnlineSignal.asReadonly(),
            pendingCount: pendingCountSignal.asReadonly(),
            isSyncing: isSyncingSignal.asReadonly(),
          },
        },
        {
          provide: AuthService,
          useValue: { activeKitchen: activeKitchenSignal.asReadonly() },
        },
      ],
    });
    fixture = TestBed.createComponent(ShoppingListComponent);
    component = fixture.componentInstance;
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(navigate);
    fixture.detectChanges();
  };

  const stocked = [
    item({ id: '1', name: 'Yogurt', storeName: 'Trader Joes' }),
    item({ id: '2', name: 'Bananas', storeName: 'Trader Joes', recipeName: 'Banana bread' }),
    item({ id: '3', name: 'Pasta', storeName: 'Costco', estimatedPrice: 3.5 }),
    item({ id: '4', name: 'Salt' }),
    item({ id: '5', name: 'Milk', storeName: 'Costco', checked: true }),
    item({ id: '6', name: 'Eggs', storeName: 'Trader Joes', checked: true }),
  ];

  afterEach(() => vi.restoreAllMocks());

  it('groups unchecked items by store A-Z with no-store last and items A-Z', () => {
    setup(stocked);
    const groups = component.toBuyGroups();
    expect(groups.map((g) => g.name)).toEqual(['Costco', 'Trader Joes', null]);
    expect(groups[1].items.map((i) => i.name)).toEqual(['Bananas', 'Yogurt']);
  });

  it('lists every store, sorted, with no store last', () => {
    setup(stocked);
    expect(component.storeOptions().map((o) => o.label)).toEqual([
      'All stores',
      'Costco',
      'Trader Joes',
      'Any store',
    ]);
  });

  it('omits the no-store option when every item has a store', () => {
    setup([item({ id: '1', name: 'Yogurt', storeName: 'Costco' })]);
    expect(component.storeOptions().map((o) => o.label)).toEqual(['All stores', 'Costco']);
  });

  it('shows only the selected store group', () => {
    setup(stocked);
    component.storeFilter.set('Costco');
    expect(component.toBuyGroups().map((g) => g.name)).toEqual(['Costco']);
    expect(component.cartItems().map((i) => i.name)).toEqual(['Milk']);
  });

  it('falls back to all stores when the selected store disappears', () => {
    setup(stocked);
    component.storeFilter.set('Costco');
    items.set(stocked.filter((i) => i.storeName !== 'Costco'));
    fixture.detectChanges();
    expect(component.storeFilter()).toBe('all');
  });

  it('uses the full workspace layout without a 720px cap or side rail', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('aside.shopping-rail')).toBeNull();
    const scss = readFileSync(resolve(__dirname, 'shopping-list.component.scss'), 'utf8');
    expect(scss).not.toContain('max-width: 720px');
    expect(scss).not.toContain('shopping-rail');
  });

  it('shows a single-row toolbar containing quick add and store filter without remaining count text', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    const toolbar = el.querySelector('[data-testid="shopping-toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.querySelector('[data-testid="shopping-quick-add"]')).not.toBeNull();
    expect(toolbar?.querySelector('#shopping-store')).not.toBeNull();
    expect(toolbar?.textContent).not.toContain('left to buy');
  });

  it('uses a full-width 8/4 desktop ledger with sticky cart panel and mobile-only restock dock', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    const root = el.querySelector('.page-layout.shopping-page');
    expect(root?.classList.contains('max-w-3xl')).toBe(false);
    expect(root?.classList.contains('mx-auto')).toBe(false);
    expect(root?.classList.contains('pb-28')).toBe(true);
    expect(root?.classList.contains('lg:pb-0')).toBe(true);

    const workspaceGrid = el.querySelector('[data-testid="shopping-workspace-grid"]');
    expect(workspaceGrid?.classList.contains('lg:grid-cols-12')).toBe(true);
    const leftPane = workspaceGrid?.children[0];
    const rightPane = workspaceGrid?.children[1];
    expect(leftPane?.classList.contains('lg:col-span-8')).toBe(true);
    expect(rightPane?.classList.contains('lg:col-span-4')).toBe(true);
    expect(rightPane?.classList.contains('lg:sticky')).toBe(true);

    const grid = leftPane?.querySelector('[data-testid="shopping-store-grid"]');
    expect(grid?.classList.contains('flex')).toBe(true);
    expect(grid?.classList.contains('flex-col')).toBe(true);
    expect(grid?.classList.contains('gap-5')).toBe(true);
    expect(grid?.classList.contains('lg:grid-cols-2')).toBe(false);

    const sections = grid?.querySelectorAll('section[aria-labelledby]');
    expect(sections?.length).toBe(3);
    expect(sections?.[0].hasAttribute('pantryCard')).toBe(true);
    expect(sections?.[0].querySelector('h2')?.textContent?.trim()).toBe('Costco');
    expect(sections?.[0].querySelector('pantry-badge')?.textContent?.trim()).toBe('1');

    const desktopFooter = rightPane?.querySelector('[data-testid="shopping-cart-desktop-footer"]');
    expect(desktopFooter).not.toBeNull();
    expect(desktopFooter?.classList.contains('hidden')).toBe(true);
    expect(desktopFooter?.classList.contains('lg:flex')).toBe(true);
    const desktopRestockBtn = desktopFooter?.querySelector('button') as HTMLButtonElement;
    desktopRestockBtn.click();
    expect(navigate).toHaveBeenCalledWith(['/shopping-list/restock']);

    const mobileDock = el.querySelector('[data-testid="shopping-cart-dock"]');
    expect(mobileDock?.classList.contains('lg:hidden')).toBe(true);
    expect(mobileDock?.parentElement).toBe(root);

    component.storeFilter.set('Costco');
    fixture.detectChanges();
    const filteredSections = grid?.querySelectorAll('section[aria-labelledby]');
    expect(filteredSections?.length).toBe(1);

    items.set([item({ id: '1', name: 'Yogurt', storeName: 'Costco' })]);
    fixture.detectChanges();
    expect(root?.classList.contains('pb-28')).toBe(false);
    expect(root?.classList.contains('lg:pb-0')).toBe(false);
  });

  it('shows desktop header action buttons alongside the mobile overflow menu', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    const headerActions = el.querySelector('.page-header__actions');
    const buttons = Array.from(headerActions?.querySelectorAll('button') ?? []);

    const storesBtn = buttons.find((b) => b.textContent?.includes('Stores'));
    const mealPlanBtn = buttons.find((b) => b.textContent?.includes('Add from meal plan'));
    const overflowBtn = headerActions?.querySelector('button[aria-label="More actions"]');

    expect(storesBtn?.closest('div')?.classList.contains('hidden')).toBe(true);
    expect(storesBtn?.closest('div')?.classList.contains('md:flex')).toBe(true);
    expect(mealPlanBtn?.closest('div')?.classList.contains('hidden')).toBe(true);
    expect(mealPlanBtn?.closest('div')?.classList.contains('md:flex')).toBe(true);
    expect(overflowBtn?.closest('div')?.classList.contains('md:hidden')).toBe(true);
  });

  it('keeps checked items out of store groups and lists them in the inline cart section', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    expect(
      component
        .toBuyGroups()
        .flatMap((g) => g.items)
        .some((i) => i.checked),
    ).toBe(false);

    const cartSection = el.querySelector('#shopping-cart-section');
    expect(cartSection).not.toBeNull();
    expect(cartSection?.textContent).toContain('In cart');
    expect(cartSection?.textContent).toContain('Eggs');
    expect(cartSection?.textContent).toContain('Milk');
    expect(cartSection?.textContent).toContain('Trader Joes');
    expect(cartSection?.textContent).toContain('Costco');
    expect(el.querySelectorAll('section[aria-labelledby]').length).toBe(4);
  });

  it('omits redundant store name from cart row meta when filtered to a single store', () => {
    setup(stocked);
    component.storeFilter.set('Costco');
    fixture.detectChanges();
    const cartList = fixture.nativeElement.querySelector('#shopping-cart-items');
    expect(cartList?.textContent).toContain('Milk');
    expect(cartList?.textContent).not.toContain('Costco');
  });

  it('collapses and expands the inline cart section and unchecks items directly', async () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    const toggle = el.querySelector('#shopping-cart-toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('#shopping-cart-items')).not.toBeNull();

    const box = el.querySelector(
      '#shopping-cart-items input[aria-label="Move Milk back to the list"]',
    ) as HTMLInputElement;
    box.click();
    expect(toggleItem).toHaveBeenCalledWith('5');

    toggle.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('#shopping-cart-items')).toBeNull();
  });

  it('renders a pinned Restock action bar that jumps to the inline cart on click', () => {
    setup(stocked);
    component.cartExpanded.set(false);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const dock = el.querySelector('[data-testid="shopping-cart-dock"]');
    expect(dock).not.toBeNull();
    expect(dock?.textContent).toContain('2 in cart');
    expect(dock?.textContent).toContain('Ready for pantry');
    expect(dock?.textContent).toContain('Restock');

    const cartSection = el.querySelector('#shopping-cart-section') as HTMLElement;
    const scrollIntoView = vi.fn();
    cartSection.scrollIntoView = scrollIntoView;

    const jumpBtn = dock?.querySelector(
      'button[data-testid="shopping-cart-jump"]',
    ) as HTMLButtonElement;
    jumpBtn.click();
    fixture.detectChanges();

    expect(component.cartExpanded()).toBe(true);
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('shows the active store in the pinned Restock bar when filtered to one store', () => {
    setup(stocked);
    component.storeFilter.set('Costco');
    fixture.detectChanges();

    const dock = fixture.nativeElement.querySelector('[data-testid="shopping-cart-dock"]');
    expect(dock?.textContent).toContain('1 in cart');
    expect(dock?.textContent).toContain('From Costco · Ready for pantry');
  });

  it('clears all checked items after destructive confirmation when viewing all stores', async () => {
    setup(stocked, false, true);
    const clearBtn = fixture.nativeElement.querySelector(
      '[data-testid="shopping-cart-clear"]',
    ) as HTMLButtonElement;
    clearBtn.click();
    await Promise.resolve();

    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        destructive: true,
        title: 'Clear 2 in-cart items?',
      }),
    );
    expect(clearChecked).toHaveBeenCalledOnce();
    expect(clearCartItems).not.toHaveBeenCalled();
  });

  it('clears only the filtered store cart items when a store filter is active', async () => {
    setup(stocked, false, true);
    component.storeFilter.set('Trader Joes');
    fixture.detectChanges();

    const clearBtn = fixture.nativeElement.querySelector(
      '[data-testid="shopping-cart-clear"]',
    ) as HTMLButtonElement;
    clearBtn.click();
    await Promise.resolve();

    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        destructive: true,
        title: 'Clear 1 in-cart item?',
      }),
    );
    expect(clearCartItems).toHaveBeenCalledWith(['6']);
    expect(clearChecked).not.toHaveBeenCalled();
  });

  it('does not clear items when the confirmation dialog is dismissed', async () => {
    setup(stocked, false, false);
    const clearBtn = fixture.nativeElement.querySelector(
      '[data-testid="shopping-cart-clear"]',
    ) as HTMLButtonElement;
    clearBtn.click();
    await Promise.resolve();

    expect(clearChecked).not.toHaveBeenCalled();
    expect(clearCartItems).not.toHaveBeenCalled();
  });

  it('hides the inline cart section and Restock bar when nothing is in the cart, showing desktop empty placeholder', () => {
    setup([item({ id: '1', name: 'Yogurt', storeName: 'Costco' })]);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('#shopping-cart-section')).toBeNull();
    expect(el.querySelector('[data-testid="shopping-cart-dock"]')).toBeNull();
    const emptyCart = el.querySelector('[data-testid="shopping-cart-empty"]');
    expect(emptyCart).not.toBeNull();
    expect(emptyCart?.classList.contains('hidden')).toBe(true);
    expect(emptyCart?.classList.contains('lg:block')).toBe(true);
    expect(emptyCart?.textContent).toContain('Cart is empty');
  });

  it('restocks everything without ids when all stores are shown', () => {
    setup(stocked);
    component.goToRestock();
    expect(navigate).toHaveBeenCalledWith(['/shopping-list/restock']);
  });

  it('restocks only the in-cart ids of the selected store', () => {
    setup(stocked);
    component.storeFilter.set('Trader Joes');
    component.goToRestock();
    expect(navigate).toHaveBeenCalledWith(['/shopping-list/restock'], {
      queryParams: { ids: '6' },
    });
  });

  it('marks an item bought from the row checkbox and shows an undo toast', () => {
    setup(stocked);
    const box = fixture.nativeElement.querySelector(
      'input[aria-label="Mark Pasta as bought"]',
    ) as HTMLInputElement;
    box.click();

    expect(toggleItem).toHaveBeenCalledWith('3');
    expect(toastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'info',
        message: 'Moved "Pasta" to cart',
        duration: 5000,
        action: expect.objectContaining({
          label: 'Undo',
          onClick: expect.any(Function),
        }),
      }),
    );

    const toastArg = toastShow.mock.calls[0][0];
    toastArg.action.onClick();
    expect(toggleItem).toHaveBeenCalledTimes(2);
    expect(toggleItem).toHaveBeenLastCalledWith('3');
  });

  it('does not show an undo toast when unchecking an item from the cart', () => {
    setup(stocked);
    const box = fixture.nativeElement.querySelector(
      '#shopping-cart-items input[aria-label="Move Milk back to the list"]',
    ) as HTMLInputElement;
    box.click();

    expect(toggleItem).toHaveBeenCalledWith('5');
    expect(toastShow).not.toHaveBeenCalled();
  });

  it('submits a matching Ingredient or Ingredient Item from Quick Add and respects the active store filter', async () => {
    setup(stocked, false, true, {
      stores: [{ id: 'store-costco', name: 'Costco', archived: false }],
      ingredients: [
        {
          id: 'ing-avocados',
          name: 'Avocados',
          ingredientGroup: { id: 1, name: 'Produce', category: { id: 1, name: 'Fiber & Produce' } },
          defaultUnit: { id: 1, name: 'Piece', shortName: 'pc', category: 'count' },
        },
        {
          id: 'ing-olive-oil',
          name: 'Olive Oil',
          ingredientGroup: { id: 2, name: 'Oils', category: { id: 2, name: 'Fats & Oils' } },
          defaultUnit: { id: 2, name: 'Bottle', shortName: 'btl', category: 'count' },
        },
      ],
    });
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const form = el.querySelector('form[data-testid="shopping-quick-add"]') as HTMLFormElement;
    const input = el.querySelector(
      'input[data-testid="shopping-quick-add-input"]',
    ) as HTMLInputElement;
    const submitBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement;

    expect(submitBtn.disabled).toBe(true);

    input.value = '  Avocados  ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(submitBtn.disabled).toBe(false);

    submitBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(addItem).toHaveBeenCalledWith({
      ingredientId: 'ing-avocados',
      name: 'Avocados',
      quantity: 1,
      unit: 'pc',
      category: 'Produce',
      storeName: '',
      storeId: undefined,
      source: 'manual',
    });
    expect(component.quickAddName()).toBe('');

    component.storeFilter.set('Costco');
    input.value = 'Olive Oil';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    submitBtn.click();
    fixture.detectChanges();

    expect(addItem).toHaveBeenLastCalledWith({
      ingredientId: 'ing-olive-oil',
      name: 'Olive Oil',
      quantity: 1,
      unit: 'btl',
      category: 'Oils',
      storeName: 'Costco',
      storeId: 'store-costco',
      source: 'manual',
    });
  });

  it('blocks Quick Add submission for non-matching text and keeps create options open', async () => {
    setup(stocked, false, true, {
      ingredients: [{ id: 'ing-apples', name: 'Apples' }],
      ingredientItems: [],
    });
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const form = el.querySelector('form[data-testid="shopping-quick-add"]') as HTMLFormElement;
    const input = el.querySelector(
      'input[data-testid="shopping-quick-add-input"]',
    ) as HTMLInputElement;
    const submitBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement;

    input.value = 'Sjashdajksdajksdhasjkdh';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(submitBtn.disabled).toBe(true);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    expect(addItem).not.toHaveBeenCalled();
    expect(component.quickAddDropdownOpen()).toBe(true);
    expect(el.querySelector('[data-testid="shopping-quick-add-empty"]')).not.toBeNull();
  });

  it('adjusts quantity inline and removes items via row action buttons', () => {
    setup([
      item({ id: '1', name: 'Yogurt', quantity: 2, storeName: 'Trader Joes' }),
      item({ id: '3', name: 'Pasta', quantity: 1, storeName: 'Costco' }),
      item({ id: '5', name: 'Milk', quantity: 1, storeName: 'Costco', checked: true }),
    ]);
    const el: HTMLElement = fixture.nativeElement;

    const pastaDecBtn = el.querySelector(
      'button[aria-label="Decrease quantity of Pasta"]',
    ) as HTMLButtonElement;
    const pastaIncBtn = el.querySelector(
      'button[aria-label="Increase quantity of Pasta"]',
    ) as HTMLButtonElement;
    const yogurtDecBtn = el.querySelector(
      'button[aria-label="Decrease quantity of Yogurt"]',
    ) as HTMLButtonElement;
    const pastaRemoveBtn = el.querySelector(
      'button[aria-label="Remove Pasta from shopping list"]',
    ) as HTMLButtonElement;

    expect(pastaDecBtn.disabled).toBe(true);
    expect(yogurtDecBtn.disabled).toBe(false);

    pastaIncBtn.click();
    expect(updateItemQuantity).toHaveBeenCalledWith('3', 2);

    yogurtDecBtn.click();
    expect(updateItemQuantity).toHaveBeenCalledWith('1', 1);

    pastaRemoveBtn.click();
    expect(removeItem).toHaveBeenCalledWith('3');

    expect(el.querySelector('button[aria-label="Increase quantity of Milk"]')).toBeNull();
    const milkRemoveBtn = el.querySelector(
      'button[aria-label="Remove Milk from shopping list"]',
    ) as HTMLButtonElement;
    milkRemoveBtn.click();
    expect(removeItem).toHaveBeenCalledWith('5');
  });

  it('opens an item through a real link with recipe and price meta', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('ul a'));
    expect(links.find((a) => a.textContent?.includes('Pasta'))?.getAttribute('href')).toBe(
      '/shopping-list/3/edit',
    );
    expect(el.textContent).toContain('For Banana bread');
    expect(el.textContent).toContain('$3.50');
  });

  it('says everything is in the cart when nothing is left to buy', () => {
    setup([item({ id: '1', name: 'Milk', storeName: 'Costco', checked: true })]);
    expect(fixture.nativeElement.textContent).toContain('Everything is in the cart');
    component.storeFilter.set('Costco');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Everything from Costco is in the cart');
  });

  it('shows the empty state when there are no items', () => {
    setup([]);
    expect(fixture.nativeElement.querySelector('pantry-empty-state')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Your shopping list is empty');
  });

  it('shows a busy skeleton while loading', () => {
    setup(stocked, true);
    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('uses Angular motion triggers and reduced-motion fallbacks for rows, cart, and dock', () => {
    setup(stocked);
    const el: HTMLElement = fixture.nativeElement;
    const rows = el.querySelectorAll('li.shopping-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].classList.contains('transition-colors')).toBe(true);
    const rowTitle = rows[0].querySelector('a span span');
    expect(rowTitle?.classList.contains('motion-reduce:transition-none')).toBe(true);

    const dock = el.querySelector('[data-testid="shopping-cart-dock"]');
    expect(dock?.classList.contains('transition-[box-shadow,background-color]')).toBe(true);
    expect(dock?.classList.contains('motion-reduce:transition-none')).toBe(true);

    const scss = readFileSync(resolve(__dirname, 'shopping-list.component.scss'), 'utf8');
    expect(scss).not.toContain('@keyframes shoppingCartEnter');
    expect(scss).not.toContain('@keyframes shoppingDockEnter');
    expect(scss).not.toContain('@keyframes shoppingRowEnter');
  });

  it('shows a quiet pantry-alert banner when offline or syncing pending checkoffs', () => {
    setup(stocked, false, true, { online: false, pendingCount: 2 });

    const el: HTMLElement = fixture.nativeElement;
    const alertEl = el.querySelector('[data-testid="shopping-sync-alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl?.textContent).toContain('2 pending checkoffs');

    isOnlineSignal.set(true);
    isSyncingSignal.set(true);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="shopping-sync-alert"]')?.textContent).toContain(
      'Syncing 2 pending checkoffs',
    );

    isSyncingSignal.set(false);
    pendingCountSignal.set(0);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="shopping-sync-alert"]')).toBeNull();
  });

  it('connects live SSE stream when kitchen is active and aborts cleanly on destroy', () => {
    setup(stocked, false, true, {
      online: true,
      kitchen: {
        id: 'k1',
        name: 'Home',
        role: 'owner',
        memberCount: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    });

    expect(connectStream).toHaveBeenCalledTimes(1);
    expect(disconnectStream).not.toHaveBeenCalled();

    fixture.destroy();
    expect(disconnectStream).toHaveBeenCalledTimes(1);
  });

  it('shows matching Ingredient and Ingredient Item suggestions in quick add dropdown and adds selected suggestion', () => {
    const ingredients: Ingredient[] = [
      {
        id: 'ing-milk',
        name: 'Whole Milk',
        ingredientGroup: { id: 1, name: 'Dairy', category: { id: 1, name: 'Protein & Dairy' } },
        defaultUnit: { id: 2, name: 'Liter', shortName: 'L', category: 'volume' },
      },
      {
        id: 'ing-oats',
        name: 'Rolled Oats',
        ingredientGroup: { id: 2, name: 'Grains', category: { id: 2, name: 'Carbs & Grains' } },
      },
    ];
    const ingredientItems: IngredientItem[] = [
      {
        id: 'item-oat-milk',
        ingredientId: 'ing-milk',
        name: 'Organic Oat Milk',
        quantity: 2,
        unit: { id: 1, name: 'Carton', shortName: 'ctn', category: 'count' },
        purchaseDate: new Date('2026-01-01'),
        location: { id: 1, name: 'Fridge' },
        notes: '',
      },
    ];

    setup(stocked, false, true, { ingredients, ingredientItems });

    component.onQuickAddInput('milk');
    fixture.detectChanges();

    const dropdown = fixture.nativeElement.querySelector(
      '[data-testid="shopping-quick-add-dropdown"]',
    );
    expect(dropdown).not.toBeNull();
    const options = Array.from(
      fixture.nativeElement.querySelectorAll('[data-testid="shopping-quick-add-option"]'),
    ) as HTMLButtonElement[];
    expect(options.length).toBe(2);
    expect(options[0].textContent).toContain('Whole Milk');
    expect(options[0].textContent).toContain('Ingredient');
    expect(options[1].textContent).toContain('Organic Oat Milk');
    expect(options[1].textContent).toContain('Ingredient Item');

    options[0].click();
    fixture.detectChanges();

    expect(addItem).toHaveBeenCalledWith({
      ingredientId: 'ing-milk',
      name: 'Whole Milk',
      quantity: 1,
      unit: 'L',
      category: 'Dairy',
      storeName: '',
      storeId: undefined,
      source: 'manual',
    });
    expect(component.quickAddName()).toBe('');
    expect(component.quickAddDropdownOpen()).toBe(false);
  });

  it('shows create ingredient and create ingredient item actions when quick add has no matches', () => {
    setup(stocked, false, true, {
      ingredients: [{ id: 'ing-1', name: 'Apples' }],
      ingredientItems: [],
    });

    component.onQuickAddInput('Dragonfruit');
    fixture.detectChanges();

    const empty = fixture.nativeElement.querySelector('[data-testid="shopping-quick-add-empty"]');
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain('No matching ingredient or ingredient item');

    const createIngredientBtn = fixture.nativeElement.querySelector(
      '[data-testid="shopping-quick-add-create-ingredient"]',
    ) as HTMLButtonElement;
    createIngredientBtn.click();
    expect(navigate).toHaveBeenCalledWith(['/inventory/ingredients/new'], {
      queryParams: { name: 'Dragonfruit' },
    });

    component.onQuickAddInput('Dragonfruit Pack');
    fixture.detectChanges();
    const createItemBtn = fixture.nativeElement.querySelector(
      '[data-testid="shopping-quick-add-create-item"]',
    ) as HTMLButtonElement;
    createItemBtn.click();
    expect(navigate).toHaveBeenCalledWith(['/inventory/items/new'], {
      queryParams: { name: 'Dragonfruit Pack' },
    });
  });

  it('supports keyboard navigation in quick add dropdown', () => {
    setup(stocked, false, true, {
      ingredients: [
        {
          id: 'ing-1',
          name: 'Eggs',
          defaultUnit: { id: 1, name: 'Piece', shortName: 'pc', category: 'count' },
        },
        {
          id: 'ing-2',
          name: 'Egg Noodles',
          defaultUnit: { id: 2, name: 'Pack', shortName: 'pk', category: 'count' },
        },
      ],
    });

    component.onQuickAddInput('egg');
    fixture.detectChanges();

    component.onQuickAddKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(component.activeQuickAddIndex()).toBe(0);

    component.onQuickAddKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(component.activeQuickAddIndex()).toBe(1);

    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    component.onQuickAddKeydown(enterEvent);
    expect(addItem).toHaveBeenCalledWith(
      expect.objectContaining({ ingredientId: 'ing-1', name: 'Eggs', unit: 'pc' }),
    );
  });

  it('caps displayed quantities to 2 decimal places and supports click-to-edit manual entry', async () => {
    setup([
      item({ id: 'qty-1', name: 'Vanilla', quantity: 14.7868, unit: 'ml', storeName: 'Costco' }),
    ]);
    const el: HTMLElement = fixture.nativeElement;

    const trigger = el.querySelector('[data-testid="shopping-qty-trigger"]') as HTMLButtonElement;
    expect(trigger.textContent?.trim()).toBe('14.79 ml');

    trigger.click();
    fixture.detectChanges();
    await fixture.whenStable();

    const input = el.querySelector('[data-testid="shopping-qty-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('14.79');

    component.editingQuantityValue.set('25.349');
    component.onEditQuantityKeydown(new KeyboardEvent('keydown', { key: 'Enter' }), {
      id: 'qty-1',
      name: 'Vanilla',
      category: 'Baking',
      quantity: 14.7868,
      unit: 'ml',
      checked: false,
      source: 'manual',
    });
    fixture.detectChanges();

    expect(updateItemQuantity).toHaveBeenCalledWith('qty-1', 25.35);
    expect(component.editingQuantityItemId()).toBeNull();
  });

  it('cancels inline quantity editing on Escape without updating', () => {
    const vanilla = item({ id: 'qty-2', name: 'Vanilla', quantity: 10.5, unit: 'ml' });
    setup([vanilla]);

    const trigger = fixture.nativeElement.querySelector(
      '[data-testid="shopping-qty-trigger"]',
    ) as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();

    component.editingQuantityValue.set('99');
    component.onEditQuantityKeydown(new KeyboardEvent('keydown', { key: 'Escape' }), vanilla);
    fixture.detectChanges();

    expect(updateItemQuantity).not.toHaveBeenCalled();
    expect(component.editingQuantityItemId()).toBeNull();
  });

  it('opens confirmation dialog for Add from meal plan and syncs only checked items', () => {
    setup(stocked);
    const mealPlanner = TestBed.inject(MealPlannerService) as unknown as {
      getShoppingDiff: ReturnType<typeof vi.fn>;
      syncToShoppingList: ReturnType<typeof vi.fn>;
    };
    mealPlanner.getShoppingDiff.mockReturnValue(
      of({
        startDate: '2026-12-31',
        endDate: '2026-12-31',
        mealPlanCount: 1,
        items: [
          {
            ingredientId: 'ing-1',
            ingredientName: 'Tomatoes',
            ingredientGroupId: 1,
            ingredientGroupName: 'Produce',
            unitId: 1,
            unitName: 'piece',
            unitShortName: 'pc',
            requiredQuantity: 3,
            onHandQuantity: 1,
            alreadyOnListQuantity: 0,
            missingQuantity: 2,
            suggestedStoreId: null,
          },
          {
            ingredientId: 'ing-2',
            ingredientName: 'Basil',
            ingredientGroupId: 1,
            ingredientGroupName: 'Produce',
            unitId: 2,
            unitName: 'bunch',
            unitShortName: 'bch',
            requiredQuantity: 1,
            onHandQuantity: 0,
            alreadyOnListQuantity: 0,
            missingQuantity: 1,
            suggestedStoreId: null,
          },
        ],
      }),
    );
    mealPlanner.syncToShoppingList.mockReturnValue(
      of({ addedCount: 1, mergedCount: 0, items: [] }),
    );

    component.autoFillFromMealPlanner();
    fixture.detectChanges();

    expect(component.mealPlanDialogVisible()).toBe(true);
    expect(component.mealPlanDiffItems().length).toBe(2);
    expect(component.selectedMealPlanCount()).toBe(2);

    // Uncheck Basil
    component.toggleMealPlanItem(component.mealPlanDiffItems()[1], false);
    expect(component.selectedMealPlanCount()).toBe(1);

    component.confirmMealPlanSync();
    fixture.detectChanges();

    expect(mealPlanner.syncToShoppingList).toHaveBeenCalledWith([
      {
        ingredientId: 'ing-1',
        name: 'Tomatoes',
        quantity: 2,
        unit: 'pc',
        category: 'Produce',
        storeId: null,
      },
    ]);
    expect(component.mealPlanDialogVisible()).toBe(false);
  });
});
