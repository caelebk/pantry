import { assert, assertEquals, assertThrows } from '@std/assert';
import { Database } from '@db/sqlite';
import { join } from '@std/path';

const MIGRATIONS_DIR = join(Deno.cwd(), 'migrations');

function listMigrationFiles(): string[] {
  return [...Deno.readDirSync(MIGRATIONS_DIR)]
    .filter((entry) => entry.isFile && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();
}

function createTempDbUpTo0033(): { db: Database; cleanup: () => void } {
  const dir = Deno.makeTempDirSync({ prefix: 'pantry_mig0034_test_' });
  const dbPath = join(dir, 'test.db');
  const db = new Database(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');

  const files = listMigrationFiles().filter((name) =>
    name <= '0033_extend_meal_plan_dining_finance.sql'
  );
  for (const file of files) {
    db.exec('BEGIN');
    try {
      db.exec(Deno.readTextFileSync(join(MIGRATIONS_DIR, file)));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      db.close();
      Deno.removeSync(dir, { recursive: true });
      throw err;
    }
  }

  return {
    db,
    cleanup: () => {
      db.close();
      Deno.removeSync(dir, { recursive: true });
    },
  };
}

function applyMigration0034(db: Database): void {
  const sql = Deno.readTextFileSync(join(MIGRATIONS_DIR, '0034_dining_orders.sql'));
  db.exec('BEGIN');
  try {
    db.exec(sql);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function seedPre0034Data(db: Database): void {
  db.prepare(`INSERT INTO users (id, email, email_normalized) VALUES (?, ?, ?)`).run(
    'user-1',
    'test@example.com',
    'test@example.com',
  );
  db.prepare(`INSERT INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`).run(
    'kitchen-1',
    'Test Kitchen',
    'user-1',
  );
  db.prepare(
    `INSERT INTO restaurants (id, name, name_normalized, kitchen_id) VALUES (?, ?, ?, ?)`,
  ).run('rest-1', 'Pai Northern Thai', 'pai northern thai', 'kitchen-1');
  db.prepare(
    `INSERT INTO media_assets (id, kitchen_id, storage_key, mime_type, byte_size, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('media-1', 'kitchen-1', 'receipts/r1.jpg', 'image/jpeg', 1234, 'user-1');

  db.prepare(
    `INSERT INTO meal_plans (
      id, day, planned_date, meal_type, recipe_name, tags, kitchen_id,
      restaurant_id, restaurant_name, dining_type, price, tax, tip, delivery_fee, other_fees
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'mp-dining-mixed',
    'Friday',
    '2026-12-25',
    'Dinner',
    'Pai Northern Thai',
    JSON.stringify(['Restaurant', 'Quick', 'Delivery', 'Favorite']),
    'kitchen-1',
    'rest-1',
    'Pai Northern Thai',
    'delivery',
    36.5,
    4.75,
    6.0,
    3.99,
    1.5,
  );

  db.prepare(
    `INSERT INTO meal_plans (
      id, day, planned_date, meal_type, recipe_name, tags, kitchen_id, restaurant_id, dining_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'mp-dining-only-legacy',
    'Saturday',
    '2026-12-26',
    'Lunch',
    'Local Sushi',
    JSON.stringify(['Takeout']),
    'kitchen-1',
    'rest-1',
    'takeout',
  );

  db.prepare(
    `INSERT INTO meal_plans (
      id, day, planned_date, meal_type, recipe_name, tags, kitchen_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'mp-cook-tags',
    'Sunday',
    '2026-12-27',
    'Dinner',
    'Pasta',
    JSON.stringify(['Comfort', 'Quick']),
    'kitchen-1',
  );

  db.prepare(
    `INSERT INTO meal_plans (
      id, day, planned_date, meal_type, recipe_name, tags, kitchen_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'mp-null-tags',
    'Monday',
    '2026-12-28',
    'Breakfast',
    'Oats',
    null,
    'kitchen-1',
  );

  db.prepare(
    `INSERT INTO meal_plans (
      id, day, planned_date, meal_type, recipe_name, tags, kitchen_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'mp-invalid-json-tags',
    'Tuesday',
    '2026-12-29',
    'Lunch',
    'Salad',
    'not-json',
    'kitchen-1',
  );

  db.prepare(
    `INSERT INTO meal_plan_dishes (id, meal_plan_id, name, price, sort_order, kitchen_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('mpd-1', 'mp-dining-mixed', 'Khao Soi', 18.0, 0, 'kitchen-1');

  db.prepare(
    `INSERT INTO cooking_logs (id, kitchen_id, meal_plan_id, servings_multiplier)
     VALUES (?, ?, ?, ?)`,
  ).run('log-1', 'kitchen-1', 'mp-dining-mixed', 1);
}

Deno.test('Migration 0034 - creates dining tables/columns, drops legacy structures, preserves cooking_logs, strips tags', () => {
  const { db, cleanup } = createTempDbUpTo0033();
  try {
    seedPre0034Data(db);
    applyMigration0034(db);

    const tables = (db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'`,
    ).all() as { name: string }[]).map((r) => r.name);

    for (
      const expected of [
        'restaurant_dishes',
        'restaurant_dish_prices',
        'dining_orders',
        'dining_order_items',
        'dining_order_charges',
      ]
    ) {
      assert(tables.includes(expected), `Expected table ${expected} to exist`);
    }
    assert(!tables.includes('meal_plan_dishes'), 'Expected meal_plan_dishes to be dropped');

    const indexes = (db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index'`,
    ).all() as { name: string }[]).map((r) => r.name);

    for (
      const expected of [
        'idx_restaurant_dishes_restaurant',
        'idx_dining_orders_kitchen_date',
        'idx_dining_orders_restaurant',
        'idx_dining_order_items_order',
        'idx_dining_order_charges_order',
      ]
    ) {
      assert(indexes.includes(expected), `Expected index ${expected} to exist`);
    }
    assert(
      !indexes.includes('idx_meal_plans_restaurant'),
      'Expected idx_meal_plans_restaurant to be dropped',
    );

    const restaurantCols = (db.prepare(`PRAGMA table_info(restaurants)`).all() as {
      name: string;
    }[]).map((r) => r.name);
    for (const col of ['archived_at', 'created_by', 'updated_by']) {
      assert(restaurantCols.includes(col), `Expected restaurants.${col} to exist`);
    }

    const mealPlanCols = (db.prepare(`PRAGMA table_info(meal_plans)`).all() as {
      name: string;
    }[]).map((r) => r.name);
    for (
      const dropped of [
        'restaurant_name',
        'dining_type',
        'price',
        'tax',
        'tip',
        'delivery_fee',
        'other_fees',
      ]
    ) {
      assert(!mealPlanCols.includes(dropped), `Expected meal_plans.${dropped} to be dropped`);
    }
    assert(mealPlanCols.includes('restaurant_id'), 'Expected meal_plans.restaurant_id to remain');

    const nullRestCount = db.prepare(
      `SELECT COUNT(*) AS cnt FROM meal_plans WHERE restaurant_id IS NOT NULL`,
    ).get() as { cnt: number };
    assertEquals(nullRestCount.cnt, 0);

    const logRow = db.prepare(
      `SELECT meal_plan_id FROM cooking_logs WHERE id = ?`,
    ).get('log-1') as { meal_plan_id: string | null };
    assertEquals(logRow.meal_plan_id, 'mp-dining-mixed');

    const getTags = (id: string) =>
      (db.prepare(`SELECT tags FROM meal_plans WHERE id = ?`).get(id) as { tags: string | null })
        .tags;
    assertEquals(JSON.parse(getTags('mp-dining-mixed')!), ['Quick', 'Favorite']);
    assertEquals(JSON.parse(getTags('mp-dining-only-legacy')!), []);
    assertEquals(JSON.parse(getTags('mp-cook-tags')!), ['Comfort', 'Quick']);
    assertEquals(getTags('mp-null-tags'), null);
    assertEquals(getTags('mp-invalid-json-tags'), 'not-json');

    const fkErrors = db.prepare(`PRAGMA foreign_key_check`).all();
    assertEquals(fkErrors, []);
  } finally {
    cleanup();
  }
});

Deno.test('Migration 0034 - enforces CHECK constraints on new dining tables', () => {
  const { db, cleanup } = createTempDbUpTo0033();
  try {
    seedPre0034Data(db);
    applyMigration0034(db);

    db.prepare(
      `INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('dish-1', 'rest-1', 'kitchen-1', 'Khao Soi', 'khao soi');

    // Valid price row
    db.prepare(
      `INSERT INTO restaurant_dish_prices (dish_id, order_type, price_cents)
       VALUES (?, ?, ?)`,
    ).run('dish-1', 'delivery', 1800);

    // Invalid order_type on restaurant_dish_prices
    assertThrows(() => {
      db.prepare(
        `INSERT INTO restaurant_dish_prices (dish_id, order_type, price_cents)
         VALUES (?, ?, ?)`,
      ).run('dish-1', 'curbside', 1500);
    });

    // Negative price_cents on restaurant_dish_prices
    assertThrows(() => {
      db.prepare(
        `INSERT INTO restaurant_dish_prices (dish_id, order_type, price_cents)
         VALUES (?, ?, ?)`,
      ).run('dish-1', 'takeout', -1);
    });

    // Invalid order_type on dining_orders
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('ord-bad-type', 'kitchen-1', 'mp-dining-mixed', 'Pai', 'buffet', '2026-12-25');
    });

    // Negative subtotal_cents / total_cents on dining_orders
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on, subtotal_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run('ord-neg-sub', 'kitchen-1', 'mp-dining-mixed', 'Pai', 'delivery', '2026-12-25', -10);
    });
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on, total_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run('ord-neg-tot', 'kitchen-1', 'mp-dining-mixed', 'Pai', 'delivery', '2026-12-25', -1);
    });

    // Invalid source on dining_orders
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        'ord-bad-src',
        'kitchen-1',
        'mp-dining-mixed',
        'Pai',
        'delivery',
        '2026-12-25',
        'import',
      );
    });

    // Valid dining_orders row (negative charges_cents allowed for discounts)
    db.prepare(
      `INSERT INTO dining_orders (
        id, kitchen_id, meal_plan_id, restaurant_id, restaurant_name, order_type, ordered_on,
        subtotal_cents, charges_cents, total_cents, receipt_photo_id, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'ord-1',
      'kitchen-1',
      'mp-dining-mixed',
      'rest-1',
      'Pai Northern Thai',
      'delivery',
      '2026-12-25',
      1800,
      -500,
      1300,
      'media-1',
      'receipt_scan',
    );

    // Invalid quantity (0 and 100) and negative unit_price_cents on dining_order_items
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_items (id, order_id, kitchen_id, name, unit_price_cents, quantity)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('item-q0', 'ord-1', 'kitchen-1', 'Soup', 1000, 0);
    });
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_items (id, order_id, kitchen_id, name, unit_price_cents, quantity)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('item-q100', 'ord-1', 'kitchen-1', 'Soup', 1000, 100);
    });
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_items (id, order_id, kitchen_id, name, unit_price_cents, quantity)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('item-neg', 'ord-1', 'kitchen-1', 'Soup', -1, 1);
    });

    // Valid boundary quantities (1 and 99)
    db.prepare(
      `INSERT INTO dining_order_items (id, order_id, kitchen_id, dish_id, name, unit_price_cents, quantity)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('item-1', 'ord-1', 'kitchen-1', 'dish-1', 'Khao Soi', 1800, 1);
    db.prepare(
      `INSERT INTO dining_order_items (id, order_id, kitchen_id, name, unit_price_cents, quantity)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('item-99', 'ord-1', 'kitchen-1', 'Spring Roll', 500, 99);

    // Invalid kind and negative amount_cents on dining_order_charges
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_charges (id, order_id, kitchen_id, kind, amount_cents)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('chg-bad-kind', 'ord-1', 'kitchen-1', 'mystery_fee', 200);
    });
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_charges (id, order_id, kitchen_id, kind, amount_cents)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('chg-neg-amt', 'ord-1', 'kitchen-1', 'tax', -50);
    });
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_charges (id, order_id, kitchen_id, kind, amount_cents, rate_percent)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('chg-bad-rate-high', 'ord-1', 'kitchen-1', 'tip', 200, 101);
    });
    assertThrows(() => {
      db.prepare(
        `INSERT INTO dining_order_charges (id, order_id, kitchen_id, kind, amount_cents, rate_percent)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('chg-bad-rate-low', 'ord-1', 'kitchen-1', 'tip', 200, -0.1);
    });

    // Valid charge rows
    db.prepare(
      `INSERT INTO dining_order_charges (id, order_id, kitchen_id, kind, label, amount_cents, rate_percent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('chg-1', 'ord-1', 'kitchen-1', 'discount', 'Promo', 500, null);
    db.prepare(
      `INSERT INTO dining_order_charges (id, order_id, kitchen_id, kind, label, amount_cents, rate_percent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('chg-2', 'ord-1', 'kitchen-1', 'tip', null, 270, 15);

    const fkErrors = db.prepare(`PRAGMA foreign_key_check`).all();
    assertEquals(fkErrors, []);
  } finally {
    cleanup();
  }
});
