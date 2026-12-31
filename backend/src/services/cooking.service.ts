import { getDB } from '../db/client.ts';
import { RecipeMessages } from '../messages/recipe.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CookAppliedDeductionDTO,
  CookMissingIngredientDTO,
  CookPreviewItemDTO,
  CookPreviewResponseDTO,
  CookRecipeRequestDTO,
  CookRecipeResponseDTO,
} from '../models/data-models/cooking.model.ts';
import { IngredientItemDTO } from '../models/data-models/ingredient-item.model.ts';
import { UnitDTO } from '../models/data-models/unit.model.ts';
import { IngredientItemRow } from '../models/schema-models/ingredient-item.model.ts';
import { toDate } from '../utils/dates.ts';
import { isValidUUID } from '../utils/validators.ts';
import { isValidCookRecipeDTO } from '../validators/cooking.validator.ts';
import { ingredientItemService } from './ingredient-item.service.ts';
import { shelfLifeService } from './shelf-life.service.ts';
import { convertBetweenUnits, unitService } from './units.service.ts';

const ROUND_PRECISION = 1e6;
const QUANTITY_EPSILON = 1e-6;
const DEPLETION_THRESHOLD = 0.0001;
const DEFAULT_LEFTOVER_DAYS = 3;

function roundQuantity(value: number): number {
  return Math.round(value * ROUND_PRECISION) / ROUND_PRECISION;
}

interface RecipeLookupRow {
  id: string;
  name: string;
  servings: number | null;
}

interface RecipeIngredientLookupRow {
  ingredient_id: string;
  quantity: number;
  unit_id: number | null;
  ingredient_name: string | null;
  default_unit_id: number | null;
}

interface FifoItemRow {
  id: string;
  ingredient_id: string;
  label: string;
  quantity: number;
  unit_id: number;
  location_id: number;
  expiration_date: string | null;
  location_name: string | null;
}

interface DeductItemRow {
  id: string;
  ingredient_id: string | null;
  label: string;
  quantity: number;
  unit_id: number;
}

export class CookingService {
  async previewCook(
    recipeId: string,
    kitchenId: string,
    servingsMultiplier = 1,
  ): Promise<CookPreviewResponseDTO> {
    if (!isValidUUID(recipeId)) {
      throw new AppError(400, RecipeMessages.INVALID_ID);
    }
    if (
      typeof servingsMultiplier !== 'number' ||
      !Number.isFinite(servingsMultiplier) ||
      servingsMultiplier <= 0
    ) {
      throw new AppError(400, 'Servings multiplier must be greater than 0.');
    }

    const db = getDB();
    const recipe = db.prepare(
      'SELECT id, name, servings FROM recipes WHERE id = ? AND kitchen_id = ?',
    ).get(recipeId, kitchenId) as RecipeLookupRow | undefined;

    if (!recipe) {
      throw new AppError(404, RecipeMessages.NOT_FOUND);
    }

    const reqIngredients = db.prepare(`
      SELECT ri.ingredient_id, ri.quantity, ri.unit_id,
             i.name AS ingredient_name, i.default_unit_id
      FROM recipe_ingredients ri
      LEFT JOIN ingredients i ON i.id = ri.ingredient_id AND i.kitchen_id = ?
      WHERE ri.recipe_id = ?
      ORDER BY ri.ingredient_order ASC, ri.created_at ASC
    `).all(kitchenId, recipeId) as RecipeIngredientLookupRow[];

    const units = await unitService.getAllUnits();
    const unitMap = new Map<number, UnitDTO>(units.map((u) => [u.id, u]));

    const fifoStmt = db.prepare(`
      SELECT ii.id, ii.ingredient_id, ii.label, ii.quantity, ii.unit_id, ii.location_id,
             ii.expiration_date, l.name AS location_name
      FROM ingredient_items ii
      LEFT JOIN locations l ON l.id = ii.location_id
      WHERE ii.kitchen_id = ?
        AND ii.ingredient_id = ?
        AND ii.quantity > 0
        AND (ii.expiration_date IS NULL OR date(ii.expiration_date) >= date('now'))
      ORDER BY ii.expiration_date IS NULL ASC, datetime(ii.expiration_date) ASC, ii.expiration_date ASC, ii.created_at ASC
    `);

    const deductions: CookPreviewItemDTO[] = [];
    const missingIngredients: CookMissingIngredientDTO[] = [];

    for (const req of reqIngredients) {
      const ingredientName = req.ingredient_name ?? req.ingredient_id;
      const requiredQuantity = roundQuantity(req.quantity * servingsMultiplier);
      const requiredUnitId = req.unit_id ?? req.default_unit_id ?? null;
      const requiredUnit = requiredUnitId !== null ? unitMap.get(requiredUnitId) : undefined;

      const items = fifoStmt.all(kitchenId, req.ingredient_id) as FifoItemRow[];
      let remainingNeeded = requiredQuantity;
      let sawUnconvertible = false;

      for (const item of items) {
        if (remainingNeeded <= QUANTITY_EPSILON) break;

        const itemUnit = unitMap.get(item.unit_id);
        const availableInReqUnit = convertBetweenUnits(item.quantity, itemUnit, requiredUnit);
        if (availableInReqUnit === null) {
          sawUnconvertible = true;
          continue;
        }

        const takeInReqUnit = Math.min(remainingNeeded, availableInReqUnit);
        const rawDeductInItemUnit = convertBetweenUnits(takeInReqUnit, requiredUnit, itemUnit);
        if (rawDeductInItemUnit === null) {
          sawUnconvertible = true;
          continue;
        }

        const deductQuantity = roundQuantity(Math.min(item.quantity, rawDeductInItemUnit));
        if (deductQuantity <= QUANTITY_EPSILON) continue;

        deductions.push({
          ingredientId: req.ingredient_id,
          ingredientName,
          requiredQuantity,
          requiredUnitId,
          requiredUnitName: requiredUnit?.name ?? '',
          requiredUnitShortName: requiredUnit?.shortName,
          itemId: item.id,
          itemLabel: item.label,
          locationId: item.location_id,
          locationName: item.location_name ?? undefined,
          expirationDate: item.expiration_date,
          availableQuantity: roundQuantity(item.quantity),
          deductQuantity,
          itemUnitId: item.unit_id,
          itemUnitName: itemUnit?.name ?? '',
          itemUnitShortName: itemUnit?.shortName,
          selected: true,
        });

        remainingNeeded = Math.max(0, roundQuantity(remainingNeeded - takeInReqUnit));
      }

      if (remainingNeeded > QUANTITY_EPSILON) {
        const coveredQuantity = roundQuantity(requiredQuantity - remainingNeeded);
        const reason: CookMissingIngredientDTO['reason'] =
          coveredQuantity <= QUANTITY_EPSILON && sawUnconvertible
            ? 'unconvertible'
            : coveredQuantity > QUANTITY_EPSILON
            ? 'insufficient'
            : 'missing';

        missingIngredients.push({
          ingredientId: req.ingredient_id,
          ingredientName,
          requiredQuantity,
          coveredQuantity,
          shortfallQuantity: roundQuantity(remainingNeeded),
          unitId: requiredUnitId,
          unitName: requiredUnit?.name ?? '',
          unitShortName: requiredUnit?.shortName,
          reason,
        });
      }
    }

    return {
      recipeId: recipe.id,
      recipeName: recipe.name,
      baseServings: recipe.servings ?? null,
      servingsMultiplier,
      deductions,
      missingIngredients,
    };
  }

  async cookRecipe(
    recipeId: string,
    kitchenId: string,
    userId: string,
    payload: CookRecipeRequestDTO,
  ): Promise<CookRecipeResponseDTO> {
    if (!isValidUUID(recipeId)) {
      throw new AppError(400, RecipeMessages.INVALID_ID);
    }
    if (!isValidCookRecipeDTO(payload)) {
      throw new AppError(400, 'Invalid cook request payload.');
    }

    const servingsMultiplier = payload.servingsMultiplier ?? 1;
    const db = getDB();
    const now = new Date().toISOString();
    const logId = crypto.randomUUID();

    const txResult = db.transaction(() => {
      const recipe = db.prepare(
        'SELECT id, name, servings FROM recipes WHERE id = ? AND kitchen_id = ?',
      ).get(recipeId, kitchenId) as RecipeLookupRow | undefined;

      if (!recipe) {
        throw new AppError(404, RecipeMessages.NOT_FOUND);
      }

      let resolvedMealPlanId: string | null = null;
      if (payload.mealPlanId) {
        const mealPlanRow = db.prepare(
          'SELECT id FROM meal_plans WHERE id = ? AND kitchen_id = ?',
        ).get(payload.mealPlanId, kitchenId) as { id: string } | undefined;

        if (!mealPlanRow) {
          throw new AppError(404, 'Meal plan not found.');
        }

        const hasDiningOrdersTable = Boolean(
          db.prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'dining_orders'",
          ).get(),
        );
        if (hasDiningOrdersTable) {
          const diningOrderRow = db.prepare(
            'SELECT id FROM dining_orders WHERE meal_plan_id = ? AND kitchen_id = ?',
          ).get(payload.mealPlanId, kitchenId) as { id: string } | undefined;
          if (diningOrderRow) {
            throw new AppError(400, 'Cannot cook or deduct pantry ingredients for a dining meal.');
          }
        }

        db.prepare(
          'UPDATE meal_plans SET cooked = 1, cooked_at = COALESCE(cooked_at, ?), updated_by = ? WHERE id = ? AND kitchen_id = ?',
        ).run(now, userId, payload.mealPlanId, kitchenId);
        resolvedMealPlanId = payload.mealPlanId;
      }

      const selectItemStmt = db.prepare(
        'SELECT id, ingredient_id, label, quantity, unit_id FROM ingredient_items WHERE id = ? AND kitchen_id = ?',
      );
      const updateItemStmt = db.prepare(
        'UPDATE ingredient_items SET quantity = ?, updated_at = ?, updated_by = ? WHERE id = ? AND kitchen_id = ?',
      );
      const deleteItemStmt = db.prepare(
        'DELETE FROM ingredient_items WHERE id = ? AND kitchen_id = ?',
      );

      const appliedDeductions: CookAppliedDeductionDTO[] = [];

      for (const ded of payload.deductions) {
        const itemRow = selectItemStmt.get(ded.itemId, kitchenId) as DeductItemRow | undefined;
        if (!itemRow) {
          throw new AppError(404, `Ingredient item not found: ${ded.itemId}`);
        }

        const remainingRaw = roundQuantity(itemRow.quantity - ded.quantity);
        if (remainingRaw <= DEPLETION_THRESHOLD) {
          deleteItemStmt.run(itemRow.id, kitchenId);
          appliedDeductions.push({
            itemId: itemRow.id,
            ingredientId: itemRow.ingredient_id,
            label: itemRow.label,
            deductedQuantity: roundQuantity(Math.min(itemRow.quantity, ded.quantity)),
            remainingQuantity: 0,
            deleted: true,
            unitId: itemRow.unit_id,
          });
        } else {
          updateItemStmt.run(remainingRaw, now, userId, itemRow.id, kitchenId);
          appliedDeductions.push({
            itemId: itemRow.id,
            ingredientId: itemRow.ingredient_id,
            label: itemRow.label,
            deductedQuantity: roundQuantity(ded.quantity),
            remainingQuantity: remainingRaw,
            deleted: false,
            unitId: itemRow.unit_id,
          });
        }
      }

      let leftoverItem: IngredientItemDTO | null = null;
      if (payload.leftover?.enabled) {
        const leftover = payload.leftover;
        const unitId = leftover.unitId!;
        const locationId = leftover.locationId!;
        const quantity = leftover.quantity!;

        const locRow = db.prepare('SELECT id FROM locations WHERE id = ?').get(locationId) as
          | { id: number }
          | undefined;
        if (!locRow) {
          throw new AppError(400, `Unknown location ID: ${locationId}`);
        }

        const unitRow = db.prepare('SELECT id FROM units WHERE id = ?').get(unitId) as
          | { id: number }
          | undefined;
        if (!unitRow) {
          throw new AppError(400, `Unknown unit ID: ${unitId}`);
        }

        const ingredientId = leftover.ingredientId ?? null;
        if (ingredientId !== null) {
          const ingRow = db.prepare(
            'SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?',
          ).get(ingredientId, kitchenId) as { id: string } | undefined;
          if (!ingRow) {
            throw new AppError(404, 'Leftover ingredient not found.');
          }
        }

        const leftoverId = crypto.randomUUID();
        const label = leftover.label?.trim() || `${recipe.name} (Leftover)`;
        const expirationDate = leftover.expirationDate && leftover.expirationDate.trim() !== ''
          ? toDate(leftover.expirationDate).toISOString()
          : new Date(Date.now() + DEFAULT_LEFTOVER_DAYS * 24 * 60 * 60 * 1000).toISOString();

        db.prepare(`
          INSERT INTO ingredient_items (
            id, ingredient_id, label, quantity, unit_id, location_id,
            expiration_date, opened_date, purchase_date, notes, photo_id,
            kitchen_id, created_at, updated_at, created_by, updated_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?)
        `).run(
          leftoverId,
          ingredientId,
          label,
          quantity,
          unitId,
          locationId,
          expirationDate,
          now,
          `Leftover from ${recipe.name}`,
          kitchenId,
          now,
          now,
          userId,
          userId,
        );

        const createdRow = db.prepare(
          'SELECT * FROM ingredient_items WHERE id = ? AND kitchen_id = ?',
        ).get(leftoverId, kitchenId) as IngredientItemRow;
        leftoverItem = ingredientItemService.mapItemRowToItem(createdRow);
      }

      db.prepare(`
        INSERT INTO cooking_logs (
          id, kitchen_id, recipe_id, meal_plan_id, servings_multiplier,
          deductions_json, leftover_item_id, cooked_by, cooked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        logId,
        kitchenId,
        recipe.id,
        resolvedMealPlanId,
        servingsMultiplier,
        JSON.stringify(appliedDeductions),
        leftoverItem ? leftoverItem.id : null,
        userId,
        now,
      );

      return {
        appliedDeductions,
        leftoverItem,
        resolvedMealPlanId,
      };
    })();

    const lowStockIngredients = await shelfLifeService.getLowStockIngredients(kitchenId);

    return {
      logId,
      recipeId,
      mealPlanId: txResult.resolvedMealPlanId,
      servingsMultiplier,
      cookedAt: now,
      deductions: txResult.appliedDeductions,
      leftoverItem: txResult.leftoverItem,
      lowStockIngredients,
    };
  }
}

export const cookingService = new CookingService();
