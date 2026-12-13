import { assert, assertEquals, assertExists } from '@std/assert';
import { existsSync } from 'node:fs';
import { join } from '@std/path';

const tempRootDir = await Deno.makeTempDir({ prefix: 'pantry_media_routes_' });
const tempUploadsDir = join(tempRootDir, 'uploads');
await Deno.mkdir(tempUploadsDir, { recursive: true });
Deno.env.set('DB_PATH', join(tempRootDir, 'test.db'));
Deno.env.set('UPLOADS_DIR', tempUploadsDir);

const { initMigratedDB } = await import('./helpers/test-db-path.ts');
const { default: app } = await import('../src/app.ts');
const { closeDB } = await import('../src/db/client.ts');

function makeJpegBytes(size = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  return bytes;
}

function makePngBytes(size = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return bytes;
}

async function createUserAndKitchen(email: string, fullName: string) {
  const res = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Password123!', fullName }),
  });
  assertEquals(res.status, 201);
  const body = await res.json();
  return {
    token: body.data.accessToken as string,
    kitchenId: body.data.user.primaryKitchenId as string,
    userId: body.data.user.id as string,
  };
}

Deno.test(
  'Media API - upload, stream with security headers, kitchen isolation, RBAC, and delete',
  async () => {
    const db = initMigratedDB();
    db.exec('DELETE FROM auth_rate_limits;');

    try {
      const suffix = Date.now();
      const ownerA = await createUserAndKitchen(`media_a_${suffix}@pantry.app`, 'Owner A');
      const ownerB = await createUserAndKitchen(`media_b_${suffix}@pantry.app`, 'Owner B');
      const viewerA = await createUserAndKitchen(`media_v_${suffix}@pantry.app`, 'Viewer A');

      // Invite viewerA to kitchen A with role 'viewer'
      const inviteRes = await app.request(`/api/v1/kitchens/${ownerA.kitchenId}/members`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: `media_v_${suffix}@pantry.app`, role: 'viewer' }),
      });
      assertEquals(inviteRes.status, 201);

      // 1. Unauthenticated / invalid token request fails (401)
      const badAuthGet = await app.request('/api/v1/media/123e4567-e89b-12d3-a456-426614174000', {
        headers: { Authorization: 'Bearer invalid-token' },
      });
      assertEquals(badAuthGet.status, 401);

      // Invalid UUID on GET / DELETE returns 400
      const invalidIdGet = await app.request('/api/v1/media/not-a-uuid', {
        headers: { Authorization: `Bearer ${ownerA.token}` },
      });
      assertEquals(invalidIdGet.status, 400);

      // 2. Viewer cannot upload media (403)
      const viewerForm = new FormData();
      viewerForm.append(
        'file',
        new File([makeJpegBytes()], 'viewer.jpg', { type: 'image/jpeg' }),
      );
      const viewerPost = await app.request('/api/v1/media', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${viewerA.token}`,
          'X-Kitchen-Id': ownerA.kitchenId,
        },
        body: viewerForm,
      });
      assertEquals(viewerPost.status, 403);

      // 3. Owner A uploads a >1MB (2MB) JPEG to prove 6MB media body limit works while default routes keep 1MB
      const largeValidBytes = makeJpegBytes(2 * 1024 * 1024);
      const ownerForm = new FormData();
      ownerForm.append('file', new File([largeValidBytes], 'dish.jpg', { type: 'image/jpeg' }));
      const uploadRes = await app.request('/api/v1/media', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'X-Kitchen-Id': ownerA.kitchenId,
        },
        body: ownerForm,
      });
      assertEquals(uploadRes.status, 201);
      const uploadJson = await uploadRes.json();
      assertEquals(uploadJson.status, 'success');
      const mediaId = uploadJson.data.id as string;
      assertExists(mediaId);
      assertEquals(uploadJson.data.url, `/api/v1/media/${mediaId}`);
      assertEquals(uploadJson.data.mimeType, 'image/jpeg');
      assertEquals(uploadJson.data.byteSize, largeValidBytes.byteLength);
      assertExists(uploadJson.data.createdAt);
      assert(existsSync(join(tempUploadsDir, ownerA.kitchenId, `${mediaId}.jpg`)));

      // Verify non-media routes still enforce 1MB limit
      const oversizedRecipeRes = await app.request('/api/v1/recipes', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Big', description: 'x'.repeat(1024 * 1024 + 500) }),
      });
      assertEquals(oversizedRecipeRes.status, 413);

      // 4. Reject spoofed magic bytes
      const spoofForm = new FormData();
      spoofForm.append(
        'file',
        new File([new TextEncoder().encode('not real png')], 'bad.png', { type: 'image/png' }),
      );
      const spoofRes = await app.request('/api/v1/media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerA.token}` },
        body: spoofForm,
      });
      assertEquals(spoofRes.status, 400);

      // 5. Viewer in Kitchen A CAN GET the media with required headers
      const viewerGet = await app.request(`/api/v1/media/${mediaId}`, {
        headers: {
          Authorization: `Bearer ${viewerA.token}`,
          'X-Kitchen-Id': ownerA.kitchenId,
        },
      });
      assertEquals(viewerGet.status, 200);
      assertEquals(viewerGet.headers.get('Content-Type'), 'image/jpeg');
      assertEquals(viewerGet.headers.get('Cache-Control'), 'private, max-age=86400');
      assertEquals(viewerGet.headers.get('X-Content-Type-Options'), 'nosniff');
      const streamedBytes = new Uint8Array(await viewerGet.arrayBuffer());
      assertEquals(streamedBytes.byteLength, largeValidBytes.byteLength);

      // 6. Owner B (different kitchen) gets 404 on GET and DELETE
      const crossKitchenGet = await app.request(`/api/v1/media/${mediaId}`, {
        headers: { Authorization: `Bearer ${ownerB.token}` },
      });
      assertEquals(crossKitchenGet.status, 404);
      const crossKitchenDel = await app.request(`/api/v1/media/${mediaId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerB.token}` },
      });
      assertEquals(crossKitchenDel.status, 404);

      // 7. Viewer in Kitchen A CANNOT DELETE (403)
      const viewerDel = await app.request(`/api/v1/media/${mediaId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${viewerA.token}`,
          'X-Kitchen-Id': ownerA.kitchenId,
        },
      });
      assertEquals(viewerDel.status, 403);

      // 8. Owner A CAN attach photoId to recipe and ingredient item, and reject Owner B's photoId
      const pngFormB = new FormData();
      pngFormB.append('file', new File([makePngBytes()], 'b.png', { type: 'image/png' }));
      const uploadB = await app.request('/api/v1/media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerB.token}` },
        body: pngFormB,
      });
      assertEquals(uploadB.status, 201);
      const mediaIdB = (await uploadB.json()).data.id as string;

      // Cross-kitchen photoId rejected on recipe create
      const badRecipe = await app.request('/api/v1/recipes', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Cross Kitchen Dish', photoId: mediaIdB }),
      });
      assertEquals(badRecipe.status, 400);

      // Valid photoId accepted on recipe create & returned as photoId + photoUrl
      const goodRecipe = await app.request('/api/v1/recipes', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Photo Pasta', photoId: mediaId }),
      });
      assertEquals(goodRecipe.status, 201);
      const createdRecipe = (await goodRecipe.json()).data;
      assertEquals(createdRecipe.photoId, mediaId);
      assertEquals(createdRecipe.photoUrl, `/api/v1/media/${mediaId}`);

      // Seed unit & location for ingredient item creation
      db.prepare(
        `INSERT OR IGNORE INTO units (id, name, short_name, type, to_base_factor) VALUES (1, 'Piece', 'pcs', 'count', 1)`,
      ).run();
      db.prepare(`INSERT OR IGNORE INTO locations (id, name) VALUES (1, 'Fridge')`).run();

      // Cross-kitchen photoId rejected on ingredient item create
      const badItem = await app.request('/api/v1/ingredient-items', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          label: 'Foreign Photo Milk',
          quantity: 1,
          unitId: 1,
          locationId: 1,
          purchaseDate: '2026-12-01',
          photoId: mediaIdB,
        }),
      });
      assertEquals(badItem.status, 400);

      // Valid photoId accepted on ingredient item create & clearable on update
      const goodItem = await app.request('/api/v1/ingredient-items', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          label: 'Fresh Milk',
          quantity: 1,
          unitId: 1,
          locationId: 1,
          purchaseDate: '2026-12-01',
          photoId: mediaId,
        }),
      });
      assertEquals(goodItem.status, 201);
      const createdItem = (await goodItem.json()).data;
      assertEquals(createdItem.photoId, mediaId);
      assertEquals(createdItem.photoUrl, `/api/v1/media/${mediaId}`);

      // Update recipe to clear photoId -> null
      const clearedRecipe = await app.request(`/api/v1/recipes/${createdRecipe.id}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ photoId: null }),
      });
      assertEquals(clearedRecipe.status, 200);
      const clearedRecipeData = (await clearedRecipe.json()).data;
      assertEquals(clearedRecipeData.photoId, null);
      assertEquals(clearedRecipeData.photoUrl, null);

      // Update ingredient item to clear and re-attach photoId via PUT
      const clearedItem = await app.request(`/api/v1/ingredient-items/${createdItem.id}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ photoId: null }),
      });
      assertEquals(clearedItem.status, 200);
      assertEquals((await clearedItem.json()).data.photoId, null);

      const reattachedItem = await app.request(`/api/v1/ingredient-items/${createdItem.id}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${ownerA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ photoId: mediaId }),
      });
      assertEquals(reattachedItem.status, 200);
      assertEquals((await reattachedItem.json()).data.photoId, mediaId);

      // 9. Owner A deletes media; disk file removed and item's photo_id becomes null via ON DELETE SET NULL
      const delRes = await app.request(`/api/v1/media/${mediaId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerA.token}` },
      });
      assertEquals(delRes.status, 200);
      assert(!existsSync(join(tempUploadsDir, ownerA.kitchenId, `${mediaId}.jpg`)));

      const itemAfterMediaDelete = await app.request(`/api/v1/ingredient-items/${createdItem.id}`, {
        headers: { Authorization: `Bearer ${ownerA.token}` },
      });
      assertEquals(itemAfterMediaDelete.status, 200);
      const itemData = (await itemAfterMediaDelete.json()).data;
      assertEquals(itemData.photoId, null);
      assertEquals(itemData.photoUrl, null);
    } finally {
      closeDB();
      await Deno.remove(tempRootDir, { recursive: true });
    }
  },
);
