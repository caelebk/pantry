import { assert, assertEquals, assertRejects } from '@std/assert';
import { join } from '@std/path';

const tempDbDir = await Deno.makeTempDir({ prefix: 'pantry_store_aisle_sync_' });
Deno.env.set('DB_PATH', join(tempDbDir, 'test.db'));

const { initMigratedDB } = await import('./helpers/test-db-path.ts');
const { default: app } = await import('../src/app.ts');
const { closeDB } = await import('../src/db/client.ts');
const { storeService } = await import('../src/services/store.service.ts');
const { shoppingListEvents, ShoppingListEventsService } = await import(
  '../src/services/shopping-list-events.service.ts'
);
import type { ShoppingListEvent } from '../src/services/shopping-list-events.service.ts';

async function readNextSseData(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  bufferRef: { value: string },
): Promise<Record<string, unknown>> {
  while (true) {
    const sepIdx = bufferRef.value.indexOf('\n\n');
    if (sepIdx !== -1) {
      const frame = bufferRef.value.slice(0, sepIdx);
      bufferRef.value = bufferRef.value.slice(sepIdx + 2);
      const dataLine = frame
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.startsWith('data:'));
      if (dataLine) {
        return JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
      }
      continue;
    }

    const { done, value } = await reader.read();
    if (done) {
      throw new Error('SSE stream ended before receiving expected frame');
    }
    bufferRef.value += decoder.decode(value, { stream: true });
  }
}

Deno.test('ShoppingListEventsService - per-kitchen fan-out, isolation, and unsubscribe cleanup', () => {
  const bus = new ShoppingListEventsService();
  const kitchenAEvents: ShoppingListEvent[] = [];
  const kitchenBEvents: ShoppingListEvent[] = [];

  const unsubA1 = bus.subscribe('kitchen-a', (evt) => kitchenAEvents.push(evt));
  const unsubA2 = bus.subscribe('kitchen-a', () => {
    throw new Error('broken listener should not block siblings');
  });
  const unsubB = bus.subscribe('kitchen-b', (evt) => kitchenBEvents.push(evt));

  assertEquals(bus.listenerCount('kitchen-a'), 2);
  assertEquals(bus.listenerCount('kitchen-b'), 1);

  bus.publish('kitchen-a', { type: 'created', updatedAt: '2026-12-12T00:00:00.000Z' });
  assertEquals(kitchenAEvents.length, 1);
  assertEquals(kitchenAEvents[0].type, 'created');
  assertEquals(kitchenBEvents.length, 0);

  unsubA1();
  unsubA1(); // idempotent
  unsubA2();
  unsubB();

  assertEquals(bus.listenerCount('kitchen-a'), 0);
  assertEquals(bus.listenerCount('kitchen-b'), 0);

  bus.publish('kitchen-a', { type: 'deleted', updatedAt: '2026-12-12T00:00:01.000Z' });
  assertEquals(kitchenAEvents.length, 1);
});

Deno.test('Store aisle ordering - CRUD, validation, and kitchen tenancy isolation', async () => {
  const db = initMigratedDB();
  try {
    db.prepare(`INSERT OR IGNORE INTO kitchens (id, name) VALUES (?, ?)`).run(
      'kitchen-aisle-a',
      'Kitchen A',
    );
    db.prepare(`INSERT OR IGNORE INTO kitchens (id, name) VALUES (?, ?)`).run(
      'kitchen-aisle-b',
      'Kitchen B',
    );

    db.prepare(`INSERT INTO ingredient_groups (name, kitchen_id) VALUES (?, ?)`).run(
      'Dairy',
      'kitchen-aisle-a',
    );
    const dairyId = String(db.lastInsertRowId);

    db.prepare(`INSERT INTO ingredient_groups (name, kitchen_id) VALUES (?, ?)`).run(
      'Produce',
      'kitchen-aisle-a',
    );
    const produceId = String(db.lastInsertRowId);

    db.prepare(`INSERT INTO ingredient_groups (name, kitchen_id) VALUES (?, ?)`).run(
      'Bakery',
      'kitchen-aisle-a',
    );
    const bakeryId = String(db.lastInsertRowId);

    db.prepare(`INSERT INTO ingredient_groups (name, kitchen_id) VALUES (?, ?)`).run(
      'Other Kitchen Group',
      'kitchen-aisle-b',
    );
    const otherGroupId = String(db.lastInsertRowId);

    const storeA = await storeService.create({ name: 'Market A' }, 'kitchen-aisle-a');
    const storeB = await storeService.create({ name: 'Market B' }, 'kitchen-aisle-b');

    // Initial order is empty
    const initialRes = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      headers: { 'X-Kitchen-Id': 'kitchen-aisle-a' },
    });
    assertEquals(initialRes.status, 200);
    assertEquals((await initialRes.json()).data, []);

    // Save custom order via PUT
    const putRes = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Kitchen-Id': 'kitchen-aisle-a',
      },
      body: JSON.stringify({ groupIds: [produceId, bakeryId, dairyId] }),
    });
    assertEquals(putRes.status, 200);
    assertEquals((await putRes.json()).data, [produceId, bakeryId, dairyId]);

    // Subsequent GET returns persisted order
    const getRes = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      headers: { 'X-Kitchen-Id': 'kitchen-aisle-a' },
    });
    assertEquals(getRes.status, 200);
    assertEquals((await getRes.json()).data, [produceId, bakeryId, dairyId]);

    // Update order replaces previous sort_order cleanly
    const updatedOrder = await storeService.updateStoreGroupOrder(
      storeA.id,
      'kitchen-aisle-a',
      [dairyId, produceId],
    );
    assertEquals(updatedOrder, [dairyId, produceId]);
    assertEquals(
      await storeService.getStoreGroupOrder(storeA.id, 'kitchen-aisle-a'),
      [dairyId, produceId],
    );

    // Cross-kitchen access to storeA is denied with 404
    const crossGet = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      headers: { 'X-Kitchen-Id': 'kitchen-aisle-b' },
    });
    assertEquals(crossGet.status, 404);

    const crossPut = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Kitchen-Id': 'kitchen-aisle-b',
      },
      body: JSON.stringify({ groupIds: [otherGroupId] }),
    });
    assertEquals(crossPut.status, 404);

    // Kitchen A cannot save Kitchen B's ingredient group ID
    const crossGroupPut = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Kitchen-Id': 'kitchen-aisle-a',
      },
      body: JSON.stringify({ groupIds: [otherGroupId] }),
    });
    assertEquals(crossGroupPut.status, 400);

    // Duplicate group IDs rejected
    const dupPut = await app.request(`/api/v1/stores/${storeA.id}/group-order`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Kitchen-Id': 'kitchen-aisle-a',
      },
      body: JSON.stringify({ groupIds: [dairyId, dairyId] }),
    });
    assertEquals(dupPut.status, 400);

    // Invalid payload rejected
    const badPut = await app.request(`/api/v1/stores/${storeB.id}/group-order`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Kitchen-Id': 'kitchen-aisle-b',
      },
      body: JSON.stringify({ groupIds: 'not-an-array' }),
    });
    assertEquals(badPut.status, 400);

    await assertRejects(() => storeService.getStoreGroupOrder('missing-store', 'kitchen-aisle-a'));
  } finally {
    closeDB();
  }
});

Deno.test('Shopping List SSE /stream handshake, mutation publishing, kitchen isolation, and cleanup', async () => {
  const db = initMigratedDB();
  try {
    db.prepare(
      `INSERT OR IGNORE INTO users (id, email, email_normalized, username, status, global_role)
       VALUES (?, ?, ?, ?, 'active', 'user')`,
    ).run('test-user-id', 'test@pantry.app', 'test@pantry.app', 'testuser');
    db.prepare(`INSERT OR IGNORE INTO kitchens (id, name) VALUES (?, ?)`).run(
      'kitchen-sync-a',
      'Sync Kitchen A',
    );
    db.prepare(`INSERT OR IGNORE INTO kitchens (id, name) VALUES (?, ?)`).run(
      'kitchen-sync-b',
      'Sync Kitchen B',
    );

    // Also verify ingredientGroupId & ingredientGroupName come back on shopping list items
    db.prepare(`INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`)
      .run(
        'Piece',
        'pcs',
        'count',
        1,
      );
    const unitId = Number(db.lastInsertRowId);
    db.prepare(`INSERT INTO ingredient_groups (name, kitchen_id) VALUES (?, ?)`).run(
      'Fresh Produce',
      'kitchen-sync-a',
    );
    const groupId = String(db.lastInsertRowId);
    const ingredientId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?, ?)`,
    ).run(ingredientId, 'Spinach', Number(groupId), unitId, 'kitchen-sync-a');

    const streamResA = await app.request('/api/v1/shopping-list/stream', {
      headers: { 'X-Kitchen-Id': 'kitchen-sync-a' },
    });
    assertEquals(streamResA.status, 200);
    assert(streamResA.headers.get('content-type')?.includes('text/event-stream'));

    const streamResB = await app.request('/api/v1/shopping-list/stream', {
      headers: { 'X-Kitchen-Id': 'kitchen-sync-b' },
    });
    assertEquals(streamResB.status, 200);

    const readerA = streamResA.body!.getReader();
    const readerB = streamResB.body!.getReader();
    const decoder = new TextDecoder();
    const bufA = { value: '' };
    const bufB = { value: '' };

    const connectedA = await readNextSseData(readerA, decoder, bufA);
    assertEquals(connectedA.type, 'connected');
    const connectedB = await readNextSseData(readerB, decoder, bufB);
    assertEquals(connectedB.type, 'connected');

    assertEquals(shoppingListEvents.listenerCount('kitchen-sync-a'), 1);
    assertEquals(shoppingListEvents.listenerCount('kitchen-sync-b'), 1);

    // 1. Create
    const createRes = await app.request('/api/v1/shopping-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kitchen-Id': 'kitchen-sync-a' },
      body: JSON.stringify({ ingredientId, name: 'Spinach', quantity: 1 }),
    });
    assertEquals(createRes.status, 201);
    const createdDto = (await createRes.json()).data;
    assertEquals(createdDto.ingredientGroupId, groupId);
    assertEquals(createdDto.ingredientGroupName, 'Fresh Produce');

    const evtCreate = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtCreate.type, 'created');
    assertEquals(typeof evtCreate.updatedAt, 'string');

    // 2. Bulk create
    const bulkCreateRes = await app.request('/api/v1/shopping-list/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kitchen-Id': 'kitchen-sync-a' },
      body: JSON.stringify([{ name: 'Oats' }, { name: 'Tea' }]),
    });
    assertEquals(bulkCreateRes.status, 201);
    const bulkCreated = (await bulkCreateRes.json()).data as { id: string }[];
    const evtBulkCreate = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtBulkCreate.type, 'bulk_created');

    // 3. Update single item
    const updateRes = await app.request(`/api/v1/shopping-list/${createdDto.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Kitchen-Id': 'kitchen-sync-a' },
      body: JSON.stringify({ checked: true }),
    });
    assertEquals(updateRes.status, 200);
    const evtUpdate = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtUpdate.type, 'updated');

    // 4. Bulk update
    const bulkUpdateRes = await app.request('/api/v1/shopping-list/bulk', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Kitchen-Id': 'kitchen-sync-a' },
      body: JSON.stringify({ ids: [bulkCreated[0].id], checked: true }),
    });
    assertEquals(bulkUpdateRes.status, 200);
    const evtBulkUpdate = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtBulkUpdate.type, 'bulk_updated');

    // 5. Delete checked
    const deleteCheckedRes = await app.request('/api/v1/shopping-list/checked', {
      method: 'DELETE',
      headers: { 'X-Kitchen-Id': 'kitchen-sync-a' },
    });
    assertEquals(deleteCheckedRes.status, 200);
    const evtDeleteChecked = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtDeleteChecked.type, 'deleted_checked');

    // 6. Bulk delete
    const bulkDeleteRes = await app.request('/api/v1/shopping-list/bulk', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-Kitchen-Id': 'kitchen-sync-a' },
      body: JSON.stringify({ ids: [bulkCreated[1].id] }),
    });
    assertEquals(bulkDeleteRes.status, 200);
    const evtBulkDelete = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtBulkDelete.type, 'bulk_deleted');

    // 7. Create one more and delete single item
    const extraRes = await app.request('/api/v1/shopping-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kitchen-Id': 'kitchen-sync-a' },
      body: JSON.stringify({ name: 'Coffee' }),
    });
    const extraItem = (await extraRes.json()).data;
    assertEquals((await readNextSseData(readerA, decoder, bufA)).type, 'created');

    const deleteRes = await app.request(`/api/v1/shopping-list/${extraItem.id}`, {
      method: 'DELETE',
      headers: { 'X-Kitchen-Id': 'kitchen-sync-a' },
    });
    assertEquals(deleteRes.status, 200);
    const evtDelete = await readNextSseData(readerA, decoder, bufA);
    assertEquals(evtDelete.type, 'deleted');

    // Confirm kitchen B received NONE of kitchen A's events by publishing a sentinel to kitchen B
    shoppingListEvents.publish('kitchen-sync-b', {
      type: 'created',
      updatedAt: '2026-12-12T12:00:00.000Z',
    });
    const nextB = await readNextSseData(readerB, decoder, bufB);
    assertEquals(nextB.updatedAt, '2026-12-12T12:00:00.000Z');

    // Cancel streams and verify subscription cleanup
    await readerA.cancel();
    await readerB.cancel();
    assertEquals(shoppingListEvents.listenerCount('kitchen-sync-a'), 0);
    assertEquals(shoppingListEvents.listenerCount('kitchen-sync-b'), 0);
  } finally {
    closeDB();
  }
});
