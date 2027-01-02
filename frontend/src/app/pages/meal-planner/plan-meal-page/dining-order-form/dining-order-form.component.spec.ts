import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DiningReceiptSuggestionDTO } from '@models/dining.model';
import { RestaurantDishDTO, RestaurantDTO } from '@models/restaurant.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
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

    const deleteOrArchive = vi.fn().mockReturnValue(of({ deleted: true }));

    TestBed.configureTestingModule({
      imports: [
        DiningOrderFormComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              dining: {
                scan: {
                  undo: 'Undo',
                },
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
                  dishNameLabel: 'Dish',
                  dishQtyLabel: 'Qty',
                  dishPriceLabel: 'Price',
                  addFee: 'Add fee',
                  feesEmptyHint: 'No fees or tax added.',
                  editTaxLabelAria: 'Edit tax label',
                  taxPlaceholder: 'Tax (e.g. GST, PST)',
                  feeTypeAria: 'Fee type',
                  customFeeOption: 'Custom',
                  feeLabelPlaceholder: 'Custom fee name',
                  feeUnitAria: 'Fee unit',
                  feePercentAria: 'Percentage for {{label}}',
                  feePercentPlaceholder: '0%',
                  customTipDollar: '$',
                  customTipPercent: '%',
                  minOneDishTooltip: 'At least one dish is required',
                  noTip: 'No tip',
                  customTip: 'Custom',
                  tipBasis: 'Based on {{amount}} before tax',
                  addDish: 'Add dish',
                  dishesEmptyHint:
                    'Optional — itemize dishes to track prices, or just enter the total below.',
                  enterToAddDishHint: 'Press Enter in price to add next',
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
        { provide: RestaurantService, useValue: { list, listDishes, create, deleteOrArchive } },
        {
          provide: DeliveryProviderService,
          useValue: { list: vi.fn().mockReturnValue(of([])) },
        },
      ],
    });

    const fixture = TestBed.createComponent(DiningOrderFormComponent);
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    fixture.detectChanges();
    return {
      fixture,
      component: fixture.componentInstance,
      listDishes,
      list,
      create,
      deleteOrArchive,
    };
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

    const key = component.state().items[0].key;
    component.updateDishName(key, 'Burger');
    component.updateDishPrice(key, 12.5);
    fixture.detectChanges();

    expect(component.isTotalOnlyMode()).toBe(false);
    expect(component.totals().totalCents).toBe(1250);
  });

  it('supports Enter on last dish price to add a new row and prevents removing the last remaining dish', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    expect(component.state().items).toHaveLength(1);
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

    // Cannot remove the final dish row
    component.removeDishRow(row1.key, 0);
    expect(component.state().items).toHaveLength(1);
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
    expect(component.state().items).toHaveLength(1);
    expect(component.state().items[0].name).toBe('');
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

  it('creates a new restaurant immediately when selecting the Add option and supports Undo', () => {
    const { component, fixture, create, deleteOrArchive } = setup({
      restaurants: mockRestaurants,
    });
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
    expect(component.showRestaurantAddedHint()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('[data-testid="dining-restaurant-added-msg"]')
        ?.textContent,
    ).toContain('Added to your restaurants.');

    const undoBtn = fixture.nativeElement.querySelector(
      '[data-testid="dining-restaurant-undo-btn"]',
    ) as HTMLButtonElement | null;
    expect(undoBtn).not.toBeNull();
    undoBtn?.click();
    fixture.detectChanges();

    expect(deleteOrArchive).toHaveBeenCalledWith('r-new');
    expect(component.restaurantQuery()).toBe('');
    expect(component.state().restaurantId).toBeNull();
    expect(component.state().restaurantName).toBe('');
    expect(component.showRestaurantAddedHint()).toBe(false);
  });

  it('auto-adds restaurant on Enter when there are no matching results', () => {
    const { component, fixture, create } = setup({ restaurants: mockRestaurants });

    // Existing match -> Enter should NOT auto-create
    component.onRestaurantModelChange('Pai');
    component.onRestaurantEnter(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(create).not.toHaveBeenCalled();

    // No match -> Enter auto-selects Add option and creates restaurant
    component.onRestaurantModelChange('McDonalds');
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter' });
    component.onRestaurantEnter(enterEvent);
    fixture.detectChanges();

    expect(create).toHaveBeenCalledWith({ name: 'McDonalds' });
    expect(component.state().restaurantName).toBe('McDonalds');
    expect(component.state().restaurantId).toBe('r-new');
    expect(component.showRestaurantAddedHint()).toBe(true);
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

  it('adds a fee row directly when clicking Add fee (no popup menu)', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    const initialCount = component.state().charges.length;
    const btn = fixture.nativeElement.querySelector(
      '[data-testid="dining-add-fee-btn"]',
    ) as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('aria-haspopup')).toBeNull();

    btn?.click();
    fixture.detectChanges();
    expect(component.state().charges).toHaveLength(initialCount + 1);
    const added = component.state().charges[component.state().charges.length - 1];
    expect(added.kind).toBe('other');
  });

  it('renders the step badge when stepNumber is provided and omits it when null', () => {
    const { fixture } = setup({ restaurants: mockRestaurants });
    expect(fixture.nativeElement.querySelector('[data-testid="dining-step-badge"]')).toBeNull();

    fixture.componentRef.setInput('stepNumber', 2);
    fixture.detectChanges();
    const badge = fixture.nativeElement.querySelector(
      '[data-testid="dining-step-badge"]',
    ) as HTMLElement | null;
    expect(badge?.textContent?.trim()).toBe('2');
  });

  it('starts with 1 dish row, disables remove with tooltip when only 1 row exists, and omits column headers', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    const el = fixture.nativeElement as HTMLElement;

    expect(component.state().items).toHaveLength(1);
    expect(el.querySelectorAll('[data-testid="dining-add-dish-btn"]')).toHaveLength(1);
    const initialRemoveBtns = el.querySelectorAll<HTMLButtonElement>(
      '[data-testid="dining-remove-dish-btn"]',
    );
    expect(initialRemoveBtns).toHaveLength(1);
    expect(initialRemoveBtns[0].disabled).toBe(true);
    expect(el.querySelector('[data-testid="dining-dish-column-header"]')).toBeNull();

    component.addDishRow();
    fixture.detectChanges();

    expect(el.querySelectorAll('[data-testid="dining-dish-row"]')).toHaveLength(2);
    const multiRemoveBtns = el.querySelectorAll<HTMLButtonElement>(
      '[data-testid="dining-remove-dish-btn"]',
    );
    expect(multiRemoveBtns).toHaveLength(2);
    expect(multiRemoveBtns[0].disabled).toBe(false);
  });

  it('renders a fee type dropdown per row and shows custom label input only when Custom (other) is selected', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    // Default restaurant state already includes one suggested 'tax' row
    component.addChargeRow('other');
    fixture.detectChanges();

    const rows = fixture.nativeElement.querySelectorAll(
      '[data-testid="dining-fee-row"]',
    ) as NodeListOf<HTMLElement>;
    expect(rows).toHaveLength(2);

    // Both rows have p-select dropdown
    expect(rows[0].querySelector('[data-testid="dining-fee-kind-select"]')).not.toBeNull();
    expect(rows[1].querySelector('[data-testid="dining-fee-kind-select"]')).not.toBeNull();

    // Tax row hides custom name input; Custom ('other') row shows it
    expect(rows[0].querySelector('[data-testid="dining-fee-label-input"]')).toBeNull();
    expect(rows[1].querySelector('[data-testid="dining-fee-label-input"]')).not.toBeNull();

    // Switching row 0 to 'other' reveals its custom name input
    component.updateChargeKind(component.state().charges[0].key, 'other');
    fixture.detectChanges();
    expect(rows[0].querySelector('[data-testid="dining-fee-label-input"]')).not.toBeNull();

    // Switching row 1 to 'delivery_fee' hides its custom name input and clears custom label
    component.updateChargeLabel(component.state().charges[1].key, 'Rush fee');
    component.updateChargeKind(component.state().charges[1].key, 'delivery_fee');
    fixture.detectChanges();
    expect(rows[1].querySelector('[data-testid="dining-fee-label-input"]')).toBeNull();
    expect(component.state().charges[1].label).toBe('');
  });

  it('omits $0.00 previews from tip presets when subtotal is 0 and shows previews when subtotal > 0', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    component.onOrderTypeChange('restaurant');
    fixture.detectChanges();

    const zeroLabels = component.tipOptions().map((o) => o.label);
    expect(zeroLabels.some((l) => l.includes('$0.00'))).toBe(false);
    expect(zeroLabels).toContain('15%');
    expect(zeroLabels).toContain('18%');
    expect(zeroLabels).toContain('20%');
    expect(fixture.nativeElement.textContent).not.toContain('Based on $0.00 before tax');

    component.addDishRow();
    const key = component.state().items[0].key;
    component.updateDishName(key, 'Pasta');
    component.updateDishPrice(key, 40);
    fixture.detectChanges();

    const populatedLabels = component.tipOptions().map((o) => o.label);
    expect(populatedLabels).toContain('15% · $6.00');
    expect(fixture.nativeElement.textContent).toContain('Based on $40.00 before tax');
  });

  it('supports % mode for fees, live-calculates the $ amount, and preserves value when switching back to $', () => {
    const { component, fixture } = setup({ restaurants: mockRestaurants });
    const dishKey = component.state().items[0].key;
    component.updateDishName(dishKey, 'Ramen');
    component.updateDishPrice(dishKey, 40);

    const taxCharge = component.state().charges[0];
    component.setChargeAmountMode(taxCharge.key, 'percent');
    component.updateChargePercent(taxCharge.key, 5);
    fixture.detectChanges();

    expect(component.totals().taxCents).toBe(200);
    expect(component.totals().totalCents).toBe(4200);
    expect(
      fixture.nativeElement.querySelector('[data-testid="dining-fee-calculated-amount"]')
        ?.textContent,
    ).toContain('$2.00');

    // Saved payload carries both calculated amountCents and ratePercent
    const payload = component.getOrderInput();
    expect(payload.charges[0]).toEqual(
      expect.objectContaining({ kind: 'tax', amountCents: 200, ratePercent: 5 }),
    );

    // Increasing dish price dynamically recalculates % fee
    component.updateDishPrice(dishKey, 60);
    expect(component.totals().taxCents).toBe(300);
    expect(component.totals().totalCents).toBe(6300);

    // Switching back to $ keeps the calculated $3.00 and clears ratePercent
    component.setChargeAmountMode(taxCharge.key, 'amount');
    expect(component.state().charges[0].amountDollars).toBe(3);
    expect(component.state().charges[0].ratePercent).toBeNull();
  });
});
