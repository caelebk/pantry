import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CreateRestaurantDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
  UpdateRestaurantDTO,
} from '../models/data-models/restaurant.model.ts';
import { DiningOrderRow, loadOrderChildren, mapDiningOrderRow } from './dining-order.service.ts';

interface RestaurantStatsRow {
  id: string;
  name: string;
  archived_at: string | null;
  dish_count: number;
  order_count: number;
  last_ordered_on: string | null;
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
    (SELECT COUNT(*)
     FROM restaurant_dishes d
     WHERE d.restaurant_id = r.id AND d.kitchen_id = r.kitchen_id AND d.archived_at IS NULL) AS dish_count,
    (SELECT COUNT(*)
     FROM dining_orders o
     WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id) AS order_count,
    (SELECT MAX(o.ordered_on)
     FROM dining_orders o
     WHERE o.restaurant_id = r.id AND o.kitchen_id = r.kitchen_id) AS last_ordered_on
  FROM restaurants r
`;

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('UNIQUE constraint failed');
}

function mapRestaurantRowToDTO(row: RestaurantStatsRow): RestaurantDTO {
  return {
    id: row.id,
    name: row.name,
    archived: row.archived_at !== null,
    dishCount: Number(row.dish_count ?? 0),
    orderCount: Number(row.order_count ?? 0),
    lastOrderedOn: row.last_ordered_on ?? null,
  };
}

export class RestaurantService {
  list(kitchenId: string, options?: { includeArchived?: boolean }): Promise<RestaurantDTO[]> {
    const includeArchived = Boolean(options?.includeArchived);
    const sql = `
      ${RESTAURANT_SELECT}
      WHERE r.kitchen_id = ?
        ${includeArchived ? '' : 'AND r.archived_at IS NULL'}
      ORDER BY (last_ordered_on IS NULL) ASC, last_ordered_on DESC, r.name COLLATE NOCASE ASC
    `;
    const rows = getDB().prepare(sql).all(kitchenId) as RestaurantStatsRow[];
    return Promise.resolve(rows.map(mapRestaurantRowToDTO));
  }

  getById(id: string, kitchenId: string): Promise<RestaurantDTO | null> {
    const sql = `
      ${RESTAURANT_SELECT}
      WHERE r.id = ? AND r.kitchen_id = ?
    `;
    const row = getDB().prepare(sql).get(id, kitchenId) as RestaurantStatsRow | undefined;
    return Promise.resolve(row ? mapRestaurantRowToDTO(row) : null);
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

      return Promise.resolve({
        id,
        name,
        archived: false,
        dishCount: 0,
        orderCount: 0,
        lastOrderedOn: null,
      });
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
      'SELECT id FROM restaurants WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string } | undefined;
    if (!existing) return null;

    const name = normalizeName(dto.name || '');
    if (!name) throw new AppError(400, 'Restaurant name is required.');
    const normalized = name.toLocaleLowerCase();

    const duplicate = db.prepare(
      'SELECT id FROM restaurants WHERE kitchen_id = ? AND name_normalized = ? AND id != ?',
    ).get(kitchenId, normalized, id) as { id: string } | undefined;
    if (duplicate) {
      throw new AppError(409, 'A restaurant with that name already exists.');
    }

    try {
      db.prepare(
        `UPDATE restaurants
         SET name = ?, name_normalized = ?, updated_by = ?, updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(name, normalized, userId, id, kitchenId);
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
        `SELECT o.*, m.planned_date, m.meal_type
         FROM dining_orders o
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
