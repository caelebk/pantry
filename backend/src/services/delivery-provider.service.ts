import type { Database } from '@db/sqlite';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CreateDeliveryProviderDTO,
  DeliveryProviderDTO,
  RestaurantDeliveryProviderDTO,
  SubscriptionStatus,
  UpdateDeliveryProviderDTO,
  UpsertRestaurantDeliveryProviderDTO,
} from '../models/data-models/delivery-provider.model.ts';

interface DeliveryProviderRow {
  id: string;
  kitchen_id: string;
  name: string;
  subscription_name: string | null;
  has_subscription: number;
  subscription_starts_on: string | null;
  subscription_expires_on: string | null;
  subscription_auto_renew: number;
  default_delivery_fee_cents: number | null;
  default_service_fee_percent: number | null;
  archived_at: string | null;
  restaurant_count: number;
}

interface RestaurantDeliveryProviderRow {
  id: string;
  restaurant_id: string;
  provider_id: string;
  provider_name: string;
  subscription_name: string | null;
  has_subscription: number;
  subscription_expires_on: string | null;
  subscription_auto_renew: number;
  default_delivery_fee_cents: number | null;
  delivery_fee_cents: number | null;
  waived_by_subscription: number;
  waiver_min_subtotal_cents: number | null;
  menu_url: string | null;
}

const PROVIDER_SELECT = `
  SELECT
    p.id,
    p.kitchen_id,
    p.name,
    p.subscription_name,
    p.has_subscription,
    p.subscription_starts_on,
    p.subscription_expires_on,
    p.subscription_auto_renew,
    p.default_delivery_fee_cents,
    p.default_service_fee_percent,
    p.archived_at,
    (SELECT COUNT(*)
     FROM restaurant_delivery_providers rdp
     WHERE rdp.provider_id = p.id AND rdp.kitchen_id = p.kitchen_id) AS restaurant_count
  FROM delivery_providers p
`;

const CHUNK_SIZE = 500;

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function normalizeOptionalText(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('UNIQUE constraint failed');
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Computes subscription lifecycle status and whether fee waivers are currently active. */
export function computeSubscriptionStatus(
  hasSubscription: boolean,
  expiresOn: string | null,
  autoRenew: boolean,
  todayIso: string = todayIsoDate(),
): { status: SubscriptionStatus; active: boolean } {
  if (!hasSubscription) {
    return { status: 'none', active: false };
  }
  if (expiresOn && !autoRenew) {
    if (expiresOn < todayIso) {
      return { status: 'expired', active: false };
    }
    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    const expiresMs = Date.parse(`${expiresOn}T00:00:00Z`);
    const diffDays = Math.floor((expiresMs - todayMs) / 86_400_000);
    if (diffDays <= 7) {
      return { status: 'expiring', active: true };
    }
  }
  return { status: 'active', active: true };
}

/** Computes effective delivery fee, preserving the base fee when a subscription is inactive. */
export function computeEffectiveDeliveryFeeCents(
  waivedBySubscription: boolean,
  subscriptionActive: boolean,
  deliveryFeeCents: number | null,
  defaultDeliveryFeeCents: number | null,
): number | null {
  if (waivedBySubscription && subscriptionActive) {
    return 0;
  }
  return deliveryFeeCents ?? defaultDeliveryFeeCents ?? null;
}

function mapProviderRow(row: DeliveryProviderRow, todayIso?: string): DeliveryProviderDTO {
  const hasSubscription = Boolean(row.has_subscription);
  const autoRenew = Boolean(row.subscription_auto_renew);
  const sub = computeSubscriptionStatus(
    hasSubscription,
    row.subscription_expires_on ?? null,
    autoRenew,
    todayIso,
  );
  return {
    id: row.id,
    name: row.name,
    subscriptionName: row.subscription_name ?? null,
    hasSubscription,
    subscriptionStartsOn: row.subscription_starts_on ?? null,
    subscriptionExpiresOn: row.subscription_expires_on ?? null,
    subscriptionAutoRenew: autoRenew,
    subscriptionStatus: sub.status,
    subscriptionActive: sub.active,
    defaultDeliveryFeeCents: row.default_delivery_fee_cents ?? null,
    defaultServiceFeePercent: row.default_service_fee_percent ?? null,
    archived: row.archived_at !== null,
    restaurantCount: Number(row.restaurant_count ?? 0),
  };
}

function mapRestaurantProviderRow(
  row: RestaurantDeliveryProviderRow,
  todayIso?: string,
): RestaurantDeliveryProviderDTO {
  const sub = computeSubscriptionStatus(
    Boolean(row.has_subscription),
    row.subscription_expires_on ?? null,
    Boolean(row.subscription_auto_renew),
    todayIso,
  );
  const waivedBySubscription = Boolean(row.waived_by_subscription);
  const deliveryFeeCents = row.delivery_fee_cents ?? null;
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    providerId: row.provider_id,
    providerName: row.provider_name,
    subscriptionName: row.subscription_name ?? null,
    subscriptionActive: sub.active,
    subscriptionStatus: sub.status,
    deliveryFeeCents,
    effectiveDeliveryFeeCents: computeEffectiveDeliveryFeeCents(
      waivedBySubscription,
      sub.active,
      deliveryFeeCents,
      row.default_delivery_fee_cents ?? null,
    ),
    waivedBySubscription,
    waiverMinSubtotalCents: row.waiver_min_subtotal_cents ?? null,
    menuUrl: row.menu_url ?? null,
  };
}

function assertRestaurantInKitchen(db: Database, restaurantId: string, kitchenId: string): void {
  const existing = db.prepare(
    'SELECT id FROM restaurants WHERE id = ? AND kitchen_id = ?',
  ).get(restaurantId, kitchenId) as { id: string } | undefined;
  if (!existing) {
    throw new AppError(404, 'Restaurant not found.');
  }
}

function assertProviderInKitchen(db: Database, providerId: string, kitchenId: string): void {
  const existing = db.prepare(
    'SELECT id FROM delivery_providers WHERE id = ? AND kitchen_id = ?',
  ).get(providerId, kitchenId) as { id: string } | undefined;
  if (!existing) {
    throw new AppError(404, 'Delivery provider not found.');
  }
}

/** Batch-loads linked delivery providers keyed by restaurant ID for a kitchen. */
export function loadRestaurantDeliveryProviders(
  db: Database,
  kitchenId: string,
  restaurantIds: string[],
  todayIso?: string,
): Map<string, RestaurantDeliveryProviderDTO[]> {
  const map = new Map<string, RestaurantDeliveryProviderDTO[]>();
  if (restaurantIds.length === 0) return map;

  for (let i = 0; i < restaurantIds.length; i += CHUNK_SIZE) {
    const chunk = restaurantIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db.prepare(
      `SELECT
         rdp.id,
         rdp.restaurant_id,
         rdp.provider_id,
         p.name AS provider_name,
         p.subscription_name,
         p.has_subscription,
         p.subscription_expires_on,
         p.subscription_auto_renew,
         p.default_delivery_fee_cents,
         rdp.delivery_fee_cents,
         rdp.waived_by_subscription,
         rdp.waiver_min_subtotal_cents,
         rdp.menu_url
       FROM restaurant_delivery_providers rdp
       JOIN delivery_providers p ON p.id = rdp.provider_id
       WHERE rdp.kitchen_id = ? AND p.kitchen_id = ? AND rdp.restaurant_id IN (${placeholders})
       ORDER BY p.name COLLATE NOCASE ASC`,
    ).all(kitchenId, kitchenId, ...chunk) as RestaurantDeliveryProviderRow[];

    for (const row of rows) {
      const list = map.get(row.restaurant_id) ?? [];
      list.push(mapRestaurantProviderRow(row, todayIso));
      map.set(row.restaurant_id, list);
    }
  }
  return map;
}

/**
 * Updates the last-paid delivery fee for a restaurant-provider link when a delivery order is saved,
 * creating the link if needed while preserving existing waiver settings and menu URL.
 */
export function upsertLastPaidProviderFee(
  db: Database,
  restaurantId: string,
  providerId: string,
  kitchenId: string,
  feeCents: number,
): void {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO restaurant_delivery_providers
       (id, restaurant_id, provider_id, kitchen_id, delivery_fee_cents, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(restaurant_id, provider_id)
     DO UPDATE SET delivery_fee_cents = excluded.delivery_fee_cents, updated_at = datetime('now')`,
  ).run(id, restaurantId, providerId, kitchenId, feeCents);
}

export class DeliveryProviderService {
  list(
    kitchenId: string,
    options?: { includeArchived?: boolean; todayIso?: string },
  ): Promise<DeliveryProviderDTO[]> {
    const includeArchived = Boolean(options?.includeArchived);
    const sql = `
      ${PROVIDER_SELECT}
      WHERE p.kitchen_id = ?
        ${includeArchived ? '' : 'AND p.archived_at IS NULL'}
      ORDER BY p.name COLLATE NOCASE ASC
    `;
    const rows = getDB().prepare(sql).all(kitchenId) as DeliveryProviderRow[];
    return Promise.resolve(rows.map((row) => mapProviderRow(row, options?.todayIso)));
  }

  getById(
    id: string,
    kitchenId: string,
    todayIso?: string,
  ): Promise<DeliveryProviderDTO | null> {
    const row = getDB().prepare(
      `${PROVIDER_SELECT} WHERE p.id = ? AND p.kitchen_id = ?`,
    ).get(id, kitchenId) as DeliveryProviderRow | undefined;
    return Promise.resolve(row ? mapProviderRow(row, todayIso) : null);
  }

  create(
    kitchenId: string,
    userId: string,
    dto: CreateDeliveryProviderDTO,
  ): Promise<DeliveryProviderDTO> {
    try {
      const name = normalizeName(dto.name || '');
      if (!name) throw new AppError(400, 'Delivery provider name is required.');
      const normalized = name.toLocaleLowerCase();
      const db = getDB();

      const duplicate = db.prepare(
        'SELECT id FROM delivery_providers WHERE kitchen_id = ? AND name_normalized = ?',
      ).get(kitchenId, normalized) as { id: string } | undefined;
      if (duplicate) {
        throw new AppError(409, 'A delivery provider with that name already exists.');
      }

      const id = crypto.randomUUID();
      const hasSubscription = Boolean(dto.hasSubscription);
      const subscriptionName = normalizeOptionalText(dto.subscriptionName);
      const startsOn = normalizeOptionalText(dto.subscriptionStartsOn);
      const expiresOn = normalizeOptionalText(dto.subscriptionExpiresOn);
      const autoRenew = Boolean(dto.subscriptionAutoRenew);
      const defaultDeliveryFeeCents = dto.defaultDeliveryFeeCents ?? null;
      const defaultServiceFeePercent = dto.defaultServiceFeePercent ?? null;

      try {
        db.prepare(
          `INSERT INTO delivery_providers (
             id, kitchen_id, name, name_normalized, subscription_name,
             has_subscription, subscription_starts_on, subscription_expires_on,
             subscription_auto_renew, default_delivery_fee_cents, default_service_fee_percent,
             created_by, updated_by
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          kitchenId,
          name,
          normalized,
          subscriptionName,
          hasSubscription ? 1 : 0,
          startsOn,
          expiresOn,
          autoRenew ? 1 : 0,
          defaultDeliveryFeeCents,
          defaultServiceFeePercent,
          userId,
          userId,
        );
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError(409, 'A delivery provider with that name already exists.');
        }
        throw error;
      }

      return this.getById(id, kitchenId).then((created) => created!);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  async update(
    id: string,
    kitchenId: string,
    userId: string,
    dto: UpdateDeliveryProviderDTO,
  ): Promise<DeliveryProviderDTO | null> {
    const db = getDB();
    const existing = db.prepare(
      `SELECT id, name, name_normalized, subscription_name, has_subscription,
              subscription_starts_on, subscription_expires_on, subscription_auto_renew,
              default_delivery_fee_cents, default_service_fee_percent
       FROM delivery_providers
       WHERE id = ? AND kitchen_id = ?`,
    ).get(id, kitchenId) as
      | {
        id: string;
        name: string;
        name_normalized: string;
        subscription_name: string | null;
        has_subscription: number;
        subscription_starts_on: string | null;
        subscription_expires_on: string | null;
        subscription_auto_renew: number;
        default_delivery_fee_cents: number | null;
        default_service_fee_percent: number | null;
      }
      | undefined;
    if (!existing) return null;

    let nextName = existing.name;
    let nextNormalized = existing.name_normalized;
    if (dto.name !== undefined) {
      nextName = normalizeName(dto.name);
      if (!nextName) throw new AppError(400, 'Delivery provider name is required.');
      nextNormalized = nextName.toLocaleLowerCase();
      const duplicate = db.prepare(
        'SELECT id FROM delivery_providers WHERE kitchen_id = ? AND name_normalized = ? AND id != ?',
      ).get(kitchenId, nextNormalized, id) as { id: string } | undefined;
      if (duplicate) {
        throw new AppError(409, 'A delivery provider with that name already exists.');
      }
    }

    const nextStartsOn = dto.subscriptionStartsOn !== undefined
      ? normalizeOptionalText(dto.subscriptionStartsOn)
      : existing.subscription_starts_on;
    const nextExpiresOn = dto.subscriptionExpiresOn !== undefined
      ? normalizeOptionalText(dto.subscriptionExpiresOn)
      : existing.subscription_expires_on;

    if (nextStartsOn && nextExpiresOn && nextStartsOn > nextExpiresOn) {
      throw new AppError(400, 'Subscription start date must be on or before expiry date.');
    }

    const nextSubscriptionName = dto.subscriptionName !== undefined
      ? normalizeOptionalText(dto.subscriptionName)
      : existing.subscription_name;
    const nextHasSubscription = dto.hasSubscription !== undefined
      ? (dto.hasSubscription ? 1 : 0)
      : existing.has_subscription;
    const nextAutoRenew = dto.subscriptionAutoRenew !== undefined
      ? (dto.subscriptionAutoRenew ? 1 : 0)
      : existing.subscription_auto_renew;
    const nextDefaultDeliveryFee = dto.defaultDeliveryFeeCents !== undefined
      ? dto.defaultDeliveryFeeCents
      : existing.default_delivery_fee_cents;
    const nextDefaultServiceFee = dto.defaultServiceFeePercent !== undefined
      ? dto.defaultServiceFeePercent
      : existing.default_service_fee_percent;

    try {
      db.prepare(
        `UPDATE delivery_providers
         SET name = ?,
             name_normalized = ?,
             subscription_name = ?,
             has_subscription = ?,
             subscription_starts_on = ?,
             subscription_expires_on = ?,
             subscription_auto_renew = ?,
             default_delivery_fee_cents = ?,
             default_service_fee_percent = ?,
             updated_by = ?,
             updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(
        nextName,
        nextNormalized,
        nextSubscriptionName,
        nextHasSubscription,
        nextStartsOn,
        nextExpiresOn,
        nextAutoRenew,
        nextDefaultDeliveryFee,
        nextDefaultServiceFee,
        userId,
        id,
        kitchenId,
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, 'A delivery provider with that name already exists.');
      }
      throw error;
    }

    return await this.getById(id, kitchenId);
  }

  deleteOrArchive(
    id: string,
    kitchenId: string,
    userId: string,
  ): Promise<{ archived: true } | { deleted: true } | null> {
    const db = getDB();
    const existing = db.prepare(
      'SELECT id FROM delivery_providers WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string } | undefined;
    if (!existing) return Promise.resolve(null);

    const referencedByRestaurant = db.prepare(
      'SELECT 1 FROM restaurant_delivery_providers WHERE provider_id = ? AND kitchen_id = ? LIMIT 1',
    ).get(id, kitchenId);
    const referencedByOrder = db.prepare(
      'SELECT 1 FROM dining_orders WHERE delivery_provider_id = ? AND kitchen_id = ? LIMIT 1',
    ).get(id, kitchenId);

    if (referencedByRestaurant || referencedByOrder) {
      db.prepare(
        `UPDATE delivery_providers
         SET archived_at = COALESCE(archived_at, datetime('now')),
             updated_by = ?,
             updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(userId, id, kitchenId);
      return Promise.resolve({ archived: true });
    }

    db.prepare('DELETE FROM delivery_providers WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);
    return Promise.resolve({ deleted: true });
  }

  async restore(
    id: string,
    kitchenId: string,
    userId: string,
  ): Promise<DeliveryProviderDTO | null> {
    const db = getDB();
    const existing = db.prepare(
      'SELECT id FROM delivery_providers WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string } | undefined;
    if (!existing) return null;

    db.prepare(
      `UPDATE delivery_providers
       SET archived_at = NULL, updated_by = ?, updated_at = datetime('now')
       WHERE id = ? AND kitchen_id = ?`,
    ).run(userId, id, kitchenId);
    return await this.getById(id, kitchenId);
  }

  listForRestaurant(
    restaurantId: string,
    kitchenId: string,
  ): Promise<RestaurantDeliveryProviderDTO[]> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);
      const map = loadRestaurantDeliveryProviders(db, kitchenId, [restaurantId]);
      return Promise.resolve(map.get(restaurantId) ?? []);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  upsertForRestaurant(
    restaurantId: string,
    providerId: string,
    kitchenId: string,
    dto: UpsertRestaurantDeliveryProviderDTO,
  ): Promise<RestaurantDeliveryProviderDTO> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);
      assertProviderInKitchen(db, providerId, kitchenId);

      const existing = db.prepare(
        `SELECT id, delivery_fee_cents, waived_by_subscription, waiver_min_subtotal_cents, menu_url
         FROM restaurant_delivery_providers
         WHERE restaurant_id = ? AND provider_id = ? AND kitchen_id = ?`,
      ).get(restaurantId, providerId, kitchenId) as
        | {
          id: string;
          delivery_fee_cents: number | null;
          waived_by_subscription: number;
          waiver_min_subtotal_cents: number | null;
          menu_url: string | null;
        }
        | undefined;

      const deliveryFeeCents = dto.deliveryFeeCents !== undefined
        ? dto.deliveryFeeCents
        : (existing?.delivery_fee_cents ?? null);
      const waivedBySubscription = dto.waivedBySubscription !== undefined
        ? (dto.waivedBySubscription ? 1 : 0)
        : (existing?.waived_by_subscription ?? 0);
      const waiverMinSubtotalCents = dto.waiverMinSubtotalCents !== undefined
        ? dto.waiverMinSubtotalCents
        : (existing?.waiver_min_subtotal_cents ?? null);
      const menuUrl = dto.menuUrl !== undefined
        ? normalizeOptionalText(dto.menuUrl)
        : (existing?.menu_url ?? null);

      if (existing) {
        db.prepare(
          `UPDATE restaurant_delivery_providers
           SET delivery_fee_cents = ?,
               waived_by_subscription = ?,
               waiver_min_subtotal_cents = ?,
               menu_url = ?,
               updated_at = datetime('now')
           WHERE id = ? AND kitchen_id = ?`,
        ).run(
          deliveryFeeCents,
          waivedBySubscription,
          waiverMinSubtotalCents,
          menuUrl,
          existing.id,
          kitchenId,
        );
      } else {
        const id = crypto.randomUUID();
        db.prepare(
          `INSERT INTO restaurant_delivery_providers (
             id, restaurant_id, provider_id, kitchen_id,
             delivery_fee_cents, waived_by_subscription, waiver_min_subtotal_cents, menu_url
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          restaurantId,
          providerId,
          kitchenId,
          deliveryFeeCents,
          waivedBySubscription,
          waiverMinSubtotalCents,
          menuUrl,
        );
      }

      const row = db.prepare(
        `SELECT
           rdp.id,
           rdp.restaurant_id,
           rdp.provider_id,
           p.name AS provider_name,
           p.subscription_name,
           p.has_subscription,
           p.subscription_expires_on,
           p.subscription_auto_renew,
           p.default_delivery_fee_cents,
           rdp.delivery_fee_cents,
           rdp.waived_by_subscription,
           rdp.waiver_min_subtotal_cents,
           rdp.menu_url
         FROM restaurant_delivery_providers rdp
         JOIN delivery_providers p ON p.id = rdp.provider_id
         WHERE rdp.restaurant_id = ? AND rdp.provider_id = ? AND rdp.kitchen_id = ?`,
      ).get(restaurantId, providerId, kitchenId) as RestaurantDeliveryProviderRow;

      return Promise.resolve(mapRestaurantProviderRow(row));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  removeFromRestaurant(
    restaurantId: string,
    providerId: string,
    kitchenId: string,
  ): Promise<boolean> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);
      const changes = db.prepare(
        `DELETE FROM restaurant_delivery_providers
         WHERE restaurant_id = ? AND provider_id = ? AND kitchen_id = ?`,
      ).run(restaurantId, providerId, kitchenId);
      return Promise.resolve(changes > 0);
    } catch (error) {
      return Promise.reject(error);
    }
  }
}

export const deliveryProviderService = new DeliveryProviderService();
