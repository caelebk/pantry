import { initMigratedDB } from './helpers/test-db-path.ts';
import { assert, assertEquals } from '@std/assert';
import app from '../src/app.ts';
import { DEFAULT_INGREDIENT_CATEGORIES } from '../src/constants/default-ingredient-categories.ts';
import { closeDB } from '../src/db/client.ts';

async function signupAndGetToken(email: string, fullName: string, password = 'Password123!') {
  const res = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, fullName }),
  });
  assertEquals(res.status, 201);
  const body = await res.json();
  return body.data.accessToken as string;
}

async function createKitchen(token: string, name: string) {
  const res = await app.request('/api/v1/kitchens', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name }),
  });
  assertEquals(res.status, 201);
  const body = await res.json();
  return body.data.id as string;
}

Deno.test('IngredientCategories API - seeding, kitchen isolation, CRUD, safe delete, and RBAC', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  try {
    const suffix = Date.now();
    const ownerToken = await signupAndGetToken(`cat_owner_${suffix}@pantry.app`, 'Category Owner');
    const viewerEmail = `cat_viewer_${suffix}@pantry.app`;
    const viewerToken = await signupAndGetToken(viewerEmail, 'Category Viewer');

    const kitchenAId = await createKitchen(ownerToken, 'Kitchen Alpha');
    const kitchenBId = await createKitchen(ownerToken, 'Kitchen Beta');

    const headersA = {
      'Authorization': `Bearer ${ownerToken}`,
      'X-Kitchen-Id': kitchenAId,
      'Content-Type': 'application/json',
    };
    const headersB = {
      'Authorization': `Bearer ${ownerToken}`,
      'X-Kitchen-Id': kitchenBId,
      'Content-Type': 'application/json',
    };

    // 1. Default 9 categories are seeded on kitchen creation
    const listARes = await app.request('/api/v1/ingredient-categories', {
      method: 'GET',
      headers: headersA,
    });
    assertEquals(listARes.status, 200);
    const listABody = await listARes.json();
    assertEquals(listABody.data.length, DEFAULT_INGREDIENT_CATEGORIES.length);

    const listBRes = await app.request('/api/v1/ingredient-categories', {
      method: 'GET',
      headers: headersB,
    });
    assertEquals(listBRes.status, 200);
    const listBBody = await listBRes.json();
    assertEquals(listBBody.data.length, DEFAULT_INGREDIENT_CATEGORIES.length);

    // 2. POST create validation (400)
    const badNameRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'A' }),
    });
    assertEquals(badNameRes.status, 400);

    const badColorRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'Ferments', color: 'not-a-hex' }),
    });
    assertEquals(badColorRes.status, 400);

    const badDescRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'Ferments', description: 'x'.repeat(241) }),
    });
    assertEquals(badDescRes.status, 400);

    const badIconRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'Ferments', icon: 'x'.repeat(17) }),
    });
    assertEquals(badIconRes.status, 400);

    // 3. POST create success (201) + duplicate in same kitchen (409)
    const createRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Ferments',
        icon: '🫙',
        color: '#8b5cf6',
        description: 'Pickled and fermented foods.',
      }),
    });
    assertEquals(createRes.status, 201);
    const created = (await createRes.json()).data as {
      id: number;
      name: string;
      icon?: string;
      color?: string;
      description?: string;
    };
    assertEquals(created.name, 'Ferments');
    assertEquals(created.icon, '🫙');
    assertEquals(created.color, '#8b5cf6');
    assertEquals(created.description, 'Pickled and fermented foods.');

    const dupRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'Ferments' }),
    });
    assertEquals(dupRes.status, 409);

    // 4. Kitchen isolation: Kitchen B cannot see or fetch Kitchen A's category
    const listBAfterRes = await app.request('/api/v1/ingredient-categories', {
      method: 'GET',
      headers: headersB,
    });
    const listBAfter = (await listBAfterRes.json()).data as Array<{ id: number; name: string }>;
    assert(!listBAfter.some((c) => c.name === 'Ferments'));

    const crossGetRes = await app.request(`/api/v1/ingredient-categories/${created.id}`, {
      method: 'GET',
      headers: headersB,
    });
    assertEquals(crossGetRes.status, 404);

    // Same name in Kitchen B is allowed
    const createBRes = await app.request('/api/v1/ingredient-categories', {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ name: 'Ferments' }),
    });
    assertEquals(createBRes.status, 201);

    // 5. PUT update + 404 + 409
    const updateRes = await app.request(`/api/v1/ingredient-categories/${created.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        name: 'Fermented Goods',
        description: null,
        color: '#22c55e',
      }),
    });
    assertEquals(updateRes.status, 200);
    const updated = (await updateRes.json()).data as {
      id: number;
      name: string;
      icon?: string;
      color?: string;
      description?: string;
    };
    assertEquals(updated.name, 'Fermented Goods');
    assertEquals(updated.color, '#22c55e');
    assertEquals(updated.icon, '🫙');
    assertEquals(updated.description, undefined);

    const updateNotFoundRes = await app.request(`/api/v1/ingredient-categories/${created.id}`, {
      method: 'PUT',
      headers: headersB,
      body: JSON.stringify({ name: 'Hijack' }),
    });
    assertEquals(updateNotFoundRes.status, 404);

    const updateDupRes = await app.request(`/api/v1/ingredient-categories/${created.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ name: 'Produce' }),
    });
    assertEquals(updateDupRes.status, 409);

    // 6. RBAC: invite viewer into Kitchen A; viewer can GET, cannot POST/PUT/DELETE
    const inviteRes = await app.request(`/api/v1/kitchens/${kitchenAId}/members`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
    });
    assertEquals(inviteRes.status, 201);

    const viewerHeaders = {
      'Authorization': `Bearer ${viewerToken}`,
      'X-Kitchen-Id': kitchenAId,
      'Content-Type': 'application/json',
    };
    assertEquals(
      (await app.request('/api/v1/ingredient-categories', {
        method: 'GET',
        headers: viewerHeaders,
      })).status,
      200,
    );
    assertEquals(
      (await app.request('/api/v1/ingredient-categories', {
        method: 'POST',
        headers: viewerHeaders,
        body: JSON.stringify({ name: 'Viewer Category' }),
      })).status,
      403,
    );
    assertEquals(
      (await app.request(`/api/v1/ingredient-categories/${created.id}`, {
        method: 'PUT',
        headers: viewerHeaders,
        body: JSON.stringify({ name: 'Viewer Rename' }),
      })).status,
      403,
    );
    assertEquals(
      (await app.request(`/api/v1/ingredient-categories/${created.id}`, {
        method: 'DELETE',
        headers: viewerHeaders,
      })).status,
      403,
    );

    // 7. DELETE safely unclassifies child groups without deleting groups or ingredients
    const createGroupRes = await app.request('/api/v1/ingredient-groups', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Kimchi & Kraut',
        ingredientCategoryId: created.id,
      }),
    });
    assertEquals(createGroupRes.status, 201);
    const groupId = (await createGroupRes.json()).data.id as number;

    const unitRow = db.prepare('SELECT id FROM units LIMIT 1').get() as { id: number } | undefined;
    let unitId = unitRow?.id;
    if (!unitId) {
      db.prepare(
        "INSERT INTO units (name, short_name, type, to_base_factor) VALUES ('gram', 'g', 'weight', 1)",
      ).run();
      unitId = (db.prepare('SELECT id FROM units LIMIT 1').get() as { id: number }).id;
    }

    const createIngredientRes = await app.request('/api/v1/ingredients', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Napa Kimchi',
        ingredientGroupId: groupId,
        defaultUnitId: unitId,
      }),
    });
    assertEquals(createIngredientRes.status, 200);
    const ingredientId = (await createIngredientRes.json()).data.id as string;

    const deleteRes = await app.request(`/api/v1/ingredient-categories/${created.id}`, {
      method: 'DELETE',
      headers: headersA,
    });
    assertEquals(deleteRes.status, 200);
    const deleteBody = await deleteRes.json();
    assertEquals(deleteBody.data, { deleted: true });

    // Group still exists with null ingredientCategoryId
    const getGroupRes = await app.request(`/api/v1/ingredient-groups/${groupId}`, {
      method: 'GET',
      headers: headersA,
    });
    assertEquals(getGroupRes.status, 200);
    const groupData = (await getGroupRes.json()).data as {
      id: number;
      name: string;
      ingredientCategoryId?: number;
    };
    assertEquals(groupData.name, 'Kimchi & Kraut');
    assertEquals(groupData.ingredientCategoryId, undefined);

    // Ingredient still exists
    const getIngredientRes = await app.request(`/api/v1/ingredients/${ingredientId}`, {
      method: 'GET',
      headers: headersA,
    });
    assertEquals(getIngredientRes.status, 200);
    assertEquals((await getIngredientRes.json()).data.name, 'Napa Kimchi');

    // Deleting again -> 404
    const deleteAgainRes = await app.request(`/api/v1/ingredient-categories/${created.id}`, {
      method: 'DELETE',
      headers: headersA,
    });
    assertEquals(deleteAgainRes.status, 404);
  } finally {
    closeDB();
  }
});
