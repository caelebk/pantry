import type { Database } from '@db/sqlite';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { OrderType } from '../models/data-models/dining.model.ts';
import {
  CreateRestaurantDishDTO,
  RestaurantDishDTO,
  UpdateRestaurantDishDTO,
} from '../models/data-models/restaurant.model.ts';

interface RestaurantDishRow {
  id: string;
  restaurant_id: string;
  name: string;
  archived_at: string | null;
}

interface RestaurantDishPriceRow {
  dish_id: string;
  order_type: OrderType;
  price_cents: number;
}

interface RestaurantDishProviderPriceRow {
  dish_id: string;
  provider_id: string;
  price_cents: number;
}

const CHUNK_SIZE = 500;

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('UNIQUE constraint failed');
}

function assertRestaurantInKitchen(db: Database, restaurantId: string, kitchenId: string): void {
  const row = db.prepare(
    'SELECT id FROM restaurants WHERE id = ? AND kitchen_id = ?',
  ).get(restaurantId, kitchenId) as { id: string } | undefined;
  if (!row) {
    throw new AppError(404, 'Restaurant not found.');
  }
}

function loadPricesByDishIds(
  db: Database,
  dishIds: string[],
): Map<string, Partial<Record<OrderType, number>>> {
  const map = new Map<string, Partial<Record<OrderType, number>>>();
  if (dishIds.length === 0) return map;

  for (let i = 0; i < dishIds.length; i += CHUNK_SIZE) {
    const chunk = dishIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db.prepare(
      `SELECT dish_id, order_type, price_cents
       FROM restaurant_dish_prices
       WHERE dish_id IN (${placeholders})`,
    ).all(...chunk) as RestaurantDishPriceRow[];

    for (const row of rows) {
      const prices = map.get(row.dish_id) ?? {};
      prices[row.order_type] = row.price_cents;
      map.set(row.dish_id, prices);
    }
  }
  return map;
}

function assertProviderInKitchen(db: Database, providerId: string, kitchenId: string): void {
  const row = db.prepare(
    'SELECT id FROM delivery_providers WHERE id = ? AND kitchen_id = ?',
  ).get(providerId, kitchenId) as { id: string } | undefined;
  if (!row) {
    throw new AppError(404, 'Delivery provider not found.');
  }
}

function loadProviderPricesByDishIds(
  db: Database,
  dishIds: string[],
): Map<string, Record<string, number>> {
  const map = new Map<string, Record<string, number>>();
  if (dishIds.length === 0) return map;

  for (let i = 0; i < dishIds.length; i += CHUNK_SIZE) {
    const chunk = dishIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db.prepare(
      `SELECT dish_id, provider_id, price_cents
       FROM restaurant_dish_provider_prices
       WHERE dish_id IN (${placeholders})`,
    ).all(...chunk) as RestaurantDishProviderPriceRow[];

    for (const row of rows) {
      const prices = map.get(row.dish_id) ?? {};
      prices[row.provider_id] = row.price_cents;
      map.set(row.dish_id, prices);
    }
  }
  return map;
}

function mapDishRowToDTO(
  row: RestaurantDishRow,
  prices: Partial<Record<OrderType, number>> = {},
  providerPrices: Record<string, number> = {},
): RestaurantDishDTO {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    archived: row.archived_at !== null,
    prices,
    providerPrices,
  };
}

/** Upserts the last-paid price for a dish and specific order type. */
export function upsertDishPrice(
  db: Database,
  dishId: string,
  orderType: OrderType,
  priceCents: number,
): void {
  db.prepare(
    `INSERT INTO restaurant_dish_prices (dish_id, order_type, price_cents, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(dish_id, order_type)
     DO UPDATE SET price_cents = excluded.price_cents, updated_at = datetime('now')`,
  ).run(dishId, orderType, priceCents);
}

/** Deletes the saved price for a dish and specific order type. */
export function deleteDishPrice(db: Database, dishId: string, orderType: OrderType): void {
  db.prepare(
    `DELETE FROM restaurant_dish_prices
     WHERE dish_id = ? AND order_type = ?`,
  ).run(dishId, orderType);
}

/** Upserts the last-paid price for a dish on a specific delivery provider. */
export function upsertDishProviderPrice(
  db: Database,
  dishId: string,
  providerId: string,
  priceCents: number,
): void {
  db.prepare(
    `INSERT INTO restaurant_dish_provider_prices (dish_id, provider_id, price_cents, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(dish_id, provider_id)
     DO UPDATE SET price_cents = excluded.price_cents, updated_at = datetime('now')`,
  ).run(dishId, providerId, priceCents);
}

/** Deletes the saved price for a dish on a specific delivery provider. */
export function deleteDishProviderPrice(db: Database, dishId: string, providerId: string): void {
  db.prepare(
    `DELETE FROM restaurant_dish_provider_prices
     WHERE dish_id = ? AND provider_id = ?`,
  ).run(dishId, providerId);
}

/**
 * Finds a dish by case-insensitive normalized name within a restaurant,
 * restoring it if archived, or creates a new dish row.
 */
export function upsertDishByName(
  db: Database,
  restaurantId: string,
  kitchenId: string,
  rawName: string,
): { id: string; name: string } {
  const name = normalizeName(rawName);
  if (!name) {
    throw new AppError(400, 'Dish name is required.');
  }
  const normalized = name.toLocaleLowerCase();
  const existing = db.prepare(
    `SELECT id, name, archived_at
     FROM restaurant_dishes
     WHERE restaurant_id = ? AND kitchen_id = ? AND name_normalized = ?`,
  ).get(restaurantId, kitchenId, normalized) as
    | { id: string; name: string; archived_at: string | null }
    | undefined;

  if (existing) {
    if (existing.archived_at !== null) {
      db.prepare(
        `UPDATE restaurant_dishes
         SET archived_at = NULL, updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(existing.id, kitchenId);
    }
    return { id: existing.id, name: existing.name };
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, restaurantId, kitchenId, name, normalized);
  return { id, name };
}

export class RestaurantDishService {
  listDishes(
    restaurantId: string,
    kitchenId: string,
    options?: { includeArchived?: boolean },
  ): Promise<RestaurantDishDTO[]> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);

      const includeArchived = Boolean(options?.includeArchived);
      const sql = includeArchived
        ? `SELECT id, restaurant_id, name, archived_at
           FROM restaurant_dishes
           WHERE restaurant_id = ? AND kitchen_id = ?
           ORDER BY name COLLATE NOCASE ASC`
        : `SELECT id, restaurant_id, name, archived_at
           FROM restaurant_dishes
           WHERE restaurant_id = ? AND kitchen_id = ? AND archived_at IS NULL
           ORDER BY name COLLATE NOCASE ASC`;
      const rows = db.prepare(sql).all(restaurantId, kitchenId) as RestaurantDishRow[];
      const dishIds = rows.map((row) => row.id);
      const pricesByDish = loadPricesByDishIds(db, dishIds);
      const providerPricesByDish = loadProviderPricesByDishIds(db, dishIds);
      return Promise.resolve(
        rows.map((row) =>
          mapDishRowToDTO(
            row,
            pricesByDish.get(row.id) ?? {},
            providerPricesByDish.get(row.id) ?? {},
          )
        ),
      );
    } catch (error) {
      return Promise.reject(error);
    }
  }

  createDish(
    restaurantId: string,
    kitchenId: string,
    dto: CreateRestaurantDishDTO,
  ): Promise<RestaurantDishDTO> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);

      const name = normalizeName(dto.name || '');
      if (!name) throw new AppError(400, 'Dish name is required.');
      const normalized = name.toLocaleLowerCase();

      const duplicate = db.prepare(
        `SELECT id FROM restaurant_dishes
         WHERE restaurant_id = ? AND kitchen_id = ? AND name_normalized = ?`,
      ).get(restaurantId, kitchenId, normalized) as { id: string } | undefined;
      if (duplicate) {
        throw new AppError(409, 'A dish with that name already exists for this restaurant.');
      }

      const id = crypto.randomUUID();
      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO restaurant_dishes (id, restaurant_id, kitchen_id, name, name_normalized)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(id, restaurantId, kitchenId, name, normalized);

        if (dto.prices) {
          for (const [orderType, priceCents] of Object.entries(dto.prices)) {
            if (priceCents !== undefined) {
              upsertDishPrice(db, id, orderType as OrderType, priceCents);
            }
          }
        }
        if (dto.providerPrices) {
          for (const [providerId, priceCents] of Object.entries(dto.providerPrices)) {
            assertProviderInKitchen(db, providerId, kitchenId);
            upsertDishProviderPrice(db, id, providerId, priceCents);
          }
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (isUniqueConstraintError(error)) {
          throw new AppError(409, 'A dish with that name already exists for this restaurant.');
        }
        throw error;
      }

      const pricesByDish = loadPricesByDishIds(db, [id]);
      const providerPricesByDish = loadProviderPricesByDishIds(db, [id]);
      return Promise.resolve({
        id,
        restaurantId,
        name,
        archived: false,
        prices: pricesByDish.get(id) ?? {},
        providerPrices: providerPricesByDish.get(id) ?? {},
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }

  updateDish(
    dishId: string,
    restaurantId: string,
    kitchenId: string,
    dto: UpdateRestaurantDishDTO,
  ): Promise<RestaurantDishDTO> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);

      const existing = db.prepare(
        `SELECT id, restaurant_id, name, archived_at
         FROM restaurant_dishes
         WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
      ).get(dishId, restaurantId, kitchenId) as RestaurantDishRow | undefined;
      if (!existing) {
        throw new AppError(404, 'Dish not found.');
      }

      let nextName = existing.name;
      let nextNormalized: string | null = null;
      if (dto.name !== undefined) {
        nextName = normalizeName(dto.name);
        if (!nextName) throw new AppError(400, 'Dish name is required.');
        nextNormalized = nextName.toLocaleLowerCase();

        const duplicate = db.prepare(
          `SELECT id FROM restaurant_dishes
           WHERE restaurant_id = ? AND kitchen_id = ? AND name_normalized = ? AND id != ?`,
        ).get(restaurantId, kitchenId, nextNormalized, dishId) as { id: string } | undefined;
        if (duplicate) {
          throw new AppError(409, 'A dish with that name already exists for this restaurant.');
        }
      }

      db.exec('BEGIN');
      try {
        if (nextNormalized !== null) {
          db.prepare(
            `UPDATE restaurant_dishes
             SET name = ?, name_normalized = ?, updated_at = datetime('now')
             WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
          ).run(nextName, nextNormalized, dishId, restaurantId, kitchenId);
        } else {
          db.prepare(
            `UPDATE restaurant_dishes
             SET updated_at = datetime('now')
             WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
          ).run(dishId, restaurantId, kitchenId);
        }

        if (dto.prices) {
          for (const [orderType, priceCents] of Object.entries(dto.prices)) {
            if (priceCents === null) {
              deleteDishPrice(db, dishId, orderType as OrderType);
            } else if (priceCents !== undefined) {
              upsertDishPrice(db, dishId, orderType as OrderType, priceCents);
            }
          }
        }
        if (dto.providerPrices) {
          for (const [providerId, priceCents] of Object.entries(dto.providerPrices)) {
            if (priceCents === null) {
              deleteDishProviderPrice(db, dishId, providerId);
            } else {
              assertProviderInKitchen(db, providerId, kitchenId);
              upsertDishProviderPrice(db, dishId, providerId, priceCents);
            }
          }
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (isUniqueConstraintError(error)) {
          throw new AppError(409, 'A dish with that name already exists for this restaurant.');
        }
        throw error;
      }

      const updated = db.prepare(
        `SELECT id, restaurant_id, name, archived_at
         FROM restaurant_dishes
         WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
      ).get(dishId, restaurantId, kitchenId) as RestaurantDishRow;
      const pricesByDish = loadPricesByDishIds(db, [dishId]);
      const providerPricesByDish = loadProviderPricesByDishIds(db, [dishId]);
      return Promise.resolve(
        mapDishRowToDTO(
          updated,
          pricesByDish.get(dishId) ?? {},
          providerPricesByDish.get(dishId) ?? {},
        ),
      );
    } catch (error) {
      return Promise.reject(error);
    }
  }

  deleteOrArchiveDish(
    dishId: string,
    restaurantId: string,
    kitchenId: string,
  ): Promise<{ archived: true } | { deleted: true }> {
    try {
      const db = getDB();
      assertRestaurantInKitchen(db, restaurantId, kitchenId);

      const existing = db.prepare(
        `SELECT id FROM restaurant_dishes
         WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
      ).get(dishId, restaurantId, kitchenId) as { id: string } | undefined;
      if (!existing) {
        throw new AppError(404, 'Dish not found.');
      }

      const referenced = db.prepare(
        `SELECT 1 FROM dining_order_items
         WHERE dish_id = ? AND kitchen_id = ? LIMIT 1`,
      ).get(dishId, kitchenId);

      if (referenced) {
        db.prepare(
          `UPDATE restaurant_dishes
           SET archived_at = COALESCE(archived_at, datetime('now')), updated_at = datetime('now')
           WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
        ).run(dishId, restaurantId, kitchenId);
        return Promise.resolve({ archived: true });
      }

      db.prepare(
        `DELETE FROM restaurant_dishes
         WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
      ).run(dishId, restaurantId, kitchenId);
      return Promise.resolve({ deleted: true });
    } catch (error) {
      return Promise.reject(error);
    }
  }
}

export const restaurantDishService = new RestaurantDishService();
