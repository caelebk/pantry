import { assert, assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { ingredientCategoryService } from '../src/services/ingredient-category.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE kitchens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL
    );
    CREATE TABLE ingredient_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      icon TEXT,
      color TEXT,
      description TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      UNIQUE(kitchen_id, name)
    );
    CREATE TABLE ingredient_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ingredient_category_id INTEGER REFERENCES ingredient_categories(id) ON DELETE SET NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE
    );
    INSERT INTO kitchens (id, name) VALUES ('k-1', 'Kitchen 1'), ('k-2', 'Kitchen 2');
    INSERT INTO users (id, email) VALUES ('u-1', 'chef@pantry.app');
  `);
  return db;
}

Deno.test('IngredientCategoryService - getAllIngredientCategories - kitchen-scoped and sorted', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare(
    'INSERT INTO ingredient_categories (kitchen_id, name, icon, color) VALUES (?, ?, ?, ?)',
  ).run('k-1', 'Produce', '🥬', '#10b981');
  db.prepare(
    'INSERT INTO ingredient_categories (kitchen_id, name, icon, color) VALUES (?, ?, ?, ?)',
  ).run('k-1', 'Dairy', '🥛', '#38bdf8');
  db.prepare(
    'INSERT INTO ingredient_categories (kitchen_id, name, icon, color) VALUES (?, ?, ?, ?)',
  ).run('k-2', 'Other Kitchen Only', '📦', '#94a3b8');

  const categories = await ingredientCategoryService.getAllIngredientCategories('k-1');
  assertEquals(categories.length, 2);
  assertEquals(categories.map((c) => c.name), ['Dairy', 'Produce']);
  db.close();
});

Deno.test('IngredientCategoryService - getIngredientCategoryById - kitchen-scoped', async () => {
  const db = createTestDB();
  setDB(db);

  db.prepare(
    'INSERT INTO ingredient_categories (kitchen_id, name, icon, color, description) VALUES (?, ?, ?, ?, ?)',
  ).run('k-1', 'Carbs', '🌾', '#f59e0b', 'Carbohydrates & Grains');

  const category = await ingredientCategoryService.getIngredientCategoryById(1, 'k-1');
  assert(category !== null);
  assertEquals(category.name, 'Carbs');
  assertEquals(category.description, 'Carbohydrates & Grains');

  const crossKitchen = await ingredientCategoryService.getIngredientCategoryById(1, 'k-2');
  assertEquals(crossKitchen, null);
  db.close();
});

Deno.test('IngredientCategoryService - create, update, duplicate check, and safe delete', async () => {
  const db = createTestDB();
  setDB(db);

  const created = await ingredientCategoryService.createIngredientCategory(
    { name: 'Ferments', icon: '🫙', color: '#8b5cf6', description: 'Kimchi and pickles' },
    'k-1',
    'u-1',
  );
  assertEquals(created.name, 'Ferments');

  // Same name in same kitchen -> 409
  await assertRejects(
    () => ingredientCategoryService.createIngredientCategory({ name: 'Ferments' }, 'k-1', 'u-1'),
    AppError,
  );

  // Same name in different kitchen -> allowed
  const k2Created = await ingredientCategoryService.createIngredientCategory(
    { name: 'Ferments' },
    'k-2',
    'u-1',
  );
  assertEquals(k2Created.name, 'Ferments');

  // Update and clear description
  const updated = await ingredientCategoryService.updateIngredientCategory(
    created.id,
    { name: 'Cultured & Ferments', description: null },
    'k-1',
    'u-1',
  );
  assertEquals(updated.name, 'Cultured & Ferments');
  assertEquals(updated.description, undefined);
  assertEquals(updated.icon, '🫙');

  // Attach a group and delete category -> group unlinked, not deleted
  db.prepare(
    'INSERT INTO ingredient_groups (name, ingredient_category_id, kitchen_id) VALUES (?, ?, ?)',
  ).run('Pickles', created.id, 'k-1');

  await ingredientCategoryService.deleteIngredientCategory(created.id, 'k-1');

  const groupRow = db.prepare('SELECT name, ingredient_category_id FROM ingredient_groups')
    .get() as {
      name: string;
      ingredient_category_id: number | null;
    };
  assertEquals(groupRow.name, 'Pickles');
  assertEquals(groupRow.ingredient_category_id, null);

  // Deleting again -> 404
  await assertRejects(
    () => ingredientCategoryService.deleteIngredientCategory(created.id, 'k-1'),
    AppError,
  );
  db.close();
});

Deno.test('Migrations - 0030_kitchen_scoped_ingredient_categories - clones and remaps groups FK-safely', () => {
  const db = new Database(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE kitchens (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL);
    CREATE TABLE ingredient_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      icon TEXT,
      color TEXT,
      description TEXT
    );
    CREATE TABLE ingredient_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ingredient_category_id INTEGER REFERENCES ingredient_categories(id) ON DELETE SET NULL,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE
    );

    INSERT INTO kitchens (id, name) VALUES ('k-a', 'Kitchen A'), ('k-b', 'Kitchen B');
    INSERT INTO ingredient_categories (id, name, icon, color, description)
      VALUES (1, 'Produce', '🥬', '#10b981', 'Fresh produce'),
             (2, 'Dairy', '🥛', '#38bdf8', 'Milk & cheese');
    INSERT INTO ingredient_groups (id, name, ingredient_category_id, kitchen_id)
      VALUES (10, 'Vegetables', 1, 'k-a'),
             (11, 'Cheese', 2, 'k-b'),
             (12, 'Unclassified', NULL, 'k-a');
  `);

  const migrationSql = Deno.readTextFileSync(
    './migrations/0030_kitchen_scoped_ingredient_categories.sql',
  );
  db.exec('BEGIN;');
  db.exec(migrationSql);
  db.exec('COMMIT;');

  const kaCats = db.prepare(
    'SELECT id, name FROM ingredient_categories WHERE kitchen_id = ? ORDER BY name',
  ).all('k-a') as { id: number; name: string }[];
  const kbCats = db.prepare(
    'SELECT id, name FROM ingredient_categories WHERE kitchen_id = ? ORDER BY name',
  ).all('k-b') as { id: number; name: string }[];

  assertEquals(kaCats.map((c) => c.name), ['Dairy', 'Produce']);
  assertEquals(kbCats.map((c) => c.name), ['Dairy', 'Produce']);

  const kaProduce = kaCats.find((c) => c.name === 'Produce')!;
  const kbDairy = kbCats.find((c) => c.name === 'Dairy')!;

  const groups = db.prepare(
    'SELECT id, ingredient_category_id FROM ingredient_groups ORDER BY id',
  ).all() as { id: number; ingredient_category_id: number | null }[];

  assertEquals(groups, [
    { id: 10, ingredient_category_id: kaProduce.id },
    { id: 11, ingredient_category_id: kbDairy.id },
    { id: 12, ingredient_category_id: null },
  ]);

  db.close();
});
