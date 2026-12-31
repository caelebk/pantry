import { getDB } from '../db/client.ts';
import { IngredientMessages } from '../messages/ingredient.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CreateIngredientDTO,
  IngredientDTO,
  IngredientShelfLifeDTO,
  UpdateIngredientDTO,
} from '../models/data-models/ingredient.model.ts';
import { IngredientRow } from '../models/schema-models/ingredient.model.ts';
import { IngredientItemRow } from '../models/schema-models/ingredient-item.model.ts';
import { shelfLifeService } from './shelf-life.service.ts';

type IngredientRowWithAudit = IngredientRow & {
  par_level_unit_name?: string | null;
  created_by_username?: string | null;
  created_by_full_name?: string | null;
  updated_by_username?: string | null;
  updated_by_full_name?: string | null;
};

export class IngredientsService {
  private hasParLevelColumns(): boolean {
    const cols = getDB().prepare('PRAGMA table_info(ingredients)').all() as { name: string }[];
    return cols.some((c) => c.name === 'par_level_quantity') &&
      cols.some((c) => c.name === 'par_level_unit_id');
  }

  private hasUnitsTable(): boolean {
    const row = getDB().prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'units'",
    ).get();
    return Boolean(row);
  }

  /**
   * Retrieves all ingredients from the database.
   * @returns {Promise<IngredientDTO[]>} A promise that resolves to an array of Ingredient objects.
   */
  getAllIngredients(kitchenId: string): Promise<IngredientDTO[]> {
    try {
      const db = getDB();
      const joinParUnit = this.hasParLevelColumns() && this.hasUnitsTable();
      const rows = db.prepare(`
        SELECT i.*,
               ${joinParUnit ? 'pu.name as par_level_unit_name,' : 'NULL as par_level_unit_name,'}
               u_c.username as created_by_username, p_c.full_name as created_by_full_name,
               u_u.username as updated_by_username, p_u.full_name as updated_by_full_name
        FROM ingredients i
        ${joinParUnit ? 'LEFT JOIN units pu ON i.par_level_unit_id = pu.id' : ''}
        LEFT JOIN users u_c ON i.created_by = u_c.id
        LEFT JOIN profiles p_c ON u_c.id = p_c.user_id
        LEFT JOIN users u_u ON i.updated_by = u_u.id
        LEFT JOIN profiles p_u ON u_u.id = p_u.user_id
        WHERE i.kitchen_id = ?
        ORDER BY i.name ASC
      `).all(kitchenId) as IngredientRowWithAudit[];

      const shelfLivesMap = shelfLifeService.getShelfLivesMapForKitchen(kitchenId);
      return Promise.resolve(
        rows.map((row) => this.mapIngredientRowToIngredient(row, shelfLivesMap.get(row.id) ?? [])),
      );
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error finding ingredients:', error);
      throw new Error(IngredientMessages.DB_RETRIEVE_ITEMS_ERROR);
    }
  }

  /**
   * Retrieves an ingredient by its ID.
   * @param {string} id - The ID of the ingredient to retrieve.
   * @returns {Promise<IngredientDTO | null>} A promise that resolves to the Ingredient object if found, or null if not found.
   */
  async getIngredientById(id: string, kitchenId: string): Promise<IngredientDTO | null> {
    try {
      const db = getDB();
      const joinParUnit = this.hasParLevelColumns() && this.hasUnitsTable();
      const row = db.prepare(`
        SELECT i.*,
               ${joinParUnit ? 'pu.name as par_level_unit_name,' : 'NULL as par_level_unit_name,'}
               u_c.username as created_by_username, p_c.full_name as created_by_full_name,
               u_u.username as updated_by_username, p_u.full_name as updated_by_full_name
        FROM ingredients i
        ${joinParUnit ? 'LEFT JOIN units pu ON i.par_level_unit_id = pu.id' : ''}
        LEFT JOIN users u_c ON i.created_by = u_c.id
        LEFT JOIN profiles p_c ON u_c.id = p_c.user_id
        LEFT JOIN users u_u ON i.updated_by = u_u.id
        LEFT JOIN profiles p_u ON u_u.id = p_u.user_id
        WHERE i.id = ? AND i.kitchen_id = ?
      `).get(id, kitchenId) as IngredientRowWithAudit | undefined;

      if (!row) return null;
      const shelfLives = await shelfLifeService.getShelfLivesForIngredient(id, kitchenId);
      return this.mapIngredientRowToIngredient(row, shelfLives);
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error finding ingredient by ID:', error);
      throw new Error(IngredientMessages.DB_RETRIEVE_ITEM_ERROR);
    }
  }

  /**
   * Creates a new ingredient in the database.
   * @param {CreateIngredientDTO} ingredient - The ingredient to create.
   * @returns {Promise<IngredientDTO>} A promise that resolves to the created Ingredient object.
   */
  async createIngredient(
    ingredient: CreateIngredientDTO,
    kitchenId: string,
    userId: string,
  ): Promise<IngredientDTO> {
    try {
      const db = getDB();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const groupId = ingredient.ingredientGroupId ?? null;
      if (groupId !== null) {
        const group = db.prepare(
          'SELECT id FROM ingredient_groups WHERE id = ? AND kitchen_id = ?',
        ).get(groupId, kitchenId);
        if (!group) {
          throw new AppError(404, 'Ingredient group not found.');
        }
      }
      const hasParCols = this.hasParLevelColumns();

      if (
        ingredient.parLevelUnitId !== undefined && ingredient.parLevelUnitId !== null &&
        this.hasUnitsTable()
      ) {
        const unit = db.prepare('SELECT id FROM units WHERE id = ?').get(
          ingredient.parLevelUnitId,
        );
        if (!unit) {
          throw new AppError(400, `Unknown par level unit ID: ${ingredient.parLevelUnitId}`);
        }
      }

      db.transaction(() => {
        if (hasParCols) {
          db.prepare(
            'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, par_level_quantity, par_level_unit_id, kitchen_id, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          ).run(
            id,
            ingredient.name,
            groupId,
            ingredient.defaultUnitId ?? null,
            ingredient.parLevelQuantity ?? null,
            ingredient.parLevelUnitId ?? null,
            kitchenId,
            now,
            now,
            userId,
            userId,
          );
        } else {
          db.prepare(
            'INSERT INTO ingredients (id, name, ingredient_group_id, default_unit_id, kitchen_id, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          ).run(
            id,
            ingredient.name,
            groupId,
            ingredient.defaultUnitId ?? null,
            kitchenId,
            now,
            now,
            userId,
            userId,
          );
        }

        if (ingredient.shelfLives !== undefined && shelfLifeService.hasShelfLifeTable(db)) {
          shelfLifeService.replaceShelfLivesInTransaction(
            db,
            id,
            kitchenId,
            ingredient.shelfLives,
          );
        }
      })();

      return (await this.getIngredientById(id, kitchenId))!;
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error creating ingredient:', error);
      throw new Error(IngredientMessages.DB_CREATE_ITEM_ERROR);
    }
  }

  /**
   * Updates an existing ingredient in the database.
   * @param {string} id - The ID of the ingredient to update.
   * @param {UpdateIngredientDTO} ingredient - The ingredient to update.
   * @returns {Promise<IngredientDTO | null>} A promise that resolves to the updated Ingredient object if found, or null if not found.
   */
  async updateIngredient(
    id: string,
    kitchenId: string,
    ingredient: UpdateIngredientDTO,
    userId: string,
  ): Promise<IngredientDTO | null> {
    try {
      const db = getDB();
      const existing = db.prepare('SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?').get(
        id,
        kitchenId,
      ) as { id: string } | undefined;
      if (!existing) {
        return null;
      }

      if (
        ingredient.parLevelUnitId !== undefined && ingredient.parLevelUnitId !== null &&
        this.hasUnitsTable()
      ) {
        const unit = db.prepare('SELECT id FROM units WHERE id = ?').get(
          ingredient.parLevelUnitId,
        );
        if (!unit) {
          throw new AppError(400, `Unknown par level unit ID: ${ingredient.parLevelUnitId}`);
        }
      }

      const groupId = ingredient.ingredientGroupId ?? null;
      if (groupId !== null) {
        const group = db.prepare(
          'SELECT id FROM ingredient_groups WHERE id = ? AND kitchen_id = ?',
        ).get(groupId, kitchenId);
        if (!group) {
          throw new AppError(404, 'Ingredient group not found.');
        }
      }
      const hasParCols = this.hasParLevelColumns();

      db.transaction(() => {
        if (hasParCols) {
          db.prepare(
            `UPDATE ingredients
             SET name = COALESCE(?, name),
                 ingredient_group_id = CASE WHEN ? THEN ? ELSE ingredient_group_id END,
                 default_unit_id = COALESCE(?, default_unit_id),
                 par_level_quantity = CASE WHEN ? THEN ? ELSE par_level_quantity END,
                 par_level_unit_id = CASE WHEN ? THEN ? ELSE par_level_unit_id END,
                 updated_by = ?
             WHERE id = ? AND kitchen_id = ?`,
          ).run(
            ingredient.name ?? null,
            ingredient.ingredientGroupId !== undefined ? 1 : 0,
            groupId,
            ingredient.defaultUnitId ?? null,
            ingredient.parLevelQuantity !== undefined ? 1 : 0,
            ingredient.parLevelQuantity ?? null,
            ingredient.parLevelUnitId !== undefined ? 1 : 0,
            ingredient.parLevelUnitId ?? null,
            userId,
            id,
            kitchenId,
          );
        } else {
          db.prepare(
            'UPDATE ingredients SET name = COALESCE(?, name), ingredient_group_id = CASE WHEN ? THEN ? ELSE ingredient_group_id END, default_unit_id = COALESCE(?, default_unit_id), updated_by = ? WHERE id = ? AND kitchen_id = ?',
          ).run(
            ingredient.name ?? null,
            ingredient.ingredientGroupId !== undefined ? 1 : 0,
            groupId,
            ingredient.defaultUnitId ?? null,
            userId,
            id,
            kitchenId,
          );
        }

        if (ingredient.shelfLives !== undefined && shelfLifeService.hasShelfLifeTable(db)) {
          shelfLifeService.replaceShelfLivesInTransaction(
            db,
            id,
            kitchenId,
            ingredient.shelfLives,
          );
        }
      })();

      return await this.getIngredientById(id, kitchenId);
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error updating ingredient:', error);
      throw new Error(IngredientMessages.DB_UPDATE_ITEM_ERROR);
    }
  }

  /**
   * Deletes an ingredient from the database.
   * @param {string} id - The ID of the ingredient to delete.
   * @returns {Promise<boolean>} A promise that resolves to true if the ingredient was successfully deleted, false otherwise.
   */
  deleteIngredient(id: string, kitchenId: string): Promise<boolean> {
    try {
      const db = getDB();
      db.prepare('DELETE FROM ingredients WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);
      return Promise.resolve(true);
    } catch (error: unknown) {
      console.error('Error deleting ingredient:', error);
      throw new Error(IngredientMessages.DB_DELETE_ITEM_ERROR);
    }
  }

  /**
   * Retrieves all ingredients by ingredient group from the database.
   * @param {number} groupId - The ID of the group to retrieve ingredients from.
   * @returns {Promise<IngredientDTO[]>} A promise that resolves to an array of Ingredient objects.
   */
  getIngredientsByGroup(groupId: number, kitchenId: string): Promise<IngredientDTO[]> {
    try {
      const db = getDB();
      const rows = db.prepare(
        'SELECT * FROM ingredients WHERE ingredient_group_id = ? AND kitchen_id = ?',
      ).all(
        groupId,
        kitchenId,
      ) as IngredientRow[];
      const shelfLivesMap = shelfLifeService.getShelfLivesMapForKitchen(kitchenId);
      return Promise.resolve(
        rows.map((row) => this.mapIngredientRowToIngredient(row, shelfLivesMap.get(row.id) ?? [])),
      );
    } catch (error: unknown) {
      console.error('Error finding ingredients by group:', error);
      throw new Error(IngredientMessages.DB_RETRIEVE_ITEMS_ERROR);
    }
  }

  /**
   * Retrieves all ingredient items associated with a specific ingredient ID.
   */
  getItemsByIngredientId(ingredientId: string, kitchenId: string): Promise<IngredientItemRow[]> {
    try {
      const db = getDB();
      const rows = db.prepare(
        'SELECT * FROM ingredient_items WHERE ingredient_id = ? AND kitchen_id = ? ORDER BY created_at DESC',
      ).all(ingredientId, kitchenId) as IngredientItemRow[];
      return Promise.resolve(rows);
    } catch (error: unknown) {
      console.error('Error finding items by ingredient ID:', error);
      throw new Error(IngredientMessages.DB_RETRIEVE_ITEMS_ERROR);
    }
  }

  /**
   * Reconciles the default unit of an ingredient and updates all specified tied ingredient items with new quantities and unit.
   */
  async reconcileIngredientUnit(
    id: string,
    kitchenId: string,
    newDefaultUnitId: number,
    itemUpdates: Array<{ id: string; quantity: number }>,
    userId: string,
  ): Promise<IngredientDTO | null> {
    try {
      const db = getDB();
      const now = new Date().toISOString();
      db.transaction(() => {
        const current = db.prepare(
          'SELECT id FROM ingredient_items WHERE ingredient_id = ? AND kitchen_id = ?',
        ).all(id, kitchenId) as { id: string }[];
        const expected = new Set(current.map((item) => item.id));
        const supplied = new Set(itemUpdates.map((item) => item.id));
        if (
          itemUpdates.length !== expected.size || supplied.size !== itemUpdates.length ||
          itemUpdates.some((item) =>
            !expected.has(item.id) || !Number.isFinite(item.quantity) || item.quantity < 0
          )
        ) {
          throw new AppError(
            409,
            'Reconciliation must include every current Ingredient Item exactly once with a valid quantity.',
          );
        }
        db.prepare(
          'UPDATE ingredients SET default_unit_id = ?, updated_at = ?, updated_by = ? WHERE id = ? AND kitchen_id = ?',
        ).run(newDefaultUnitId, now, userId, id, kitchenId);

        // First update all linked items to ensure their unit_id is synchronized to the new default unit
        db.prepare(
          'UPDATE ingredient_items SET unit_id = ?, updated_at = ?, updated_by = ? WHERE ingredient_id = ? AND kitchen_id = ?',
        ).run(newDefaultUnitId, now, userId, id, kitchenId);

        // Apply specific quantity adjustments for reconciled items
        const updateItemStmt = db.prepare(
          'UPDATE ingredient_items SET quantity = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ingredient_id = ? AND kitchen_id = ?',
        );
        for (const item of itemUpdates) {
          updateItemStmt.run(item.quantity, now, userId, item.id, id, kitchenId);
        }
      })();

      return await this.getIngredientById(id, kitchenId);
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error reconciling ingredient unit:', error);
      throw new Error(IngredientMessages.DB_UPDATE_ITEM_ERROR);
    }
  }

  private mapIngredientRowToIngredient(
    row: IngredientRowWithAudit,
    shelfLives?: IngredientShelfLifeDTO[],
  ): IngredientDTO {
    return {
      id: row.id,
      name: row.name,
      ingredientGroupId: row.ingredient_group_id ?? undefined,
      defaultUnitId: row.default_unit_id ? row.default_unit_id : undefined,
      parLevelQuantity: row.par_level_quantity ?? undefined,
      parLevelUnitId: row.par_level_unit_id ?? undefined,
      parLevelUnitName: row.par_level_unit_name ?? undefined,
      ...(shelfLives !== undefined ? { shelfLives } : {}),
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

export const ingredientService = new IngredientsService();
