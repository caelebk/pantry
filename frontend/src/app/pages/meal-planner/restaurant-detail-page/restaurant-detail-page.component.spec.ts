import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import {
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
} from '@models/restaurant.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { RestaurantDetailPageComponent } from './restaurant-detail-page.component';

describe('RestaurantDetailPageComponent', () => {
  let fixture: ComponentFixture<RestaurantDetailPageComponent>;
  let component: RestaurantDetailPageComponent;
  let router: Router;
  let mockService: {
    getById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    deleteOrArchive: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
    listDishes: ReturnType<typeof vi.fn>;
    createDish: ReturnType<typeof vi.fn>;
    updateDish: ReturnType<typeof vi.fn>;
    deleteOrArchiveDish: ReturnType<typeof vi.fn>;
    listOrders: ReturnType<typeof vi.fn>;
  };
  let mockConfirm: { confirm: ReturnType<typeof vi.fn> };
  let mockToast: {
    showError: ReturnType<typeof vi.fn>;
    showSuccess: ReturnType<typeof vi.fn>;
  };

  const baseRestaurant: RestaurantDTO = {
    id: 'r1',
    name: 'Pai Northern Thai',
    archived: false,
    dishCount: 1,
    orderCount: 2,
    lastOrderedOn: '2026-12-12',
  };

  const baseDishes: RestaurantDishDTO[] = [
    {
      id: 'd1',
      restaurantId: 'r1',
      name: 'Khao soi',
      archived: false,
      prices: { restaurant: 1700, delivery: 1950 },
    },
  ];

  const baseOrders: RestaurantOrderSummaryDTO[] = [
    {
      id: 'o1',
      mealPlanId: 'mp-1',
      plannedDate: '2026-12-12',
      mealType: 'Dinner',
      restaurantId: 'r1',
      restaurantName: 'Pai Northern Thai',
      orderType: 'delivery',
      orderedOn: '2026-12-12',
      items: [],
      charges: [],
      subtotalCents: 4000,
      chargesCents: 720,
      totalCents: 4720,
      isTotalManual: false,
      currency: 'USD',
      receiptPhotoId: null,
      source: 'manual',
      notes: null,
    },
  ];

  beforeEach(() => {
    mockService = {
      getById: vi.fn().mockReturnValue(of(baseRestaurant)),
      update: vi.fn().mockReturnValue(of({ ...baseRestaurant, name: 'Pai Downtown' })),
      deleteOrArchive: vi.fn().mockReturnValue(of({ archived: true })),
      restore: vi.fn().mockReturnValue(of({ ...baseRestaurant, archived: false })),
      listDishes: vi.fn().mockReturnValue(of(baseDishes)),
      createDish: vi.fn().mockReturnValue(
        of({
          id: 'd2',
          restaurantId: 'r1',
          name: 'Pad thai',
          archived: false,
          prices: {},
        }),
      ),
      updateDish: vi.fn().mockReturnValue(
        of({
          ...baseDishes[0],
          prices: { ...baseDishes[0].prices, takeout: 1625 },
        }),
      ),
      deleteOrArchiveDish: vi.fn().mockReturnValue(of({ archived: true })),
      listOrders: vi.fn().mockReturnValue(of(baseOrders)),
    };
    mockConfirm = { confirm: vi.fn().mockResolvedValue(true) };
    mockToast = { showError: vi.fn(), showSuccess: vi.fn() };

    TestBed.configureTestingModule({
      imports: [
        RestaurantDetailPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(new Map([['id', 'r1']])) },
        },
        { provide: AuthService, useValue: { isEditorOrOwner: () => true } },
        { provide: RestaurantService, useValue: mockService },
        {
          provide: DeliveryProviderService,
          useValue: {
            list: vi.fn().mockReturnValue(of([])),
            upsertForRestaurant: vi.fn(),
            removeFromRestaurant: vi.fn(),
          },
        },
        { provide: ConfirmDialogService, useValue: mockConfirm },
        { provide: ToastService, useValue: mockToast },
      ],
    });

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(RestaurantDetailPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads restaurant, dishes, and recent 10 orders with links to edit meal', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(mockService.getById).toHaveBeenCalledWith('r1');
    expect(mockService.listDishes).toHaveBeenCalledWith('r1');
    expect(mockService.listOrders).toHaveBeenCalledWith('r1', 10);
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).toContain('Khao soi');
    expect(el.textContent).toContain('Delivery');
    expect(el.textContent).toContain('$47.20');
    const orderLink = el.querySelector('a[href="/meal-planner/plan?mealId=mp-1"]');
    expect(orderLink).not.toBeNull();
  });

  it('saves inline price edits via updateDish', () => {
    component.setDraftPrice('d1', 'takeout', 16.25);
    component.commitDishPrice(baseDishes[0], 'takeout');
    expect(mockService.updateDish).toHaveBeenCalledWith('r1', 'd1', {
      prices: { takeout: 1625 },
    });
  });

  it('links Edit restaurant icon button to /dining/:id/edit', () => {
    const el: HTMLElement = fixture.nativeElement;
    const editLink = el.querySelector('a[href="/dining/r1/edit"]') as HTMLAnchorElement | null;
    expect(editLink).not.toBeNull();
    expect(editLink?.classList.contains('btn-icon')).toBe(true);
    expect(editLink?.getAttribute('aria-label')).toBe('Edit restaurant');
  });

  it('archives after confirmation explaining past meals keep their name', async () => {
    await component.confirmArchive();
    expect(mockConfirm.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        destructive: true,
        message: expect.stringContaining('Past meals keep their name'),
      }),
    );
    expect(mockService.deleteOrArchive).toHaveBeenCalledWith('r1');
    expect(component.restaurant()?.archived).toBe(true);
  });

  it('navigates back to list when deleteOrArchive returns deleted: true', async () => {
    mockService.deleteOrArchive.mockReturnValue(of({ deleted: true }));
    await component.confirmArchive();
    expect(router.navigate).toHaveBeenCalledWith(['/dining']);
  });

  it('restores an archived restaurant', () => {
    component.restaurant.set({ ...baseRestaurant, archived: true });
    component.restoreRestaurant();
    expect(mockService.restore).toHaveBeenCalledWith('r1');
    expect(component.restaurant()?.archived).toBe(false);
  });

  it('links Add dish and Edit dish to the dedicated dish form routes, makes rows clickable, and removes the row menu button', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('a[href="/dining/r1/dishes/new"]')).not.toBeNull();
    expect(el.querySelector('a[href="/dining/r1/dishes/d1/edit"]')?.textContent).toContain(
      'Khao soi',
    );

    const dishesSection = el.querySelector('section[aria-labelledby="restaurant-dishes-heading"]');
    expect(dishesSection?.querySelector('pantry-menu-button')).toBeNull();

    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    // Clicking a price button edits inline without navigating
    const priceBtn = dishesSection?.querySelector(
      'button[aria-label="Dine-in price for Khao soi"]',
    ) as HTMLButtonElement | null;
    expect(priceBtn).not.toBeNull();
    priceBtn!.click();
    fixture.detectChanges();
    expect(component.isEditingCell('d1', 'restaurant')).toBe(true);
    expect(navSpy).not.toHaveBeenCalled();

    // Clicking the dish row outside interactive elements navigates to Edit dish
    const row = dishesSection?.querySelector('tbody tr') as HTMLTableRowElement | null;
    expect(row).not.toBeNull();
    row!.click();
    expect(navSpy).toHaveBeenCalledWith(['/dining', 'r1', 'dishes', 'd1', 'edit']);
  });

  it('displays summary metrics for Dishes, Orders, and Last ordered', () => {
    const el: HTMLElement = fixture.nativeElement;
    const dl = el.querySelector('dl');
    expect(dl).not.toBeNull();
    const terms = Array.from(dl!.querySelectorAll('dt')).map((dt) => dt.textContent?.trim());
    const values = Array.from(dl!.querySelectorAll('dd')).map((dd) => dd.textContent?.trim());
    expect(terms).toEqual(['Dishes', 'Orders', 'Last ordered']);
    expect(values).toEqual(['1', '2', 'Dec 12']);

    mockService.getById.mockReturnValue(of({ ...baseRestaurant, lastOrderedOn: null }));
    component.loadAll('r1');
    fixture.detectChanges();
    const updatedValues = Array.from(el.querySelectorAll('dl dd')).map((dd) =>
      dd.textContent?.trim(),
    );
    expect(updatedValues).toEqual(['1', '2', 'Never']);
  });

  it('renders icon-only Edit and Archive/Restore buttons in the header', () => {
    const el: HTMLElement = fixture.nativeElement;
    const editLink = el.querySelector(
      'a[aria-label="Edit restaurant"]',
    ) as HTMLAnchorElement | null;
    const archiveBtn = el.querySelector('button[aria-label="Archive"]') as HTMLButtonElement | null;
    expect(editLink).not.toBeNull();
    expect(editLink?.classList.contains('btn-icon')).toBe(true);
    expect(editLink?.textContent?.trim()).toBe('');
    expect(archiveBtn).not.toBeNull();
    expect(archiveBtn?.classList.contains('btn-icon')).toBe(true);
    expect(el.querySelector('button[aria-label="Restaurant actions"]')).toBeNull();

    component.restaurant.set({ ...baseRestaurant, archived: true });
    fixture.detectChanges();
    const restoreBtn = el.querySelector('button[aria-label="Restore"]') as HTMLButtonElement | null;
    expect(restoreBtn).not.toBeNull();
    expect(restoreBtn?.classList.contains('btn-icon')).toBe(true);
    expect(el.querySelector('button[aria-label="Archive"]')).toBeNull();
  });

  it('renders price cells as text buttons at rest and edits only the clicked cell', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('p-inputNumber, p-inputnumber').length).toBe(0);
    expect(el.textContent).toContain('$17.00');
    expect(el.textContent).toContain('—');
    expect(el.textContent).toContain('$19.50');

    component.startPriceEdit('d1', 'takeout');
    fixture.detectChanges();
    expect(component.isEditingCell('d1', 'takeout')).toBe(true);
    expect(component.isEditingCell('d1', 'restaurant')).toBe(false);
    expect(el.querySelector('#dish-d1-takeout')).not.toBeNull();

    component.setDraftPrice('d1', 'takeout', 16.25);
    component.commitDishPrice(baseDishes[0], 'takeout');
    fixture.detectChanges();
    expect(mockService.updateDish).toHaveBeenCalledWith('r1', 'd1', {
      prices: { takeout: 1625 },
    });
    expect(component.isEditingCell('d1', 'takeout')).toBe(false);
  });

  it('cancels inline price editing and restores the saved price', () => {
    component.startPriceEdit('d1', 'restaurant');
    component.setDraftPrice('d1', 'restaurant', 99.99);
    component.cancelPriceEdit(baseDishes[0], 'restaurant');
    fixture.detectChanges();
    expect(component.isEditingCell('d1', 'restaurant')).toBe(false);
    expect(component.draftPrice('d1', 'restaurant')).toBe(17);
    expect(mockService.updateDish).not.toHaveBeenCalled();
  });

  it('toggles fulfillment options and shows N/A for unavailable price columns', () => {
    const withUnavailable: RestaurantDTO = {
      ...baseRestaurant,
      fulfillment: {
        restaurant: { status: 'unavailable', inferred: false },
        takeout: { status: 'available', inferred: false },
        delivery: { status: 'available', inferred: true },
      },
    };
    mockService.getById.mockReturnValue(of(withUnavailable));
    mockService.update.mockReturnValue(
      of({
        ...withUnavailable,
        fulfillment: {
          ...withUnavailable.fulfillment!,
          restaurant: { status: 'available', inferred: false },
        },
      }),
    );
    component.loadAll('r1');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('N/A');
    expect(el.textContent).toContain('Inferred');

    component.toggleFulfillment('restaurant');
    expect(mockService.update).toHaveBeenCalledWith('r1', { offersDineIn: true });
  });

  it('renders Delivery card sorted by effective fee, highlights lowest, and switches provider dish prices', () => {
    const restWithDelivery: RestaurantDTO = {
      ...baseRestaurant,
      offersDirectDelivery: true,
      directDeliveryFeeCents: 299,
      deliveryProviders: [
        {
          id: 'link-1',
          restaurantId: 'r1',
          providerId: 'p1',
          providerName: 'Uber Eats',
          subscriptionName: 'Uber One',
          subscriptionActive: true,
          subscriptionStatus: 'active',
          deliveryFeeCents: 499,
          effectiveDeliveryFeeCents: 0,
          waivedBySubscription: true,
          waiverMinSubtotalCents: 1500,
          menuUrl: 'https://www.ubereats.com/store/pai',
        },
      ],
    };
    const dishWithProviderPrices: RestaurantDishDTO[] = [
      {
        ...baseDishes[0],
        providerPrices: { p1: 2100 },
      },
    ];
    mockService.getById.mockReturnValue(of(restWithDelivery));
    mockService.listDishes.mockReturnValue(of(dishWithProviderPrices));
    mockService.updateDish.mockReturnValue(
      of({ ...dishWithProviderPrices[0], providerPrices: { p1: 2250 } }),
    );
    component.loadAll('r1');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Uber Eats');
    expect(el.textContent).toContain('Waived · Uber One');
    expect(el.textContent).toContain('Lowest');
    expect(el.textContent).toContain('Pai Northern Thai Delivery');
    expect(el.textContent).toContain('$21.00');

    // Lowest fee provider (Uber Eats, p1) is auto-selected in Option A switcher
    component.startPriceEdit('d1', 'delivery');
    component.setDraftPrice('d1', 'delivery', 22.5);
    component.commitDishPrice(dishWithProviderPrices[0], 'delivery');
    expect(mockService.updateDish).toHaveBeenCalledWith('r1', 'd1', {
      providerPrices: { p1: 2250 },
    });
  });

  it('does not clip delivery menu-link tooltips inside the delivery card', () => {
    const mockRestaurantWithMenuUrl: RestaurantDTO = {
      ...baseRestaurant,
      fulfillment: {
        restaurant: { status: 'available' as const, inferred: false },
        takeout: { status: 'available' as const, inferred: false },
        delivery: { status: 'available' as const, inferred: false },
      },
      offersDirectDelivery: true,
      directDeliveryFeeCents: 200,
      directDeliveryUrl: 'https://example.com/menu',
      deliveryProviders: [],
    };
    mockService.getById.mockReturnValue(of(mockRestaurantWithMenuUrl));
    component.loadAll('r1');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const deliverySection = el.querySelector(
      'section[aria-labelledby="restaurant-delivery-heading"]',
    );
    const deliveryCard = deliverySection?.querySelector('.glass-card');
    expect(deliveryCard).not.toBeNull();
    expect(deliveryCard?.classList.contains('overflow-hidden')).toBe(false);

    const tooltip = deliveryCard?.querySelector('pantry-tooltip');
    expect(tooltip).not.toBeNull();
    const tooltipHost = tooltip as HTMLElement;
    tooltipHost.dispatchEvent(new Event('mouseenter'));
    fixture.detectChanges();
    const panel = tooltipHost.querySelector('[role="tooltip"]');
    expect(panel).not.toBeNull();
    expect(panel?.className).toContain('right-full');
  });

  it('memoizes delivery menu item arrays so p-menu does not reset on change detection', () => {
    const mockRestaurantWithDelivery: RestaurantDTO = {
      ...baseRestaurant,
      offersDirectDelivery: true,
      directDeliveryFeeCents: 200,
      deliveryProviders: [],
    };
    mockService.getById.mockReturnValue(of(mockRestaurantWithDelivery));
    component.loadAll('r1');
    fixture.detectChanges();

    const deliveryOpt = component.deliveryOptions()[0];
    expect(component.deliveryOptionMenuItems(deliveryOpt)).toBe(
      component.deliveryOptionMenuItems(deliveryOpt),
    );
  });

  it('hides the delivery price switcher when there is only one delivery option', () => {
    const singleOptionRestaurant: RestaurantDTO = {
      ...baseRestaurant,
      offersDirectDelivery: true,
      directDeliveryFeeCents: 200,
      deliveryProviders: [],
    };
    mockService.getById.mockReturnValue(of(singleOptionRestaurant));
    component.loadAll('r1');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).not.toContain('Delivery prices for');
    expect(el.querySelector('pantry-segmented-control')).toBeNull();
  });

  it('shows the Delivery section only when Delivery is enabled or already has configured options', () => {
    const el: HTMLElement = fixture.nativeElement;
    const deliveryHeading = () =>
      el.querySelector('section[aria-labelledby="restaurant-delivery-heading"]');

    // Unspecified with no delivery options -> hidden
    mockService.getById.mockReturnValue(
      of({
        ...baseRestaurant,
        offersDirectDelivery: false,
        deliveryProviders: [],
        fulfillment: {
          restaurant: { status: 'unspecified', inferred: false },
          takeout: { status: 'unspecified', inferred: false },
          delivery: { status: 'unspecified', inferred: false },
        },
      }),
    );
    component.loadAll('r1');
    fixture.detectChanges();
    expect(deliveryHeading()).toBeNull();

    // Unavailable -> hidden
    mockService.getById.mockReturnValue(
      of({
        ...baseRestaurant,
        offersDirectDelivery: true,
        fulfillment: {
          restaurant: { status: 'available', inferred: false },
          takeout: { status: 'available', inferred: false },
          delivery: { status: 'unavailable', inferred: false },
        },
      }),
    );
    component.loadAll('r1');
    fixture.detectChanges();
    expect(deliveryHeading()).toBeNull();

    // Available -> shown
    mockService.getById.mockReturnValue(
      of({
        ...baseRestaurant,
        offersDirectDelivery: false,
        deliveryProviders: [],
        fulfillment: {
          restaurant: { status: 'available', inferred: false },
          takeout: { status: 'available', inferred: false },
          delivery: { status: 'available', inferred: false },
        },
      }),
    );
    component.loadAll('r1');
    fixture.detectChanges();
    expect(deliveryHeading()).not.toBeNull();
  });
});
