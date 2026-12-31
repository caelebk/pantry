/**
 * Recipe service - Business logic for recipe operations
 */

import { getDB } from '../db/client.ts';
import { RecipeMessages } from '../messages/recipe.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type {
  CreateRecipeDTO,
  RecipeDTO,
  RecipeIngredientDTO,
  RecipeStepDTO,
  UpdateRecipeDTO,
} from '../models/data-models/recipe.model.ts';
import type {
  RecipeIngredientRow,
  RecipeRow,
  RecipeStepRow,
} from '../models/schema-models/recipe.model.ts';
import { mediaService } from './media.service.ts';
import {
  type AvailableRecipeDTO,
  computeRecipeRanking,
  type RankablePantryItem,
  type RecipeSortMode,
  sortRankedRecipes,
} from './recipe-ranking.service.ts';
import { isValidUUID } from '../utils/validators.ts';

export class RecipeService {
  /**
   * Retrieves all recipes from the database, optionally filtered by kitchen.
   */
  async getAllRecipes(kitchenId: string): Promise<RecipeDTO[]> {
    return await this.findAll(kitchenId);
  }

  findAll(kitchenId: string): Promise<RecipeDTO[]> {
    try {
      const db = getDB();
      const rows = db.prepare(`
          SELECT r.*, d.name as difficulty_name,
                 u_c.username as created_by_username, p_c.full_name as created_by_full_name,
                 u_u.username as updated_by_username, p_u.full_name as updated_by_full_name
          FROM recipes r
          LEFT JOIN difficulties d ON r.difficulty_id = d.id
          LEFT JOIN users u_c ON r.created_by = u_c.id
          LEFT JOIN profiles p_c ON u_c.id = p_c.user_id
          LEFT JOIN users u_u ON r.updated_by = u_u.id
          LEFT JOIN profiles p_u ON u_u.id = p_u.user_id
          WHERE r.kitchen_id = ?
          ORDER BY r.created_at DESC
        `).all(kitchenId) as (RecipeRow & {
        difficulty_name: string | null;
        created_by_username?: string | null;
        created_by_full_name?: string | null;
        updated_by_username?: string | null;
        updated_by_full_name?: string | null;
      })[];

      if (rows.length === 0) {
        return Promise.resolve([]);
      }

      // Batch fetch ingredients for recipes in this kitchen
      const allIngredients = db.prepare(`
        SELECT ri.* 
        FROM recipe_ingredients ri
        JOIN recipes r ON ri.recipe_id = r.id
        WHERE r.kitchen_id = ?
        ORDER BY ri.ingredient_order ASC, ri.created_at ASC
      `).all(kitchenId) as RecipeIngredientRow[];

      const ingredientsMap = new Map<string, RecipeIngredientDTO[]>();
      for (const r of allIngredients) {
        const dto: RecipeIngredientDTO = {
          recipeId: r.recipe_id,
          ingredientId: r.ingredient_id,
          quantity: r.quantity,
          unitId: r.unit_id,
          ingredientOrder: r.ingredient_order ?? 0,
          createdAt: new Date(r.created_at),
          updatedAt: new Date(r.updated_at),
        };
        const list = ingredientsMap.get(r.recipe_id) || [];
        list.push(dto);
        ingredientsMap.set(r.recipe_id, list);
      }

      // Batch fetch steps for recipes in this kitchen
      const allSteps = db.prepare(`
        SELECT rs.* 
        FROM recipe_steps rs
        JOIN recipes r ON rs.recipe_id = r.id
        WHERE r.kitchen_id = ?
        ORDER BY rs.step_number ASC
      `).all(kitchenId) as RecipeStepRow[];

      const stepsMap = new Map<string, RecipeStepDTO[]>();
      for (const s of allSteps) {
        const dto: RecipeStepDTO = {
          id: s.id,
          recipeId: s.recipe_id,
          stepNumber: s.step_number,
          instructionText: s.instruction_text,
          imageUrl: s.image_url ? s.image_url : undefined,
          timerSeconds: s.timer_seconds ? s.timer_seconds : undefined,
          textareaHeight: s.textarea_height != null ? Number(s.textarea_height) : undefined,
        };
        const list = stepsMap.get(s.recipe_id) || [];
        list.push(dto);
        stepsMap.set(s.recipe_id, list);
      }

      const recipes: RecipeDTO[] = rows.map((row) =>
        this.mapRowToDTO(
          row,
          ingredientsMap.get(row.id) || [],
          stepsMap.get(row.id) || [],
        )
      );
      return Promise.resolve(recipes);
    } catch (error: unknown) {
      console.error('Error fetching all recipes:', error);
      throw new Error(RecipeMessages.DB_RETRIEVE_RECIPES_ERROR);
    }
  }

  /**
   * Retrieves a single recipe by its ID.
   */
  async getRecipeById(id: string, kitchenId: string): Promise<RecipeDTO | null> {
    return await this.findById(id, kitchenId);
  }

  findById(id: string, kitchenId: string): Promise<RecipeDTO | null> {
    if (!isValidUUID(id)) {
      throw new Error(RecipeMessages.INVALID_ID_FORMAT_LOG(id));
    }
    try {
      const db = getDB();
      const row = db.prepare(`
        SELECT r.*, d.name as difficulty_name,
               u_c.username as created_by_username, p_c.full_name as created_by_full_name,
               u_u.username as updated_by_username, p_u.full_name as updated_by_full_name
        FROM recipes r
        LEFT JOIN difficulties d ON r.difficulty_id = d.id
        LEFT JOIN users u_c ON r.created_by = u_c.id
        LEFT JOIN profiles p_c ON u_c.id = p_c.user_id
        LEFT JOIN users u_u ON r.updated_by = u_u.id
        LEFT JOIN profiles p_u ON u_u.id = p_u.user_id
        WHERE r.id = ? AND r.kitchen_id = ?
      `).get(id, kitchenId) as
        | (RecipeRow & {
          difficulty_name: string | null;
          created_by_username?: string | null;
          created_by_full_name?: string | null;
          updated_by_username?: string | null;
          updated_by_full_name?: string | null;
        })
        | undefined;

      if (!row) return Promise.resolve(null);

      const ingredients = this.getRecipeIngredients(row.id);
      const steps = this.getRecipeSteps(row.id);
      return Promise.resolve(this.mapRowToDTO(row, ingredients, steps));
    } catch (error: unknown) {
      console.error('Error fetching recipe by ID:', error);
      throw new Error(RecipeMessages.DB_RETRIEVE_RECIPE_ERROR);
    }
  }

  /**
   * Creates a new recipe in the database.
   */
  async createRecipe(data: CreateRecipeDTO, kitchenId: string, userId: string): Promise<RecipeDTO> {
    return await this.create(data, kitchenId, userId);
  }

  async create(data: CreateRecipeDTO, kitchenId: string, userId: string): Promise<RecipeDTO> {
    if (typeof data.photoId === 'string') {
      mediaService.assertAssetExistsInKitchen(data.photoId, kitchenId);
    }

    const db = getDB();
    const recipeId = crypto.randomUUID();
    const now = new Date().toISOString();

    try {
      db.exec('BEGIN');

      db.prepare(`
        INSERT INTO recipes (id, name, description, difficulty_id, servings, prep_time, cook_time, image_url, photo_id, kitchen_id, created_at, updated_at, created_by, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        recipeId,
        data.name,
        data.description ?? null,
        data.difficultyId ?? null,
        data.servings ?? null,
        data.prepTime ?? null,
        data.cookTime ?? null,
        data.imageUrl ?? null,
        data.photoId ?? null,
        kitchenId,
        now,
        now,
        userId,
        userId,
      );

      if (data.ingredients && data.ingredients.length > 0) {
        const checkIng = db.prepare('SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?');
        for (const ing of data.ingredients) {
          if (!checkIng.get(ing.ingredientId, kitchenId)) {
            throw new AppError(404, 'Ingredient not found.');
          }
        }
        const insertIngredient = db.prepare(`
          INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id, ingredient_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        data.ingredients.forEach((ing, index) => {
          const order = ing.ingredientOrder ??
            (ing as RecipeIngredientDTO & { ingredient_order?: number }).ingredient_order ??
            (index + 1);
          insertIngredient.run(
            recipeId,
            ing.ingredientId,
            ing.quantity,
            ing.unitId ?? null,
            order,
            now,
            now,
          );
        });
      }

      if (data.steps && data.steps.length > 0) {
        const insertStep = db.prepare(`
          INSERT INTO recipe_steps (id, recipe_id, step_number, instruction_text, image_url, timer_seconds, textarea_height)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        data.steps.forEach((step, index) => {
          const stepId = crypto.randomUUID();
          const stepNumber = step.stepNumber ?? step.step_number ?? (index + 1);
          const instructionText = step.instructionText ?? step.instruction_text ?? '';
          const textareaHeight = step.textareaHeight ?? step.textarea_height ?? null;
          insertStep.run(
            stepId,
            recipeId,
            stepNumber,
            instructionText,
            step.imageUrl ?? null,
            step.timerSeconds ?? null,
            textareaHeight,
          );
        });
      }

      db.exec('COMMIT');
      return (await this.findById(recipeId, kitchenId))!;
    } catch (error: unknown) {
      db.exec('ROLLBACK');
      if (error instanceof AppError) throw error;
      console.error('Error creating recipe:', error);
      throw new Error(RecipeMessages.DB_CREATE_ERROR);
    }
  }

  /**
   * Updates an existing recipe in the database.
   */
  async updateRecipe(
    id: string,
    kitchenId: string,
    data: UpdateRecipeDTO,
    userId: string,
  ): Promise<RecipeDTO | null> {
    return await this.update(id, kitchenId, data, userId);
  }

  async update(
    id: string,
    kitchenId: string,
    data: UpdateRecipeDTO,
    userId: string,
  ): Promise<RecipeDTO | null> {
    if (!isValidUUID(id)) {
      throw new Error(RecipeMessages.INVALID_ID_FORMAT_LOG(id));
    }
    const db = getDB();
    const existing = await this.findById(id, kitchenId);
    if (!existing) return null;

    if (typeof data.photoId === 'string') {
      mediaService.assertAssetExistsInKitchen(data.photoId, kitchenId);
    }

    try {
      db.exec('BEGIN');

      db.prepare(`
        UPDATE recipes
        SET name = COALESCE(?, name),
            description = COALESCE(?, description),
            difficulty_id = COALESCE(?, difficulty_id),
            servings = COALESCE(?, servings),
            prep_time = COALESCE(?, prep_time),
            cook_time = COALESCE(?, cook_time),
            image_url = COALESCE(?, image_url),
            photo_id = CASE WHEN ? = 1 THEN ? ELSE photo_id END,
            updated_by = ?
        WHERE id = ? AND kitchen_id = ?
      `).run(
        data.name ?? null,
        data.description ?? null,
        data.difficultyId ?? null,
        data.servings ?? null,
        data.prepTime ?? null,
        data.cookTime ?? null,
        data.imageUrl ?? null,
        data.photoId !== undefined ? 1 : 0,
        data.photoId ?? null,
        userId,
        id,
        kitchenId,
      );

      if (data.ingredients) {
        const checkIng = db.prepare('SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?');
        for (const ing of data.ingredients) {
          if (!checkIng.get(ing.ingredientId, kitchenId)) {
            throw new AppError(404, 'Ingredient not found.');
          }
        }
        db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
        const now = new Date().toISOString();
        const insertIngredient = db.prepare(`
          INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit_id, ingredient_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        data.ingredients.forEach((ing, index) => {
          const order = ing.ingredientOrder ??
            (ing as RecipeIngredientDTO & { ingredient_order?: number }).ingredient_order ??
            (index + 1);
          insertIngredient.run(
            id,
            ing.ingredientId,
            ing.quantity,
            ing.unitId ?? null,
            order,
            now,
            now,
          );
        });
      }

      if (data.steps) {
        db.prepare('DELETE FROM recipe_steps WHERE recipe_id = ?').run(id);
        const insertStep = db.prepare(`
          INSERT INTO recipe_steps (id, recipe_id, step_number, instruction_text, image_url, timer_seconds, textarea_height)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        data.steps.forEach((step, index) => {
          const stepId = crypto.randomUUID();
          const stepNumber = step.stepNumber ?? step.step_number ?? (index + 1);
          const instructionText = step.instructionText ?? step.instruction_text ?? '';
          const textareaHeight = step.textareaHeight ?? step.textarea_height ?? null;
          insertStep.run(
            stepId,
            id,
            stepNumber,
            instructionText,
            step.imageUrl ?? null,
            step.timerSeconds ?? null,
            textareaHeight,
          );
        });
      }

      db.exec('COMMIT');
      if (data.photoId !== undefined && existing.photoId && existing.photoId !== data.photoId) {
        mediaService.deleteUnreferencedMedia(existing.photoId, kitchenId).catch((err) => {
          console.warn('Best-effort replaced recipe media cleanup failed:', err);
        });
      }
      return await this.findById(id, kitchenId);
    } catch (error: unknown) {
      db.exec('ROLLBACK');
      if (error instanceof AppError) throw error;
      console.error('Error updating recipe:', error);
      throw new Error(RecipeMessages.DB_UPDATE_ERROR);
    }
  }

  /**
   * Deletes a recipe from the database by its ID.
   */
  async deleteRecipe(id: string, kitchenId: string): Promise<boolean> {
    return await this.delete(id, kitchenId);
  }

  delete(id: string, kitchenId: string): Promise<boolean> {
    if (!isValidUUID(id)) {
      throw new Error(RecipeMessages.INVALID_ID_FORMAT_LOG(id));
    }
    try {
      const db = getDB();
      const existing = db.prepare(
        'SELECT photo_id FROM recipes WHERE id = ? AND kitchen_id = ?',
      ).get(id, kitchenId) as { photo_id: string | null } | undefined;
      db.prepare('DELETE FROM recipes WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);
      if (existing?.photo_id) {
        mediaService.deleteUnreferencedMedia(existing.photo_id, kitchenId).catch((err) => {
          console.warn('Best-effort deleted recipe media cleanup failed:', err);
        });
      }
      return Promise.resolve(true);
    } catch (error: unknown) {
      console.error('Error deleting recipe:', error);
      throw new Error(RecipeMessages.DB_DELETE_ERROR);
    }
  }

  /**
   * Retrieves available recipes based on items in pantry inventory.
   * Logic:
   * 1. Sum available pantry quantity by ingredient_id (converting to base units using unit factor).
   * 2. Calculate required recipe quantity by ingredient_id (converting to base units using unit factor).
   * 3. Filter recipes where pantry_base_qty >= recipe_base_qty for ALL required ingredients.
   * 4. Attach expiry-weighted ranking metrics and optionally sort by `sort`.
   */
  async getAvailableRecipes(
    kitchenId: string,
    sort?: RecipeSortMode,
  ): Promise<AvailableRecipeDTO[]> {
    try {
      const db = getDB();

      // 1. Calculate available base quantities per ingredient in pantry
      // items joined with units to get to_base_factor and type (excluding expired and zero-qty items)
      const pantryRows = db.prepare(`
        SELECT i.ingredient_id, i.quantity, i.expiration_date, i.unit_id,
               COALESCE(u.to_base_factor, 1.0) as to_base_factor,
               COALESCE(u.type, 'count') as unit_type
        FROM ingredient_items i
        LEFT JOIN units u ON i.unit_id = u.id
        WHERE i.ingredient_id IS NOT NULL
          AND i.kitchen_id = ?
          AND i.quantity > 0
          AND (i.expiration_date IS NULL OR date(i.expiration_date) >= date('now'))
      `).all(kitchenId) as {
        ingredient_id: string;
        quantity: number;
        expiration_date: string | null;
        unit_id: number | null;
        to_base_factor: number;
        unit_type: string;
      }[];

      const unitBucketKey = (ingId: string, unitType: string, unitId: number | null): string =>
        unitType === 'count' ? `${ingId}:count:${unitId ?? 'none'}` : `${ingId}:${unitType}`;

      const availableMap = new Map<string, number>();
      const rankableItems: RankablePantryItem[] = [];
      for (const row of pantryRows) {
        const baseQty = row.quantity * row.to_base_factor;
        const key = unitBucketKey(row.ingredient_id, row.unit_type, row.unit_id);
        availableMap.set(key, (availableMap.get(key) || 0) + baseQty);
        rankableItems.push({
          ingredientId: row.ingredient_id,
          quantity: row.quantity,
          expirationDate: row.expiration_date,
        });
      }

      // 2. Fetch all recipes & unit factors/types
      const allRecipes = await this.findAll(kitchenId);
      const unitRows = db.prepare(
        "SELECT id, COALESCE(to_base_factor, 1.0) as to_base_factor, COALESCE(type, 'count') as unit_type FROM units",
      ).all() as { id: number; to_base_factor: number; unit_type: string }[];
      const unitInfoMap = new Map<number, { factor: number; type: string }>();
      for (const u of unitRows) {
        unitInfoMap.set(u.id, { factor: u.to_base_factor, type: u.unit_type });
      }
      const ingredientDefaultUnitRows = db.prepare(
        'SELECT id, default_unit_id FROM ingredients WHERE kitchen_id = ? AND default_unit_id IS NOT NULL',
      ).all(kitchenId) as { id: string; default_unit_id: number }[];
      const ingredientDefaultUnitMap = new Map<string, number>();
      for (const row of ingredientDefaultUnitRows) {
        ingredientDefaultUnitMap.set(row.id, row.default_unit_id);
      }

      // 3. Filter recipes where available quantity >= required quantity for all ingredients
      const makeableRecipes = allRecipes.filter((recipe) => {
        if (!recipe.ingredients || recipe.ingredients.length === 0) {
          return true; // No ingredients required -> available
        }

        for (const reqIng of recipe.ingredients) {
          const resolvedUnitId = reqIng.unitId ??
            ingredientDefaultUnitMap.get(reqIng.ingredientId) ??
            null;
          const info = resolvedUnitId ? unitInfoMap.get(resolvedUnitId) : undefined;
          const factor = info?.factor ?? 1.0;
          const unitType = info?.type ?? 'count';
          const requiredBaseQty = reqIng.quantity * factor;
          const key = unitBucketKey(reqIng.ingredientId, unitType, resolvedUnitId);
          const availableBaseQty = availableMap.get(key) || 0;

          // Epsilon margin for floating-point comparison
          if (availableBaseQty < requiredBaseQty - 1e-6) {
            return false;
          }
        }
        return true;
      });

      // 4. Attach expiry-weighted ranking metrics and apply requested sort
      const now = new Date();
      const rankedRecipes: AvailableRecipeDTO[] = makeableRecipes.map((recipe) => {
        const metrics = computeRecipeRanking(
          recipe.ingredients ?? [],
          rankableItems,
          100,
          now,
        );
        return {
          ...recipe,
          ...metrics,
        };
      });

      return sortRankedRecipes(rankedRecipes, sort);
    } catch (error: unknown) {
      console.error('Error finding available recipes:', error);
      throw new Error(RecipeMessages.DB_FIND_AVAILABLE_ERROR);
    }
  }

  async findMakeable(
    _availableItemIds: string[],
    kitchenId: string,
  ): Promise<AvailableRecipeDTO[]> {
    return await this.getAvailableRecipes(kitchenId);
  }

  private getRecipeIngredients(recipeId: string): RecipeIngredientDTO[] {
    const db = getDB();
    const rows = db.prepare(`
      SELECT * FROM recipe_ingredients WHERE recipe_id = ? ORDER BY ingredient_order ASC, created_at ASC
    `).all(recipeId) as RecipeIngredientRow[];

    return rows.map((r) => ({
      recipeId: r.recipe_id,
      ingredientId: r.ingredient_id,
      quantity: r.quantity,
      unitId: r.unit_id,
      ingredientOrder: r.ingredient_order ?? 0,
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    }));
  }

  private getRecipeSteps(recipeId: string): RecipeStepDTO[] {
    const db = getDB();
    const rows = db.prepare(`
      SELECT * FROM recipe_steps WHERE recipe_id = ? ORDER BY step_number ASC
    `).all(recipeId) as RecipeStepRow[];

    return rows.map((s) => ({
      id: s.id,
      recipeId: s.recipe_id,
      stepNumber: s.step_number,
      instructionText: s.instruction_text,
      imageUrl: s.image_url ? s.image_url : undefined,
      timerSeconds: s.timer_seconds ? s.timer_seconds : undefined,
      textareaHeight: s.textarea_height != null ? Number(s.textarea_height) : undefined,
    }));
  }

  private mapRowToDTO(
    row: RecipeRow & {
      difficulty_name?: string | null;
      created_by_username?: string | null;
      created_by_full_name?: string | null;
      updated_by_username?: string | null;
      updated_by_full_name?: string | null;
    },
    ingredients: RecipeIngredientDTO[],
    steps: RecipeStepDTO[],
  ): RecipeDTO {
    return {
      id: row.id,
      name: row.name,
      description: row.description ? row.description : undefined,
      difficultyId: row.difficulty_id ? row.difficulty_id : undefined,
      difficulty: row.difficulty_name ? row.difficulty_name : undefined,
      servings: row.servings ? row.servings : undefined,
      prepTime: row.prep_time ? row.prep_time : undefined,
      cookTime: row.cook_time ? row.cook_time : undefined,
      imageUrl: row.image_url ? row.image_url : undefined,
      photoId: row.photo_id ?? null,
      photoUrl: row.photo_id ? `/api/v1/media/${row.photo_id}` : null,
      ingredients,
      steps,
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

export const recipeService = new RecipeService();
