import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { DiningOrderDTO } from '../models/data-models/dining.model.ts';
import {
  CreateMealPlanDTO,
  MealPlanDTO,
  MealPlanQueryFilters,
  UpdateMealPlanDTO,
} from '../models/data-models/meal-plan.model.ts';
import { VALID_DAYS_OF_WEEK } from '../validators/meal-plan.validator.ts';
import { diningOrderService } from './dining-order.service.ts';

export interface MealPlanRow {
  id: string;
  day: string;
  planned_date: string | null;
  meal_type: string;
  recipe_id: string | null;
  recipe_name: string;
  prep_time_minutes: number | null;
  calories: number | null;
  servings: number | null;
  cooked: number;
  cooked_at: string | null;
  missing_ingredients: string | null;
  tags: string | null;
  created_at: string;
}

const JS_DAYS: readonly string[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDayOfWeekFromDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return JS_DAYS[parsed.getDay()];
}

/** Maps a weekday name onto the current Monday-Sunday local week. */
export function getDateForDayInCurrentWeek(dayName: string, reference = new Date()): string {
  const dayIndex = (VALID_DAYS_OF_WEEK as readonly string[]).indexOf(dayName);
  const offsetFromMonday = dayIndex >= 0 ? dayIndex : 0;
  const mondayOffset = -((reference.getDay() + 6) % 7);
  const target = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
  target.setDate(target.getDate() + mondayOffset + offsetFromMonday);
  return formatLocalDate(target);
}

export class MealPlanService {
  getAllMealPlans(kitchenId: string, filters?: MealPlanQueryFilters): Promise<MealPlanDTO[]> {
    const db = getDB();
    const conditions: string[] = ['kitchen_id = ?'];
    const params: (string | number)[] = [kitchenId];

    if (filters?.startDate) {
      conditions.push('planned_date >= ?');
      params.push(filters.startDate);
    }
    if (filters?.endDate) {
      conditions.push('planned_date <= ?');
      params.push(filters.endDate);
    }
    if (filters?.cooked !== undefined) {
      conditions.push('cooked = ?');
      params.push(filters.cooked ? 1 : 0);
    }

    const sql = `
      SELECT * FROM meal_plans
      WHERE ${conditions.join(' AND ')}
      ORDER BY COALESCE(planned_date, '') ASC, created_at ASC
    `;
    const rows = db.prepare(sql).all(...params) as MealPlanRow[];
    const ordersByPlan = diningOrderService.loadByMealPlanIds(
      kitchenId,
      rows.map((row) => row.id),
    );
    return Promise.resolve(
      rows.map((row) => this.mapRowToDTO(row, ordersByPlan.get(row.id) ?? null)),
    );
  }

  getMealPlanById(id: string, kitchenId: string): Promise<MealPlanDTO | null> {
    const db = getDB();
    const row = db.prepare('SELECT * FROM meal_plans WHERE id = ? AND kitchen_id = ?').get(
      id,
      kitchenId,
    ) as MealPlanRow | undefined;
    if (!row) return Promise.resolve(null);
    const ordersByPlan = diningOrderService.loadByMealPlanIds(kitchenId, [id]);
    return Promise.resolve(this.mapRowToDTO(row, ordersByPlan.get(id) ?? null));
  }

  createMealPlan(
    data: CreateMealPlanDTO,
    kitchenId: string,
    userId: string,
  ): Promise<MealPlanDTO> {
    try {
      const db = getDB();
      const hasRecipeId = Boolean(data.recipeId?.trim());
      const hasDiningOrder = data.diningOrder !== undefined && data.diningOrder !== null;
      if (hasRecipeId && hasDiningOrder) {
        throw new AppError(400, 'A meal plan cannot have both a recipe and a dining order.');
      }

      if (data.recipeId) {
        const recipe = db.prepare('SELECT id FROM recipes WHERE id = ? AND kitchen_id = ?').get(
          data.recipeId,
          kitchenId,
        );
        if (!recipe) throw new AppError(404, 'Recipe not found.');
      }

      const id = crypto.randomUUID();
      const plannedDate = data.plannedDate || getDateForDayInCurrentWeek(data.day || 'Monday');
      const day = getDayOfWeekFromDate(plannedDate);
      const isCooked = Boolean(data.cooked);
      const cookedAt = isCooked ? (data.cookedAt ?? new Date().toISOString()) : null;
      const missingJson = JSON.stringify(data.missingIngredients || []);
      const tagsJson = JSON.stringify(data.tags || []);

      const initialRecipeName = hasDiningOrder
        ? data.diningOrder!.restaurantName.trim().replace(/\s+/g, ' ')
        : (data.recipeName ?? '');
      const recipeId = hasDiningOrder ? null : (data.recipeId || null);

      let diningOrder: DiningOrderDTO | null = null;
      db.exec('BEGIN');
      try {
        db.prepare(`
          INSERT INTO meal_plans (
            id, day, planned_date, meal_type, recipe_id, recipe_name,
            prep_time_minutes, calories, servings, cooked, cooked_at,
            missing_ingredients, tags, kitchen_id, created_by, updated_by
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          day,
          plannedDate,
          data.mealType,
          recipeId,
          initialRecipeName,
          data.prepTimeMinutes ?? null,
          data.calories ?? null,
          data.servings ?? null,
          isCooked ? 1 : 0,
          cookedAt,
          missingJson,
          tagsJson,
          kitchenId,
          userId,
          userId,
        );

        if (hasDiningOrder) {
          diningOrder = diningOrderService.upsertForMealPlan(
            id,
            kitchenId,
            userId,
            data.diningOrder!,
            plannedDate,
          );
        }

        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }

      const row = db.prepare('SELECT * FROM meal_plans WHERE id = ? AND kitchen_id = ?').get(
        id,
        kitchenId,
      ) as MealPlanRow;
      return Promise.resolve(this.mapRowToDTO(row, diningOrder));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  async updateMealPlan(
    id: string,
    kitchenId: string,
    data: UpdateMealPlanDTO,
    userId: string,
  ): Promise<MealPlanDTO | null> {
    const db = getDB();
    const existing = await this.getMealPlanById(id, kitchenId);
    if (!existing) return null;

    const hasExplicitRecipeId = Boolean(data.recipeId?.trim());
    const hasDiningOrder = data.diningOrder !== undefined && data.diningOrder !== null;
    if (hasExplicitRecipeId && hasDiningOrder) {
      throw new AppError(400, 'A meal plan cannot have both a recipe and a dining order.');
    }

    if (data.recipeId) {
      const recipe = db.prepare('SELECT id FROM recipes WHERE id = ? AND kitchen_id = ?').get(
        data.recipeId,
        kitchenId,
      );
      if (!recipe) throw new AppError(404, 'Recipe not found.');
    }

    const plannedDate = data.plannedDate !== undefined
      ? data.plannedDate
      : (data.day !== undefined && data.day !== existing.day
        ? getDateForDayInCurrentWeek(data.day)
        : existing.plannedDate);
    const day = data.plannedDate !== undefined
      ? getDayOfWeekFromDate(plannedDate)
      : (data.day !== undefined ? data.day : existing.day);
    const mealType = data.mealType !== undefined ? data.mealType : existing.mealType;
    const recipeId = hasDiningOrder
      ? null
      : (data.recipeId !== undefined ? (data.recipeId || null) : (existing.recipeId ?? null));
    const recipeName = hasDiningOrder
      ? data.diningOrder!.restaurantName.trim().replace(/\s+/g, ' ')
      : (data.recipeName !== undefined ? data.recipeName : existing.recipeName);
    const prepTime = data.prepTimeMinutes !== undefined
      ? data.prepTimeMinutes
      : existing.prepTimeMinutes;
    const calories = data.calories !== undefined ? data.calories : existing.calories;
    const servings = data.servings !== undefined ? data.servings : existing.servings;
    const nextCooked = data.cooked !== undefined ? data.cooked : existing.cooked;
    let cookedAt = existing.cookedAt ?? null;
    if (data.cooked !== undefined) {
      cookedAt = data.cooked
        ? (data.cookedAt !== undefined
          ? data.cookedAt
          : (existing.cookedAt ?? new Date().toISOString()))
        : null;
    } else if (data.cookedAt !== undefined) {
      cookedAt = data.cookedAt;
    }
    const missingJson = data.missingIngredients !== undefined
      ? JSON.stringify(data.missingIngredients)
      : JSON.stringify(existing.missingIngredients);
    const tagsJson = data.tags !== undefined
      ? JSON.stringify(data.tags)
      : JSON.stringify(existing.tags);

    let nextDiningOrder: DiningOrderDTO | null = existing.diningOrder ?? null;
    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE meal_plans
        SET day = ?, planned_date = ?, meal_type = ?, recipe_id = ?, recipe_name = ?,
            prep_time_minutes = ?, calories = ?, servings = ?, cooked = ?,
            cooked_at = ?, missing_ingredients = ?, tags = ?, updated_by = ?
        WHERE id = ? AND kitchen_id = ?
      `).run(
        day,
        plannedDate,
        mealType,
        recipeId,
        recipeName,
        prepTime,
        calories,
        servings,
        nextCooked ? 1 : 0,
        cookedAt,
        missingJson,
        tagsJson,
        userId,
        id,
        kitchenId,
      );

      if (data.diningOrder === null) {
        diningOrderService.deleteForMealPlan(id, kitchenId);
        nextDiningOrder = null;
      } else if (hasDiningOrder) {
        nextDiningOrder = diningOrderService.upsertForMealPlan(
          id,
          kitchenId,
          userId,
          data.diningOrder!,
          plannedDate,
        );
      } else if (existing.diningOrder && plannedDate !== existing.plannedDate) {
        diningOrderService.syncOrderedOn(id, kitchenId, plannedDate);
        nextDiningOrder = { ...existing.diningOrder, orderedOn: plannedDate };
      }

      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    const row = db.prepare('SELECT * FROM meal_plans WHERE id = ? AND kitchen_id = ?').get(
      id,
      kitchenId,
    ) as MealPlanRow;
    return this.mapRowToDTO(row, nextDiningOrder);
  }

  deleteMealPlan(id: string, kitchenId: string): Promise<boolean> {
    const db = getDB();
    db.prepare('DELETE FROM meal_plans WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);
    return Promise.resolve(true);
  }

  private mapRowToDTO(row: MealPlanRow, diningOrder: DiningOrderDTO | null = null): MealPlanDTO {
    let missing: string[] = [];
    let tags: string[] = [];
    try {
      if (row.missing_ingredients) missing = JSON.parse(row.missing_ingredients);
    } catch (_err) {
      missing = [];
    }
    try {
      if (row.tags) tags = JSON.parse(row.tags);
    } catch (_err) {
      tags = [];
    }

    const plannedDate = row.planned_date || getDateForDayInCurrentWeek(row.day);

    return {
      id: row.id,
      day: row.day,
      plannedDate,
      mealType: row.meal_type,
      recipeId: row.recipe_id || undefined,
      recipeName: row.recipe_name,
      diningOrder,
      prepTimeMinutes: row.prep_time_minutes,
      calories: row.calories,
      servings: row.servings,
      cooked: Boolean(row.cooked),
      cookedAt: row.cooked_at ?? null,
      missingIngredients: missing,
      tags,
      createdAt: row.created_at,
    };
  }
}

export const mealPlanService = new MealPlanService();
