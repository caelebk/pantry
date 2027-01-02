import { assertEquals } from '@std/assert';
import { DINING_MAX_CENTS } from '../src/validators/dining-order.validator.ts';
import {
  isValidCreateRestaurantDishDTO,
  isValidCreateRestaurantDTO,
  isValidDishPrices,
  isValidUpdateRestaurantDishDTO,
  isValidUpdateRestaurantDTO,
} from '../src/validators/restaurant.validator.ts';

Deno.test('restaurant.validator - create and update restaurant', () => {
  assertEquals(isValidCreateRestaurantDTO({ name: 'Pai Northern Thai' }), true);
  assertEquals(isValidCreateRestaurantDTO({ name: `  ${'P'.repeat(120)}  ` }), true);
  assertEquals(isValidCreateRestaurantDTO({ name: '' }), false);
  assertEquals(isValidCreateRestaurantDTO({ name: '   ' }), false);
  assertEquals(isValidCreateRestaurantDTO({ name: 'P'.repeat(121) }), false);
  assertEquals(isValidCreateRestaurantDTO(null), false);
  assertEquals(isValidCreateRestaurantDTO([]), false);

  assertEquals(isValidUpdateRestaurantDTO({ name: 'Pai Downtown' }), true);
  assertEquals(isValidUpdateRestaurantDTO({ name: '' }), false);
  assertEquals(isValidUpdateRestaurantDTO({ name: 'P'.repeat(121) }), false);
  assertEquals(isValidUpdateRestaurantDTO({}), false);
});

Deno.test('restaurant.validator - dish prices validation', () => {
  assertEquals(isValidDishPrices({}), true);
  assertEquals(isValidDishPrices({ restaurant: 1600 }), true);
  assertEquals(isValidDishPrices({ restaurant: 1600, takeout: 1500, delivery: 1850 }), true);
  assertEquals(isValidDishPrices({ delivery: 0 }), true);
  assertEquals(isValidDishPrices({ delivery: DINING_MAX_CENTS }), true);

  // Invalid keys
  assertEquals(isValidDishPrices({ pickup: 1200 }), false);

  // Invalid values
  assertEquals(isValidDishPrices({ restaurant: -1 }), false);
  assertEquals(isValidDishPrices({ restaurant: 16.5 }), false);
  assertEquals(isValidDishPrices({ restaurant: DINING_MAX_CENTS + 1 }), false);
  assertEquals(isValidDishPrices({ restaurant: null }), false);
  assertEquals(isValidDishPrices({ restaurant: '1600' }), false);
  assertEquals(isValidDishPrices(null), false);
  assertEquals(isValidDishPrices([]), false);
});

Deno.test('restaurant.validator - create and update restaurant dish', () => {
  assertEquals(isValidCreateRestaurantDishDTO({ name: 'Khao soi' }), true);
  assertEquals(
    isValidCreateRestaurantDishDTO({
      name: 'Khao soi',
      prices: { delivery: 1800, restaurant: 1600 },
    }),
    true,
  );
  assertEquals(isValidCreateRestaurantDishDTO({ name: '' }), false);
  assertEquals(isValidCreateRestaurantDishDTO({ name: '   ' }), false);
  assertEquals(isValidCreateRestaurantDishDTO({ name: 'D'.repeat(121) }), false);
  assertEquals(
    isValidCreateRestaurantDishDTO({ name: 'Khao soi', prices: { delivery: -10 } }),
    false,
  );

  assertEquals(isValidUpdateRestaurantDishDTO({ name: 'Green curry' }), true);
  assertEquals(isValidUpdateRestaurantDishDTO({ prices: { takeout: 1450 } }), true);
  assertEquals(
    isValidUpdateRestaurantDishDTO({ name: 'Green curry', prices: { takeout: 1450 } }),
    true,
  );
  assertEquals(isValidUpdateRestaurantDishDTO({}), false);
  assertEquals(isValidUpdateRestaurantDishDTO({ name: '' }), false);
  assertEquals(isValidUpdateRestaurantDishDTO({ name: 'D'.repeat(121) }), false);
  assertEquals(isValidUpdateRestaurantDishDTO({ prices: { other: 500 } }), false);
  assertEquals(isValidUpdateRestaurantDishDTO(null), false);

  // Null values clear saved prices on update, but remain rejected on create
  assertEquals(
    isValidUpdateRestaurantDishDTO({
      prices: { restaurant: null },
      providerPrices: { 'prov-1': null },
    }),
    true,
  );
  assertEquals(
    isValidCreateRestaurantDishDTO({
      name: 'Khao soi',
      prices: { restaurant: null as unknown as number },
    }),
    false,
  );
  assertEquals(
    isValidCreateRestaurantDishDTO({
      name: 'Khao soi',
      providerPrices: { 'prov-1': null as unknown as number },
    }),
    false,
  );
});
