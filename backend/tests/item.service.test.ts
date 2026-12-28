import { assert, assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { CreateItemDTO, UpdateItemDTO } from '../src/models/data-models/item.model.ts';
import { ItemRow } from '../src/models/schema-models/item.model.ts';
import { itemService } from '../src/services/item.service.ts';

// Helper: create an in-memory SQLite database with the ingredient_items schema
function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      username TEXT
    );
    CREATE TABLE profiles (
      user_id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL
    );
    CREATE TABLE units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      type TEXT NOT NULL,
      to_base_factor REAL NOT NULL
    );
    INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (1, 'Gram', 'g', 'mass', 1);
    INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (2, 'Milliliter', 'ml', 'volume', 1);
    INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (3, 'Kilogram', 'kg', 'mass', 1000);
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_group_id INTEGER,
      default_unit_id INTEGER NOT NULL,
      kitchen_id TEXT NOT NULL DEFAULT 'test-kitchen-id',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE media_assets (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE ingredient_items (
      id TEXT PRIMARY KEY,
      ingredient_id TEXT,
      label TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      expiration_date TEXT,
      opened_date TEXT,
      purchase_date TEXT NOT NULL,
      notes TEXT,
      photo_id TEXT,
      kitchen_id TEXT NOT NULL DEFAULT 'test-kitchen-id',
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

  `);
  return db;
}

// Helpers
const mockDate = new Date();
const mockId = '123e4567-e89b-12d3-a456-426614174000';

function seedMockItem(db: Database): ItemRow {
  const row: ItemRow = {
    id: mockId,
    ingredient_id: null,
    label: 'Test Item',
    quantity: 5,
    unit_id: 1,
    location_id: 1,
    expiration_date: mockDate.toISOString(),
    opened_date: null,
    purchase_date: mockDate.toISOString(),
    notes: 'Some notes',
    photo_id: null,
    created_at: mockDate.toISOString(),
    updated_at: mockDate.toISOString(),
    created_by: null,
    updated_by: null,
  };
  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, opened_date, purchase_date, notes, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    row.id,
    row.ingredient_id,
    row.label,
    row.quantity,
    row.unit_id,
    row.location_id,
    row.expiration_date,
    row.opened_date,
    row.purchase_date,
    row.notes,
    row.created_at,
    row.updated_at,
    row.created_by,
    row.updated_by,
  );
  return row;
}

Deno.test('ItemService - getAllItems - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const items = await itemService.getAllItems('test-kitchen-id');
  assertEquals(items.length, 1);
  assertEquals(items[0].id, mockRow.id);
  db.close();
});

Deno.test('ItemService - getAllItems - empty', async () => {
  const db = createTestDB();
  setDB(db);

  const items = await itemService.getAllItems('test-kitchen-id');
  assertEquals(items.length, 0);
  db.close();
});

Deno.test('ItemService - getItemById - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const item = await itemService.getItemById(mockRow.id, 'test-kitchen-id');
  assert(item !== null);
  assertEquals(item?.id, mockRow.id);
  db.close();
});

Deno.test('ItemService - getItemById - not found', async () => {
  const db = createTestDB();
  setDB(db);

  const item = await itemService.getItemById(
    '123e4567-e89b-12d3-a456-426614174999',
    'test-kitchen-id',
  );
  assertEquals(item, null);
  db.close();
});

Deno.test('ItemService - createItem - success', async () => {
  const db = createTestDB();
  setDB(db);

  const newItem: CreateItemDTO = {
    label: 'New Item',
    quantity: 10,
    unitId: 1,
    locationId: 1,
    expirationDate: mockDate.toISOString(),
    purchaseDate: mockDate.toISOString(),
    notes: 'New notes',
    openedDate: undefined,
  };

  const item = await itemService.createItem(newItem, 'test-kitchen-id', 'test-user-id');
  assertEquals(item.label, newItem.label);
  assert(item.id.length > 0);
  db.close();
});

Deno.test('ItemService - createItem - derives unit_id from parent ingredient default_unit_id', async () => {
  const db = createTestDB();
  setDB(db);

  const ingId = 'ing-parent-1';
  db.prepare('INSERT INTO ingredients (id, name, default_unit_id) VALUES (?, ?, ?)').run(
    ingId,
    'Jasmine Rice',
    3,
  );

  const newItem: CreateItemDTO = {
    ingredientId: ingId,
    label: 'Jasmine Rice Bag',
    quantity: 5,
    unitId: 1, // Passed unit 1, but parent ingredient default_unit_id is 3
    locationId: 1,
    expirationDate: mockDate.toISOString(),
    purchaseDate: mockDate.toISOString(),
  };

  const item = await itemService.createItem(newItem, 'test-kitchen-id', 'test-user-id');
  assertEquals(item.unitId, 3); // Converted from unit 1 (g) to ingredient default_unit_id 3 (kg)
  assertEquals(item.quantity, 0.005); // 5 g -> 0.005 kg
  db.close();
});

Deno.test('ItemService - createItem - rejects ingredient from another kitchen with 404', async () => {
  const db = createTestDB();
  setDB(db);

  // Ingredient belongs to a different kitchen — must be rejected instead of creating cross-kitchen FK
  const foreignIngId = 'ing-foreign-kitchen';
  db.prepare(
    "INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, 'other-kitchen-id')",
  ).run(foreignIngId, 'Cross-Kitchen Rice', 3);

  const newItem: CreateItemDTO = {
    ingredientId: foreignIngId,
    label: 'Foreign Rice Bag',
    quantity: 5,
    unitId: 1,
    locationId: 1,
    expirationDate: mockDate.toISOString(),
    purchaseDate: mockDate.toISOString(),
  };

  await assertRejects(
    () => itemService.createItem(newItem, 'test-kitchen-id', 'test-user-id'),
    AppError,
    'Ingredient not found.',
  );
  db.close();
});

Deno.test('ItemService - updateItem quantity to 0 (clear stock) - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const updateData: UpdateItemDTO = {
    quantity: 0,
    expirationDate: null,
  };

  const item = await itemService.updateItem(
    mockRow.id,
    'test-kitchen-id',
    updateData,
    'test-user-id',
  );
  assert(item !== null);
  assertEquals(item?.quantity, 0);
  assertEquals(item?.expirationDate, undefined);
  db.close();
});

Deno.test('ItemService - updateItem - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const updateData: UpdateItemDTO = {
    label: 'Updated Item',
    quantity: 20,
  };

  const item = await itemService.updateItem(
    mockRow.id,
    'test-kitchen-id',
    updateData,
    'test-user-id',
  );
  assert(item !== null);
  assertEquals(item?.label, 'Updated Item');
  assertEquals(item?.quantity, 20);
  db.close();
});

Deno.test('ItemService - updateItem restock quantity addition - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const initialQty = mockRow.quantity; // 5
  const restockQty = 12;
  const newMergedQty = initialQty + restockQty; // 17

  const updateData: UpdateItemDTO = {
    quantity: newMergedQty,
    notes: 'Restocked from shopping list (Protein & Dairy)',
  };

  const updated = await itemService.updateItem(
    mockRow.id,
    'test-kitchen-id',
    updateData,
    'test-user-id',
  );
  assert(updated !== null);
  assertEquals(updated?.quantity, 17);
  assert(updated?.notes?.includes('Restocked'));
  db.close();
});

Deno.test('ItemService - updateItem - not found', async () => {
  const db = createTestDB();
  setDB(db);

  const updateData: UpdateItemDTO = { label: 'Ghost Item' };
  const item = await itemService.updateItem(
    '123e4567-e89b-12d3-a456-426614174999',
    'test-kitchen-id',
    updateData,
    'test-user-id',
  );
  assertEquals(item, null);
  db.close();
});

Deno.test('ItemService - deleteItemById - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const result = await itemService.deleteItemById(mockRow.id, 'test-kitchen-id');
  assertEquals(result, true);

  // Verify it's actually deleted
  const item = await itemService.getItemById(mockRow.id, 'test-kitchen-id');
  assertEquals(item, null);
  db.close();
});

Deno.test('ItemService - findExpiringSoon - success', async () => {
  const db = createTestDB();
  setDB(db);

  // Insert an item expiring soon (tomorrow)
  const tomorrow = new Date(Date.now() + 1 * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO ingredient_items (id, label, quantity, unit_id, location_id, expiration_date, purchase_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    '123e4567-e89b-12d3-a456-426614174001',
    'Expiring Soon',
    1,
    1,
    1,
    tomorrow.toISOString(),
    mockDate.toISOString(),
  );

  // Insert item expiring far in the future
  const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO ingredient_items (id, label, quantity, unit_id, location_id, expiration_date, purchase_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    '123e4567-e89b-12d3-a456-426614174002',
    'Not Expiring',
    1,
    1,
    1,
    farFuture.toISOString(),
    mockDate.toISOString(),
  );

  const items = await itemService.findExpiringSoon('test-kitchen-id', 7);
  assertEquals(items.length, 1);
  assertEquals(items[0].label, 'Expiring Soon');
  db.close();
});

Deno.test('ItemService - findSimilarItems - success', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare(
    'INSERT INTO ingredient_items (id, label, quantity, unit_id, location_id, expiration_date, purchase_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    '123e4567-e89b-12d3-a456-426614174003',
    'Olive Oil (Extra Virgin)',
    1,
    1,
    1,
    mockDate.toISOString(),
    mockDate.toISOString(),
  );

  const candidates = await itemService.findSimilarItems('Olive Oil', 'test-kitchen-id');
  assertEquals(candidates.length, 1);
  assertEquals(candidates[0].item.label, 'Olive Oil (Extra Virgin)');
  assert(candidates[0].score >= 0.75);
  assertEquals(candidates[0].tier, 'similar');
  db.close();
});

Deno.test('ItemService - findSimilarItems - matches by linked ingredient name', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare('INSERT INTO ingredients (id, name, default_unit_id) VALUES (?, ?, ?)').run(
    'ing-spinach-1',
    'Baby Spinach',
    1,
  );

  db.prepare(
    'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, purchase_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    '123e4567-e89b-12d3-a456-426614174099',
    'ing-spinach-1',
    'Organic Tub Batch #1',
    2,
    1,
    1,
    mockDate.toISOString(),
    mockDate.toISOString(),
  );

  const candidates = await itemService.findSimilarItems('Baby Spinach', 'test-kitchen-id');
  assertEquals(candidates.length, 1);
  assertEquals(candidates[0].item.id, '123e4567-e89b-12d3-a456-426614174099');
  assertEquals(candidates[0].item.label, 'Organic Tub Batch #1');
  assertEquals(candidates[0].score, 1.0);
  assertEquals(candidates[0].tier, 'exact');
  db.close();
});

Deno.test('ItemService - bulkClearStock - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const clearedCount = await itemService.bulkClearStock([mockRow.id], 'test-kitchen-id');
  assertEquals(clearedCount, 1);

  const updatedItem = await itemService.getItemById(mockRow.id, 'test-kitchen-id');
  assertEquals(updatedItem?.quantity, 0);
  assertEquals(updatedItem?.expirationDate, undefined);
  db.close();
});

Deno.test('ItemService - bulkDeleteIngredientItems - success', async () => {
  const db = createTestDB();
  setDB(db);
  const mockRow = seedMockItem(db);

  const deletedCount = await itemService.bulkDeleteItems([mockRow.id], 'test-kitchen-id');
  assertEquals(deletedCount, 1);

  const updatedItem = await itemService.getItemById(mockRow.id, 'test-kitchen-id');
  assertEquals(updatedItem, null);
  db.close();
});

Deno.test('ItemService - photoId validation, retrieval, update, and clear', async () => {
  const db = createTestDB();
  setDB(db);

  const photoA = '11111111-1111-4111-8111-111111111111';
  const photoOtherKitchen = '22222222-2222-4222-8222-222222222222';
  db.prepare(
    `INSERT INTO media_assets (id, kitchen_id, storage_key, mime_type, byte_size) VALUES (?, ?, ?, ?, ?)`,
  ).run(photoA, 'test-kitchen-id', `test-kitchen-id/${photoA}.jpg`, 'image/jpeg', 123);
  db.prepare(
    `INSERT INTO media_assets (id, kitchen_id, storage_key, mime_type, byte_size) VALUES (?, ?, ?, ?, ?)`,
  ).run(
    photoOtherKitchen,
    'other-kitchen-id',
    `other-kitchen-id/${photoOtherKitchen}.jpg`,
    'image/jpeg',
    123,
  );

  // Reject cross-kitchen photoId
  await assertRejects(
    () =>
      itemService.createItem(
        {
          label: 'Bad Photo Milk',
          quantity: 1,
          unitId: 1,
          locationId: 1,
          purchaseDate: mockDate.toISOString(),
          photoId: photoOtherKitchen,
        },
        'test-kitchen-id',
        'test-user-id',
      ),
    AppError,
  );

  // Create with valid photoId
  const created = await itemService.createItem(
    {
      label: 'Photo Milk',
      quantity: 1,
      unitId: 1,
      locationId: 1,
      purchaseDate: mockDate.toISOString(),
      photoId: photoA,
    },
    'test-kitchen-id',
    'test-user-id',
  );
  assertEquals(created.photoId, photoA);
  assertEquals(created.photoUrl, `/api/v1/media/${photoA}`);

  // Update without photoId preserves it
  const renamed = await itemService.updateItem(
    created.id,
    'test-kitchen-id',
    { label: 'Organic Photo Milk' },
    'test-user-id',
  );
  assertEquals(renamed?.photoId, photoA);
  assertEquals(renamed?.photoUrl, `/api/v1/media/${photoA}`);

  // Clear photoId with null
  const cleared = await itemService.updateItem(
    created.id,
    'test-kitchen-id',
    { photoId: null },
    'test-user-id',
  );
  assertEquals(cleared?.photoId, null);
  assertEquals(cleared?.photoUrl, null);

  db.close();
});
