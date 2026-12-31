/**
 * Ingredient Item service - Business logic for ingredient item operations
 */

import { getDB } from '../db/client.ts';
import { ItemMessages } from '../messages/item.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CreateIngredientItemDTO,
  IngredientItemDTO,
  ItemSimilarityCandidateDTO,
  UpdateIngredientItemDTO,
} from '../models/data-models/ingredient-item.model.ts';
import { IngredientItemRow } from '../models/schema-models/ingredient-item.model.ts';
import { mediaService } from './media.service.ts';
import { toDate } from '../utils/dates.ts';
import { calculateStringSimilarity } from '../utils/similarity.ts';
import { isValidUUID } from '../utils/validators.ts';
import { convertBetweenUnits } from './units.service.ts';

export class IngredientItemService {
  private readonly millisecondsInDay: number = 24 * 60 * 60 * 1000;
  private readonly soonExpiryDays: number = 7;

  /**
   * Retrieves all ingredient items from the database, optionally filtered by kitchen ID.
   */
  getAllIngredientItems(kitchenId: string): Promise<IngredientItemDTO[]> {
    try {
      const db = getDB();
      const rows = db.prepare(`
        SELECT ii.*,
               u_c.username as created_by_username, p_c.full_name as created_by_full_name,
               u_u.username as updated_by_username, p_u.full_name as updated_by_full_name
        FROM ingredient_items ii
        LEFT JOIN users u_c ON ii.created_by = u_c.id
        LEFT JOIN profiles p_c ON u_c.id = p_c.user_id
        LEFT JOIN users u_u ON ii.updated_by = u_u.id
        LEFT JOIN profiles p_u ON u_u.id = p_u.user_id
        WHERE ii.kitchen_id = ?
        ORDER BY ii.created_at DESC
      `).all(kitchenId) as (IngredientItemRow & {
        created_by_username?: string | null;
        created_by_full_name?: string | null;
        updated_by_username?: string | null;
        updated_by_full_name?: string | null;
      })[];
      return Promise.resolve(rows.map(this.mapItemRowToItem));
    } catch (error: unknown) {
      console.error('Error fetching all ingredient items:', error);
      throw new Error(ItemMessages.DB_RETRIEVE_ITEMS_ERROR);
    }
  }

  /**
   * Retrieves a single ingredient item by its ID.
   */
  getIngredientItemById(id: string, kitchenId: string): Promise<IngredientItemDTO | null> {
    if (!isValidUUID(id)) {
      throw new Error(ItemMessages.INVALID_ID_FORMAT_LOG(id));
    }
    try {
      const db = getDB();
      const row = db.prepare(`
        SELECT ii.*,
               u_c.username as created_by_username, p_c.full_name as created_by_full_name,
               u_u.username as updated_by_username, p_u.full_name as updated_by_full_name
        FROM ingredient_items ii
        LEFT JOIN users u_c ON ii.created_by = u_c.id
        LEFT JOIN profiles p_c ON u_c.id = p_c.user_id
        LEFT JOIN users u_u ON ii.updated_by = u_u.id
        LEFT JOIN profiles p_u ON u_u.id = p_u.user_id
        WHERE ii.id = ? AND ii.kitchen_id = ?
      `).get(id, kitchenId) as
        | (IngredientItemRow & {
          created_by_username?: string | null;
          created_by_full_name?: string | null;
          updated_by_username?: string | null;
          updated_by_full_name?: string | null;
        })
        | undefined;
      return Promise.resolve(row ? this.mapItemRowToItem(row) : null);
    } catch (error: unknown) {
      console.error('Error fetching ingredient item by ID:', error);
      throw new Error(ItemMessages.DB_RETRIEVE_ITEM_ERROR);
    }
  }

  /**
   * Creates a new ingredient item in the database.
   */
  createIngredientItem(
    data: CreateIngredientItemDTO,
    kitchenId: string,
    userId: string,
  ): Promise<IngredientItemDTO> {
    try {
      if (typeof data.photoId === 'string') {
        mediaService.assertAssetExistsInKitchen(data.photoId, kitchenId);
      }

      const db = getDB();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      let effectiveUnitId = data.unitId;
      let effectiveQuantity = data.quantity;
      if (data.ingredientId) {
        const ingRow = db.prepare(
          'SELECT default_unit_id FROM ingredients WHERE id = ? AND kitchen_id = ?',
        ).get(
          data.ingredientId,
          kitchenId,
        ) as { default_unit_id: number | null } | undefined;
        if (!ingRow) {
          throw new AppError(404, 'Ingredient not found.');
        }
        if (ingRow.default_unit_id && ingRow.default_unit_id !== data.unitId) {
          const fromUnit = db.prepare(
            'SELECT id, type, to_base_factor AS toBaseFactor FROM units WHERE id = ?',
          ).get(data.unitId) as { id: number; type: string; toBaseFactor: number } | undefined;
          const toUnit = db.prepare(
            'SELECT id, type, to_base_factor AS toBaseFactor FROM units WHERE id = ?',
          ).get(ingRow.default_unit_id) as
            | { id: number; type: string; toBaseFactor: number }
            | undefined;
          if (fromUnit && toUnit) {
            const converted = convertBetweenUnits(data.quantity, fromUnit, toUnit);
            if (converted !== null) {
              effectiveUnitId = ingRow.default_unit_id;
              effectiveQuantity = converted;
            }
          }
        }
      }

      db.prepare(
        'INSERT INTO ingredient_items (id, ingredient_id, label, quantity, unit_id, location_id, expiration_date, opened_date, purchase_date, notes, photo_id, kitchen_id, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        id,
        data.ingredientId ?? null,
        data.label,
        effectiveQuantity,
        effectiveUnitId,
        data.locationId,
        data.expirationDate ? toDate(data.expirationDate).toISOString() : null,
        data.openedDate ? toDate(data.openedDate).toISOString() : null,
        toDate(data.purchaseDate).toISOString(),
        data.notes ?? null,
        data.photoId ?? null,
        kitchenId,
        now,
        now,
        userId,
        userId,
      );

      const row = db.prepare('SELECT * FROM ingredient_items WHERE id = ? AND kitchen_id = ?').get(
        id,
        kitchenId,
      ) as IngredientItemRow;
      return Promise.resolve(this.mapItemRowToItem(row));
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error creating ingredient item:', error);
      throw new Error(ItemMessages.DB_CREATE_ERROR);
    }
  }

  /**
   * Updates an existing ingredient item in the database.
   */
  updateIngredientItem(
    id: string,
    kitchenId: string,
    data: UpdateIngredientItemDTO,
    userId: string,
  ): Promise<IngredientItemDTO | null> {
    if (!isValidUUID(id)) {
      throw new Error(ItemMessages.INVALID_ID_FORMAT_LOG(id));
    }
    try {
      if (typeof data.photoId === 'string') {
        mediaService.assertAssetExistsInKitchen(data.photoId, kitchenId);
      }

      const db = getDB();

      if (data.ingredientId) {
        const ingRow = db.prepare(
          'SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?',
        ).get(data.ingredientId, kitchenId);
        if (!ingRow) {
          throw new AppError(404, 'Ingredient not found.');
        }
      }

      db.prepare(
        `UPDATE ingredient_items SET 
          label = COALESCE(?, label), 
          quantity = COALESCE(?, quantity), 
          unit_id = COALESCE(?, unit_id), 
          location_id = COALESCE(?, location_id), 
          expiration_date = CASE WHEN ? = 1 THEN ? ELSE expiration_date END, 
          opened_date = CASE WHEN ? = 1 THEN ? ELSE opened_date END, 
          purchase_date = COALESCE(?, purchase_date), 
          notes = COALESCE(?, notes),
          ingredient_id = CASE WHEN ? = 1 THEN ? ELSE ingredient_id END,
          photo_id = CASE WHEN ? = 1 THEN ? ELSE photo_id END,
          updated_at = ?,
          updated_by = ?
        WHERE id = ? AND kitchen_id = ?`,
      ).run(
        data.label ?? null,
        data.quantity ?? null,
        data.unitId ?? null,
        data.locationId ?? null,
        data.expirationDate !== undefined ? 1 : 0,
        data.expirationDate ? toDate(data.expirationDate).toISOString() : null,
        data.openedDate !== undefined ? 1 : 0,
        data.openedDate ? toDate(data.openedDate).toISOString() : null,
        data.purchaseDate !== undefined ? toDate(data.purchaseDate).toISOString() : null,
        data.notes ?? null,
        data.ingredientId !== undefined ? 1 : 0,
        data.ingredientId ?? null,
        data.photoId !== undefined ? 1 : 0,
        data.photoId ?? null,
        new Date().toISOString(),
        userId,
        id,
        kitchenId,
      );

      const row = db.prepare('SELECT * FROM ingredient_items WHERE id = ? AND kitchen_id = ?').get(
        id,
        kitchenId,
      ) as
        | IngredientItemRow
        | undefined;
      return Promise.resolve(row ? this.mapItemRowToItem(row) : null);
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error updating ingredient item:', error);
      throw new Error(ItemMessages.DB_UPDATE_ERROR);
    }
  }

  /**
   * Deletes an ingredient item from the database by its ID.
   */
  deleteIngredientItemById(id: string, kitchenId: string): Promise<boolean> {
    if (!isValidUUID(id)) {
      throw new Error(ItemMessages.INVALID_ID_FORMAT_LOG(id));
    }
    try {
      const db = getDB();
      const existing = db.prepare(
        'SELECT photo_id FROM ingredient_items WHERE id = ? AND kitchen_id = ?',
      ).get(id, kitchenId) as { photo_id: string | null } | undefined;
      db.prepare('DELETE FROM ingredient_items WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);
      if (existing?.photo_id) {
        mediaService.deleteUnreferencedMedia(existing.photo_id, kitchenId).catch((err) => {
          console.warn('Best-effort deleted item media cleanup failed:', err);
        });
      }
      return Promise.resolve(true);
    } catch (error: unknown) {
      console.error('Error deleting ingredient item:', error);
      throw new Error(ItemMessages.DB_DELETE_ERROR);
    }
  }

  /**
   * Bulk clears stock (sets quantity to 0 and clears expiration date) for multiple ingredient items.
   */
  bulkClearStock(ids: string[], kitchenId: string): Promise<number> {
    for (const id of ids) {
      if (!isValidUUID(id)) {
        throw new Error(ItemMessages.INVALID_ID_FORMAT_LOG(id));
      }
    }
    const db = getDB();
    try {
      db.exec('BEGIN');
      const now = new Date().toISOString();
      const stmt = db.prepare(
        'UPDATE ingredient_items SET quantity = 0, expiration_date = NULL, updated_at = ? WHERE id = ? AND kitchen_id = ?',
      );
      let count = 0;
      for (const id of ids) {
        const changes = stmt.run(now, id, kitchenId);
        if (typeof changes === 'number') count += changes;
      }
      db.exec('COMMIT');
      return Promise.resolve(count);
    } catch (error: unknown) {
      db.exec('ROLLBACK');
      console.error('Error bulk clearing stock:', error);
      throw new Error(ItemMessages.DB_UPDATE_ERROR);
    }
  }

  /**
   * Bulk deletes multiple ingredient items by their IDs.
   */
  bulkDeleteIngredientItems(ids: string[], kitchenId: string): Promise<number> {
    for (const id of ids) {
      if (!isValidUUID(id)) {
        throw new Error(ItemMessages.INVALID_ID_FORMAT_LOG(id));
      }
    }
    const db = getDB();
    try {
      db.exec('BEGIN');
      const stmt = db.prepare('DELETE FROM ingredient_items WHERE id = ? AND kitchen_id = ?');
      let count = 0;
      for (const id of ids) {
        const changes = stmt.run(id, kitchenId);
        if (typeof changes === 'number') count += changes;
      }
      db.exec('COMMIT');
      return Promise.resolve(count);
    } catch (error: unknown) {
      db.exec('ROLLBACK');
      console.error('Error bulk deleting ingredient items:', error);
      throw new Error(ItemMessages.DB_DELETE_ERROR);
    }
  }

  /**
   * Finds ingredient items that are expiring within a specified number of days.
   */
  findExpiringSoon(
    kitchenId: string,
    days: number = this.soonExpiryDays,
  ): Promise<IngredientItemDTO[]> {
    try {
      const db = getDB();
      const futureDate = new Date(Date.now() + days * this.millisecondsInDay).toISOString();
      const rows = db.prepare(
        'SELECT * FROM ingredient_items WHERE kitchen_id = ? AND quantity > 0 AND expiration_date IS NOT NULL AND expiration_date <= ? ORDER BY expiration_date ASC',
      ).all(kitchenId, futureDate) as IngredientItemRow[];
      return Promise.resolve(rows.map(this.mapItemRowToItem));
    } catch (error: unknown) {
      console.error('Error finding expiring soon ingredient items:', error);
      throw new Error(ItemMessages.DB_FIND_EXPIRING_ERROR);
    }
  }

  /**
   * Finds ingredient items matching a query name by string similarity.
   */
  findSimilarItems(
    kitchenId: string,
    queryName: string,
    minScore: number = 0.45,
  ): Promise<ItemSimilarityCandidateDTO[]> {
    if (!queryName || !queryName.trim()) {
      return Promise.resolve([]);
    }
    const db = getDB();
    const rows = db.prepare(`
      SELECT item.*, ing.name as ingredient_name
      FROM ingredient_items item
      LEFT JOIN ingredients ing ON item.ingredient_id = ing.id AND ing.kitchen_id = item.kitchen_id
      WHERE item.kitchen_id = ?
      ORDER BY item.created_at DESC
    `).all(kitchenId) as (IngredientItemRow & { ingredient_name?: string })[];

    const candidates: ItemSimilarityCandidateDTO[] = [];

    for (const row of rows) {
      const item = this.mapItemRowToItem(row);
      const labelScore = calculateStringSimilarity(queryName, item.label);
      const ingScore = row.ingredient_name
        ? calculateStringSimilarity(queryName, row.ingredient_name)
        : 0;
      const score = Math.max(labelScore, ingScore);

      if (score >= minScore) {
        const tier: 'exact' | 'similar' = score >= 0.99 ? 'exact' : 'similar';
        candidates.push({ item, score, tier });
      }
    }

    return Promise.resolve(candidates.sort((a, b) => b.score - a.score));
  }

  /** Converts an ingredient item database row to the shared API response contract. */
  mapItemRowToItem(
    row: IngredientItemRow & {
      created_by_username?: string | null;
      created_by_full_name?: string | null;
      updated_by_username?: string | null;
      updated_by_full_name?: string | null;
    },
  ): IngredientItemDTO {
    return {
      id: row.id,
      ingredientId: row.ingredient_id ? row.ingredient_id : undefined,
      label: row.label,
      quantity: row.quantity,
      unitId: row.unit_id,
      locationId: row.location_id,
      expirationDate: row.expiration_date ? new Date(row.expiration_date) : undefined,
      openedDate: row.opened_date ? new Date(row.opened_date) : undefined,
      purchaseDate: new Date(row.purchase_date),
      notes: row.notes ? row.notes : undefined,
      photoId: row.photo_id ?? null,
      photoUrl: row.photo_id ? `/api/v1/media/${row.photo_id}` : null,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      createdBy: row.created_by
        ? {
          id: row.created_by,
          username: row.created_by_username || undefined,
          fullName: row.created_by_full_name || undefined,
        }
        : undefined,
      updatedBy: row.updated_by
        ? {
          id: row.updated_by,
          username: row.updated_by_username || undefined,
          fullName: row.updated_by_full_name || undefined,
        }
        : undefined,
    };
  }
}

export const ingredientItemService = new IngredientItemService();
