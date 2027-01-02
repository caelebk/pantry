import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { initMigratedDB } from './helpers/test-db-path.ts';
import { getDB } from '../src/db/client.ts';
import {
  computeEffectiveDeliveryFeeCents,
  computeSubscriptionStatus,
  deliveryProviderService,
} from '../src/services/delivery-provider.service.ts';
import { diningOrderService } from '../src/services/dining-order.service.ts';
import { restaurantDishService } from '../src/services/restaurant-dish.service.ts';
import { restaurantService } from '../src/services/restaurant.service.ts';

function seedKitchenAndUser(suffix: string): { kitchenId: string; userId: string } {
  const db = getDB();
  const kitchenId = `k-dp-${suffix}`;
  const userId = `u-dp-${suffix}`;
  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized)
     VALUES (?, ?, ?)`,
  ).run(userId, `${userId}@example.com`, `${userId}@example.com`);
  db.prepare(
    `INSERT OR IGNORE INTO kitchens (id, name, created_by)
     VALUES (?, ?, ?)`,
  ).run(kitchenId, `Kitchen ${suffix}`, userId);
  return { kitchenId, userId };
}

function seedMealPlan(mealPlanId: string, kitchenId: string, plannedDate = '2027-01-01'): void {
  getDB().prepare(
    `INSERT INTO meal_plans (id, kitchen_id, day, planned_date, meal_type, recipe_name)
     VALUES (?, ?, 'Friday', ?, 'Dinner', 'Dining out')`,
  ).run(mealPlanId, kitchenId, plannedDate);
}

Deno.test('subscription status handles none, active, expiring, expired, and auto-renew', () => {
  assertEquals(computeSubscriptionStatus(false, '2027-01-05', false, '2027-01-01'), {
    status: 'none',
    active: false,
  });
  assertEquals(computeSubscriptionStatus(true, '2026-12-31', false, '2027-01-01'), {
    status: 'expired',
    active: false,
  });
  assertEquals(computeSubscriptionStatus(true, '2026-12-31', true, '2027-01-01'), {
    status: 'active',
    active: true,
  });
  assertEquals(computeSubscriptionStatus(true, '2027-01-05', false, '2027-01-01'), {
    status: 'expiring',
    active: true,
  });
  assertEquals(computeSubscriptionStatus(true, '2027-02-01', false, '2027-01-01'), {
    status: 'active',
    active: true,
  });
  assertEquals(computeEffectiveDeliveryFeeCents(true, true, 499, 399), 0);
  assertEquals(computeEffectiveDeliveryFeeCents(true, false, 499, 399), 499);
  assertEquals(computeEffectiveDeliveryFeeCents(false, true, null, 399), 399);
});

Deno.test('delivery providers CRUD, tenancy, linking, and archive-vs-delete', async () => {
  initMigratedDB();
  const { kitchenId, userId } = seedKitchenAndUser('crud');
  const other = seedKitchenAndUser('other');

  const provider = await deliveryProviderService.create(kitchenId, userId, {
    name: 'Uber Eats',
    subscriptionName: 'Uber One',
    hasSubscription: true,
    subscriptionStartsOn: '2026-01-01',
    subscriptionExpiresOn: '2028-01-01',
    subscriptionAutoRenew: false,
    defaultDeliveryFeeCents: 399,
    defaultServiceFeePercent: 15,
  });
  assertEquals(provider.name, 'Uber Eats');
  assertEquals(provider.subscriptionActive, true);
  assertEquals(provider.restaurantCount, 0);

  // Duplicate rejected
  await assertRejects(
    () => deliveryProviderService.create(kitchenId, userId, { name: 'uber eats' }),
  );

  // Tenancy isolation
  assertEquals(await deliveryProviderService.getById(provider.id, other.kitchenId), null);

  // Unused provider deletes cleanly
  const unused = await deliveryProviderService.create(kitchenId, userId, { name: 'Temp App' });
  assertEquals(await deliveryProviderService.deleteOrArchive(unused.id, kitchenId, userId), {
    deleted: true,
  });

  // Restaurant fulfillment inference + provider linking preserves base fee when subscription turns off
  const rest = await restaurantService.create(kitchenId, userId, { name: 'Corner Cafe' });
  assertEquals(rest.fulfillment.restaurant, { status: 'unspecified', inferred: false });
  assertEquals(rest.fulfillment.delivery, { status: 'unspecified', inferred: false });

  const link = await deliveryProviderService.upsertForRestaurant(rest.id, provider.id, kitchenId, {
    deliveryFeeCents: 499,
    waivedBySubscription: true,
    waiverMinSubtotalCents: 1500,
    menuUrl: 'https://www.ubereats.com/store/corner-cafe',
  });
  assertEquals(link.effectiveDeliveryFeeCents, 0);
  assertEquals(link.deliveryFeeCents, 499);

  const restWithProvider = await restaurantService.getById(rest.id, kitchenId);
  assertExists(restWithProvider);
  assertEquals(restWithProvider.fulfillment.delivery, { status: 'available', inferred: true });
  assertEquals(restWithProvider.deliveryProviders.length, 1);

  // Turning off subscription reverts effective fee to base fee (499)
  await deliveryProviderService.update(provider.id, kitchenId, userId, {
    hasSubscription: false,
  });
  const linksAfterCancel = await deliveryProviderService.listForRestaurant(rest.id, kitchenId);
  assertEquals(linksAfterCancel[0].effectiveDeliveryFeeCents, 499);
  assertEquals(linksAfterCancel[0].deliveryFeeCents, 499);

  // Referenced provider archives instead of deleting
  assertEquals(await deliveryProviderService.deleteOrArchive(provider.id, kitchenId, userId), {
    archived: true,
  });
  const restored = await deliveryProviderService.restore(provider.id, kitchenId, userId);
  assertEquals(restored?.archived, false);
});

Deno.test('dining orders save provider, per-provider dish prices, and last-paid delivery fee', async () => {
  initMigratedDB();
  const { kitchenId, userId } = seedKitchenAndUser('orders');
  const rest = await restaurantService.create(kitchenId, userId, { name: 'Pizza Place' });
  const provider = await deliveryProviderService.create(kitchenId, userId, {
    name: 'DoorDash',
    subscriptionName: 'DashPass',
    hasSubscription: true,
  });
  const dish = await restaurantDishService.createDish(rest.id, kitchenId, {
    name: 'Margherita',
    prices: { restaurant: 1400 },
    providerPrices: { [provider.id]: 1600 },
  });
  assertEquals(dish.providerPrices[provider.id], 1600);

  seedMealPlan('mp-dp-1', kitchenId, '2027-01-02');
  const savedOrder = diningOrderService.upsertForMealPlan(
    'mp-dp-1',
    kitchenId,
    userId,
    {
      restaurantId: rest.id,
      restaurantName: rest.name,
      orderType: 'delivery',
      deliveryProviderId: provider.id,
      items: [{ dishId: dish.id, name: dish.name, unitPriceCents: 1750, quantity: 1 }],
      charges: [{ kind: 'delivery_fee', label: 'Delivery fee', amountCents: 349 }],
    },
    '2027-01-02',
  );
  assertEquals(savedOrder.deliveryProviderId, provider.id);
  assertEquals(savedOrder.deliveryProviderName, 'DoorDash');

  const updatedDishes = await restaurantDishService.listDishes(rest.id, kitchenId);
  assertEquals(updatedDishes[0].providerPrices[provider.id], 1750);
  assertEquals(updatedDishes[0].prices.delivery, 1750);

  const updatedRest = await restaurantService.getById(rest.id, kitchenId);
  assertEquals(updatedRest?.lastDeliveryProviderId, provider.id);
  assertEquals(updatedRest?.deliveryProviders[0].deliveryFeeCents, 349);
  assertEquals(updatedRest?.fulfillment.delivery, { status: 'available', inferred: true });

  // Direct delivery updates restaurant direct delivery fee
  seedMealPlan('mp-dp-2', kitchenId, '2027-01-03');
  diningOrderService.upsertForMealPlan(
    'mp-dp-2',
    kitchenId,
    userId,
    {
      restaurantId: rest.id,
      restaurantName: rest.name,
      orderType: 'delivery',
      isDirectDelivery: true,
      items: [{ dishId: dish.id, name: dish.name, unitPriceCents: 1500, quantity: 1 }],
      charges: [{ kind: 'delivery_fee', label: 'Delivery fee', amountCents: 299 }],
    },
    '2027-01-03',
  );
  const afterDirect = await restaurantService.getById(rest.id, kitchenId);
  assertEquals(afterDirect?.offersDirectDelivery, true);
  assertEquals(afterDirect?.directDeliveryFeeCents, 299);
  assertEquals(afterDirect?.lastDeliveryWasDirect, true);
});
