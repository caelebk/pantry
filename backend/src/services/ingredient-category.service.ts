import { getDB } from '../db/client.ts';
import { IngredientCategoryMessages } from '../messages/ingredient-category.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type {
  CreateIngredientCategoryDTO,
  IngredientCategoryDTO,
  UpdateIngredientCategoryDTO,
} from '../models/data-models/ingredient-category.model.ts';
import type { IngredientCategoryRow } from '../models/schema-models/ingredient-category.model.ts';

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('UNIQUE constraint failed');
}

export class IngredientCategoryService {
  /**
   * Retrieves all ingredient categories scoped to the given kitchen.
   */
  getAllIngredientCategories(kitchenId: string): Promise<IngredientCategoryDTO[]> {
    try {
      const db = getDB();
      const rows = db.prepare(
        'SELECT * FROM ingredient_categories WHERE kitchen_id = ? ORDER BY name ASC',
      ).all(kitchenId) as IngredientCategoryRow[];
      return Promise.resolve(rows.map(this.mapRowToDTO));
    } catch (error: unknown) {
      console.error('Error fetching ingredient categories:', error);
      throw new Error(IngredientCategoryMessages.DB_RETRIEVE_INGREDIENT_CATEGORIES_ERROR);
    }
  }

  /**
   * Retrieves a single ingredient category by its ID within the given kitchen.
   */
  getIngredientCategoryById(
    id: number,
    kitchenId: string,
  ): Promise<IngredientCategoryDTO | null> {
    try {
      const db = getDB();
      const row = db.prepare(
        'SELECT * FROM ingredient_categories WHERE id = ? AND kitchen_id = ?',
      ).get(id, kitchenId) as IngredientCategoryRow | undefined;
      return Promise.resolve(row ? this.mapRowToDTO(row) : null);
    } catch (error: unknown) {
      console.error('Error fetching ingredient category by ID:', error);
      throw new Error(IngredientCategoryMessages.DB_RETRIEVE_INGREDIENT_CATEGORY_ERROR);
    }
  }

  /**
   * Creates a new ingredient category scoped to the given kitchen.
   */
  async createIngredientCategory(
    dto: CreateIngredientCategoryDTO,
    kitchenId: string,
    userId?: string,
  ): Promise<IngredientCategoryDTO> {
    try {
      const db = getDB();
      const name = dto.name.trim();
      const icon = dto.icon?.trim() || null;
      const color = dto.color?.trim() || null;
      const description = dto.description?.trim() || null;

      const existing = db.prepare(
        'SELECT id FROM ingredient_categories WHERE kitchen_id = ? AND name = ?',
      ).get(kitchenId, name) as { id: number } | undefined;
      if (existing) {
        throw new AppError(409, IngredientCategoryMessages.DUPLICATE_NAME);
      }

      db.prepare(
        `INSERT INTO ingredient_categories (kitchen_id, name, icon, color, description, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(kitchenId, name, icon, color, description, userId ?? null, userId ?? null);

      const lastInsertId = Number(db.lastInsertRowId);
      const created = await this.getIngredientCategoryById(lastInsertId, kitchenId);
      if (!created) {
        throw new Error(IngredientCategoryMessages.DB_CREATE_INGREDIENT_CATEGORY_ERROR);
      }
      return created;
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, IngredientCategoryMessages.DUPLICATE_NAME);
      }
      console.error('Error creating ingredient category:', error);
      throw new Error(IngredientCategoryMessages.DB_CREATE_INGREDIENT_CATEGORY_ERROR);
    }
  }

  /**
   * Updates an existing ingredient category within the given kitchen.
   */
  async updateIngredientCategory(
    id: number,
    dto: UpdateIngredientCategoryDTO,
    kitchenId: string,
    userId?: string,
  ): Promise<IngredientCategoryDTO> {
    try {
      const db = getDB();
      const existing = await this.getIngredientCategoryById(id, kitchenId);
      if (!existing) {
        throw new AppError(404, IngredientCategoryMessages.NOT_FOUND);
      }

      const name = dto.name !== undefined ? dto.name.trim() : existing.name;
      const icon = dto.icon !== undefined
        ? (dto.icon === null ? null : (dto.icon.trim() || null))
        : (existing.icon ?? null);
      const color = dto.color !== undefined
        ? (dto.color === null ? null : (dto.color.trim() || null))
        : (existing.color ?? null);
      const description = dto.description !== undefined
        ? (dto.description === null ? null : (dto.description.trim() || null))
        : (existing.description ?? null);

      if (name !== existing.name) {
        const duplicate = db.prepare(
          'SELECT id FROM ingredient_categories WHERE kitchen_id = ? AND name = ? AND id != ?',
        ).get(kitchenId, name, id) as { id: number } | undefined;
        if (duplicate) {
          throw new AppError(409, IngredientCategoryMessages.DUPLICATE_NAME);
        }
      }

      db.prepare(
        `UPDATE ingredient_categories
         SET name = ?, icon = ?, color = ?, description = ?, updated_by = ?
         WHERE id = ? AND kitchen_id = ?`,
      ).run(name, icon, color, description, userId ?? null, id, kitchenId);

      const updated = await this.getIngredientCategoryById(id, kitchenId);
      if (!updated) {
        throw new AppError(404, IngredientCategoryMessages.NOT_FOUND);
      }
      return updated;
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, IngredientCategoryMessages.DUPLICATE_NAME);
      }
      console.error('Error updating ingredient category:', error);
      throw new Error(IngredientCategoryMessages.DB_UPDATE_INGREDIENT_CATEGORY_ERROR);
    }
  }

  /**
   * Deletes an ingredient category inside a transaction after unclassifying its child groups.
   */
  async deleteIngredientCategory(id: number, kitchenId: string): Promise<void> {
    try {
      const db = getDB();
      await Promise.resolve();
      db.transaction(() => {
        const existing = db.prepare(
          'SELECT id FROM ingredient_categories WHERE id = ? AND kitchen_id = ?',
        ).get(id, kitchenId) as { id: number } | undefined;
        if (!existing) {
          throw new AppError(404, IngredientCategoryMessages.NOT_FOUND);
        }

        db.prepare(
          'UPDATE ingredient_groups SET ingredient_category_id = NULL WHERE ingredient_category_id = ? AND kitchen_id = ?',
        ).run(id, kitchenId);

        db.prepare(
          'DELETE FROM ingredient_categories WHERE id = ? AND kitchen_id = ?',
        ).run(id, kitchenId);
      })();
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      console.error('Error deleting ingredient category:', error);
      throw new Error(IngredientCategoryMessages.DB_DELETE_INGREDIENT_CATEGORY_ERROR);
    }
  }

  private mapRowToDTO(row: IngredientCategoryRow): IngredientCategoryDTO {
    return {
      id: row.id,
      name: row.name,
      icon: row.icon ?? undefined,
      color: row.color ?? undefined,
      description: row.description ?? undefined,
    };
  }
}

export const ingredientCategoryService = new IngredientCategoryService();

// Legacy Aliases
export {
  IngredientCategoryService as NutrientGroupService,
  ingredientCategoryService as nutrientGroupService,
};
