import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { RestaurantDishDTO, RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { BehaviorSubject, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { RestaurantDishFormPageComponent } from './restaurant-dish-form-page.component';

describe('RestaurantDishFormPageComponent', () => {
  let fixture: ComponentFixture<RestaurantDishFormPageComponent>;
  let component: RestaurantDishFormPageComponent;
  let router: Router;
  let paramMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let mockService: {
    getById: ReturnType<typeof vi.fn>;
    listDishes: ReturnType<typeof vi.fn>;
    createDish: ReturnType<typeof vi.fn>;
    updateDish: ReturnType<typeof vi.fn>;
    deleteOrArchiveDish: ReturnType<typeof vi.fn>;
  };
  let mockConfirm: { confirm: ReturnType<typeof vi.fn> };
  let mockToast: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  const baseRestaurant: RestaurantDTO = {
    id: 'r1',
    name: 'Corner Cafe',
    archived: false,
    dishCount: 1,
    orderCount: 2,
    lastOrderedOn: '2027-01-01',
    fulfillment: {
      restaurant: { status: 'unavailable', inferred: false },
      takeout: { status: 'available', inferred: false },
      delivery: { status: 'available', inferred: false },
    },
    deliveryProviders: [
      {
        id: 'link-1',
        restaurantId: 'r1',
        providerId: 'p-uber',
        providerName: 'Uber Eats',
        subscriptionName: 'Uber One',
        subscriptionActive: true,
        subscriptionStatus: 'active',
        deliveryFeeCents: 299,
        effectiveDeliveryFeeCents: 0,
        waivedBySubscription: true,
        waiverMinSubtotalCents: null,
        menuUrl: null,
      },
    ],
  };

  const baseDish: RestaurantDishDTO = {
    id: 'd1',
    restaurantId: 'r1',
    name: 'Smash burger',
    archived: false,
    prices: { takeout: 1250, delivery: 1450 },
    providerPrices: { 'p-uber': 1599 },
  };

  beforeEach(async () => {
    paramMap$ = new BehaviorSubject(convertToParamMap({ id: 'r1' }));
    mockService = {
      getById: vi.fn().mockReturnValue(of(baseRestaurant)),
      listDishes: vi.fn().mockReturnValue(of([baseDish])),
      createDish: vi.fn().mockImplementation((_restId, dto) =>
        of({
          id: 'd-new',
          restaurantId: 'r1',
          name: dto.name,
          archived: false,
          prices: dto.prices ?? {},
          providerPrices: dto.providerPrices ?? {},
        }),
      ),
      updateDish: vi.fn().mockImplementation((_restId, dishId, dto) =>
        of({
          ...baseDish,
          id: dishId,
          name: dto.name ?? baseDish.name,
        }),
      ),
      deleteOrArchiveDish: vi.fn().mockReturnValue(of({ archived: true })),
    };
    mockConfirm = { confirm: vi.fn().mockResolvedValue(true) };
    mockToast = { showSuccess: vi.fn(), showError: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [
        RestaurantDishFormPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: RestaurantService, useValue: mockService },
        { provide: ConfirmDialogService, useValue: mockConfirm },
        { provide: ToastService, useValue: mockToast },
        { provide: ActivatedRoute, useValue: { paramMap: paramMap$.asObservable() } },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(RestaurantDishFormPageComponent);
    component = fixture.componentInstance;
  });

  it('follows the canonical add/edit page template in create mode and hides unavailable order types', () => {
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const root = el.firstElementChild as HTMLElement;
    expect(root.classList.contains('page-layout')).toBe(true);
    expect(root.className).not.toContain('max-w-');
    expect(root.className).not.toContain('mx-auto');

    const header = el.querySelector('pantry-page-header');
    expect(header?.textContent).toContain('Add dish');
    expect(header?.textContent).toContain('Corner Cafe');
    expect(header?.querySelector('button[type="submit"]')).toBeNull();
    expect(header?.textContent).not.toContain('Cancel');

    // Dine-in is explicitly unavailable so its price input is omitted
    expect(el.querySelector('#dish-price-restaurant')).toBeNull();
    expect(el.querySelector('#dish-price-takeout')).not.toBeNull();
    expect(el.querySelector('#dish-price-delivery')).not.toBeNull();
    expect(el.querySelector('#dish-provider-price-p-uber')).not.toBeNull();

    // Footer has Cancel + Add dish
    const footer = el.querySelector('form > div.border-t');
    expect(footer?.textContent).toContain('Cancel');
    expect(footer?.textContent).toContain('Add dish');

    component.name.set('Fries');
    component.setOrderTypePrice('takeout', 5.5);
    component.setOrderTypePrice('delivery', 6.5);
    component.setProviderPrice('p-uber', 7.25);
    component.save();

    expect(mockService.createDish).toHaveBeenCalledWith('r1', {
      name: 'Fries',
      prices: { takeout: 550, delivery: 650 },
      providerPrices: { 'p-uber': 725 },
    });
    expect(mockToast.showSuccess).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/dining', 'r1']);
  });

  it('pre-fills existing dish values in edit mode and sends null for cleared saved prices', () => {
    paramMap$.next(convertToParamMap({ id: 'r1', dishId: 'd1' }));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('pantry-page-header')?.textContent).toContain('Edit dish');
    expect(component.name()).toBe('Smash burger');
    expect(component.orderTypePrice('takeout')).toBe(12.5);
    expect(component.orderTypePrice('delivery')).toBe(14.5);
    expect(component.providerPrice('p-uber')).toBe(15.99);

    // Clear takeout & provider price, update delivery price and name
    component.name.set('Double smash burger');
    component.setOrderTypePrice('takeout', null);
    component.setOrderTypePrice('delivery', 15.0);
    component.setProviderPrice('p-uber', null);
    component.save();

    expect(mockService.updateDish).toHaveBeenCalledWith('r1', 'd1', {
      name: 'Double smash burger',
      prices: { takeout: null, delivery: 1500 },
      providerPrices: { 'p-uber': null },
    });
    expect(mockToast.showSuccess).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/dining', 'r1']);
  });

  it('archives dish from the minimalist edit-mode header icon button after confirmation', async () => {
    paramMap$.next(convertToParamMap({ id: 'r1', dishId: 'd1' }));
    fixture.detectChanges();

    const archiveBtn = (fixture.nativeElement as HTMLElement).querySelector(
      'pantry-page-header button[aria-label="Archive"]',
    ) as HTMLButtonElement | null;
    expect(archiveBtn).not.toBeNull();
    expect(archiveBtn?.classList.contains('btn-icon')).toBe(true);

    await component.confirmArchive();
    expect(mockConfirm.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destructive: true }),
    );
    expect(mockService.deleteOrArchiveDish).toHaveBeenCalledWith('r1', 'd1');
    expect(router.navigate).toHaveBeenCalledWith(['/dining', 'r1']);
  });
});
