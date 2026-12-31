import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';

async function setupKitchenAndUsers() {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const password = 'Password123!';

  const ownerSignup = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `rest_owner_${suffix}@pantry.app`,
      password,
      fullName: 'Rest Owner',
    }),
  });
  const ownerToken = (await ownerSignup.json()).data.accessToken as string;

  const createKitchen = await app.request('/api/v1/kitchens', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `Dining Kitchen ${suffix}` }),
  });
  const kitchenId = (await createKitchen.json()).data.id as string;

  const viewerEmail = `rest_viewer_${suffix}@pantry.app`;
  await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, password, fullName: 'Rest Viewer' }),
  });
  const viewerLogin = await app.request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, password }),
  });
  const viewerToken = (await viewerLogin.json()).data.accessToken as string;

  await app.request(`/api/v1/kitchens/${kitchenId}/members`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
  });

  // Second kitchen for isolation tests
  const otherKitchenRes = await app.request('/api/v1/kitchens', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `Other Kitchen ${suffix}` }),
  });
  const otherKitchenId = (await otherKitchenRes.json()).data.id as string;

  return {
    ownerHeaders: {
      'Authorization': `Bearer ${ownerToken}`,
      'X-Kitchen-Id': kitchenId,
      'Content-Type': 'application/json',
    },
    otherKitchenHeaders: {
      'Authorization': `Bearer ${ownerToken}`,
      'X-Kitchen-Id': otherKitchenId,
      'Content-Type': 'application/json',
    },
    viewerHeaders: {
      'Authorization': `Bearer ${viewerToken}`,
      'X-Kitchen-Id': kitchenId,
      'Content-Type': 'application/json',
    },
  };
}

Deno.test('Restaurants & Meal Plans Dining API - full round trip, dishes, orders, archive/restore, isolation, and viewer 403', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  try {
    const { ownerHeaders, otherKitchenHeaders, viewerHeaders } = await setupKitchenAndUsers();

    // Create restaurant
    const createRes = await app.request('/api/v1/restaurants', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Pai Northern Thai' }),
    });
    assertEquals(createRes.status, 201);
    const pai = (await createRes.json()).data;
    assertEquals(pai.name, 'Pai Northern Thai');
    assertEquals(pai.dishCount, 0);
    assertEquals(pai.orderCount, 0);

    // Duplicate restaurant -> 409
    const dupRes = await app.request('/api/v1/restaurants', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'pai northern thai' }),
    });
    assertEquals(dupRes.status, 409);

    // Invalid body -> 400
    const badRes = await app.request('/api/v1/restaurants', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: '   ' }),
    });
    assertEquals(badRes.status, 400);

    // Create dish
    const dishRes = await app.request(`/api/v1/restaurants/${pai.id}/dishes`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Khao Soi', prices: { restaurant: 1650 } }),
    });
    assertEquals(dishRes.status, 201);
    const khaoSoi = (await dishRes.json()).data;

    // Duplicate dish -> 409
    const dupDishRes = await app.request(`/api/v1/restaurants/${pai.id}/dishes`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'khao soi' }),
    });
    assertEquals(dupDishRes.status, 409);

    // Update dish price for takeout
    const updDishRes = await app.request(`/api/v1/restaurants/${pai.id}/dishes/${khaoSoi.id}`, {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({ prices: { takeout: 1700 } }),
    });
    assertEquals(updDishRes.status, 200);
    assertEquals((await updDishRes.json()).data.prices, { restaurant: 1650, takeout: 1700 });

    // Create nested diningOrder meal plan
    const mpRes = await app.request('/api/v1/meal-plans', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        plannedDate: '2026-12-18',
        mealType: 'Dinner',
        diningOrder: {
          restaurantId: pai.id,
          restaurantName: 'Pai Northern Thai',
          orderType: 'delivery',
          items: [{ dishId: khaoSoi.id, name: 'Khao Soi', unitPriceCents: 1800, quantity: 2 }],
          charges: [
            { kind: 'discount', label: 'Promo', amountCents: 500 },
            { kind: 'tax', label: 'GST', amountCents: 270 },
            { kind: 'tip', amountCents: 465, ratePercent: 15 },
          ],
        },
      }),
    });
    assertEquals(mpRes.status, 201);
    const mp = (await mpRes.json()).data;
    assertEquals(mp.recipeName, 'Pai Northern Thai');
    assertEquals(mp.diningOrder.subtotalCents, 3600);
    assertEquals(mp.diningOrder.chargesCents, 235);
    assertEquals(mp.diningOrder.totalCents, 3835);

    // Dish prices now include delivery without overwriting restaurant/takeout
    const dishesListRes = await app.request(`/api/v1/restaurants/${pai.id}/dishes`, {
      method: 'GET',
      headers: ownerHeaders,
    });
    assertEquals(dishesListRes.status, 200);
    assertEquals((await dishesListRes.json()).data[0].prices, {
      restaurant: 1650,
      takeout: 1700,
      delivery: 1800,
    });

    // GET /restaurants/:id/orders
    const ordersRes = await app.request(`/api/v1/restaurants/${pai.id}/orders?limit=5`, {
      method: 'GET',
      headers: ownerHeaders,
    });
    assertEquals(ordersRes.status, 200);
    const orders = (await ordersRes.json()).data;
    assertEquals(orders.length, 1);
    assertEquals(orders[0].mealPlanId, mp.id);
    assertEquals(orders[0].plannedDate, '2026-12-18');
    assertEquals(orders[0].mealType, 'Dinner');

    // Archive referenced restaurant -> { archived: true }
    const archRes = await app.request(`/api/v1/restaurants/${pai.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    assertEquals(archRes.status, 200);
    assertEquals((await archRes.json()).data, { archived: true });

    // Hidden unless includeArchived=true
    const activeList = (await (await app.request('/api/v1/restaurants', {
      headers: ownerHeaders,
    })).json()).data;
    assertEquals(activeList.length, 0);
    const allList = (await (await app.request('/api/v1/restaurants?includeArchived=true', {
      headers: ownerHeaders,
    })).json()).data;
    assertEquals(allList.length, 1);
    assertEquals(allList[0].archived, true);

    // Restore
    const restoreRes = await app.request(`/api/v1/restaurants/${pai.id}/restore`, {
      method: 'POST',
      headers: ownerHeaders,
    });
    assertEquals(restoreRes.status, 200);
    assertEquals((await restoreRes.json()).data.archived, false);

    // Archive referenced dish -> { archived: true }
    const archDishRes = await app.request(`/api/v1/restaurants/${pai.id}/dishes/${khaoSoi.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    assertEquals(archDishRes.status, 200);
    assertEquals((await archDishRes.json()).data, { archived: true });

    // Cross-kitchen isolation -> 404
    assertEquals(
      (await app.request(`/api/v1/restaurants/${pai.id}`, { headers: otherKitchenHeaders })).status,
      404,
    );
    assertEquals(
      (await app.request(`/api/v1/restaurants/${pai.id}/orders`, { headers: otherKitchenHeaders }))
        .status,
      404,
    );
    assertEquals(
      (await app.request(`/api/v1/restaurants/${pai.id}/dishes`, { headers: otherKitchenHeaders }))
        .status,
      404,
    );
    assertEquals(
      (await app.request(`/api/v1/restaurants/${pai.id}`, {
        method: 'DELETE',
        headers: otherKitchenHeaders,
      })).status,
      404,
    );

    // Viewer can read but gets 403 on ALL writes
    assertEquals(
      (await app.request('/api/v1/restaurants', { headers: viewerHeaders })).status,
      200,
    );
    assertEquals(
      (await app.request(`/api/v1/restaurants/${pai.id}/orders`, { headers: viewerHeaders }))
        .status,
      200,
    );
    assertEquals(
      (await app.request(`/api/v1/restaurants/${pai.id}/dishes`, { headers: viewerHeaders }))
        .status,
      200,
    );

    const writeChecks: Array<[string, string, unknown?]> = [
      ['POST', '/api/v1/restaurants', { name: 'Forbidden' }],
      ['PUT', `/api/v1/restaurants/${pai.id}`, { name: 'Renamed' }],
      ['DELETE', `/api/v1/restaurants/${pai.id}`],
      ['POST', `/api/v1/restaurants/${pai.id}/restore`],
      ['POST', `/api/v1/restaurants/${pai.id}/dishes`, { name: 'Dish' }],
      ['PUT', `/api/v1/restaurants/${pai.id}/dishes/${khaoSoi.id}`, { name: 'Dish2' }],
      ['DELETE', `/api/v1/restaurants/${pai.id}/dishes/${khaoSoi.id}`],
    ];
    for (const [method, path, body] of writeChecks) {
      const res = await app.request(path, {
        method,
        headers: viewerHeaders,
        body: body ? JSON.stringify(body) : undefined,
      });
      assertEquals(res.status, 403, `Expected 403 for viewer ${method} ${path}`);
    }

    // Delete meal plan cascades to dining order
    assertEquals(
      (await app.request(`/api/v1/meal-plans/${mp.id}`, {
        method: 'DELETE',
        headers: ownerHeaders,
      })).status,
      200,
    );
    const remainingOrders = (await (await app.request(`/api/v1/restaurants/${pai.id}/orders`, {
      headers: ownerHeaders,
    })).json()).data;
    assertEquals(remainingOrders.length, 0);

    // Unreferenced restaurant -> { deleted: true }
    const delRestRes = await app.request(`/api/v1/restaurants/${pai.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    assertEquals(delRestRes.status, 200);
    assertEquals((await delRestRes.json()).data, { deleted: true });
  } finally {
    closeDB();
  }
});
