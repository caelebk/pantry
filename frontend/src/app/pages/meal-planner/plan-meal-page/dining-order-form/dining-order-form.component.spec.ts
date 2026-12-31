import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DiningReceiptSuggestionDTO } from '@models/dining.model';
import { RestaurantDishDTO, RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DiningOrderFormComponent } from './dining-order-form.component';

const mockRestaurants: RestaurantDTO[] = [
  {
    id: 'r1',
    name: 'Pai Northern Thai',
    archived: false,
    dishCount: 2,
    orderCount: 4,
    lastOrderedOn: '2026-12-01',
  },
  {
    id: 'r2',
    name: 'Alpha Tacos',
    archived: false,
    dishCount: 1,
    orderCount: 1,
    lastOrderedOn: '2026-11-10',
  },
];

const mockDishes: RestaurantDishDTO[] = [
  {
    id: 'd1',
    restaurantId: 'r1',
    name: 'Khao soi',
    archived: false,
    prices: { delivery: 1800, restaurant: 1500 },
  },
  {
    id: 'd2',
    restaurantId: 'r1',
    name: 'Spring rolls',
    archived: false,
    prices: { delivery: 900 },
  },
];

describe('DiningOrderFormComponent', () => {
  function setup(inputs: Record<string, unknown> = {}) {
    const listDishes = vi.fn().mockReturnValue(of(mockDishes));
    const list = vi.fn().mockReturnValue(of(mockRestaurants));
    const create = vi.fn().mockImplementation((dto: { name: string }) =>
      of({
        id: 'r-new',
        name: dto.name,
        archived: false,
        dishCount: 0,
        orderCount: 0,
        lastOrderedOn: null,
      }),
    );

    TestBed.configureTestingModule({
      imports: [
        DiningOrderFormComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              dining: {
                common: {
                  orderTypes: {
                    restaurant: 'Restaurant',
                    takeout: 'Takeout',
                    delivery: 'Delivery',
                  },
                  chargeKinds: {
                    tax: 'Tax',
                    tip: 'Tip',
                    delivery_fee: 'Delivery fee',
                    service_fee: 'Service fee',
                    small_order_fee: 'Small order fee',
                    bag_fee: 'Bag fee',
                    utensil_fee: 'Utensil fee',
                    discount: 'Discount',
                    adjustment: 'Adjustment',
                    other: 'Other',
                  },
                },
                form: {
                  lastPaidSame: 'Last paid {{amount}} ({{orderType}})',
                  lastPaidOther: 'Last paid {{amount}} for {{orderType}}',
                  restaurantAddedHint: 'Added to your restaurants.',
                  restaurantCreateError:
                    "Couldn't save restaurant right now. It will be saved when you save this meal.",
                  dishQtyLabel: 'Qty',
                  dishPriceLabel: 'Price',
                  addFee: 'Add fee',
                  taxPlaceholder: 'Tax (e.g. GST, PST)',
                  noTip: 'No tip',
                  customTip: 'Custom',
                  addDish: 'Add dish',
                  totalOnlyHint: 'Add dishes to itemize, or just enter what you paid.',
                  lowConfidenceHint: 'Check this — read from receipt',
                },
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: RestaurantService, useValue: { list, listDishes, create } },
      ],
    });

    const fixture = TestBed.createComponent(DiningOrderFormComponent);
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, listDishes, list, create };
  }

  it('sorts restaurant suggestions recent-first and includes an Add option for unmatched queries', () => {
    const { component } = setup({ restaurants: mockRestaurants });
    component.filterRestaurants({ query: '' });
    expect(component.restaurantSuggestions().map((o) => o.label)).toEqual([
      'Pai Northern Thai',
      'Alpha Tacos',
    ]);

    component.filterRestaurants({ query: 'Sushi Den' });
    const suggestions = component.restaurantSuggestions();
    expect(suggestions.some((o) => o.isNew && o.name === 'Sushi Den')).toBe(true);
  });

  it('swaps blank suggested fee rows on order-type switch and keeps filled fee rows', () => {
    const { component } = setup({ restaurants: mockRestaurants });
    component.onOrderTypeChange('delivery');
    expect(component.state().charges.map((c) => c.kind)).toEqual([
      'delivery_fee',
      'service_fee',
      'tax',
    ]);

    const deliveryFeeRow = component.state().charges.find((c) => c.kind === 'delivery_fee')!;
    component.updateChargeAmount(deliveryFeeRow.key, 4.99);

    component.onOrderTypeChange('restaurant');
    const kinds = component.state().charges.map((c) => c.kind);
    expect(kinds).toContain('delivery_fee');
    expect(kinds).not.toContain('service_fee');
    expect(kinds).toContain('tax');
    expect(component.state().charges.find((c) => c.kind === 'delivery_fee')?.amountDollars).toBe(
      4.99,
    );
  });

  it('fills remembered price on dish pick for current order type and shows cross-type hint when missing', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    component.onOrderTypeChange('delivery');
    component.selectRestaurant({
      kind: 'existing',
      restaurant: mockRestaurants[0],
      label: mockRestaurants[0].name,
      name: mockRestaurants[0].name,
      isNew: false,
    });
    fixture.detectChanges();

    component.addDishRow();
    const row1 = component.state().items[0];
    component.selectDish(row1.key, {
      dish: mockDishes[0],
      label: mockDishes[0].name,
      name: mockDishes[0].name,
      isNew: false,
    });
    expect(component.state().items[0].unitPriceDollars).toBe(18);
    expect(component.dishHint(component.state().items[0])).toContain('$18.00');

    component.addDishRow();
    const row2 = component.state().items[1];
    component.selectDish(row2.key, {
      dish: mockDishes[1],
      label: mockDishes[1].name,
      name: mockDishes[1].name,
      isNew: false,
    });
    expect(component.state().items[1].unitPriceDollars).toBe(9);

    // Switch to restaurant: Khao soi switches to $15, Spring rolls clears with cross-type hint
    component.onOrderTypeChange('restaurant');
    expect(component.state().items[0].unitPriceDollars).toBe(15);
    expect(component.state().items[1].unitPriceDollars).toBeNull();
    expect(component.dishHint(component.state().items[1])).toContain('$9.00');
    expect(component.dishHint(component.state().items[1])).toContain('Delivery');
  });

  it('recalculates tip preset when subtotal changes but keeps custom $ fixed', () => {
    const { component } = setup({ restaurants: mockRestaurants });
    component.onOrderTypeChange('restaurant');
    component.addDishRow();
    const key = component.state().items[0].key;
    component.updateDishName(key, 'Steak');
    component.updateDishPrice(key, 40);

    component.selectTipPreset(15);
    expect(component.totals().tipCents).toBe(600);

    // Update dish price -> preset tip recalculates
    component.updateDishPrice(key, 50);
    expect(component.totals().tipCents).toBe(750);

    // Switch to custom $ -> fixed when dish price changes
    component.selectCustomTip();
    component.setCustomTipUnit('amount');
    component.setCustomTipAmount(8);
    expect(component.totals().tipCents).toBe(800);

    component.updateDishPrice(key, 80);
    expect(component.totals().tipCents).toBe(800);
  });

  it('toggles total-only mode when 0 items and 0 charges vs when items/charges are entered', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    expect(component.isTotalOnlyMode()).toBe(true);
    component.onManualTotalChange(23.4);
    expect(component.totals().totalCents).toBe(2340);
    expect(component.getOrderInput().totalCents).toBe(2340);

    component.addDishRow();
    const key = component.state().items[0].key;
    component.updateDishName(key, 'Burger');
    component.updateDishPrice(key, 12.5);
    fixture.detectChanges();

    expect(component.isTotalOnlyMode()).toBe(false);
    expect(component.totals().totalCents).toBe(1250);
  });

  it('supports Enter on last dish price to add a new row and remove moving focus cleanly', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    component.addDishRow();
    fixture.detectChanges();
    const row1 = component.state().items[0];
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter' });
    component.onDishPriceKeydown(enterEvent, 0);
    fixture.detectChanges();
    expect(component.state().items).toHaveLength(2);

    const focusSpy = vi.spyOn(
      component as unknown as { focusDishName: (i: number) => void },
      'focusDishName',
    );
    component.removeDishRow(component.state().items[1].key, 1);
    expect(component.state().items).toHaveLength(1);
    expect(focusSpy).toHaveBeenCalledWith(0);

    const focusAddSpy = vi.spyOn(
      component as unknown as { focusAddDishButton: () => void },
      'focusAddDishButton',
    );
    component.removeDishRow(row1.key, 0);
    expect(component.state().items).toHaveLength(0);
    expect(focusAddSpy).toHaveBeenCalled();
  });

  it('exposes applySuggestion, getSnapshot, and restore for WP7 Undo', () => {
    const { component } = setup({ restaurants: mockRestaurants });
    const suggestion: DiningReceiptSuggestionDTO = {
      restaurant: {
        rawName: 'Pai Northern Thai',
        matchedRestaurantId: 'r1',
        matchedName: 'Pai Northern Thai',
        confidence: 0.9,
      },
      orderType: { value: 'delivery', confidence: 0.9 },
      orderedOn: { value: '2026-12-06', confidence: 0.9 },
      items: [
        {
          rawName: 'Khao soi',
          matchedDishId: 'd1',
          name: 'Khao soi',
          quantity: 2,
          unitPriceCents: 1800,
          confidence: 0.9,
        },
      ],
      charges: [{ kind: 'tax', label: 'GST', amountCents: 180, ratePercent: 5, confidence: 0.65 }],
      printed: { subtotalCents: 3600, totalCents: 3780, currency: 'USD' },
      reconciliation: { computedTotalCents: 3780, differenceCents: 0 },
      warnings: [],
      providerId: 'local',
      providerName: 'Ollama',
      modelId: 'llava',
    };

    const result = component.applySuggestion(suggestion, 'fillEmpty');
    expect(result.filled).toBeGreaterThan(0);
    expect(component.state().restaurantName).toBe('Pai Northern Thai');
    expect(component.state().source).toBe('receipt_scan');
    expect(component.totals().totalCents).toBe(3780);

    component.restore(result.snapshot);
    expect(component.state().restaurantName).toBe('');
    expect(component.state().items).toHaveLength(0);
    expect(component.state().source).toBe('manual');
  });

  it('renders fields read-only when readonly input is true', () => {
    const { fixture, component } = setup({ restaurants: mockRestaurants, readonly: true });
    component.addDishRow();
    fixture.detectChanges();
    expect(component.readonly()).toBe(true);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="dining-add-dish-btn"]')).toBeNull();
  });

  it('creates a new restaurant immediately when selecting the Add option', () => {
    const { component, fixture, create } = setup({ restaurants: mockRestaurants });
    component.selectRestaurant({
      kind: 'new',
      restaurant: null,
      label: 'Add "Sushi Den"',
      name: 'Sushi Den',
      isNew: true,
    });
    fixture.detectChanges();

    expect(create).toHaveBeenCalledWith({ name: 'Sushi Den' });
    expect(component.restaurantQuery()).toBe('Sushi Den');
    expect(component.state().restaurantName).toBe('Sushi Den');
    expect(component.state().restaurantId).toBe('r-new');
    expect(component.availableRestaurants().some((r) => r.id === 'r-new')).toBe(true);
    expect(component.restaurantHint()).toBe('Added to your restaurants.');
  });

  it('keeps restaurantName and shows error when restaurant creation fails', () => {
    const { component, fixture, create } = setup({ restaurants: mockRestaurants });
    create.mockReturnValueOnce(throwError(() => new Error('network')));

    component.selectRestaurant({
      kind: 'new',
      restaurant: null,
      label: 'Add "New Bistro"',
      name: 'New Bistro',
      isNew: true,
    });
    fixture.detectChanges();

    expect(create).toHaveBeenCalledWith({ name: 'New Bistro' });
    expect(component.state().restaurantName).toBe('New Bistro');
    expect(component.state().restaurantId).toBeNull();
    expect(component.restaurantError()).toContain("Couldn't save restaurant");
  });

  it('renders Qty/Price labels and line total when quantity > 1', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    component.addDishRow();
    const row = component.state().items[0];
    component.updateDishName(row.key, 'Dumplings');
    component.updateDishQuantity(row.key, 3);
    component.updateDishPrice(row.key, 10);
    fixture.detectChanges();

    const dishRowEl = fixture.nativeElement.querySelector('[data-testid="dining-dish-row"]');
    expect(dishRowEl.textContent).toContain('Qty');
    expect(dishRowEl.textContent).toContain('Price');
    expect(
      fixture.nativeElement.querySelector('[data-testid="dining-dish-line-total"]')?.textContent,
    ).toContain('$30.00');
  });

  it('renders a single clickable Add fee button', () => {
    const { fixture } = setup({ restaurants: mockRestaurants });
    const btn = fixture.nativeElement.querySelector(
      '[data-testid="dining-add-fee-btn"]',
    ) as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('aria-haspopup')).toBe('menu');
  });
});
