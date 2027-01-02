import { assertEquals } from '@std/assert';
import {
  DINING_MAX_CENTS,
  DINING_MAX_CHARGES,
  DINING_MAX_ITEMS,
  isValidChargeKind,
  isValidDiningOrderCharge,
  isValidDiningOrderInput,
  isValidDiningOrderItem,
  isValidDiningOrderSource,
  isValidOrderType,
  VALID_CHARGE_KINDS,
  VALID_DINING_ORDER_SOURCES,
  VALID_ORDER_TYPES,
} from '../src/validators/dining-order.validator.ts';
import {
  isValidCreateMealPlanDTO,
  isValidUpdateMealPlanDTO,
} from '../src/validators/meal-plan.validator.ts';

function validOrder() {
  return {
    restaurantId: 'rest-1',
    restaurantName: 'Pai Northern Thai',
    orderType: 'delivery' as const,
    items: [
      { dishId: 'dish-1', name: 'Khao soi', unitPriceCents: 1800, quantity: 2 },
      { name: 'Spring rolls', unitPriceCents: 900, quantity: 1 },
    ],
    charges: [
      { kind: 'delivery_fee' as const, amountCents: 399 },
      { kind: 'tax' as const, label: 'GST', amountCents: 270 },
      { kind: 'tip' as const, amountCents: 600, ratePercent: 15 },
      { kind: 'discount' as const, label: 'Promo', amountCents: 500 },
      { kind: 'other' as const, label: 'Environmental fee', amountCents: 50 },
    ],
    receiptPhotoId: 'media-123',
    source: 'manual' as const,
    notes: 'Extra spicy',
  };
}

Deno.test('dining-order.validator - enum validators and constants', () => {
  assertEquals(VALID_ORDER_TYPES, ['restaurant', 'takeout', 'delivery']);
  assertEquals(VALID_CHARGE_KINDS, [
    'tax',
    'tip',
    'delivery_fee',
    'service_fee',
    'small_order_fee',
    'bag_fee',
    'utensil_fee',
    'discount',
    'adjustment',
    'other',
  ]);
  assertEquals(VALID_DINING_ORDER_SOURCES, ['manual', 'receipt_scan']);

  assertEquals(isValidOrderType('restaurant'), true);
  assertEquals(isValidOrderType('takeout'), true);
  assertEquals(isValidOrderType('delivery'), true);
  assertEquals(isValidOrderType('drive_thru'), false);
  assertEquals(isValidOrderType(null), false);

  assertEquals(isValidChargeKind('tax'), true);
  assertEquals(isValidChargeKind('other'), true);
  assertEquals(isValidChargeKind('unknown_fee'), false);

  assertEquals(isValidDiningOrderSource('manual'), true);
  assertEquals(isValidDiningOrderSource('receipt_scan'), true);
  assertEquals(isValidDiningOrderSource('imported'), false);
});

Deno.test('dining-order.validator - item validation', () => {
  assertEquals(
    isValidDiningOrderItem({ name: 'Pad Thai', unitPriceCents: 1500, quantity: 1 }),
    true,
  );
  assertEquals(
    isValidDiningOrderItem({
      id: 'item-1',
      dishId: null,
      name: '  Free bread  ',
      unitPriceCents: 0,
      quantity: 99,
    }),
    true,
  );
  assertEquals(
    isValidDiningOrderItem({
      name: 'A'.repeat(120),
      unitPriceCents: DINING_MAX_CENTS,
      quantity: 1,
    }),
    true,
  );

  // Invalid names
  assertEquals(isValidDiningOrderItem({ name: '', unitPriceCents: 100, quantity: 1 }), false);
  assertEquals(isValidDiningOrderItem({ name: '   ', unitPriceCents: 100, quantity: 1 }), false);
  assertEquals(
    isValidDiningOrderItem({ name: 'A'.repeat(121), unitPriceCents: 100, quantity: 1 }),
    false,
  );

  // Invalid cents
  assertEquals(isValidDiningOrderItem({ name: 'Dish', unitPriceCents: -1, quantity: 1 }), false);
  assertEquals(isValidDiningOrderItem({ name: 'Dish', unitPriceCents: 12.5, quantity: 1 }), false);
  assertEquals(
    isValidDiningOrderItem({ name: 'Dish', unitPriceCents: DINING_MAX_CENTS + 1, quantity: 1 }),
    false,
  );
  assertEquals(isValidDiningOrderItem({ name: 'Dish', unitPriceCents: NaN, quantity: 1 }), false);

  // Invalid quantity
  assertEquals(isValidDiningOrderItem({ name: 'Dish', unitPriceCents: 100, quantity: 0 }), false);
  assertEquals(isValidDiningOrderItem({ name: 'Dish', unitPriceCents: 100, quantity: 100 }), false);
  assertEquals(isValidDiningOrderItem({ name: 'Dish', unitPriceCents: 100, quantity: 1.5 }), false);

  // Invalid ids
  assertEquals(
    isValidDiningOrderItem({ dishId: '   ', name: 'Dish', unitPriceCents: 100, quantity: 1 }),
    false,
  );
  assertEquals(
    isValidDiningOrderItem({ id: '', name: 'Dish', unitPriceCents: 100, quantity: 1 }),
    false,
  );
});

Deno.test('dining-order.validator - charge validation', () => {
  assertEquals(isValidDiningOrderCharge({ kind: 'tax', amountCents: 0 }), true);
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tax', label: 'GST', amountCents: 250, ratePercent: 5 }),
    true,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tax', label: 'QST', amountCents: 499, ratePercent: 9.975 }),
    true,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 500, ratePercent: null }),
    true,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 500, ratePercent: 0 }),
    true,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 500, ratePercent: 100 }),
    true,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'other', label: 'Packaging', amountCents: 75 }),
    true,
  );

  // `other` requires non-empty trimmed label <= 120 chars
  assertEquals(isValidDiningOrderCharge({ kind: 'other', amountCents: 75 }), false);
  assertEquals(isValidDiningOrderCharge({ kind: 'other', label: null, amountCents: 75 }), false);
  assertEquals(isValidDiningOrderCharge({ kind: 'other', label: '   ', amountCents: 75 }), false);
  assertEquals(
    isValidDiningOrderCharge({ kind: 'other', label: 'L'.repeat(121), amountCents: 75 }),
    false,
  );

  // Invalid label length for non-other charge
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tax', label: 'T'.repeat(121), amountCents: 100 }),
    false,
  );

  // Invalid ratePercent
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 100, ratePercent: -0.1 }),
    false,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 100, ratePercent: 100.1 }),
    false,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 100, ratePercent: Infinity }),
    false,
  );
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tip', amountCents: 100, ratePercent: '15' }),
    false,
  );

  // Invalid kind or amountCents
  assertEquals(isValidDiningOrderCharge({ kind: 'shipping', amountCents: 100 }), false);
  assertEquals(isValidDiningOrderCharge({ kind: 'discount', amountCents: -500 }), false);
  assertEquals(isValidDiningOrderCharge({ kind: 'tax', amountCents: 10.5 }), false);
  assertEquals(
    isValidDiningOrderCharge({ kind: 'tax', amountCents: DINING_MAX_CENTS + 1 }),
    false,
  );
});

Deno.test('dining-order.validator - full order validation', () => {
  assertEquals(isValidDiningOrderInput(validOrder()), true);

  // Total-only order
  assertEquals(
    isValidDiningOrderInput({
      restaurantName: 'Corner Cafe',
      orderType: 'takeout',
      totalCents: 2340,
    }),
    true,
  );

  // Minimal order with nulls
  assertEquals(
    isValidDiningOrderInput({
      restaurantId: null,
      restaurantName: 'Corner Cafe',
      orderType: 'restaurant',
      totalCents: null,
      receiptPhotoId: null,
      notes: null,
    }),
    true,
  );

  // totalCents is allowed when items/charges exist (server ignores it per §4.2)
  assertEquals(
    isValidDiningOrderInput({
      ...validOrder(),
      totalCents: 5000,
    }),
    true,
  );

  // Non-object / null
  assertEquals(isValidDiningOrderInput(null), false);
  assertEquals(isValidDiningOrderInput([]), false);
  assertEquals(isValidDiningOrderInput('order'), false);

  // Restaurant name bounds
  assertEquals(isValidDiningOrderInput({ ...validOrder(), restaurantName: '  ' }), false);
  assertEquals(
    isValidDiningOrderInput({ ...validOrder(), restaurantName: 'R'.repeat(121) }),
    false,
  );
  assertEquals(
    isValidDiningOrderInput({ ...validOrder(), restaurantName: `  ${'R'.repeat(120)}  ` }),
    true,
  );

  // Invalid orderType / source
  assertEquals(isValidDiningOrderInput({ ...validOrder(), orderType: 'pickup' }), false);
  assertEquals(isValidDiningOrderInput({ ...validOrder(), source: 'email' }), false);

  // Invalid totalCents
  assertEquals(isValidDiningOrderInput({ ...validOrder(), totalCents: -1 }), false);
  assertEquals(isValidDiningOrderInput({ ...validOrder(), totalCents: 23.4 }), false);
  assertEquals(
    isValidDiningOrderInput({ ...validOrder(), totalCents: DINING_MAX_CENTS + 1 }),
    false,
  );

  // Invalid notes length / type
  assertEquals(
    isValidDiningOrderInput({ ...validOrder(), notes: 'N'.repeat(1000) }),
    true,
  );
  assertEquals(
    isValidDiningOrderInput({ ...validOrder(), notes: 'N'.repeat(1001) }),
    false,
  );
  assertEquals(isValidDiningOrderInput({ ...validOrder(), notes: 42 }), false);

  // Invalid receiptPhotoId / restaurantId
  assertEquals(isValidDiningOrderInput({ ...validOrder(), receiptPhotoId: '' }), false);
  assertEquals(isValidDiningOrderInput({ ...validOrder(), receiptPhotoId: '   ' }), false);
  assertEquals(isValidDiningOrderInput({ ...validOrder(), restaurantId: '   ' }), false);

  // Array limits
  assertEquals(
    isValidDiningOrderInput({
      restaurantName: 'Big Order',
      orderType: 'delivery',
      items: Array.from({ length: DINING_MAX_ITEMS }, (_, i) => ({
        name: `Dish ${i}`,
        unitPriceCents: 100,
        quantity: 1,
      })),
    }),
    true,
  );
  assertEquals(
    isValidDiningOrderInput({
      restaurantName: 'Too Many Items',
      orderType: 'delivery',
      items: Array.from({ length: DINING_MAX_ITEMS + 1 }, (_, i) => ({
        name: `Dish ${i}`,
        unitPriceCents: 100,
        quantity: 1,
      })),
    }),
    false,
  );
  assertEquals(
    isValidDiningOrderInput({
      restaurantName: 'Max Charges',
      orderType: 'delivery',
      charges: Array.from({ length: DINING_MAX_CHARGES }, () => ({
        kind: 'tax',
        amountCents: 10,
      })),
    }),
    true,
  );
  assertEquals(
    isValidDiningOrderInput({
      restaurantName: 'Too Many Charges',
      orderType: 'delivery',
      charges: Array.from({ length: DINING_MAX_CHARGES + 1 }, () => ({
        kind: 'tax',
        amountCents: 10,
      })),
    }),
    false,
  );
  assertEquals(isValidDiningOrderInput({ ...validOrder(), items: null }), false);
  assertEquals(isValidDiningOrderInput({ ...validOrder(), charges: 'bad' }), false);
});

Deno.test('meal-plan.validator - diningOrder integration and mutual exclusivity', () => {
  // Valid recipe meal
  assertEquals(
    isValidCreateMealPlanDTO({
      plannedDate: '2026-12-31',
      mealType: 'Dinner',
      recipeId: 'recipe-1',
      recipeName: 'Pasta',
    }),
    true,
  );

  // Valid dining meal (without recipeName — server sets it to restaurantName)
  assertEquals(
    isValidCreateMealPlanDTO({
      plannedDate: '2026-12-31',
      mealType: 'Dinner',
      diningOrder: validOrder(),
    }),
    true,
  );

  // Valid dining meal (with recipeName too)
  assertEquals(
    isValidCreateMealPlanDTO({
      plannedDate: '2026-12-31',
      mealType: 'Dinner',
      recipeName: 'Pai Northern Thai',
      diningOrder: validOrder(),
    }),
    true,
  );

  // Reject BOTH recipeId and diningOrder on create
  assertEquals(
    isValidCreateMealPlanDTO({
      plannedDate: '2026-12-31',
      mealType: 'Dinner',
      recipeId: 'recipe-1',
      recipeName: 'Pasta',
      diningOrder: validOrder(),
    }),
    false,
  );

  // Reject invalid diningOrder on create
  assertEquals(
    isValidCreateMealPlanDTO({
      plannedDate: '2026-12-31',
      mealType: 'Dinner',
      diningOrder: { ...validOrder(), restaurantName: '' },
    }),
    false,
  );

  // Require recipeName when no diningOrder
  assertEquals(
    isValidCreateMealPlanDTO({
      plannedDate: '2026-12-31',
      mealType: 'Dinner',
      recipeName: '',
    }),
    false,
  );

  // Update: valid diningOrder update
  assertEquals(
    isValidUpdateMealPlanDTO({
      diningOrder: validOrder(),
    }),
    true,
  );

  // Update: null removes diningOrder
  assertEquals(
    isValidUpdateMealPlanDTO({
      diningOrder: null,
      recipeId: 'recipe-1',
      recipeName: 'Pasta',
    }),
    true,
  );

  // Update: reject BOTH recipeId and diningOrder
  assertEquals(
    isValidUpdateMealPlanDTO({
      recipeId: 'recipe-1',
      diningOrder: validOrder(),
    }),
    false,
  );

  // Update: reject invalid diningOrder
  assertEquals(
    isValidUpdateMealPlanDTO({
      diningOrder: { ...validOrder(), orderType: 'invalid' as 'delivery' },
    }),
    false,
  );
});
