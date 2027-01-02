import { Database } from '@db/sqlite';
import { assertEquals, assertExists, assertStringIncludes } from '@std/assert';
import { Hono } from 'hono';
import { closeDB, setDB } from '../src/db/client.ts';
import { errorHandler } from '../src/middleware/errorHandler.ts';
import {
  DigestPreviewDTO,
  NotificationPreferencesDTO,
} from '../src/models/data-models/notification.model.ts';
import api from '../src/routes/index.ts';
import { notificationRoutes } from '../src/routes/notifications.routes.ts';
import { DigestDeliveryPayload, digestService } from '../src/services/digest.service.ts';
import { validateUpdateNotificationPreferences } from '../src/validators/notification.validator.ts';

function initIsolatedMigratedDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const files = [...Deno.readDirSync('migrations')]
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  for (const file of files) {
    db.exec(Deno.readTextFileSync(`migrations/${file}`));
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }

  setDB(db);
  return db;
}

function createNotificationsTestApp(): Hono {
  const testApp = new Hono();
  testApp.route('/api/v1/notifications', notificationRoutes);
  testApp.route('/api', api);
  testApp.onError(errorHandler);
  return testApp;
}

interface DigestFixtures {
  testApp: Hono;
  tokenA: string;
  tokenB: string;
  viewerTokenA: string;
  userA: string;
  userB: string;
  viewerUserA: string;
  kitchenA: string;
  kitchenB: string;
  gramUnitId: number;
  fridgeLocationId: number;
}

async function setupFixtures(db: Database): Promise<DigestFixtures> {
  db.exec('DELETE FROM auth_rate_limits;');
  db.exec('DELETE FROM notification_preferences;');
  db.exec('DELETE FROM meal_plans;');
  db.exec('DELETE FROM ingredient_items;');
  db.exec('DELETE FROM ingredients;');
  db.exec('DELETE FROM ingredient_groups;');

  const ensureUnit = (): number => {
    const existing = db.prepare("SELECT id FROM units WHERE short_name = 'g'").get() as
      | { id: number }
      | undefined;
    if (existing) return existing.id;
    db.prepare(
      "INSERT INTO units (name, short_name, type, to_base_factor) VALUES ('gram', 'g', 'weight', 1)",
    ).run();
    return (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
  };

  const ensureLocation = (): number => {
    const existing = db.prepare("SELECT id FROM locations WHERE name = 'Fridge'").get() as
      | { id: number }
      | undefined;
    if (existing) return existing.id;
    db.prepare("INSERT INTO locations (name) VALUES ('Fridge')").run();
    return (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
  };

  const gramUnitId = ensureUnit();
  const fridgeLocationId = ensureLocation();
  const testApp = createNotificationsTestApp();
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const password = 'Password123!';

  const signupAndCreateKitchen = async (label: string, kitchenName: string) => {
    const email = `digest_${label}_${suffix}@pantry.app`;
    const signupRes = await testApp.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: `User ${label}` }),
    });
    assertEquals(signupRes.status, 201);
    const signupJson = await signupRes.json();
    const token = signupJson.data.accessToken as string;
    const userId = signupJson.data.user.id as string;

    const kRes = await testApp.request('/api/v1/kitchens', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: kitchenName }),
    });
    assertEquals(kRes.status, 201);
    const kitchenId = (await kRes.json()).data.id as string;
    return { token, userId, kitchenId };
  };

  const a = await signupAndCreateKitchen('a', 'Alpha Kitchen');
  const b = await signupAndCreateKitchen('b', 'Beta Kitchen');

  const viewerEmail = `digest_viewer_${suffix}@pantry.app`;
  const vSignup = await testApp.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, password, fullName: 'Viewer A' }),
  });
  assertEquals(vSignup.status, 201);
  const vJson = await vSignup.json();
  const viewerTokenA = vJson.data.accessToken as string;
  const viewerUserA = vJson.data.user.id as string;

  const inviteRes = await testApp.request(`/api/v1/kitchens/${a.kitchenId}/members`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
  });
  assertEquals(inviteRes.status, 201);

  return {
    testApp,
    tokenA: a.token,
    tokenB: b.token,
    viewerTokenA,
    userA: a.userId,
    userB: b.userId,
    viewerUserA,
    kitchenA: a.kitchenId,
    kitchenB: b.kitchenId,
    gramUnitId,
    fridgeLocationId,
  };
}

Deno.test('Notification Migration - creates notification_preferences table, index, and constraints', () => {
  const db = initIsolatedMigratedDB();
  try {
    const table = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notification_preferences'",
    ).get() as { name: string } | undefined;
    assertExists(table);

    const cols = db.prepare('PRAGMA table_info(notification_preferences)').all() as Array<{
      name: string;
    }>;
    const colNames = new Set(cols.map((c) => c.name));
    for (
      const expected of [
        'id',
        'user_id',
        'kitchen_id',
        'digest_enabled',
        'digest_frequency',
        'digest_hour',
        'expiry_window_days',
        'include_tonight_dinner',
        'last_sent_at',
        'created_at',
        'updated_at',
      ]
    ) {
      assertEquals(colNames.has(expected), true, `Missing column ${expected}`);
    }

    const indexes = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notification_preferences'",
    ).all() as Array<{ name: string }>;
    const idxNames = new Set(indexes.map((i) => i.name));
    assertEquals(idxNames.has('idx_notification_preferences_digest_schedule'), true);

    // CHECK and UNIQUE constraints
    db.prepare(
      "INSERT INTO users (id, email, email_normalized) VALUES ('u-chk', 'chk@pantry.app', 'chk@pantry.app')",
    ).run();
    db.prepare("INSERT INTO kitchens (id, name) VALUES ('k-chk', 'Check Kitchen')").run();
    db.prepare(
      "INSERT INTO notification_preferences (id, user_id, kitchen_id) VALUES ('np-1', 'u-chk', 'k-chk')",
    ).run();

    const constraintQueries = [
      "INSERT INTO notification_preferences (id, user_id, kitchen_id) VALUES ('np-dup', 'u-chk', 'k-chk')",
      "INSERT INTO notification_preferences (id, user_id, kitchen_id, digest_frequency) VALUES ('np-bad-freq', 'u-chk', 'ktc_00000000-0000-4000-8000-000000000000', 'hourly')",
      "INSERT INTO notification_preferences (id, user_id, kitchen_id, digest_hour) VALUES ('np-bad-hr', 'u-chk', 'ktc_00000000-0000-4000-8000-000000000000', 24)",
      "INSERT INTO notification_preferences (id, user_id, kitchen_id, expiry_window_days) VALUES ('np-bad-win', 'u-chk', 'ktc_00000000-0000-4000-8000-000000000000', 0)",
    ];
    for (const sql of constraintQueries) {
      let failed = false;
      try {
        db.prepare(sql).run();
      } catch {
        failed = true;
      }
      assertEquals(failed, true, `Expected constraint failure for: ${sql}`);
    }
  } finally {
    closeDB();
  }
});

Deno.test('Notification Validator - accepts valid payloads and rejects invalid fields', () => {
  assertEquals(
    validateUpdateNotificationPreferences({
      digestEnabled: true,
      digestFrequency: 'daily',
      digestHour: 8,
      expiryWindowDays: 3,
      includeTonightDinner: true,
    }).isValid,
    true,
  );
  assertEquals(
    validateUpdateNotificationPreferences({
      digestEnabled: false,
      digestFrequency: 'weekly',
      digestHour: 0,
      expiryWindowDays: 30,
      includeTonightDinner: false,
    }).isValid,
    true,
  );
  assertEquals(
    validateUpdateNotificationPreferences({ digestHour: 23, expiryWindowDays: 1 }).isValid,
    true,
  );

  const invalidCases: unknown[] = [
    null,
    'bad',
    [],
    {},
    { digestEnabled: 'true' },
    { digestEnabled: 1 },
    { digestFrequency: 'hourly' },
    { digestFrequency: 123 },
    { digestHour: -1 },
    { digestHour: 24 },
    { digestHour: 8.5 },
    { digestHour: '8' },
    { expiryWindowDays: 0 },
    { expiryWindowDays: 31 },
    { expiryWindowDays: 3.5 },
    { expiryWindowDays: '3' },
    { includeTonightDinner: 'yes' },
    { includeTonightDinner: null },
  ];

  for (const bad of invalidCases) {
    assertEquals(
      validateUpdateNotificationPreferences(bad).isValid,
      false,
      `Expected invalid for ${JSON.stringify(bad)}`,
    );
  }
});

Deno.test('DigestService - preferences defaults, upsert CRUD, and per-user/per-kitchen scoping', async () => {
  const db = initIsolatedMigratedDB();
  try {
    const f = await setupFixtures(db);

    // Defaults when no row stored
    const defaults: NotificationPreferencesDTO = digestService.getPreferences(f.userA, f.kitchenA);
    assertEquals(defaults.digestEnabled, false);
    assertEquals(defaults.digestFrequency, 'daily');
    assertEquals(defaults.digestHour, 8);
    assertEquals(defaults.expiryWindowDays, 3);
    assertEquals(defaults.includeTonightDinner, true);
    assertEquals(defaults.lastSentAt, null);

    // Upsert initial preferences
    const created = digestService.updatePreferences(f.userA, f.kitchenA, {
      digestEnabled: true,
      digestFrequency: 'weekly',
      digestHour: 17,
      expiryWindowDays: 7,
      includeTonightDinner: false,
    });
    assertExists(created.id);
    assertEquals(created.digestEnabled, true);
    assertEquals(created.digestFrequency, 'weekly');
    assertEquals(created.digestHour, 17);
    assertEquals(created.expiryWindowDays, 7);
    assertEquals(created.includeTonightDinner, false);

    // Update existing row preserves id
    const updated = digestService.updatePreferences(f.userA, f.kitchenA, {
      digestHour: 9,
      includeTonightDinner: true,
    });
    assertEquals(updated.id, created.id);
    assertEquals(updated.digestEnabled, true);
    assertEquals(updated.digestFrequency, 'weekly');
    assertEquals(updated.digestHour, 9);
    assertEquals(updated.expiryWindowDays, 7);
    assertEquals(updated.includeTonightDinner, true);

    // Same user in different kitchen gets defaults (independent preference row)
    const otherKitchenPrefs = digestService.getPreferences(f.userA, f.kitchenB);
    assertEquals(otherKitchenPrefs.digestEnabled, false);
    assertEquals(otherKitchenPrefs.digestHour, 8);

    // Another member in same kitchen gets their own independent defaults
    const viewerPrefs = digestService.getPreferences(f.viewerUserA, f.kitchenA);
    assertEquals(viewerPrefs.digestEnabled, false);
  } finally {
    closeDB();
  }
});

Deno.test('DigestService - buildDigestForUser filters expiring items, tonight meals, and kitchen isolation', async () => {
  const db = initIsolatedMigratedDB();
  try {
    const f = await setupFixtures(db);
    const now = new Date('2026-12-12T08:00:00.000Z');
    const todayDate = '2026-12-12';

    digestService.updatePreferences(f.userA, f.kitchenA, {
      digestEnabled: true,
      expiryWindowDays: 3,
      includeTonightDinner: true,
    });

    const insertItem = (
      id: string,
      kitchenId: string,
      label: string,
      qty: number,
      expirationDate: string | null,
    ) => {
      db.prepare(`
        INSERT INTO ingredient_items (
          id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        label,
        qty,
        f.gramUnitId,
        f.fridgeLocationId,
        expirationDate,
        '2026-12-01T00:00:00.000Z',
        kitchenId,
      );
    };

    // Kitchen A items:
    // 1. Expired yesterday (excluded)
    insertItem('item-expired', f.kitchenA, 'Expired Yogurt', 200, '2026-12-11T08:00:00.000Z');
    // 2. Expiring in 2 days (included, second soonest)
    insertItem('item-2d', f.kitchenA, 'Baby Spinach', 150, '2026-12-14T08:00:00.000Z');
    // 3. Expiring in 12 hours (included, first soonest)
    insertItem('item-today', f.kitchenA, 'Fresh Salmon', 300, '2026-12-12T20:00:00.000Z');
    // 4. Expiring in 3 days exact boundary (included, third soonest)
    insertItem('item-3d', f.kitchenA, 'Greek Yogurt', 250, '2026-12-15T08:00:00.000Z');
    // 5. Expiring in 5 days (outside 3-day window, excluded)
    insertItem('item-5d', f.kitchenA, 'Cheddar Block', 400, '2026-12-17T08:00:00.000Z');
    // 6. Out of stock quantity 0 (excluded)
    insertItem('item-empty', f.kitchenA, 'Empty Milk', 0, '2026-12-13T08:00:00.000Z');
    // 7. No expiration date (excluded)
    insertItem('item-null', f.kitchenA, 'Kosher Salt', 500, null);
    // Kitchen B item expiring tomorrow (isolated, excluded from Kitchen A)
    insertItem('item-kb', f.kitchenB, 'Kitchen B Tofu', 350, '2026-12-13T08:00:00.000Z');

    // Meal plans:
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES (?, 'Saturday', ?, 'Dinner', ?, 4, 30, 0, ?)
    `).run('mp-today-a', todayDate, 'Lemon Herb Salmon', f.kitchenA);
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES (?, 'Sunday', '2026-12-13', 'Dinner', ?, 2, 20, 0, ?)
    `).run('mp-tomorrow-a', 'Tomorrow Pasta', f.kitchenA);
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES (?, 'Saturday', ?, 'Dinner', ?, 2, 25, 0, ?)
    `).run('mp-today-b', todayDate, 'Kitchen B Curry', f.kitchenB);

    const preview: DigestPreviewDTO = digestService.buildDigestForUser(f.userA, f.kitchenA, now);
    assertEquals(preview.kitchenName, 'Alpha Kitchen');
    assertEquals(preview.generatedAt, now.toISOString());
    assertEquals(preview.hasContent, true);
    assertEquals(
      preview.expiringItems.map((i) => i.label),
      ['Fresh Salmon', 'Baby Spinach', 'Greek Yogurt'],
    );
    assertEquals(preview.expiringItems[0].daysUntilExpiry, 0);
    assertEquals(preview.expiringItems[1].daysUntilExpiry, 2);
    assertEquals(preview.expiringItems[2].daysUntilExpiry, 3);
    assertEquals(preview.tonightMeals.map((m) => m.recipeName), ['Lemon Herb Salmon']);
    assertStringIncludes(preview.subject, 'Alpha Kitchen');
    assertStringIncludes(preview.textBody, 'Fresh Salmon');
    assertStringIncludes(preview.textBody, 'Lemon Herb Salmon');

    // When includeTonightDinner is turned off, tonightMeals must be empty
    digestService.updatePreferences(f.userA, f.kitchenA, { includeTonightDinner: false });
    const withoutDinner = digestService.buildDigestForUser(f.userA, f.kitchenA, now);
    assertEquals(withoutDinner.tonightMeals.length, 0);
    assertEquals(withoutDinner.expiringItems.length, 3);
    assertEquals(withoutDinner.hasContent, true);
  } finally {
    closeDB();
  }
});

Deno.test('DigestService - runDueDigests schedule matching, empty skip, and daily/weekly idempotency', async () => {
  const db = initIsolatedMigratedDB();
  try {
    const f = await setupFixtures(db);
    const eightAm = new Date('2026-12-12T08:00:00.000Z');
    const nineAm = new Date('2026-12-12T09:00:00.000Z');

    // Configure userA (daily @ 8 UTC) and viewerUserA (weekly @ 8 UTC) in kitchenA, userB (disabled @ 8 UTC) in kitchenB
    digestService.updatePreferences(f.userA, f.kitchenA, {
      digestEnabled: true,
      digestFrequency: 'daily',
      digestHour: 8,
      expiryWindowDays: 3,
      includeTonightDinner: true,
    });
    digestService.updatePreferences(f.viewerUserA, f.kitchenA, {
      digestEnabled: true,
      digestFrequency: 'weekly',
      digestHour: 8,
      expiryWindowDays: 3,
      includeTonightDinner: true,
    });
    digestService.updatePreferences(f.userB, f.kitchenB, {
      digestEnabled: false,
      digestFrequency: 'daily',
      digestHour: 8,
    });

    // At 9 AM, nobody is scheduled
    const sentPayloads: DigestDeliveryPayload[] = [];
    const sendSpy = (payload: DigestDeliveryPayload) => {
      sentPayloads.push(payload);
    };
    const nineAmRun = await digestService.runDueDigests(nineAm, sendSpy);
    assertEquals(nineAmRun, { checkedCount: 0, sentCount: 0, skippedCount: 0 });

    // At 8 AM with NO expiring items and NO meals -> hasContent=false -> checked=2, sent=0, skipped=2
    const emptyRun = await digestService.runDueDigests(eightAm, sendSpy);
    assertEquals(emptyRun, { checkedCount: 2, sentCount: 0, skippedCount: 2 });
    assertEquals(sentPayloads.length, 0);
    assertEquals(digestService.getPreferences(f.userA, f.kitchenA).lastSentAt, null);

    // Add an expiring item in Kitchen A so hasContent=true
    db.prepare(`
      INSERT INTO ingredient_items (
        id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'item-due-1',
      'Avocados',
      3,
      f.gramUnitId,
      f.fridgeLocationId,
      '2026-12-13T08:00:00.000Z',
      '2026-12-10T00:00:00.000Z',
      f.kitchenA,
    );

    // First run at 8 AM dispatches both daily & weekly enabled preferences
    const firstRun = await digestService.runDueDigests(eightAm, sendSpy);
    assertEquals(firstRun, { checkedCount: 2, sentCount: 2, skippedCount: 0 });
    assertEquals(sentPayloads.length, 2);
    assertEquals(
      digestService.getPreferences(f.userA, f.kitchenA).lastSentAt,
      eightAm.toISOString(),
    );

    // Re-running within 19 hours (same hour or artificially moved to +19h with digest_hour updated) skips both
    sentPayloads.length = 0;
    const immediateRetry = await digestService.runDueDigests(eightAm, sendSpy);
    assertEquals(immediateRetry, { checkedCount: 2, sentCount: 0, skippedCount: 2 });
    assertEquals(sentPayloads.length, 0);

    // 24 hours later (next day @ 8 AM): daily user sends again; weekly user skips (< 6 days)!
    const nextDayEightAm = new Date('2026-12-13T08:00:00.000Z');
    // Keep Avocados expiring after nextDayEightAm by testing an item expiring 2026-12-14
    db.prepare(
      `UPDATE ingredient_items SET expiration_date = '2026-12-14T08:00:00.000Z' WHERE id = 'item-due-1'`,
    )
      .run();
    const dayTwoRun = await digestService.runDueDigests(nextDayEightAm, sendSpy);
    assertEquals(dayTwoRun, { checkedCount: 2, sentCount: 1, skippedCount: 1 });
    assertEquals(sentPayloads.length, 1);
    assertEquals(sentPayloads[0].userId, f.userA);

    // 6 days + 1 hour after firstRun -> both daily and weekly eligible again
    sentPayloads.length = 0;
    const sevenDaysLater = new Date('2026-12-19T08:00:00.000Z');
    db.prepare(
      `UPDATE ingredient_items SET expiration_date = '2026-12-20T08:00:00.000Z' WHERE id = 'item-due-1'`,
    )
      .run();
    const weekLaterRun = await digestService.runDueDigests(sevenDaysLater, sendSpy);
    assertEquals(weekLaterRun, { checkedCount: 2, sentCount: 2, skippedCount: 0 });
    assertEquals(sentPayloads.length, 2);

    // SQLite CURRENT_TIMESTAMP format ("YYYY-MM-DD HH:MM:SS") is parsed as UTC for cooldown
    sentPayloads.length = 0;
    db.prepare(
      "UPDATE notification_preferences SET last_sent_at = '2026-12-19 07:00:00' WHERE user_id = ? AND kitchen_id = ?",
    ).run(f.userA, f.kitchenA);
    const sameDaySqliteTs = new Date('2026-12-19T08:00:00.000Z');
    const cooldownSqliteRun = await digestService.runDueDigests(sameDaySqliteTs, sendSpy);
    assertEquals(cooldownSqliteRun, { checkedCount: 2, sentCount: 0, skippedCount: 2 });
  } finally {
    closeDB();
  }
});

Deno.test('Notifications Routes - auth, preferences CRUD, preview, send-test-digest, and tenancy isolation', async () => {
  const db = initIsolatedMigratedDB();
  try {
    const f = await setupFixtures(db);

    // 1. Unauthenticated requests rejected (note: pass dummy header or rely on authMiddleware;
    // with ENABLE_TEST_AUTH=1, missing Authorization uses test identity unless explicit invalid Bearer is sent)
    const badAuthRes = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'GET',
      headers: { Authorization: 'Bearer invalid-token' },
    });
    assertEquals(badAuthRes.status, 401);

    // 2. GET /preferences returns defaults
    const getInitial = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
    });
    assertEquals(getInitial.status, 200);
    const initialJson = await getInitial.json();
    assertEquals(initialJson.status, 'success');
    assertEquals(initialJson.data.digestEnabled, false);
    assertEquals(initialJson.data.digestFrequency, 'daily');
    assertEquals(initialJson.data.digestHour, 8);
    assertEquals(initialJson.data.expiryWindowDays, 3);
    assertEquals(initialJson.data.includeTonightDinner, true);

    // 3. PUT /preferences rejects invalid payloads with 400
    const badPut = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
      body: JSON.stringify({ digestHour: 99, expiryWindowDays: 0 }),
    });
    assertEquals(badPut.status, 400);

    // 3b. PUT /preferences rejects malformed JSON with 400
    const badJsonPut = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
      body: '{invalid-json',
    });
    assertEquals(badJsonPut.status, 400);

    // 4. PUT /preferences persists valid preferences
    const putRes = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
      body: JSON.stringify({
        digestEnabled: true,
        digestFrequency: 'weekly',
        digestHour: 18,
        expiryWindowDays: 5,
        includeTonightDinner: true,
      }),
    });
    assertEquals(putRes.status, 200);
    const putJson = await putRes.json();
    assertEquals(putJson.data.digestEnabled, true);
    assertEquals(putJson.data.digestFrequency, 'weekly');
    assertEquals(putJson.data.digestHour, 18);
    assertEquals(putJson.data.expiryWindowDays, 5);

    // Seed item and meal in Kitchen A + Kitchen B
    const inTwoDays = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const todayIso = new Date().toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO ingredient_items (
        id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'route-item-a',
      'Route Chicken',
      500,
      f.gramUnitId,
      f.fridgeLocationId,
      inTwoDays,
      todayIso,
      f.kitchenA,
    );
    db.prepare(`
      INSERT INTO ingredient_items (
        id, label, quantity, unit_id, location_id, expiration_date, purchase_date, kitchen_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'route-item-b',
      'Kitchen B Secret Item',
      500,
      f.gramUnitId,
      f.fridgeLocationId,
      inTwoDays,
      todayIso,
      f.kitchenB,
    );
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, kitchen_id)
      VALUES ('route-mp-a', 'Saturday', ?, 'Dinner', 'Roast Chicken', ?)
    `).run(todayIso, f.kitchenA);

    // 5. GET /digest-preview returns only Kitchen A's data
    const previewRes = await f.testApp.request('/api/v1/notifications/digest-preview', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
    });
    assertEquals(previewRes.status, 200);
    const previewJson = await previewRes.json();
    assertEquals(previewJson.data.hasContent, true);
    assertEquals(previewJson.data.expiringItems.map((i: { label: string }) => i.label), [
      'Route Chicken',
    ]);
    assertEquals(previewJson.data.tonightMeals.map((m: { recipeName: string }) => m.recipeName), [
      'Roast Chicken',
    ]);

    // 6. POST /send-test-digest dispatches and returns { sent: true, preview } without altering lastSentAt
    const testSendRes = await f.testApp.request('/api/v1/notifications/send-test-digest', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
    });
    assertEquals(testSendRes.status, 200);
    const testSendJson = await testSendRes.json();
    assertEquals(testSendJson.data.sent, true);
    assertEquals(testSendJson.data.preview.kitchenName, 'Alpha Kitchen');
    assertEquals(digestService.getPreferences(f.userA, f.kitchenA).lastSentAt, null);

    // 7. Cross-kitchen tenancy check: User A cannot access Kitchen B
    const crossTenantRes = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${f.tokenA}`,
        'X-Kitchen-Id': f.kitchenB,
      },
    });
    assertEquals(crossTenantRes.status, 403);

    // 8. Viewer member of Kitchen A can manage their own notification preferences
    const viewerPutRes = await f.testApp.request('/api/v1/notifications/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${f.viewerTokenA}`,
        'X-Kitchen-Id': f.kitchenA,
      },
      body: JSON.stringify({ digestEnabled: true, digestHour: 7 }),
    });
    assertEquals(viewerPutRes.status, 200);
    assertEquals((await viewerPutRes.json()).data.digestHour, 7);
    // Owner's preferences remain untouched (18)
    assertEquals(digestService.getPreferences(f.userA, f.kitchenA).digestHour, 18);
  } finally {
    closeDB();
  }
});

Deno.test('DigestService - labels dining meals as eating out with order type and never "cook"', async () => {
  const db = initIsolatedMigratedDB();
  try {
    const f = await setupFixtures(db);
    const now = new Date('2026-12-12T08:00:00.000Z');
    const todayDate = '2026-12-12';

    digestService.updatePreferences(f.userA, f.kitchenA, {
      digestEnabled: true,
      expiryWindowDays: 3,
      includeTonightDinner: true,
    });

    // Home-cooked breakfast
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES ('mp-digest-cook', 'Saturday', ?, 'Breakfast', 'Lemon Herb Salmon', 4, 30, 0, ?)
    `).run(todayDate, f.kitchenA);

    // Delivery dinner
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES ('mp-digest-delivery', 'Saturday', ?, 'Dinner', NULL, 'Pai Northern Thai', NULL, NULL, 0, ?)
    `).run(todayDate, f.kitchenA);
    db.prepare(`
      INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on)
      VALUES ('do-digest-1', ?, 'mp-digest-delivery', 'Pai Northern Thai', 'delivery', ?)
    `).run(f.kitchenA, todayDate);

    // Takeout lunch
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES ('mp-digest-takeout', 'Saturday', ?, 'Lunch', NULL, 'Sushi Box', 2, 15, 0, ?)
    `).run(todayDate, f.kitchenA);
    db.prepare(`
      INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on)
      VALUES ('do-digest-2', ?, 'mp-digest-takeout', 'Sushi Box', 'takeout', ?)
    `).run(f.kitchenA, todayDate);

    // Dine-in snack
    db.prepare(`
      INSERT INTO meal_plans (id, day, planned_date, meal_type, recipe_id, recipe_name, servings, prep_time_minutes, cooked, kitchen_id)
      VALUES ('mp-digest-rest', 'Saturday', ?, 'Snacks', NULL, 'Kinka Izakaya', NULL, NULL, 0, ?)
    `).run(todayDate, f.kitchenA);
    db.prepare(`
      INSERT INTO dining_orders (id, kitchen_id, meal_plan_id, restaurant_name, order_type, ordered_on)
      VALUES ('do-digest-3', ?, 'mp-digest-rest', 'Kinka Izakaya', 'restaurant', ?)
    `).run(f.kitchenA, todayDate);

    const preview: DigestPreviewDTO = digestService.buildDigestForUser(f.userA, f.kitchenA, now);
    assertEquals(preview.hasContent, true);
    assertEquals(preview.tonightMeals.length, 4);

    assertStringIncludes(preview.textBody, '- Dinner: Eating out at Pai Northern Thai (delivery)');
    assertStringIncludes(preview.textBody, '- Lunch: Eating out at Sushi Box (takeout)');
    assertStringIncludes(preview.textBody, '- Snacks: Eating out at Kinka Izakaya (restaurant)');
    assertStringIncludes(preview.textBody, '- Breakfast: Lemon Herb Salmon (4 servings, 30m prep)');
    assertEquals(preview.textBody.toLowerCase().includes('cook'), false);

    // Dining meal entries in tonightMeals are also clearly labeled as eating out
    const dinner = preview.tonightMeals.find((m) => m.id === 'mp-digest-delivery');
    assertExists(dinner);
    assertStringIncludes(dinner.recipeName, 'Eating out at Pai Northern Thai');
    assertEquals(dinner.recipeName.toLowerCase().includes('cook'), false);

    // Dining meals omit servings/prep metadata even if meal_plans row carries them
    assertEquals(preview.textBody.includes('Sushi Box (takeout) ('), false);
  } finally {
    closeDB();
  }
});
