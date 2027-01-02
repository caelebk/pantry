import type { Database } from '@db/sqlite';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { RestaurantDeliveryProviderDTO } from '../models/data-models/delivery-provider.model.ts';
import {
  CreateRestaurantDTO,
  FulfillmentOptionDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
  UpdateRestaurantDTO,
} from '../models/data-models/restaurant.model.ts';
import { loadRestaurantDeliveryProviders } from './delivery-provider.service.ts';
import { DiningOrderRow, loadOrderChildren, mapDiningOrderRow } from './dining-order.service.ts';

interface RestaurantStatsRow {
  id: string;
  name: string;
  archived_at: string | null;
  offers_dine_in: number | null;
  offers_takeout: number | null;
  offers_delivery: number | null;
  offers_direct_delivery: number;
  direct_delivery_fee_cents: number | null;
  direct_delivery_url: string | null;
  dish_count: number;
  order_count: number;
  last_ordered_on: string | null;
  has_dine_in_order: number;
  has_takeout_order: number;
  has_delivery_order: number;
  last_delivery_provider_id: string | null;
  last_delivery_was_direct: number;
}

interface RestaurantOrderSummaryRow extends DiningOrderRow {
  planned_date: string;
  meal_type: string;
}

const RESTAURANT_SELECT = `
  SELECT
    r.id,
    r.name,
    r.archived_at,
    r.offers_dine_in,
    r.offers_takeout,
    r.offers_delivery,
    r.offers_direct_delivery,
    r.direct_delivery_fee_cents,
    r.direct_delivery_url,
    (SELECT COUNT(*)
     FROM restaurant_dishes d
     WHERE d.restaurant_id = r.id AND d.kitchen_id = r.kitchen_id AND d.archived_at IS NULL) AS dish_count,
    (SELECT COUNT(*)
     FROM dining_orders o
     WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id) AS order_count,
    (SELECT MAX(o.ordered_on)
     FROM dining_orders o
     WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id) AS last_ordered_on,
    EXISTS(
      SELECT 1 FROM dining_orders o
      WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id AND o.order_type = 'restaurant'
    ) AS has_dine_in_order,
    EXISTS(
      SELECT 1 FROM dining_orders o
      WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id AND o.order_type = 'takeout'
    ) AS has_takeout_order,
    EXISTS(
      SELECT 1 FROM dining_orders o
      WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id AND o.order_type = 'delivery'
    ) AS has_delivery_order,
    (SELECT o.delivery_provider_id
     FROM dining_orders o
     WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id AND o.order_type = 'delivery'
     ORDER BY o.ordered_on DESC, o.created_at DESC
     LIMIT 1) AS last_delivery_provider_id,
    COALESCE((SELECT o.is_direct_delivery
     FROM dining_orders o
     WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id AND o.order_type = 'delivery'
     ORDER BY o.ordered_on DESC, o.created_at DESC
     LIMIT 1), 0) AS last_delivery_was_direct
  FROM restaurants r
`;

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

function computeFulfillmentOption(
  explicit: number | null,
  inferredAvailable: boolean,
): FulfillmentOptionDTO {
  if (explicit === 1) return { status: 'available', inferred: false };
  if (explicit === 0) return { status: 'unavailable', inferred: false };
  if (inferredAvailable) return { status: 'available', inferred: true };
  return { status: 'unspecified', inferred: false };
}

function mapRestaurantRowToDTO(
  row: RestaurantStatsRow,
  deliveryProviders: RestaurantDeliveryProviderDTO[],
): RestaurantDTO {
  const offersDirectDelivery = Boolean(row.offers_direct_delivery);
  const inferredDelivery = Boolean(row.has_delivery_order) || offersDirectDelivery ||
    deliveryProviders.length > 0;
  return {
    id: row.id,
    name: row.name,
    archived: row.archived_at !== null,
    dishCount: Number(row.dish_count ?? 0),
    orderCount: Number(row.order_count ?? 0),
    lastOrderedOn: row.last_ordered_on ?? null,
    fulfillment: {
      restaurant: computeFulfillmentOption(row.offers_dine_in, Boolean(row.has_dine_in_order)),
      takeout: computeFulfillmentOption(row.offers_takeout, Boolean(row.has_takeout_order)),
      delivery: computeFulfillmentOption(row.offers_delivery, inferredDelivery),
    },
    offersDirectDelivery,
    directDeliveryFeeCents: row.direct_delivery_fee_cents ?? null,
    directDeliveryUrl: row.direct_delivery_url ?? null,
    deliveryProviders,
    lastDeliveryProviderId: row.last_delivery_provider_id ?? null,
    lastDeliveryWasDirect: Boolean(row.last_delivery_was_direct),
  };
}

function hydrateRestaurants(
  db: Database,
  kitchenId: string,
  rows: RestaurantStatsRow[],
): RestaurantDTO[] {
  if (rows.length === 0) return [];
  const providersByRestaurant = loadRestaurantDeliveryProviders(
    db,
    kitchenId,
    rows.map((row) => row.id),
  );
  return rows.map((row) => mapRestaurantRowToDTO(row, providersByRestaurant.get(row.id) ?? []));
}

export class RestaurantService {
  list(kitchenId: string, options?: { includeArchived?: boolean }): Promise<RestaurantDTO[]> {
    const db = getDB();
    const includeArchived = Boolean(options?.includeArchived);
    const sql = `
      ${RESTAURANT_SELECT}
      WHERE r.kitchen_id = ?
        ${includeArchived ? '' : 'AND r.archived_at IS NULL'}
      ORDER BY (last_ordered_on IS NULL) ASC, last_ordered_on DESC, r.name COLLATE NOCASE ASC
    `;
    const rows = db.prepare(sql).all(kitchenId) as RestaurantStatsRow[];
    return Promise.resolve(hydrateRestaurants(db, kitchenId, rows));
  }

  getById(id: string, kitchenId: string): Promise<RestaurantDTO | null> {
    const db = getDB();
    const sql = `
      ${RESTAURANT_SELECT}
      WHERE r.id = ? AND r.kitchen_id = ?
    `;
    const row = db.prepare(sql).get(id, kitchenId) as RestaurantStatsRow | undefined;
    if (!row) return Promise.resolve(null);
    return Promise.resolve(hydrateRestaurants(db, kitchenId, [row])[0]);
  }

  create(kitchenId: string, userId: string, dto: CreateRestaurantDTO): Promise<RestaurantDTO> {
    try {
      const name = normalizeName(dto.name || '');
      if (!name) throw new AppError(400, 'Restaurant name is required.');
      const normalized = name.toLocaleLowerCase();
      const db = getDB();

      const duplicate = db.prepare(
        'SELECT id FROM restaurants WHERE kitchen_id = ? AND name_normalized = ?',
      ).get(kitchenId, normalized) as { id: string } | undefined;
      if (duplicate) {
        throw new AppError(409, 'A restaurant with that name already exists.');
      }

      const id = crypto.randomUUID();
      try {
        db.prepare(
          `INSERT INTO restaurants (id, name, name_normalized, kitchen_id, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(id, name, normalized, kitchenId, userId, userId);
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError(409, 'A restaurant with that name already exists.');
        }
        throw error;
      }

      return this.getById(id, kitchenId).then((created) => created!);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /**
   * Idempotently persists a restaurant name when saving a dining order.
   * Restores an archived restaurant if a matching normalized name already exists.
   */
  upsertByName(
    rawName: string,
    kitchenId: string,
    userId: string,
  ): { id: string; name: string } | null {
    const name = normalizeName(rawName || '');
    if (!name || !kitchenId) return null;
    const normalized = name.toLocaleLowerCase();
    const db = getDB();

    const existing = db.prepare(
      'SELECT id, name, archived_at FROM restaurants WHERE kitchen_id = ? AND name_normalized = ?',
    ).get(kitchenId, normalized) as
      | { id: string; name: string; archived_at: string | null }
      | undefined;

    if (existing) {
      if (existing.archived_at !== null) {
        db.prepare(
          `UPDATE restaurants
           SET archived_at = NULL, updated_by = ?, updated_at = datetime('now')
           WHERE id = ? AND kitchen_id = ?`,
        ).run(userId, existing.id, kitchenId);
      }
      return { id: existing.id, name: existing.name };
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO restaurants (id, name, name_normalized, kitchen_id, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, name, normalized, kitchenId, userId, userId);
    return { id, name };
  }

  async update(
    id: string,
    kitchenId: string,
    userId: string,
    dto: UpdateRestaurantDTO,
  ): Promise<RestaurantDTO | null> {
    const db = getDB();
    const existing = db.prepare(
      `SELECT id, name, name_normalized,
              offers_dine_in, offers_takeout, offers_delivery,
              offers_direct_delivery, direct_delivery_fee_cents, direct_delivery_url
       FROM restaurants
       WHERE id = ? AND kitchen_id = ?`,
    ).get(id, kitchenId) as
      | {
        id: string;
        name: string;
        name_normalized: string;
        offers_dine_in: number | null;
        offers_takeout: number | null;
        offers_delivery: number | null;
        offers_direct_delivery: number;
        direct_delivery_fee_cents: number | null;
        direct_delivery_url: string | null;
      }
      | undefined;
    if (!existing) return null;

    let nextName = existing.name;
    let nextNormalized = existing.name_normalized;
    if (dto.name !== undefined) {
      nextName = normalizeName(dto.name || '');
      if (!nextName) throw new AppError(400, 'Restaurant name is required.');
      nextNormalized = nextName.toLocaleLowerCase();

      const duplicate = db.prepare(
        'SELECT id FROM restaurants WHERE kitchen_id = ? AND name_normalized = ? AND id != ?',
      ).get(kitchenId, nextNormalized, id) as { id: string } | undefined;
      if (duplicate) {
        throw new AppError(409, 'A restaurant with that name already exists.');
      }
    }

    const toNullableFlag = (
      next: boolean | null | undefined,
      fallback: number | null,
    ): number | null => {
      if (next === undefined) return fallback;
      if (next === null) return null;
      return next ? 1 : 0;
    };

    const nextOffersDineIn = toNullableFlag(dto.offersDineIn, existing.offers_dine_in);
    const nextOffersTakeout = toNullableFlag(dto.offersTakeout, existing.offers_takeout);
    const nextOffersDelivery = toNullableFlag(dto.offersDelivery, existing.offers_delivery);
    const nextOffersDirectDelivery = dto.offersDirectDelivery !== undefined
      ? (dto.offersDirectDelivery ? 1 : 0)
      : existing.offers_direct_delivery;
    const nextDirectDeliveryFee = dto.directDeliveryFeeCents !== undefined
      ? dto.directDeliveryFeeCents
      : existing.direct_delivery_fee_cents;
    const nextDirectDeliveryUrl = dto.directDeliveryUrl !== undefined
      ? normalizeOptionalText(dto.directDeliveryUrl)
      : existing.direct_delivery_url;

    try {
      db.prepare(
        `UPDATE restaurants
         SET name = ?,
             name_normalized = ?,
             offers_dine_in = ?,
             offers_takeout = ?,
             offers_delivery = ?,
             offers_direct_delivery = ?,
             direct_delivery_fee_cents = ?,
             direct_delivery_url = ?,
             updated_by = ?,
             updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(
        nextName,
        nextNormalized,
        nextOffersDineIn,
        nextOffersTakeout,
        nextOffersDelivery,
        nextOffersDirectDelivery,
        nextDirectDeliveryFee,
        nextDirectDeliveryUrl,
        userId,
        id,
        kitchenId,
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, 'A restaurant with that name already exists.');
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
      'SELECT id FROM restaurants WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string } | undefined;
    if (!existing) return Promise.resolve(null);

    const referenced = db.prepare(
      'SELECT 1 FROM dining_orders WHERE restaurant_id = ? AND kitchen_id = ? LIMIT 1',
    ).get(id, kitchenId);

    if (referenced) {
      db.prepare(
        `UPDATE restaurants
         SET archived_at = COALESCE(archived_at, datetime('now')),
             updated_by = ?,
             updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(userId, id, kitchenId);
      return Promise.resolve({ archived: true });
    }

    db.prepare('DELETE FROM restaurants WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);
    return Promise.resolve({ deleted: true });
  }

  async restore(id: string, kitchenId: string, userId: string): Promise<RestaurantDTO | null> {
    const db = getDB();
    const existing = db.prepare(
      'SELECT id FROM restaurants WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string } | undefined;
    if (!existing) return null;

    db.prepare(
      `UPDATE restaurants
       SET archived_at = NULL, updated_by = ?, updated_at = datetime('now')
       WHERE id = ? AND kitchen_id = ?`,
    ).run(userId, id, kitchenId);
    return await this.getById(id, kitchenId);
  }

  listOrders(
    restaurantId: string,
    kitchenId: string,
    limit = 10,
  ): Promise<RestaurantOrderSummaryDTO[]> {
    try {
      const db = getDB();
      const existing = db.prepare(
        'SELECT id FROM restaurants WHERE id = ? AND kitchen_id = ?',
      ).get(restaurantId, kitchenId) as { id: string } | undefined;
      if (!existing) {
        throw new AppError(404, 'Restaurant not found.');
      }

      const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);
      const rows = db.prepare(
        `SELECT o.*, dp.name AS delivery_provider_name, m.planned_date, m.meal_type
         FROM dining_orders o
         LEFT JOIN delivery_providers dp ON dp.id = o.delivery_provider_id AND dp.kitchen_id = o.kitchen_id
         JOIN meal_plans m ON m.id = o.meal_plan_id
         WHERE o.restaurant_id = ? AND o.kitchen_id = ? AND m.kitchen_id = ?
         ORDER BY o.ordered_on DESC, o.created_at DESC
         LIMIT ?`,
      ).all(restaurantId, kitchenId, kitchenId, safeLimit) as RestaurantOrderSummaryRow[];

      if (rows.length === 0) return Promise.resolve([]);

      const { itemsByOrder, chargesByOrder } = loadOrderChildren(
        db,
        kitchenId,
        rows.map((row) => row.id),
      );

      return Promise.resolve(
        rows.map((row) => ({
          ...mapDiningOrderRow(
            row,
            itemsByOrder.get(row.id) ?? [],
            chargesByOrder.get(row.id) ?? [],
          ),
          mealPlanId: row.meal_plan_id,
          plannedDate: row.planned_date,
          mealType: row.meal_type,
        })),
      );
    } catch (error) {
      return Promise.reject(error);
    }
  }
}

export const restaurantService = new RestaurantService();
