import { DiningOrderDTO, DiningReceiptSuggestionDTO } from '@models/dining.model';
import { RestaurantDishDTO } from '@models/restaurant.model';
import { describe, expect, it } from 'vitest';
import {
  applyDiningSuggestion,
  computeDiningFormTotals,
  createEmptyDiningFormState,
  findDishPriceHint,
  fromDiningOrder,
  hasDiningUserEntries,
  restoreDiningForm,
  snapshotDiningForm,
  switchFormOrderType,
  toDiningOrderInput,
} from './dining-form-state';

describe('dining-form-state', () => {
  it('creates an empty state with suggested non-tip charge rows per order type', () => {
    const rest = createEmptyDiningFormState('restaurant');
    expect(rest.orderType).toBe('restaurant');
    expect(rest.charges.map((c) => c.kind)).toEqual(['tax']);
    expect(rest.tipMode).toBe('none');
    expect(rest.items).toEqual([]);

    const takeout = createEmptyDiningFormState('takeout');
    expect(takeout.charges.map((c) => c.kind)).toEqual(['tax', 'bag_fee']);

    const delivery = createEmptyDiningFormState('delivery');
    expect(delivery.charges.map((c) => c.kind)).toEqual(['delivery_fee', 'service_fee', 'tax']);
  });

  it('switches order type: swaps blank suggested rows, keeps filled rows, and updates untouched dish prices', () => {
    const dishes: RestaurantDishDTO[] = [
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
      {
        id: 'd3',
        restaurantId: 'r1',
        name: 'Manual curry',
        archived: false,
        prices: { delivery: 1400, restaurant: 1200 },
      },
    ];

    let state = createEmptyDiningFormState('delivery');
    state = {
      ...state,
      items: [
        {
          key: 1,
          dishId: 'd1',
          name: 'Khao soi',
          quantity: 1,
          unitPriceDollars: 18,
          priceTouched: false,
          priceHint: { priceCents: 1800, orderType: 'delivery', sameType: true },
        },
        {
          key: 2,
          dishId: 'd2',
          name: 'Spring rolls',
          quantity: 1,
          unitPriceDollars: 9,
          priceTouched: false,
          priceHint: { priceCents: 900, orderType: 'delivery', sameType: true },
        },
        {
          key: 3,
          dishId: 'd3',
          name: 'Manual curry',
          quantity: 1,
          unitPriceDollars: 16.5,
          priceTouched: true,
          priceHint: null,
        },
      ],
      charges: state.charges.map((c) =>
        c.kind === 'delivery_fee' ? { ...c, amountDollars: 4.5 } : c,
      ),
      tipMode: 'preset',
      tipPercent: 10,
    };

    const next = switchFormOrderType(state, 'restaurant', dishes);

    expect(next.orderType).toBe('restaurant');
    // Filled delivery_fee kept; blank service_fee dropped; blank tax kept
    expect(next.charges.map((c) => c.kind)).toEqual(['delivery_fee', 'tax']);
    expect(next.charges[0].amountDollars).toBe(4.5);

    // d1 untouched -> updated to restaurant price $15
    expect(next.items[0].unitPriceDollars).toBe(15);
    expect(next.items[0].priceHint).toEqual({
      priceCents: 1500,
      orderType: 'restaurant',
      sameType: true,
    });
    // d2 untouched & no restaurant price -> cleared with cross-type hint
    expect(next.items[1].unitPriceDollars).toBeNull();
    expect(next.items[1].priceHint).toEqual({
      priceCents: 900,
      orderType: 'delivery',
      sameType: false,
    });
    // d3 touched -> kept at user's $16.50
    expect(next.items[2].unitPriceDollars).toBe(16.5);

    // 10% tip is not a restaurant preset (15/18/20), so preserved as custom_percent
    expect(next.tipMode).toBe('custom_percent');
    expect(next.tipPercent).toBe(10);
  });

  it('round-trips fromDiningOrder and toDiningOrderInput accurately including tip math', () => {
    const order: DiningOrderDTO = {
      id: 'o1',
      restaurantId: 'r1',
      restaurantName: 'Pai Northern Thai',
      orderType: 'delivery',
      orderedOn: '2026-12-04',
      items: [
        { id: 'i1', dishId: 'd1', name: 'Khao soi', unitPriceCents: 1800, quantity: 2 },
        { id: 'i2', dishId: null, name: 'Spring rolls', unitPriceCents: 900, quantity: 1 },
      ],
      charges: [
        { id: 'c1', kind: 'delivery_fee', label: null, amountCents: 399, ratePercent: null },
        { id: 'c2', kind: 'service_fee', label: null, amountCents: 450, ratePercent: null },
        { id: 'c3', kind: 'discount', label: 'Promo', amountCents: 500, ratePercent: null },
        { id: 'c4', kind: 'tax', label: 'GST', amountCents: 270, ratePercent: null },
        { id: 'c5', kind: 'tip', label: null, amountCents: 600, ratePercent: 15 },
      ],
      subtotalCents: 4500,
      chargesCents: 1219,
      totalCents: 5719,
      isTotalManual: false,
      currency: 'USD',
      receiptPhotoId: 'media-1',
      source: 'receipt_scan',
      notes: 'Extra spicy',
    };

    const form = fromDiningOrder(order);
    expect(form.tipMode).toBe('preset');
    expect(form.tipPercent).toBe(15);
    expect(form.receiptPhotoId).toBe('media-1');
    expect(form.source).toBe('receipt_scan');
    expect(form.notes).toBe('Extra spicy');

    const totals = computeDiningFormTotals(form);
    expect(totals.tipBasisCents).toBe(4000);
    expect(totals.tipCents).toBe(600);
    expect(totals.subtotalCents).toBe(4500);
    expect(totals.feesCents).toBe(399 + 450 - 500);
    expect(totals.taxCents).toBe(270);
    expect(totals.totalCents).toBe(5719);
    expect(totals.isTotalManual).toBe(false);

    const payload = toDiningOrderInput(form);
    expect(payload).toEqual({
      restaurantId: 'r1',
      restaurantName: 'Pai Northern Thai',
      orderType: 'delivery',
      deliveryProviderId: null,
      isDirectDelivery: false,
      items: [
        { dishId: 'd1', name: 'Khao soi', unitPriceCents: 1800, quantity: 2 },
        { name: 'Spring rolls', unitPriceCents: 900, quantity: 1 },
      ],
      charges: [
        { kind: 'delivery_fee', label: null, amountCents: 399, ratePercent: null },
        { kind: 'service_fee', label: null, amountCents: 450, ratePercent: null },
        { kind: 'discount', label: 'Promo', amountCents: 500, ratePercent: null },
        { kind: 'tax', label: 'GST', amountCents: 270, ratePercent: null },
        { kind: 'tip', label: null, amountCents: 600, ratePercent: 15 },
      ],
      receiptPhotoId: 'media-1',
      source: 'receipt_scan',
      notes: 'Extra spicy',
    });
  });

  it('handles total-only orders when there are 0 items and 0 charges', () => {
    const order: DiningOrderDTO = {
      id: 'o2',
      restaurantId: 'r2',
      restaurantName: 'Corner Taco',
      orderType: 'takeout',
      orderedOn: '2026-12-05',
      items: [],
      charges: [],
      subtotalCents: 0,
      chargesCents: 0,
      totalCents: 2340,
      isTotalManual: true,
      currency: 'USD',
      receiptPhotoId: null,
      source: 'manual',
      notes: null,
    };

    const form = fromDiningOrder(order);
    expect(form.manualTotalDollars).toBe(23.4);
    expect(computeDiningFormTotals(form).isTotalManual).toBe(true);
    expect(computeDiningFormTotals(form).totalCents).toBe(2340);

    const input = toDiningOrderInput(form);
    expect(input.items).toEqual([]);
    expect(input.charges).toEqual([]);
    expect(input.totalCents).toBe(2340);
  });

  it('snapshots and restores form state cleanly without shared mutation', () => {
    const state = createEmptyDiningFormState('restaurant');
    state.restaurantName = 'Original';
    state.items = [
      {
        key: 1,
        dishId: null,
        name: 'Pasta',
        quantity: 2,
        unitPriceDollars: 15,
        priceTouched: true,
      },
    ];
    const snap = snapshotDiningForm(state);
    state.restaurantName = 'Changed';
    state.items[0].name = 'Burger';

    const restored = restoreDiningForm(snap);
    expect(restored.restaurantName).toBe('Original');
    expect(restored.items[0].name).toBe('Pasta');
    expect(restored.items[0].quantity).toBe(2);
  });

  it('applyDiningSuggestion drops < 0.5 confidence, flags < 0.75 lowConfidence, and respects fillEmpty vs replace', () => {
    const suggestion: DiningReceiptSuggestionDTO = {
      restaurant: {
        rawName: 'Noodle House',
        matchedRestaurantId: 'r9',
        matchedName: 'Noodle House Downtown',
        confidence: 0.68, // low confidence
      },
      orderType: { value: 'delivery', confidence: 0.92 },
      orderedOn: { value: '2026-12-06', confidence: 0.9 },
      items: [
        {
          rawName: 'Ramen',
          matchedDishId: 'd9',
          name: 'Spicy Miso Ramen',
          quantity: 2,
          unitPriceCents: 1600,
          confidence: 0.9,
        },
        {
          rawName: 'Gyoza',
          matchedDishId: null,
          name: 'Pork Gyoza',
          quantity: 1,
          unitPriceCents: 800,
          confidence: 0.6, // low confidence
        },
        {
          rawName: 'Smudged',
          matchedDishId: null,
          name: 'Mystery Item',
          quantity: 1,
          unitPriceCents: 500,
          confidence: 0.4, // dropped (< 0.5)
        },
      ],
      charges: [
        { kind: 'tax', label: 'GST', amountCents: 200, ratePercent: 5, confidence: 0.95 },
        { kind: 'tax', label: 'PST', amountCents: 280, ratePercent: 7, confidence: 0.7 }, // low confidence
        { kind: 'delivery_fee', label: null, amountCents: 399, ratePercent: null, confidence: 0.3 }, // dropped
        { kind: 'tip', label: null, amountCents: 600, ratePercent: 15, confidence: 0.85 },
      ],
      printed: { subtotalCents: 4000, totalCents: 5080, currency: 'USD' },
      reconciliation: { computedTotalCents: 5080, differenceCents: 0 },
      warnings: [],
      providerId: 'openai',
      providerName: 'OpenAI',
      modelId: 'gpt-4o-mini',
    };

    // Case 1: fillEmpty on blank form
    const empty = createEmptyDiningFormState('restaurant');
    const filledResult = applyDiningSuggestion(empty, suggestion, 'fillEmpty');
    expect(filledResult.filled).toBeGreaterThan(0);
    expect(filledResult.next.restaurantId).toBe('r9');
    expect(filledResult.next.restaurantName).toBe('Noodle House Downtown');
    expect(filledResult.next.orderType).toBe('delivery');
    expect(filledResult.next.items).toHaveLength(2); // Mystery Item dropped
    expect(filledResult.next.charges.filter((c) => c.kind === 'tax')).toHaveLength(2);
    expect(
      filledResult.next.charges.find((c) => c.kind === 'delivery_fee')?.amountDollars,
    ).toBeNull();
    expect(filledResult.next.tipMode).toBe('preset');
    expect(filledResult.next.tipPercent).toBe(15);
    expect(filledResult.next.source).toBe('receipt_scan');
    expect(filledResult.lowConfidence).toContain('restaurant');
    expect(filledResult.lowConfidence).toContain('item:1');
    expect(filledResult.lowConfidence.some((k) => k.startsWith('charge:'))).toBe(true);

    // Case 2: fillEmpty does NOT overwrite user's typed restaurant, items, or tip
    let typed = createEmptyDiningFormState('takeout');
    typed = {
      ...typed,
      restaurantName: 'My Cafe',
      orderTypeTouched: true,
      touched: true,
      items: [
        {
          key: 1,
          dishId: null,
          name: 'Latte',
          quantity: 1,
          unitPriceDollars: 5,
          priceTouched: true,
        },
      ],
      tipMode: 'custom_amount',
      tipAmountDollars: 2,
    };
    expect(hasDiningUserEntries(typed)).toBe(true);

    const keepResult = applyDiningSuggestion(typed, suggestion, 'fillEmpty');
    expect(keepResult.next.restaurantName).toBe('My Cafe');
    expect(keepResult.next.orderType).toBe('takeout');
    expect(keepResult.next.items).toHaveLength(1);
    expect(keepResult.next.items[0].name).toBe('Latte');
    expect(keepResult.next.tipMode).toBe('custom_amount');
    expect(keepResult.next.tipAmountDollars).toBe(2);

    // Case 3: replace overwrites everything cleanly
    const replaceResult = applyDiningSuggestion(typed, suggestion, 'replace');
    expect(replaceResult.next.restaurantName).toBe('Noodle House Downtown');
    expect(replaceResult.next.orderType).toBe('delivery');
    expect(replaceResult.next.items).toHaveLength(2);
    expect(replaceResult.next.tipMode).toBe('preset');
    expect(replaceResult.next.tipPercent).toBe(15);
  });

  it('round-trips deliveryProviderId and isDirectDelivery and prefers providerPrices in price hints', () => {
    const state = {
      ...createEmptyDiningFormState('delivery'),
      restaurantName: 'Pizza Place',
      deliveryProviderId: 'prov-1',
      isDirectDelivery: false,
    };
    const payload = toDiningOrderInput(state);
    expect(payload.deliveryProviderId).toBe('prov-1');
    expect(payload.isDirectDelivery).toBe(false);

    const hint = findDishPriceHint(
      { prices: { restaurant: 1400, delivery: 1600 }, providerPrices: { 'prov-1': 1750 } },
      'delivery',
      'prov-1',
    );
    expect(hint).toEqual({ priceCents: 1750, orderType: 'delivery', sameType: true });

    const directPayload = toDiningOrderInput({
      ...state,
      isDirectDelivery: true,
    });
    expect(directPayload.isDirectDelivery).toBe(true);
    expect(directPayload.deliveryProviderId).toBeNull();
  });
});
