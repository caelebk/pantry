import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { diningTools } from '../src/ai/tools/dining.tools.ts';
import { PantryToolRegistry, ToolExecutionContext } from '../src/ai/tools/tool-registry.ts';
import { closeDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { DeliveryProviderDTO } from '../src/models/data-models/delivery-provider.model.ts';
import {
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
} from '../src/models/data-models/restaurant.model.ts';
import { mealPlanService } from '../src/services/meal-plan.service.ts';

function createLocalRegistry(): PantryToolRegistry {
  const registry = new PantryToolRegistry();
  registry.registerAll(diningTools);
  return registry;
}

function seedKitchensAndUsers(db: ReturnType<typeof initMigratedDB>) {
  db.exec(`
    DELETE FROM dining_order_charges;
    DELETE FROM dining_order_items;
    DELETE FROM dining_orders;
    DELETE FROM meal_plans;
    DELETE FROM restaurant_dish_provider_prices;
    DELETE FROM restaurant_dish_prices;
    DELETE FROM restaurant_dishes;
    DELETE FROM restaurant_delivery_providers;
    DELETE FROM restaurants;
    DELETE FROM delivery_providers;
  `);

  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized, status, global_role) VALUES (?, ?, ?, 'active', 'user')`,
  ).run('user-a', 'usera@pantry.test', 'usera@pantry.test');
  db.prepare(
    `INSERT OR IGNORE INTO users (id, email, email_normalized, status, global_role) VALUES (?, ?, ?, 'active', 'user')`,
  ).run('user-b', 'userb@pantry.test', 'userb@pantry.test');

  db.prepare(`INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)`).run(
    'user-a',
    'User A',
  );
  db.prepare(`INSERT OR IGNORE INTO profiles (user_id, full_name) VALUES (?, ?)`).run(
    'user-b',
    'User B',
  );

  db.prepare(`INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`).run(
    'kitchen-a',
    'Kitchen A',
    'user-a',
  );
  db.prepare(`INSERT OR IGNORE INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`).run(
    'kitchen-b',
    'Kitchen B',
    'user-b',
  );

  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status) VALUES (?, ?, 'owner', 'active')`,
  ).run('user-a', 'kitchen-a');
  db.prepare(
    `INSERT OR IGNORE INTO kitchen_memberships (user_id, kitchen_id, role, status) VALUES (?, ?, 'owner', 'active')`,
  ).run('user-b', 'kitchen-b');
}

function isoDaysFromToday(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const ownerA: ToolExecutionContext = {
  kitchenId: 'kitchen-a',
  userId: 'user-a',
  kitchenRole: 'owner',
  authType: 'jwt',
  destructiveApproved: true,
};

const ownerB: ToolExecutionContext = {
  kitchenId: 'kitchen-b',
  userId: 'user-b',
  kitchenRole: 'owner',
  authType: 'jwt',
  destructiveApproved: true,
};

Deno.test('AI Dining Tools - registers all 19 tools with expected access levels and summaries', () => {
  const registry = createLocalRegistry();
  assertEquals(diningTools.length, 19);
  assertEquals(registry.list().length, 19);

  const expected: Record<string, 'read' | 'write' | 'destructive'> = {
    list_restaurants: 'read',
    get_restaurant: 'read',
    create_restaurant: 'write',
    update_restaurant: 'write',
    archive_or_delete_restaurant: 'destructive',
    restore_restaurant: 'write',
    list_restaurant_orders: 'read',
    list_restaurant_dishes: 'read',
    create_restaurant_dish: 'write',
    update_restaurant_dish: 'write',
    delete_or_archive_restaurant_dish: 'destructive',
    list_delivery_providers: 'read',
    get_delivery_provider: 'read',
    create_delivery_provider: 'write',
    update_delivery_provider: 'write',
    archive_or_delete_delivery_provider: 'destructive',
    restore_delivery_provider: 'write',
    link_restaurant_delivery_provider: 'write',
    unlink_restaurant_delivery_provider: 'destructive',
  };

  for (const [name, level] of Object.entries(expected)) {
    const tool = registry.get(name);
    assertExists(tool, `Expected tool ${name} to be registered`);
    assertEquals(tool.accessLevel, level, `Access level mismatch for ${name}`);
    if (level === 'destructive') {
      assertExists(tool.summarize, `Destructive tool ${name} must define summarize`);
    }
  }
});

Deno.test('AI Dining Tools - restaurant CRUD, fulfillment filters, direct delivery, dedup, archive & restore', async () => {
  const db = initMigratedDB();
  try {
    seedKitchensAndUsers(db);
    const registry = createLocalRegistry();

    // Validation errors on create
    const badNameErr = await assertRejects(
      () => registry.execute('create_restaurant', { name: '   ' }, ownerA),
      AppError,
    );
    assertEquals(badNameErr.statusCode, 400);

    const tooLongErr = await assertRejects(
      () => registry.execute('create_restaurant', { name: 'x'.repeat(121) }, ownerA),
      AppError,
    );
    assertEquals(tooLongErr.statusCode, 400);

    // Create restaurant
    const created = await registry.execute(
      'create_restaurant',
      { name: 'Pai Northern Thai' },
      ownerA,
    ) as RestaurantDTO;
    assertExists(created.id);
    assertEquals(created.name, 'Pai Northern Thai');
    assertEquals(created.archived, false);

    // Case-insensitive + whitespace-collapsed dedup returns alreadyExisted
    const dedup = await registry.execute(
      'create_restaurant',
      { name: '  pai   northern thai ' },
      ownerA,
    ) as { alreadyExisted: boolean; restaurant: RestaurantDTO };
    assertEquals(dedup.alreadyExisted, true);
    assertEquals(dedup.restaurant.id, created.id);

    // Second restaurant
    const bistro = await registry.execute(
      'create_restaurant',
      { name: 'Harbor Bistro' },
      ownerA,
    ) as RestaurantDTO;

    // Update by restaurantName with fulfillment toggles & direct delivery fields
    const updated = await registry.execute(
      'update_restaurant',
      {
        restaurantName: 'pai northern thai',
        offersDineIn: true,
        offersTakeout: true,
        offersDelivery: false,
        offersDirectDelivery: true,
        directDeliveryFeeCents: 499,
        directDeliveryUrl: 'https://order.paitoronto.com',
      },
      ownerA,
    ) as RestaurantDTO;
    assertEquals(updated.id, created.id);
    assertEquals(updated.fulfillment.restaurant.status, 'available');
    assertEquals(updated.fulfillment.takeout.status, 'available');
    assertEquals(updated.fulfillment.delivery.status, 'unavailable');
    assertEquals(updated.offersDirectDelivery, true);
    assertEquals(updated.directDeliveryFeeCents, 499);
    assertEquals(updated.directDeliveryUrl, 'https://order.paitoronto.com');

    // Update invalid URL / empty payload -> 400
    const badUrlErr = await assertRejects(
      () =>
        registry.execute(
          'update_restaurant',
          { id: created.id, directDeliveryUrl: 'ftp://invalid.example' },
          ownerA,
        ),
      AppError,
    );
    assertEquals(badUrlErr.statusCode, 400);

    const emptyUpdateErr = await assertRejects(
      () => registry.execute('update_restaurant', { id: created.id }, ownerA),
      AppError,
    );
    assertEquals(emptyUpdateErr.statusCode, 400);

    // Reset nullable fulfillment option back to null -> unspecified
    const resetFulfillment = await registry.execute(
      'update_restaurant',
      { id: created.id, offersDelivery: null },
      ownerA,
    ) as RestaurantDTO;
    // Inferred available because offersDirectDelivery is true
    assertEquals(resetFulfillment.fulfillment.delivery.status, 'available');
    assertEquals(resetFulfillment.fulfillment.delivery.inferred, true);

    // Filter list_restaurants by search and orderType
    const bySearch = await registry.execute(
      'list_restaurants',
      { search: 'harbor' },
      ownerA,
    ) as { count: number; restaurants: RestaurantDTO[] };
    assertEquals(bySearch.count, 1);
    assertEquals(bySearch.restaurants[0].id, bistro.id);

    const byOrderType = await registry.execute(
      'list_restaurants',
      { orderType: 'takeout' },
      ownerA,
    ) as { count: number; restaurants: RestaurantDTO[] };
    assertEquals(byOrderType.count, 1);
    assertEquals(byOrderType.restaurants[0].id, created.id);

    const badOrderTypeErr = await assertRejects(
      () => registry.execute('list_restaurants', { orderType: 'drone' }, ownerA),
      AppError,
    );
    assertEquals(badOrderTypeErr.statusCode, 400);

    // get_restaurant by id, exact name, fuzzy name, missing args, unknown
    const gotById = await registry.execute(
      'get_restaurant',
      { id: created.id },
      ownerA,
    ) as RestaurantDTO;
    assertEquals(gotById.id, created.id);

    const gotByFuzzy = await registry.execute(
      'get_restaurant',
      { name: 'Pai Northern' },
      ownerA,
    ) as RestaurantDTO;
    assertEquals(gotByFuzzy.id, created.id);

    const missingErr = await assertRejects(
      () => registry.execute('get_restaurant', {}, ownerA),
      AppError,
    );
    assertEquals(missingErr.statusCode, 400);

    const notFoundErr = await assertRejects(
      () => registry.execute('get_restaurant', { name: 'Nonexistent Diner' }, ownerA),
      AppError,
    );
    assertEquals(notFoundErr.statusCode, 404);

    // Delete unreferenced restaurant -> { deleted: true }
    const deleted = await registry.execute(
      'archive_or_delete_restaurant',
      { id: bistro.id },
      ownerA,
    ) as { deleted: boolean; id: string };
    assertEquals(deleted.deleted, true);

    // Create a dining order referencing Pai Northern Thai so delete archives it
    await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-20',
        mealType: 'Dinner',
        recipeName: 'Pai Northern Thai',
        diningOrder: {
          restaurantId: created.id,
          restaurantName: 'Pai Northern Thai',
          orderType: 'takeout',
          items: [{ name: 'Khao Soi', unitPriceCents: 1850, quantity: 1 }],
          charges: [{ kind: 'tax', amountCents: 240 }],
        },
      },
      'kitchen-a',
      'user-a',
    );

    // list_restaurant_orders by restaurantName
    const ordersRes = await registry.execute(
      'list_restaurant_orders',
      { restaurantName: 'Pai Northern Thai', limit: 5 },
      ownerA,
    ) as { count: number; orders: RestaurantOrderSummaryDTO[] };
    assertEquals(ordersRes.count, 1);
    assertEquals(ordersRes.orders[0].subtotalCents, 1850);

    const badLimitErr = await assertRejects(
      () =>
        registry.execute(
          'list_restaurant_orders',
          { restaurantId: created.id, limit: 0 },
          ownerA,
        ),
      AppError,
    );
    assertEquals(badLimitErr.statusCode, 400);

    // Limit > 50 is clamped safely without error
    const clampedOrders = await registry.execute(
      'list_restaurant_orders',
      { restaurantId: created.id, limit: 99 },
      ownerA,
    ) as { count: number; orders: RestaurantOrderSummaryDTO[] };
    assertEquals(clampedOrders.count, 1);

    // Referenced restaurant is archived instead of deleted
    const archived = await registry.execute(
      'archive_or_delete_restaurant',
      { id: created.id },
      ownerA,
    ) as { archived: boolean; id: string };
    assertEquals(archived.archived, true);

    const activeList = await registry.execute('list_restaurants', {}, ownerA) as {
      count: number;
    };
    assertEquals(activeList.count, 0);

    const allList = await registry.execute(
      'list_restaurants',
      { includeArchived: true },
      ownerA,
    ) as { count: number; restaurants: RestaurantDTO[] };
    assertEquals(allList.count, 1);
    assertEquals(allList.restaurants[0].archived, true);

    // Creating a restaurant whose normalized name is archived returns 409
    const archivedDupErr = await assertRejects(
      () => registry.execute('create_restaurant', { name: 'Pai Northern Thai' }, ownerA),
      AppError,
    );
    assertEquals(archivedDupErr.statusCode, 409);

    // Restore archived restaurant
    const restored = await registry.execute(
      'restore_restaurant',
      { id: created.id },
      ownerA,
    ) as RestaurantDTO;
    assertEquals(restored.archived, false);
    assertEquals(restored.id, created.id);
  } finally {
    closeDB();
  }
});

Deno.test('AI Dining Tools - restaurant dish CRUD with prices, providerPrices, search & archive', async () => {
  const db = initMigratedDB();
  try {
    seedKitchensAndUsers(db);
    const registry = createLocalRegistry();

    const restaurant = await registry.execute(
      'create_restaurant',
      { name: 'Ramen Isshin' },
      ownerA,
    ) as RestaurantDTO;

    const provider = await registry.execute(
      'create_delivery_provider',
      { name: 'Uber Eats' },
      ownerA,
    ) as DeliveryProviderDTO;

    // Create dish with prices & providerPrices using restaurantName
    const dish = await registry.execute(
      'create_restaurant_dish',
      {
        restaurantName: 'ramen isshin',
        name: 'White Sesame Tan Tan Men',
        prices: { restaurant: 1750, takeout: 1850, delivery: 2199 },
        providerPrices: { [provider.id]: 2249 },
      },
      ownerA,
    ) as RestaurantDishDTO;
    assertExists(dish.id);
    assertEquals(dish.prices.restaurant, 1750);
    assertEquals(dish.prices.takeout, 1850);
    assertEquals(dish.prices.delivery, 2199);
    assertEquals(dish.providerPrices[provider.id], 2249);

    // Invalid negative price -> 400
    const badPriceErr = await assertRejects(
      () =>
        registry.execute(
          'create_restaurant_dish',
          { restaurantId: restaurant.id, name: 'Bad Dish', prices: { takeout: -100 } },
          ownerA,
        ),
      AppError,
    );
    assertEquals(badPriceErr.statusCode, 400);

    // Create second dish for search & delete test
    const gyoza = await registry.execute(
      'create_restaurant_dish',
      { restaurantId: restaurant.id, name: 'Pork Gyoza', prices: { takeout: 850 } },
      ownerA,
    ) as RestaurantDishDTO;

    // list_restaurant_dishes with search
    const filtered = await registry.execute(
      'list_restaurant_dishes',
      { restaurantName: 'Ramen Isshin', search: 'gyoza' },
      ownerA,
    ) as { count: number; dishes: RestaurantDishDTO[] };
    assertEquals(filtered.count, 1);
    assertEquals(filtered.dishes[0].id, gyoza.id);

    // update_restaurant_dish: rename, update price, clear takeout & provider price with null
    const updatedDish = await registry.execute(
      'update_restaurant_dish',
      {
        restaurantId: restaurant.id,
        dishId: dish.id,
        name: 'Spicy White Sesame Tan Tan Men',
        prices: { restaurant: 1800, takeout: null },
        providerPrices: { [provider.id]: null },
      },
      ownerA,
    ) as RestaurantDishDTO;
    assertEquals(updatedDish.name, 'Spicy White Sesame Tan Tan Men');
    assertEquals(updatedDish.prices.restaurant, 1800);
    assertEquals(updatedDish.prices.takeout, undefined);
    assertEquals(updatedDish.prices.delivery, 2199);
    assertEquals(updatedDish.providerPrices[provider.id], undefined);

    // Delete unreferenced dish -> deleted: true
    const deletedDish = await registry.execute(
      'delete_or_archive_restaurant_dish',
      { restaurantId: restaurant.id, dishId: gyoza.id },
      ownerA,
    ) as { deleted: boolean };
    assertEquals(deletedDish.deleted, true);

    // Create order referencing Tan Tan Men so deleting archives it
    await mealPlanService.createMealPlan(
      {
        plannedDate: '2026-12-21',
        mealType: 'Lunch',
        recipeName: 'Ramen Isshin',
        diningOrder: {
          restaurantId: restaurant.id,
          restaurantName: 'Ramen Isshin',
          orderType: 'restaurant',
          items: [
            {
              dishId: dish.id,
              name: 'Spicy White Sesame Tan Tan Men',
              unitPriceCents: 1800,
              quantity: 1,
            },
          ],
        },
      },
      'kitchen-a',
      'user-a',
    );

    const archivedDish = await registry.execute(
      'delete_or_archive_restaurant_dish',
      { restaurantName: 'Ramen Isshin', dishId: dish.id },
      ownerA,
    ) as { archived: boolean };
    assertEquals(archivedDish.archived, true);

    const activeDishes = await registry.execute(
      'list_restaurant_dishes',
      { restaurantId: restaurant.id },
      ownerA,
    ) as { count: number };
    assertEquals(activeDishes.count, 0);

    const allDishes = await registry.execute(
      'list_restaurant_dishes',
      { restaurantId: restaurant.id, includeArchived: true },
      ownerA,
    ) as { count: number; dishes: RestaurantDishDTO[] };
    assertEquals(allDishes.count, 1);
    assertEquals(allDishes.dishes[0].archived, true);
  } finally {
    closeDB();
  }
});

Deno.test('AI Dining Tools - delivery provider CRUD, subscription filters, restaurant link & unlink', async () => {
  const db = initMigratedDB();
  try {
    seedKitchensAndUsers(db);
    const registry = createLocalRegistry();

    // Create providers with each subscription lifecycle state
    const doorDash = await registry.execute(
      'create_delivery_provider',
      {
        name: 'DoorDash',
        subscriptionName: 'DashPass',
        hasSubscription: true,
        subscriptionStartsOn: isoDaysFromToday(-30),
        subscriptionExpiresOn: isoDaysFromToday(60),
        subscriptionAutoRenew: true,
        defaultDeliveryFeeCents: 399,
        defaultServiceFeePercent: 10,
      },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(doorDash.subscriptionStatus, 'active');
    assertEquals(doorDash.subscriptionActive, true);

    // Case-insensitive dedup against active provider
    const dupProvider = await registry.execute(
      'create_delivery_provider',
      { name: 'doordash' },
      ownerA,
    ) as { alreadyExisted: boolean; deliveryProvider: DeliveryProviderDTO };
    assertEquals(dupProvider.alreadyExisted, true);
    assertEquals(dupProvider.deliveryProvider.id, doorDash.id);

    // Invalid date ordering -> 400
    const badDatesErr = await assertRejects(
      () =>
        registry.execute(
          'create_delivery_provider',
          {
            name: 'SkipTheDishes',
            hasSubscription: true,
            subscriptionStartsOn: '2027-05-10',
            subscriptionExpiresOn: '2027-05-01',
          },
          ownerA,
        ),
      AppError,
    );
    assertEquals(badDatesErr.statusCode, 400);

    const expiring = await registry.execute(
      'create_delivery_provider',
      {
        name: 'Uber Eats',
        subscriptionName: 'Uber One',
        hasSubscription: true,
        subscriptionExpiresOn: isoDaysFromToday(3),
        subscriptionAutoRenew: false,
      },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(expiring.subscriptionStatus, 'expiring');

    const expired = await registry.execute(
      'create_delivery_provider',
      {
        name: 'Fantuan',
        hasSubscription: true,
        subscriptionExpiresOn: isoDaysFromToday(-5),
        subscriptionAutoRenew: false,
      },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(expired.subscriptionStatus, 'expired');

    const none = await registry.execute(
      'create_delivery_provider',
      { name: 'Grubhub', hasSubscription: false },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(none.subscriptionStatus, 'none');

    // Filter by subscriptionStatus & search
    const activeOnly = await registry.execute(
      'list_delivery_providers',
      { subscriptionStatus: 'active' },
      ownerA,
    ) as { count: number; deliveryProviders: DeliveryProviderDTO[] };
    assertEquals(activeOnly.count, 1);
    assertEquals(activeOnly.deliveryProviders[0].id, doorDash.id);

    const expiringOnly = await registry.execute(
      'list_delivery_providers',
      { subscriptionStatus: 'expiring' },
      ownerA,
    ) as { count: number; deliveryProviders: DeliveryProviderDTO[] };
    assertEquals(expiringOnly.count, 1);
    assertEquals(expiringOnly.deliveryProviders[0].id, expiring.id);

    const expiredOnly = await registry.execute(
      'list_delivery_providers',
      { subscriptionStatus: 'expired' },
      ownerA,
    ) as { count: number; deliveryProviders: DeliveryProviderDTO[] };
    assertEquals(expiredOnly.count, 1);
    assertEquals(expiredOnly.deliveryProviders[0].id, expired.id);

    const noneOnly = await registry.execute(
      'list_delivery_providers',
      { subscriptionStatus: 'none', search: 'grub' },
      ownerA,
    ) as { count: number; deliveryProviders: DeliveryProviderDTO[] };
    assertEquals(noneOnly.count, 1);
    assertEquals(noneOnly.deliveryProviders[0].id, none.id);

    const badStatusErr = await assertRejects(
      () => registry.execute('list_delivery_providers', { subscriptionStatus: 'paused' }, ownerA),
      AppError,
    );
    assertEquals(badStatusErr.statusCode, 400);

    // get_delivery_provider by name & id
    const gotProvider = await registry.execute(
      'get_delivery_provider',
      { name: 'uber eats' },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(gotProvider.id, expiring.id);

    // update_delivery_provider by providerName
    const updatedProvider = await registry.execute(
      'update_delivery_provider',
      {
        providerName: 'Grubhub',
        defaultDeliveryFeeCents: 299,
        defaultServiceFeePercent: 8.5,
      },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(updatedProvider.id, none.id);
    assertEquals(updatedProvider.defaultDeliveryFeeCents, 299);
    assertEquals(updatedProvider.defaultServiceFeePercent, 8.5);

    // Link restaurant <-> delivery provider by names
    await registry.execute('create_restaurant', { name: 'Sushi Gen' }, ownerA);
    const linked = await registry.execute(
      'link_restaurant_delivery_provider',
      {
        restaurantName: 'Sushi Gen',
        providerName: 'DoorDash',
        deliveryFeeCents: 499,
        waivedBySubscription: true,
        waiverMinSubtotalCents: 1500,
        menuUrl: 'https://www.doordash.com/store/sushi-gen',
      },
      ownerA,
    ) as {
      providerName: string;
      deliveryFeeCents: number;
      effectiveDeliveryFeeCents: number;
      waivedBySubscription: boolean;
      waiverMinSubtotalCents: number;
      menuUrl: string;
    };
    assertEquals(linked.providerName, 'DoorDash');
    assertEquals(linked.deliveryFeeCents, 499);
    assertEquals(linked.effectiveDeliveryFeeCents, 0);
    assertEquals(linked.waivedBySubscription, true);
    assertEquals(linked.waiverMinSubtotalCents, 1500);
    assertEquals(linked.menuUrl, 'https://www.doordash.com/store/sushi-gen');

    // Invalid link menuUrl -> 400
    const badMenuUrlErr = await assertRejects(
      () =>
        registry.execute(
          'link_restaurant_delivery_provider',
          { restaurantName: 'Sushi Gen', providerName: 'DoorDash', menuUrl: 'javascript:alert(1)' },
          ownerA,
        ),
      AppError,
    );
    assertEquals(badMenuUrlErr.statusCode, 400);

    // Deleting a linked provider archives it
    const archivedProvider = await registry.execute(
      'archive_or_delete_delivery_provider',
      { id: doorDash.id },
      ownerA,
    ) as { archived: boolean };
    assertEquals(archivedProvider.archived, true);

    const activeProviders = await registry.execute(
      'list_delivery_providers',
      {},
      ownerA,
    ) as { count: number };
    assertEquals(activeProviders.count, 3);

    const restoredProvider = await registry.execute(
      'restore_delivery_provider',
      { id: doorDash.id },
      ownerA,
    ) as DeliveryProviderDTO;
    assertEquals(restoredProvider.archived, false);

    // Unlink restaurant <-> delivery provider by names
    const unlinked = await registry.execute(
      'unlink_restaurant_delivery_provider',
      { restaurantName: 'Sushi Gen', providerName: 'DoorDash' },
      ownerA,
    ) as { removed: boolean };
    assertEquals(unlinked.removed, true);

    // Unlinking again throws 404
    const missingLinkErr = await assertRejects(
      () =>
        registry.execute(
          'unlink_restaurant_delivery_provider',
          { restaurantName: 'Sushi Gen', providerName: 'DoorDash' },
          ownerA,
        ),
      AppError,
    );
    assertEquals(missingLinkErr.statusCode, 404);

    // Now DoorDash is unlinked -> delete removes it permanently
    const deletedProvider = await registry.execute(
      'archive_or_delete_delivery_provider',
      { id: doorDash.id },
      ownerA,
    ) as { deleted: boolean };
    assertEquals(deletedProvider.deleted, true);
  } finally {
    closeDB();
  }
});

Deno.test('AI Dining Tools - RBAC, PAT scopes, destructive approval, and kitchen tenancy isolation', async () => {
  const db = initMigratedDB();
  try {
    seedKitchensAndUsers(db);
    const registry = createLocalRegistry();

    const rA = await registry.execute(
      'create_restaurant',
      { name: 'Kitchen A Cafe' },
      ownerA,
    ) as RestaurantDTO;
    const pA = await registry.execute(
      'create_delivery_provider',
      { name: 'Kitchen A Courier' },
      ownerA,
    ) as DeliveryProviderDTO;

    // Viewer: can read, blocked on write & destructive
    const viewerCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'viewer',
      authType: 'jwt',
    };
    const viewerList = await registry.execute('list_restaurants', {}, viewerCtx) as {
      count: number;
    };
    assertEquals(viewerList.count, 1);

    const viewerWriteErr = await assertRejects(
      () => registry.execute('create_restaurant', { name: 'Blocked' }, viewerCtx),
      AppError,
    );
    assertEquals(viewerWriteErr.statusCode, 403);

    const viewerDestructiveErr = await assertRejects(
      () => registry.execute('archive_or_delete_restaurant', { id: rA.id }, viewerCtx),
      AppError,
    );
    assertEquals(viewerDestructiveErr.statusCode, 403);

    // PAT read: blocked on write
    const patReadCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'editor',
      authType: 'pat',
      tokenScope: 'read',
    };
    const patReadWriteErr = await assertRejects(
      () => registry.execute('create_delivery_provider', { name: 'Blocked' }, patReadCtx),
      AppError,
    );
    assertEquals(patReadWriteErr.statusCode, 403);

    // PAT read_write: allowed write, blocked destructive
    const patWriteCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'editor',
      authType: 'pat',
      tokenScope: 'read_write',
    };
    const linkedByPat = await registry.execute(
      'link_restaurant_delivery_provider',
      { restaurantId: rA.id, providerId: pA.id },
      patWriteCtx,
    ) as { providerId: string };
    assertEquals(linkedByPat.providerId, pA.id);

    const patDestructiveErr = await assertRejects(
      () =>
        registry.execute(
          'unlink_restaurant_delivery_provider',
          { restaurantId: rA.id, providerId: pA.id },
          patWriteCtx,
        ),
      AppError,
    );
    assertEquals(patDestructiveErr.statusCode, 403);

    // JWT unapproved: blocked destructive
    const jwtUnapprovedCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'jwt',
      destructiveApproved: false,
    };
    const unapprovedErr = await assertRejects(
      () =>
        registry.execute(
          'unlink_restaurant_delivery_provider',
          { restaurantId: rA.id, providerId: pA.id },
          jwtUnapprovedCtx,
        ),
      AppError,
    );
    assertEquals(unapprovedErr.statusCode, 403);

    // PAT read_write_destructive: allowed destructive
    const patFullCtx: ToolExecutionContext = {
      kitchenId: 'kitchen-a',
      userId: 'user-a',
      kitchenRole: 'owner',
      authType: 'pat',
      tokenScope: 'read_write_destructive',
    };
    const unlinkedByPat = await registry.execute(
      'unlink_restaurant_delivery_provider',
      { restaurantId: rA.id, providerId: pA.id },
      patFullCtx,
    ) as { removed: boolean };
    assertEquals(unlinkedByPat.removed, true);

    // Kitchen B isolation: cannot see or mutate Kitchen A's restaurant or provider
    const listB = await registry.execute('list_restaurants', {}, ownerB) as { count: number };
    assertEquals(listB.count, 0);

    const listProvidersB = await registry.execute('list_delivery_providers', {}, ownerB) as {
      count: number;
    };
    assertEquals(listProvidersB.count, 0);

    const crossGetErr = await assertRejects(
      () => registry.execute('get_restaurant', { id: rA.id }, ownerB),
      AppError,
    );
    assertEquals(crossGetErr.statusCode, 404);

    const crossUpdateErr = await assertRejects(
      () => registry.execute('update_restaurant', { id: rA.id, name: 'Hijacked' }, ownerB),
      AppError,
    );
    assertEquals(crossUpdateErr.statusCode, 404);

    const crossDeleteErr = await assertRejects(
      () => registry.execute('archive_or_delete_restaurant', { id: rA.id }, ownerB),
      AppError,
    );
    assertEquals(crossDeleteErr.statusCode, 404);

    const crossProviderErr = await assertRejects(
      () => registry.execute('get_delivery_provider', { id: pA.id }, ownerB),
      AppError,
    );
    assertEquals(crossProviderErr.statusCode, 404);

    const crossLinkErr = await assertRejects(
      () =>
        registry.execute(
          'link_restaurant_delivery_provider',
          { restaurantId: rA.id, providerId: pA.id },
          ownerB,
        ),
      AppError,
    );
    assertEquals(crossLinkErr.statusCode, 404);
  } finally {
    closeDB();
  }
});
