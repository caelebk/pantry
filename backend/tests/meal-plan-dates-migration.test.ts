import { assertEquals, assertMatch } from '@std/assert';
import { Database } from '@db/sqlite';

Deno.test('Meal plan dates migration backfills planned_date, cooked_at, and creates indexes', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE kitchens (id TEXT PRIMARY KEY);
      CREATE TABLE users (id TEXT PRIMARY KEY);
      CREATE TABLE recipes (id TEXT PRIMARY KEY);
      CREATE TABLE meal_plans (
        id TEXT PRIMARY KEY,
        day TEXT NOT NULL,
        meal_type TEXT NOT NULL,
        recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
        recipe_name TEXT NOT NULL,
        prep_time_minutes INTEGER,
        calories INTEGER,
        servings INTEGER,
        cooked INTEGER NOT NULL DEFAULT 0,
        missing_ingredients TEXT,
        tags TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX idx_meal_plans_day ON meal_plans(day);
      CREATE INDEX idx_meal_plans_recipe_id ON meal_plans(recipe_id);
      CREATE INDEX idx_meal_plans_kitchen_id ON meal_plans(kitchen_id);
      INSERT INTO kitchens VALUES ('kitchen');
      INSERT INTO meal_plans (id, day, meal_type, recipe_name, cooked, created_at, kitchen_id)
      VALUES
        ('mp-cooked', 'Monday', 'Dinner', 'Cooked Pasta', 1, '2026-11-30 18:00:00', 'kitchen'),
        ('mp-planned', 'Friday', 'Lunch', 'Friday Salad', 0, '2026-12-01 10:00:00', 'kitchen');
    `);

    db.exec('BEGIN');
    db.exec(Deno.readTextFileSync('migrations/0019_add_meal_plan_dates.sql'));
    db.exec('COMMIT');

    const cookedRow = db.prepare(
      'SELECT planned_date, cooked_at FROM meal_plans WHERE id = ?',
    ).get('mp-cooked') as { planned_date: string; cooked_at: string | null };
    const plannedRow = db.prepare(
      'SELECT planned_date, cooked_at FROM meal_plans WHERE id = ?',
    ).get('mp-planned') as { planned_date: string; cooked_at: string | null };

    assertMatch(cookedRow.planned_date, /^\d{4}-\d{2}-\d{2}$/);
    assertMatch(plannedRow.planned_date, /^\d{4}-\d{2}-\d{2}$/);
    assertEquals(cookedRow.cooked_at, '2026-11-30 18:00:00');
    assertEquals(plannedRow.cooked_at, null);

    const indexes = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_meal_plans_%' ORDER BY name",
    ).all() as { name: string }[];
    assertEquals(
      indexes.map((idx) => idx.name),
      [
        'idx_meal_plans_day',
        'idx_meal_plans_kitchen_cooked',
        'idx_meal_plans_kitchen_date',
        'idx_meal_plans_kitchen_id',
        'idx_meal_plans_recipe_id',
      ],
    );
  } finally {
    db.close();
  }
});
