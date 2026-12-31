import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { emailService } from './email.service.ts';
import {
  DigestExpiringItemDTO,
  DigestFrequency,
  DigestMealDTO,
  DigestPreviewDTO,
  NotificationPreferencesDTO,
  RunDueDigestsSummaryDTO,
  SendTestDigestResponseDTO,
  UpdateNotificationPreferencesDTO,
} from '../models/data-models/notification.model.ts';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const DAILY_COOLDOWN_MS = 20 * MS_PER_HOUR;
const WEEKLY_COOLDOWN_MS = 6 * MS_PER_DAY;

const DEFAULT_PREFERENCES = {
  digestEnabled: false,
  digestFrequency: 'daily' as DigestFrequency,
  digestHour: 8,
  expiryWindowDays: 3,
  includeTonightDinner: true,
};

interface NotificationPreferencesRow {
  id: string;
  user_id: string;
  kitchen_id: string;
  digest_enabled: number;
  digest_frequency: DigestFrequency;
  digest_hour: number;
  expiry_window_days: number;
  include_tonight_dinner: number;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DueDigestRow extends NotificationPreferencesRow {
  user_email: string;
}

interface ExpiringItemQueryRow {
  id: string;
  label: string;
  quantity: number;
  expiration_date: string;
  unit_name: string | null;
  unit_short_name: string | null;
  location_name: string | null;
}

interface TodayMealQueryRow {
  id: string;
  meal_type: string;
  recipe_id: string | null;
  recipe_name: string;
  planned_date: string;
  servings: number | null;
  prep_time_minutes: number | null;
  cooked: number;
  dining_restaurant_name: string | null;
  dining_order_type: string | null;
}

export interface DigestDeliveryPayload {
  to: string;
  userId: string;
  kitchenId: string;
  subject: string;
  textBody: string;
  preview: DigestPreviewDTO;
}

export type DigestSendFn = (payload: DigestDeliveryPayload) => Promise<void> | void;

const defaultDigestSendFn: DigestSendFn = async (payload) => {
  await emailService.sendEmail({
    to: payload.to,
    subject: payload.subject,
    text: payload.textBody,
  });
};

/** Parses SQLite `YYYY-MM-DD HH:MM:SS` UTC timestamps as well as ISO-8601 strings. */
function parseTimestamp(value: string): Date {
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    return new Date(`${value.replace(' ', 'T')}Z`);
  }
  return new Date(value);
}

function mapRowToDTO(row: NotificationPreferencesRow): NotificationPreferencesDTO {
  return {
    id: row.id,
    userId: row.user_id,
    kitchenId: row.kitchen_id,
    digestEnabled: Boolean(row.digest_enabled),
    digestFrequency: row.digest_frequency,
    digestHour: row.digest_hour,
    expiryWindowDays: row.expiry_window_days,
    includeTonightDinner: Boolean(row.include_tonight_dinner),
    lastSentAt: row.last_sent_at ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function formatSubject(
  kitchenName: string,
  expiringCount: number,
  mealsCount: number,
): string {
  if (expiringCount > 0 && mealsCount > 0) {
    return `[Pantry] ${kitchenName}: ${expiringCount} expiring item${
      expiringCount === 1 ? '' : 's'
    } & today's meals`;
  }
  if (expiringCount > 0) {
    return `[Pantry] ${kitchenName}: ${expiringCount} ingredient item${
      expiringCount === 1 ? '' : 's'
    } expiring soon`;
  }
  if (mealsCount > 0) {
    return `[Pantry] ${kitchenName}: Today's meal plan`;
  }
  return `[Pantry] ${kitchenName}: Kitchen digest`;
}

function formatDiningMealLabel(restaurantName: string, orderType: string | null): string {
  const cleanName = restaurantName.trim();
  const cleanType = orderType?.trim();
  return cleanType ? `Eating out at ${cleanName} (${cleanType})` : `Eating out at ${cleanName}`;
}

function formatTextBody(
  kitchenName: string,
  todayDate: string,
  expiryWindowDays: number,
  includeTonightDinner: boolean,
  expiringItems: DigestExpiringItemDTO[],
  tonightMeals: DigestMealDTO[],
  diningMealIds: ReadonlySet<string> = new Set(),
): string {
  const lines: string[] = [
    `Pantry Digest for ${kitchenName} (${todayDate})`,
    '',
  ];

  if (expiringItems.length > 0) {
    lines.push(`Expiring within ${expiryWindowDays} day${expiryWindowDays === 1 ? '' : 's'}:`);
    for (const item of expiringItems) {
      const unitLabel = item.unitShortName || item.unitName;
      const qtyUnit = unitLabel ? `${item.quantity} ${unitLabel}` : `${item.quantity}`;
      const dayText = item.daysUntilExpiry === 0
        ? 'expires today'
        : `in ${item.daysUntilExpiry} day${item.daysUntilExpiry === 1 ? '' : 's'}`;
      const locText = item.locationName ? ` · ${item.locationName}` : '';
      lines.push(
        `- ${item.label} (${qtyUnit}${locText}) — ${dayText} (${item.expirationDate.slice(0, 10)})`,
      );
    }
    lines.push('');
  }

  if (includeTonightDinner && tonightMeals.length > 0) {
    lines.push("Today's planned meals:");
    for (const meal of tonightMeals) {
      if (diningMealIds.has(meal.id)) {
        lines.push(`- ${meal.mealType}: ${meal.recipeName}`);
        continue;
      }
      const metaParts: string[] = [];
      if (meal.servings !== null) metaParts.push(`${meal.servings} servings`);
      if (meal.prepTimeMinutes !== null) metaParts.push(`${meal.prepTimeMinutes}m prep`);
      const meta = metaParts.length > 0 ? ` (${metaParts.join(', ')})` : '';
      lines.push(`- ${meal.mealType}: ${meal.recipeName}${meta}`);
    }
    lines.push('');
  }

  if (expiringItems.length === 0 && tonightMeals.length === 0) {
    lines.push(
      `All clear — no ingredient items expiring within ${expiryWindowDays} day${
        expiryWindowDays === 1 ? '' : 's'
      } and no meals planned for today.`,
    );
  }

  return lines.join('\n').trim();
}

export class DigestService {
  /** Returns stored preferences for `(userId, kitchenId)` or sensible defaults. */
  getPreferences(userId: string, kitchenId: string): NotificationPreferencesDTO {
    const db = getDB();
    const row = db.prepare(
      `SELECT id, user_id, kitchen_id, digest_enabled, digest_frequency,
              digest_hour, expiry_window_days, include_tonight_dinner,
              last_sent_at, created_at, updated_at
       FROM notification_preferences
       WHERE user_id = ? AND kitchen_id = ?`,
    ).get(userId, kitchenId) as NotificationPreferencesRow | undefined;

    if (row) {
      return mapRowToDTO(row);
    }

    return {
      id: null,
      userId,
      kitchenId,
      digestEnabled: DEFAULT_PREFERENCES.digestEnabled,
      digestFrequency: DEFAULT_PREFERENCES.digestFrequency,
      digestHour: DEFAULT_PREFERENCES.digestHour,
      expiryWindowDays: DEFAULT_PREFERENCES.expiryWindowDays,
      includeTonightDinner: DEFAULT_PREFERENCES.includeTonightDinner,
      lastSentAt: null,
      createdAt: null,
      updatedAt: null,
    };
  }

  /** Upserts notification preferences for `(userId, kitchenId)`. */
  updatePreferences(
    userId: string,
    kitchenId: string,
    dto: UpdateNotificationPreferencesDTO,
  ): NotificationPreferencesDTO {
    const db = getDB();
    const current = this.getPreferences(userId, kitchenId);
    const nowIso = new Date().toISOString();

    const nextEnabled = dto.digestEnabled ?? current.digestEnabled;
    const nextFrequency = dto.digestFrequency ?? current.digestFrequency;
    const nextHour = dto.digestHour ?? current.digestHour;
    const nextWindowDays = dto.expiryWindowDays ?? current.expiryWindowDays;
    const nextIncludeDinner = dto.includeTonightDinner ?? current.includeTonightDinner;

    try {
      if (current.id) {
        db.prepare(
          `UPDATE notification_preferences
           SET digest_enabled = ?,
               digest_frequency = ?,
               digest_hour = ?,
               expiry_window_days = ?,
               include_tonight_dinner = ?,
               updated_at = ?
           WHERE user_id = ? AND kitchen_id = ?`,
        ).run(
          nextEnabled ? 1 : 0,
          nextFrequency,
          nextHour,
          nextWindowDays,
          nextIncludeDinner ? 1 : 0,
          nowIso,
          userId,
          kitchenId,
        );
      } else {
        const id = crypto.randomUUID();
        db.prepare(
          `INSERT INTO notification_preferences (
             id, user_id, kitchen_id, digest_enabled, digest_frequency,
             digest_hour, expiry_window_days, include_tonight_dinner,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          userId,
          kitchenId,
          nextEnabled ? 1 : 0,
          nextFrequency,
          nextHour,
          nextWindowDays,
          nextIncludeDinner ? 1 : 0,
          nowIso,
          nowIso,
        );
      }
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('FOREIGN KEY constraint failed')) {
        throw new AppError(404, 'User or kitchen workspace not found.');
      }
      throw error;
    }

    return this.getPreferences(userId, kitchenId);
  }

  /**
   * Compiles an expiry & meal digest preview for `userId` in `kitchenId` at `now`.
   */
  buildDigestForUser(
    userId: string,
    kitchenId: string,
    now: Date = new Date(),
  ): DigestPreviewDTO {
    const db = getDB();
    const prefs = this.getPreferences(userId, kitchenId);

    const kitchenRow = db.prepare('SELECT name FROM kitchens WHERE id = ?').get(kitchenId) as
      | { name: string }
      | undefined;
    const kitchenName = kitchenRow?.name || 'Your Kitchen';

    const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

    const itemRows = db.prepare(
      `SELECT ii.id, ii.label, ii.quantity, ii.expiration_date,
              u.name AS unit_name, u.short_name AS unit_short_name,
              l.name AS location_name
       FROM ingredient_items ii
       LEFT JOIN units u ON u.id = ii.unit_id
       LEFT JOIN locations l ON l.id = ii.location_id
       WHERE ii.kitchen_id = ?
         AND ii.quantity > 0
         AND ii.expiration_date IS NOT NULL`,
    ).all(kitchenId) as ExpiringItemQueryRow[];

    const expiringCandidates: Array<{ expMs: number; item: DigestExpiringItemDTO }> = [];
    for (const row of itemRows) {
      const calendar = /^(\d{4})-(\d{2})-(\d{2})/.exec(row.expiration_date.trim());
      let expDayMs: number;
      if (calendar) {
        expDayMs = Date.UTC(Number(calendar[1]), Number(calendar[2]) - 1, Number(calendar[3]));
      } else {
        const parsed = new Date(row.expiration_date);
        if (!Number.isFinite(parsed.getTime())) continue;
        expDayMs = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
      }
      const daysUntilExpiry = Math.round((expDayMs - todayUtcMs) / MS_PER_DAY);
      if (daysUntilExpiry < 0 || daysUntilExpiry > prefs.expiryWindowDays) continue;

      expiringCandidates.push({
        expMs: expDayMs,
        item: {
          id: row.id,
          label: row.label,
          quantity: row.quantity,
          unitName: row.unit_name ?? '',
          unitShortName: row.unit_short_name ?? '',
          locationName: row.location_name ?? '',
          expirationDate: row.expiration_date,
          daysUntilExpiry,
        },
      });
    }

    expiringCandidates.sort((a, b) => a.expMs - b.expMs);
    const expiringItems = expiringCandidates.map((entry) => entry.item);

    const todayDate = now.toISOString().slice(0, 10);
    let tonightMeals: DigestMealDTO[] = [];
    const diningMealIds = new Set<string>();

    if (prefs.includeTonightDinner) {
      const mealRows = db.prepare(
        `SELECT mp.id, mp.meal_type, mp.recipe_id, mp.recipe_name, mp.planned_date,
                mp.servings, mp.prep_time_minutes, mp.cooked,
                d.restaurant_name AS dining_restaurant_name,
                d.order_type AS dining_order_type
         FROM meal_plans mp
         LEFT JOIN dining_orders d
           ON d.meal_plan_id = mp.id AND d.kitchen_id = mp.kitchen_id
         WHERE mp.kitchen_id = ? AND mp.planned_date = ?
         ORDER BY CASE mp.meal_type
           WHEN 'Dinner' THEN 0
           WHEN 'Lunch' THEN 1
           WHEN 'Breakfast' THEN 2
           ELSE 3
         END, mp.created_at ASC`,
      ).all(kitchenId, todayDate) as TodayMealQueryRow[];

      tonightMeals = mealRows.map((row) => {
        const isDining = row.dining_restaurant_name !== null;
        if (isDining) {
          diningMealIds.add(row.id);
        }
        return {
          id: row.id,
          mealType: row.meal_type,
          recipeId: isDining ? null : (row.recipe_id ?? null),
          recipeName: isDining
            ? formatDiningMealLabel(row.dining_restaurant_name!, row.dining_order_type)
            : row.recipe_name,
          plannedDate: row.planned_date,
          servings: row.servings ?? null,
          prepTimeMinutes: row.prep_time_minutes ?? null,
          cooked: Boolean(row.cooked),
        };
      });
    }

    const hasContent = expiringItems.length > 0 || tonightMeals.length > 0;
    const subject = formatSubject(kitchenName, expiringItems.length, tonightMeals.length);
    const textBody = formatTextBody(
      kitchenName,
      todayDate,
      prefs.expiryWindowDays,
      prefs.includeTonightDinner,
      expiringItems,
      tonightMeals,
      diningMealIds,
    );

    return {
      kitchenId,
      kitchenName,
      generatedAt: now.toISOString(),
      expiryWindowDays: prefs.expiryWindowDays,
      includeTonightDinner: prefs.includeTonightDinner,
      expiringItems,
      tonightMeals,
      subject,
      textBody,
      hasContent,
    };
  }

  /**
   * Compiles and immediately dispatches a test digest for the current user + active kitchen
   * without touching `last_sent_at` (so scheduled idempotency stays unaffected).
   */
  async sendTestDigest(
    userId: string,
    kitchenId: string,
    fallbackEmail = '',
    sendFn: DigestSendFn = defaultDigestSendFn,
  ): Promise<SendTestDigestResponseDTO> {
    const db = getDB();
    const userRow = db.prepare('SELECT email FROM users WHERE id = ?').get(userId) as
      | { email: string }
      | undefined;
    const to = userRow?.email || fallbackEmail;
    const preview = this.buildDigestForUser(userId, kitchenId);

    try {
      await sendFn({
        to,
        userId,
        kitchenId,
        subject: preview.subject,
        textBody: preview.textBody,
        preview,
      });
      return { sent: true, preview };
    } catch (error) {
      console.error('Failed to send test digest:', error);
      return { sent: false, preview };
    }
  }

  /**
   * Dispatches due digests for all enabled user-kitchen preferences matching `now.getUTCHours()`,
   * enforcing cooldown idempotency via `last_sent_at`.
   */
  async runDueDigests(
    now: Date = new Date(),
    sendFn: DigestSendFn = defaultDigestSendFn,
  ): Promise<RunDueDigestsSummaryDTO> {
    const db = getDB();
    const currentUtcHour = now.getUTCHours();

    const rows = db.prepare(
      `SELECT np.id, np.user_id, np.kitchen_id, np.digest_enabled, np.digest_frequency,
              np.digest_hour, np.expiry_window_days, np.include_tonight_dinner,
              np.last_sent_at, np.created_at, np.updated_at,
              u.email AS user_email
       FROM notification_preferences np
       INNER JOIN users u ON u.id = np.user_id
       INNER JOIN kitchen_memberships km
         ON km.kitchen_id = np.kitchen_id
         AND km.user_id = np.user_id
         AND km.status = 'active'
       WHERE np.digest_enabled = 1
         AND np.digest_hour = ?
         AND u.status = 'active'`,
    ).all(currentUtcHour) as DueDigestRow[];

    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    let sentCount = 0;
    let skippedCount = 0;

    const updateLastSentStmt = db.prepare(
      'UPDATE notification_preferences SET last_sent_at = ?, updated_at = ? WHERE id = ?',
    );

    for (const row of rows) {
      if (row.last_sent_at) {
        const lastSentMs = parseTimestamp(row.last_sent_at).getTime();
        if (Number.isFinite(lastSentMs)) {
          const cooldownMs = row.digest_frequency === 'weekly'
            ? WEEKLY_COOLDOWN_MS
            : DAILY_COOLDOWN_MS;
          if (nowMs - lastSentMs < cooldownMs) {
            skippedCount++;
            continue;
          }
        }
      }

      const preview = this.buildDigestForUser(row.user_id, row.kitchen_id, now);
      if (!preview.hasContent) {
        skippedCount++;
        continue;
      }

      try {
        await sendFn({
          to: row.user_email,
          userId: row.user_id,
          kitchenId: row.kitchen_id,
          subject: preview.subject,
          textBody: preview.textBody,
          preview,
        });
        updateLastSentStmt.run(nowIso, nowIso, row.id);
        sentCount++;
      } catch (error) {
        console.error(
          `Failed to dispatch scheduled digest for user=${row.user_id} kitchen=${row.kitchen_id}:`,
          error,
        );
        skippedCount++;
      }
    }

    return {
      checkedCount: rows.length,
      sentCount,
      skippedCount,
    };
  }
}

export const digestService = new DigestService();
