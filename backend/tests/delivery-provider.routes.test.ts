import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals } from '@std/assert';
import app from '../src/app.ts';

initMigratedDB();

async function setupAuthHeaders(): Promise<Record<string, string>> {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const signup = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `dp_owner_${suffix}@pantry.app`,
      password: 'Password123!',
      fullName: 'DP Owner',
    }),
  });
  const token = (await signup.json()).data.accessToken as string;
  const createKitchen = await app.request('/api/v1/kitchens', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `DP Kitchen ${suffix}` }),
  });
  const kitchenId = (await createKitchen.json()).data.id as string;
  return {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
    'x-kitchen-id': kitchenId,
  };
}

Deno.test('delivery providers routes CRUD and restaurant linking', async () => {
  const headers = await setupAuthHeaders();

  // Create provider
  const createRes = await app.request('/api/v1/delivery-providers', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: 'SkipTheDishes',
      subscriptionName: 'Skip+',
      hasSubscription: true,
      defaultDeliveryFeeCents: 299,
    }),
  });
  assertEquals(createRes.status, 201);
  const createdJson = await createRes.json();
  const providerId = createdJson.data.id;

  // List providers
  const listRes = await app.request('/api/v1/delivery-providers', { headers });
  assertEquals(listRes.status, 200);
  const listJson = await listRes.json();
  assertEquals(listJson.data.length >= 1, true);

  // Create restaurant and update fulfillment
  const restRes = await app.request('/api/v1/restaurants', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'Sushi Spot' }),
  });
  assertEquals(restRes.status, 201);
  const restJson = await restRes.json();
  const restId = restJson.data.id;

  const patchRestRes = await app.request(`/api/v1/restaurants/${restId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      offersDineIn: false,
      offersTakeout: true,
      offersDelivery: true,
    }),
  });
  assertEquals(patchRestRes.status, 200);
  const patchedRest = await patchRestRes.json();
  assertEquals(patchedRest.data.fulfillment.restaurant.status, 'unavailable');
  assertEquals(patchedRest.data.fulfillment.takeout.status, 'available');

  // Link provider to restaurant
  const linkRes = await app.request(
    `/api/v1/restaurants/${restId}/delivery-providers/${providerId}`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        deliveryFeeCents: 399,
        waivedBySubscription: true,
      }),
    },
  );
  assertEquals(linkRes.status, 200);
  const linkJson = await linkRes.json();
  assertEquals(linkJson.data.effectiveDeliveryFeeCents, 0);

  // Unlink provider
  const unlinkRes = await app.request(
    `/api/v1/restaurants/${restId}/delivery-providers/${providerId}`,
    { method: 'DELETE', headers },
  );
  assertEquals(unlinkRes.status, 200);

  // Validation error on bad date ordering
  const badRes = await app.request('/api/v1/delivery-providers', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: 'Bad Dates',
      hasSubscription: true,
      subscriptionStartsOn: '2027-06-01',
      subscriptionExpiresOn: '2027-01-01',
    }),
  });
  assertEquals(badRes.status, 400);
});
