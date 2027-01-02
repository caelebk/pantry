import { Database } from '@db/sqlite';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  MealPlanShoppingDiffItemDTO,
  MealPlanShoppingDiffResponseDTO,
  MealPlanSyncShoppingListItemDTO,
  MealPlanSyncShoppingListResponseDTO,
} from '../models/data-models/meal-plan-sync.model.ts';
import { ShoppingListItemDTO } from '../models/data-models/shopping-list.model.ts';
import { UnitDTO } from '../models/data-models/unit.model.ts';
import { isValidCalendarDate } from '../validators/meal-plan.validator.ts';
import { convertBetweenUnits, unitService } from './units.service.ts';

const ROUND_PRECISION = 1e6;
const MISSING_THRESHOLD = 0.0001;

function roundQuantity(value: number): number {
  return Math.round(value * ROUND_PRECISION) / ROUND_PRECISION;
}

interface MealPlanRecipeRow {
  id: string;
  recipe_id: string;
}

interface RecipeIngredientJoinedRow {
  recipe_id: string;
  ingredient_id: string;
  quantity: number;
  unit_id: number | null;
  ingredient_name: string;
  ingredient_group_id: number | null;
  ingredient_group_name: string | null;
  default_unit_id: number | null;
  default_store_id?: string | null;
}

interface StockItemRow {
  ingredient_id: string;
  quantity: number;
  unit_id: number;
}

interface ShoppingListLookupRow {
  id: string;
  ingredient_id: string | null;
  name: string;
  quantity: number;
  unit: string;
  checked?: number;
  store_id?: string | null;
  store_name?: string | null;
}

interface ShoppingListHydratedRow {
  id: string;
  ingredient_id: string | null;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  checked: number;
  estimated_price: number;
  store_name: string;
  store_id: string | null;
  source?: string;
  recipe_name: string | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  updated_by?: string | null;
  ingredient_name?: string | null;
  ingredient_group_name?: string | null;
  ingredient_category_name?: string | null;
  ingredient_unit_short_name?: string | null;
  canonical_store_name?: string | null;
  created_by_username?: string | null;
  created_by_full_name?: string | null;
  updated_by_username?: string | null;
  updated_by_full_name?: string | null;
}

interface AggregatedRequirementLine {
  quantity: number;
  unitId: number | null;
}

interface AggregatedIngredient {
  ingredientId: string;
  ingredientName: string;
  ingredientGroupId: number | null;
  ingredientGroupName: string | null;
  defaultUnitId: number | null;
  preferredStoreId: string | null;
  lines: AggregatedRequirementLine[];
}

const UNIT_TEXT_ALIASES: Record<string, readonly string[]> = {
  pcs: ['pc', 'piece', 'pieces'],
  pc: ['pcs', 'piece', 'pieces'],
  pieces: ['piece', 'pc', 'pcs'],
  grams: ['gram', 'g'],
  kilograms: ['kilogram', 'kg'],
  milliliters: ['milliliter', 'ml'],
  liters: ['liter', 'l'],
  cups: ['cup'],
  tbsp: ['tablespoon', 'tablespoons'],
  tsp: ['teaspoon', 'teaspoons'],
};

function buildUnitTextMap(units: readonly UnitDTO[]): Map<string, UnitDTO> {
  const map = new Map<string, UnitDTO>();
  for (const unit of units) {
    map.set(unit.name.trim().toLowerCase(), unit);
    map.set(unit.shortName.trim().toLowerCase(), unit);
  }
  return map;
}

function resolveUnitByText(
  rawUnit: string | null | undefined,
  unitByText: Map<string, UnitDTO>,
): UnitDTO | undefined {
  if (!rawUnit) return undefined;
  const key = rawUnit.trim().toLowerCase();
  if (!key) return undefined;
  const direct = unitByText.get(key);
  if (direct) return direct;

  const aliases = UNIT_TEXT_ALIASES[key];
  if (aliases) {
    for (const alias of aliases) {
      const match = unitByText.get(alias);
      if (match) return match;
    }
  }
  return undefined;
}

function getTableColumns(db: Database, tableName: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

function hasTable(db: Database, tableName: string): boolean {
  const row = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get(tableName);
  return Boolean(row);
}

function hasStrictIngredientUniqueIndex(db: Database): boolean {
  const row = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'shopping_list_items' AND name = 'idx_shopping_list_one_active_ingredient'",
  ).get() as { sql: string | null } | undefined;
  if (!row || !row.sql) return false;
  return !/\bchecked\b/i.test(row.sql);
}

export class MealPlanSyncService {
  async computeShoppingDiff(
    kitchenId: string,
    startDate: string,
    endDate: string,
    includeCooked = false,
  ): Promise<MealPlanShoppingDiffResponseDTO> {
    if (!kitchenId) {
      throw new AppError(400, 'Active kitchen is required.');
    }
    if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate) || startDate > endDate) {
      throw new AppError(400, 'Valid startDate and endDate (startDate <= endDate) are required.');
    }

    const db = getDB();
    const diningExcludeSql = hasTable(db, 'dining_orders')
      ? `AND NOT EXISTS (
          SELECT 1 FROM dining_orders d
          WHERE d.meal_plan_id = mp.id AND d.kitchen_id = mp.kitchen_id
        )`
      : '';
    const mealPlans = db.prepare(`
      SELECT mp.id, mp.recipe_id, mp.servings AS plan_servings, r.servings AS recipe_servings
      FROM meal_plans mp
      JOIN recipes r ON r.id = mp.recipe_id AND r.kitchen_id = ?
      WHERE mp.kitchen_id = ?
        AND mp.planned_date BETWEEN ? AND ?
        AND mp.recipe_id IS NOT NULL
        ${diningExcludeSql}
        ${includeCooked ? '' : 'AND mp.cooked = 0'}
    `).all(kitchenId, kitchenId, startDate, endDate) as (MealPlanRecipeRow & {
      plan_servings: number | null;
      recipe_servings: number | null;
    })[];

    const mealPlanCount = mealPlans.length;
    if (mealPlanCount === 0) {
      return {
        startDate,
        endDate,
        mealPlanCount: 0,
        items: [],
      };
    }

    const recipeCounts = new Map<string, number>();
    for (const plan of mealPlans) {
      const baseServings = plan.recipe_servings && plan.recipe_servings > 0
        ? plan.recipe_servings
        : 1;
      const targetServings = plan.plan_servings && plan.plan_servings > 0
        ? plan.plan_servings
        : baseServings;
      const multiplier = targetServings / baseServings;
      recipeCounts.set(plan.recipe_id, (recipeCounts.get(plan.recipe_id) ?? 0) + multiplier);
    }

    const recipeIds = [...recipeCounts.keys()];
    const placeholders = recipeIds.map(() => '?').join(', ');

    const ingredientCols = getTableColumns(db, 'ingredients');
    const storeCol = ingredientCols.has('default_store_id')
      ? 'i.default_store_id AS default_store_id,'
      : ingredientCols.has('preferred_store_id')
      ? 'i.preferred_store_id AS default_store_id,'
      : 'NULL AS default_store_id,';

    const recipeIngredients = db.prepare(`
      SELECT ri.recipe_id, ri.ingredient_id, ri.quantity, ri.unit_id,
             i.name AS ingredient_name, i.ingredient_group_id, i.default_unit_id,
             ${storeCol}
             ig.name AS ingredient_group_name
      FROM recipe_ingredients ri
      JOIN ingredients i ON i.id = ri.ingredient_id AND i.kitchen_id = ?
      LEFT JOIN ingredient_groups ig ON ig.id = i.ingredient_group_id
      WHERE ri.recipe_id IN (${placeholders})
    `).all(kitchenId, ...recipeIds) as RecipeIngredientJoinedRow[];

    if (recipeIngredients.length === 0) {
      return {
        startDate,
        endDate,
        mealPlanCount,
        items: [],
      };
    }

    const aggregatedMap = new Map<string, AggregatedIngredient>();
    for (const row of recipeIngredients) {
      const count = recipeCounts.get(row.recipe_id) ?? 1;
      const scaledQty = row.quantity * count;
      if (!(scaledQty > 0)) continue;

      let entry = aggregatedMap.get(row.ingredient_id);
      if (!entry) {
        entry = {
          ingredientId: row.ingredient_id,
          ingredientName: row.ingredient_name,
          ingredientGroupId: row.ingredient_group_id ?? null,
          ingredientGroupName: row.ingredient_group_name ?? null,
          defaultUnitId: row.default_unit_id ?? null,
          preferredStoreId: row.default_store_id ?? null,
          lines: [],
        };
        aggregatedMap.set(row.ingredient_id, entry);
      }
      entry.lines.push({
        quantity: scaledQty,
        unitId: row.unit_id ?? null,
      });
    }

    const units = await unitService.getAllUnits();
    const unitMap = new Map<number, UnitDTO>(units.map((u) => [u.id, u]));
    const unitByText = buildUnitTextMap(units);

    // Load non-expired in-stock ingredient_items scoped to kitchen_id
    const stockRows = db.prepare(`
      SELECT ingredient_id, quantity, unit_id
      FROM ingredient_items
      WHERE kitchen_id = ?
        AND ingredient_id IS NOT NULL
        AND quantity > 0
        AND (expiration_date IS NULL OR date(expiration_date) >= date('now'))
    `).all(kitchenId) as StockItemRow[];

    const stockByIngredient = new Map<string, StockItemRow[]>();
    for (const row of stockRows) {
      const list = stockByIngredient.get(row.ingredient_id) ?? [];
      list.push(row);
      stockByIngredient.set(row.ingredient_id, list);
    }

    // Load pending unchecked shopping list items scoped to kitchen_id
    const sliCols = getTableColumns(db, 'shopping_list_items');
    const hasSliIngredientId = sliCols.has('ingredient_id');
    const hasSliChecked = sliCols.has('checked');
    const hasSliStoreId = sliCols.has('store_id');
    const hasStoresTable = hasTable(db, 'stores');

    const pendingListRows = db.prepare(`
      SELECT id,
             ${hasSliIngredientId ? 'ingredient_id' : 'NULL AS ingredient_id'},
             name,
             quantity,
             ${sliCols.has('unit') ? 'unit' : "'pcs' AS unit"},
             ${hasSliStoreId ? 'store_id' : 'NULL AS store_id'}
      FROM shopping_list_items
      WHERE kitchen_id = ?
        ${hasSliChecked ? 'AND checked = 0' : ''}
    `).all(kitchenId) as ShoppingListLookupRow[];

    const listByIngredientId = new Map<string, ShoppingListLookupRow[]>();
    const unlinkedListByName = new Map<string, ShoppingListLookupRow[]>();
    for (const row of pendingListRows) {
      if (row.ingredient_id) {
        const list = listByIngredientId.get(row.ingredient_id) ?? [];
        list.push(row);
        listByIngredientId.set(row.ingredient_id, list);
      } else {
        const key = row.name.trim().toLowerCase();
        const list = unlinkedListByName.get(key) ?? [];
        list.push(row);
        unlinkedListByName.set(key, list);
      }
    }

    // Active stores set (for validating suggestedStoreId)
    const activeStoreIds = new Set<string>();
    if (hasStoresTable) {
      const storeRows = db.prepare(
        'SELECT id FROM stores WHERE kitchen_id = ? AND archived = 0',
      ).all(kitchenId) as { id: string }[];
      for (const s of storeRows) {
        activeStoreIds.add(s.id);
      }
    }

    const storeLookupStmt = hasSliStoreId && hasSliIngredientId && hasStoresTable
      ? db.prepare(`
          SELECT sli.store_id
          FROM shopping_list_items sli
          JOIN stores s ON s.id = sli.store_id AND s.kitchen_id = sli.kitchen_id AND s.archived = 0
          WHERE sli.kitchen_id = ?
            AND sli.ingredient_id = ?
            AND sli.store_id IS NOT NULL
          ORDER BY ${
        hasSliChecked ? 'sli.checked ASC,' : ''
      } COALESCE(sli.updated_at, sli.created_at) DESC
          LIMIT 1
        `)
      : null;

    const diffItems: MealPlanShoppingDiffItemDTO[] = [];

    for (const ing of aggregatedMap.values()) {
      const defaultUnit = ing.defaultUnitId !== null ? unitMap.get(ing.defaultUnitId) : undefined;
      const targetUnit = this.chooseTargetUnit(ing.lines, defaultUnit, unitMap);

      // Group recipe lines into convertible unit buckets so incompatible units (e.g. g vs cups)
      // are never silently dropped.
      const buckets: Array<{ targetUnit: UnitDTO | undefined; lines: typeof ing.lines }> = [];
      for (const line of ing.lines) {
        const lineUnit = line.unitId !== null ? unitMap.get(line.unitId) : defaultUnit;
        const matchedBucket = buckets.find((b) => {
          if (!b.targetUnit && !lineUnit) return true;
          if (!b.targetUnit || !lineUnit) return false;
          if (b.targetUnit.id === lineUnit.id) return true;
          return convertBetweenUnits(1, lineUnit, b.targetUnit) !== null;
        });
        if (matchedBucket) {
          matchedBucket.lines.push(line);
        } else {
          buckets.push({
            targetUnit: lineUnit ?? targetUnit,
            lines: [line],
          });
        }
      }
      if (buckets.length > 0 && targetUnit) {
        const primaryIdx = buckets.findIndex(
          (b) =>
            b.targetUnit &&
            (b.targetUnit.id === targetUnit.id ||
              convertBetweenUnits(1, b.targetUnit, targetUnit) !== null),
        );
        if (primaryIdx >= 0) {
          buckets[primaryIdx].targetUnit = targetUnit;
        }
      }

      for (const bucket of buckets) {
        const bucketUnit = bucket.targetUnit;
        let requiredTotal = 0;
        for (const line of bucket.lines) {
          const lineUnit = line.unitId !== null ? unitMap.get(line.unitId) : defaultUnit;
          if (!bucketUnit || !lineUnit || lineUnit.id === bucketUnit.id) {
            requiredTotal += line.quantity;
          } else {
            const converted = convertBetweenUnits(line.quantity, lineUnit, bucketUnit);
            if (converted !== null) {
              requiredTotal += converted;
            }
          }
        }

        let onHandTotal = 0;
        for (const stock of stockByIngredient.get(ing.ingredientId) ?? []) {
          const stockUnit = unitMap.get(stock.unit_id);
          if (
            !bucketUnit || (stockUnit && stockUnit.id === bucketUnit.id) ||
            stock.unit_id === bucketUnit.id
          ) {
            onHandTotal += stock.quantity;
          } else {
            const converted = convertBetweenUnits(stock.quantity, stockUnit, bucketUnit);
            if (converted !== null) {
              onHandTotal += converted;
            }
          }
        }

        let alreadyOnListTotal = 0;
        const matchingListRows = [
          ...(listByIngredientId.get(ing.ingredientId) ?? []),
          ...(unlinkedListByName.get(ing.ingredientName.trim().toLowerCase()) ?? []),
        ];
        for (const row of matchingListRows) {
          const listUnit = resolveUnitByText(row.unit, unitByText);
          if (listUnit) {
            if (!bucketUnit || listUnit.id === bucketUnit.id) {
              alreadyOnListTotal += row.quantity;
            } else {
              const converted = convertBetweenUnits(row.quantity, listUnit, bucketUnit);
              if (converted !== null) {
                alreadyOnListTotal += converted;
              }
            }
          } else if (
            !bucketUnit ||
            row.unit.trim() === ''
          ) {
            alreadyOnListTotal += row.quantity;
          }
        }

        const requiredQuantity = roundQuantity(requiredTotal);
        const onHandQuantity = roundQuantity(onHandTotal);
        const alreadyOnListQuantity = roundQuantity(alreadyOnListTotal);
        const missingQuantity = roundQuantity(
          Math.max(0, requiredQuantity - onHandQuantity - alreadyOnListQuantity),
        );

        if (missingQuantity <= MISSING_THRESHOLD) {
          continue;
        }

        let suggestedStoreId: string | null = null;
        if (ing.preferredStoreId && activeStoreIds.has(ing.preferredStoreId)) {
          suggestedStoreId = ing.preferredStoreId;
        } else if (storeLookupStmt) {
          const storeRow = storeLookupStmt.get(kitchenId, ing.ingredientId) as
            | { store_id: string }
            | undefined;
          if (storeRow?.store_id) {
            suggestedStoreId = storeRow.store_id;
          }
        }

        diffItems.push({
          ingredientId: ing.ingredientId,
          ingredientName: ing.ingredientName,
          ingredientGroupId: ing.ingredientGroupId,
          ingredientGroupName: ing.ingredientGroupName,
          unitId: bucketUnit?.id ?? null,
          unitName: bucketUnit?.name ?? '',
          unitShortName: bucketUnit?.shortName,
          requiredQuantity,
          onHandQuantity,
          alreadyOnListQuantity,
          missingQuantity,
          suggestedStoreId,
        });
      }
    }

    diffItems.sort((a, b) => a.ingredientName.localeCompare(b.ingredientName));

    return {
      startDate,
      endDate,
      mealPlanCount,
      items: diffItems,
    };
  }

  async syncShoppingDiffToList(
    kitchenId: string,
    userId: string,
    items: MealPlanSyncShoppingListItemDTO[],
  ): Promise<MealPlanSyncShoppingListResponseDTO> {
    if (!kitchenId) {
      throw new AppError(400, 'Active kitchen is required.');
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError(400, 'At least one shopping list item is required.');
    }

    const db = getDB();
    const units = hasTable(db, 'units') ? await unitService.getAllUnits() : [];
    const unitMap = new Map<number, UnitDTO>(units.map((u) => [u.id, u]));
    const unitByText = buildUnitTextMap(units);

    const sliCols = getTableColumns(db, 'shopping_list_items');
    const hasIngredientId = sliCols.has('ingredient_id');
    const hasStoreId = sliCols.has('store_id');
    const hasStoreName = sliCols.has('store_name');
    const hasCategory = sliCols.has('category');
    const hasUnit = sliCols.has('unit');
    const hasChecked = sliCols.has('checked');
    const hasEstimatedPrice = sliCols.has('estimated_price');
    const hasSource = sliCols.has('source');
    const hasCreatedBy = sliCols.has('created_by');
    const hasUpdatedBy = sliCols.has('updated_by');
    const hasUpdatedAt = sliCols.has('updated_at');
    const hasStoresTable = hasTable(db, 'stores');
    const hasIngredientsTable = hasTable(db, 'ingredients');
    const hasIngredientGroupsTable = hasTable(db, 'ingredient_groups');
    const strictUniqueIngredientIndex = hasStrictIngredientUniqueIndex(db);

    const txResult = db.transaction(() => {
      let addedCount = 0;
      let mergedCount = 0;
      const affectedIds: string[] = [];

      for (const item of items) {
        const cleanName = item.name.trim();
        let resolvedName = cleanName;
        let resolvedCategory = item.category?.trim() || 'General';
        let ingDefaultUnit: UnitDTO | undefined;

        const ingredientId = item.ingredientId?.trim() || null;
        if (ingredientId && hasIngredientsTable) {
          const ingRow = db.prepare(
            hasIngredientGroupsTable
              ? `SELECT i.id, i.name, i.default_unit_id, ig.name AS ingredient_group_name
                 FROM ingredients i
                 LEFT JOIN ingredient_groups ig ON ig.id = i.ingredient_group_id
                 WHERE i.id = ? AND i.kitchen_id = ?`
              : `SELECT i.id, i.name, i.default_unit_id, NULL AS ingredient_group_name
                 FROM ingredients i
                 WHERE i.id = ? AND i.kitchen_id = ?`,
          ).get(ingredientId, kitchenId) as
            | {
              id: string;
              name: string;
              default_unit_id: number | null;
              ingredient_group_name: string | null;
            }
            | undefined;
          if (!ingRow) {
            throw new AppError(404, 'Ingredient not found.');
          }
          if (!resolvedName) {
            resolvedName = ingRow.name;
          }
          if (!item.category?.trim() && ingRow.ingredient_group_name) {
            resolvedCategory = ingRow.ingredient_group_name;
          }
          if (ingRow.default_unit_id !== null) {
            ingDefaultUnit = unitMap.get(ingRow.default_unit_id);
          }
        }

        let resolvedUnit: UnitDTO | undefined;
        if (item.unitId !== undefined && item.unitId !== null) {
          resolvedUnit = unitMap.get(item.unitId);
          if (!resolvedUnit) {
            throw new AppError(400, `Unknown unit ID: ${item.unitId}`);
          }
        }
        const incomingUnitObj = resolvedUnit ??
          resolveUnitByText(item.unitName, unitByText) ??
          ingDefaultUnit;
        const unitText = resolvedUnit?.shortName ||
          resolvedUnit?.name ||
          item.unitName?.trim() ||
          ingDefaultUnit?.shortName ||
          ingDefaultUnit?.name ||
          'pcs';

        const storeId = item.storeId?.trim() || null;
        let storeName = '';
        if (storeId) {
          if (hasStoresTable) {
            const storeRow = db.prepare(
              'SELECT id, name FROM stores WHERE id = ? AND kitchen_id = ?',
            ).get(storeId, kitchenId) as { id: string; name: string } | undefined;
            if (!storeRow) {
              throw new AppError(404, 'Store not found.');
            }
            storeName = storeRow.name;
          }
        }

        let existing: ShoppingListLookupRow | undefined;
        if (ingredientId && hasIngredientId) {
          existing = db.prepare(`
            SELECT id, ingredient_id, name, quantity,
                   ${hasUnit ? 'unit' : "'pcs' AS unit"},
                   ${hasChecked ? 'checked' : '0 AS checked'},
                   ${hasStoreId ? 'store_id' : 'NULL AS store_id'},
                   ${hasStoreName ? 'store_name' : "'' AS store_name"}
            FROM shopping_list_items
            WHERE kitchen_id = ? AND ingredient_id = ?
            ORDER BY ${hasChecked ? 'checked ASC,' : ''} created_at ASC
            LIMIT 1
          `).get(kitchenId, ingredientId) as ShoppingListLookupRow | undefined;
        }

        if (!existing) {
          const namePredicate = ingredientId && hasIngredientId ? 'AND ingredient_id IS NULL' : '';
          existing = db.prepare(`
            SELECT id,
                   ${hasIngredientId ? 'ingredient_id' : 'NULL AS ingredient_id'},
                   name,
                   quantity,
                   ${hasUnit ? 'unit' : "'pcs' AS unit"},
                   ${hasChecked ? 'checked' : '0 AS checked'},
                   ${hasStoreId ? 'store_id' : 'NULL AS store_id'},
                   ${hasStoreName ? 'store_name' : "'' AS store_name"}
            FROM shopping_list_items
            WHERE kitchen_id = ?
              ${hasChecked ? 'AND checked = 0' : ''}
              ${namePredicate}
              AND LOWER(TRIM(name)) = LOWER(TRIM(?))
            LIMIT 1
          `).get(kitchenId, resolvedName) as ShoppingListLookupRow | undefined;
        }

        let canMerge = Boolean(existing && (existing.checked ?? 0) === 0);
        let addQuantity = item.quantity;
        if (canMerge && existing) {
          const existingUnitObj = resolveUnitByText(existing.unit, unitByText);
          if (
            existingUnitObj &&
            incomingUnitObj &&
            existingUnitObj.id !== incomingUnitObj.id
          ) {
            const converted = convertBetweenUnits(item.quantity, incomingUnitObj, existingUnitObj);
            if (converted !== null) {
              addQuantity = converted;
            } else {
              // Incompatible units (e.g. pcs vs g): insert as a separate shopping list item
              canMerge = false;
            }
          }
        }

        if (canMerge && existing) {
          const nextQuantity = roundQuantity(existing.quantity + addQuantity);

          const updates: string[] = ['quantity = ?'];
          const params: (string | number | null)[] = [nextQuantity];

          if (ingredientId && hasIngredientId && !existing.ingredient_id) {
            updates.push('ingredient_id = ?');
            params.push(ingredientId);
          }
          if (storeId && hasStoreId) {
            updates.push('store_id = ?');
            params.push(storeId);
          }
          if (storeId && hasStoreName) {
            updates.push('store_name = ?');
            params.push(storeName);
          }
          if (hasUpdatedBy) {
            updates.push('updated_by = ?');
            params.push(userId);
          }
          if (hasUpdatedAt) {
            updates.push("updated_at = datetime('now')");
          }

          params.push(existing.id, kitchenId);
          db.prepare(
            `UPDATE shopping_list_items SET ${updates.join(', ')} WHERE id = ? AND kitchen_id = ?`,
          ).run(...params);

          mergedCount++;
          if (!affectedIds.includes(existing.id)) {
            affectedIds.push(existing.id);
          }
          continue;
        }

        if (existing && (existing.checked ?? 0) === 1 && strictUniqueIngredientIndex) {
          const updates: string[] = ['quantity = ?'];
          const params: (string | number | null)[] = [roundQuantity(item.quantity)];

          if (hasChecked) {
            updates.push('checked = 0');
          }
          if (hasUnit) {
            updates.push('unit = ?');
            params.push(unitText);
          }
          if (hasSource) {
            updates.push('source = ?');
            params.push('meal_plan');
          }
          if (storeId && hasStoreId) {
            updates.push('store_id = ?');
            params.push(storeId);
          }
          if (storeId && hasStoreName) {
            updates.push('store_name = ?');
            params.push(storeName);
          }
          if (hasUpdatedBy) {
            updates.push('updated_by = ?');
            params.push(userId);
          }
          if (hasUpdatedAt) {
            updates.push("updated_at = datetime('now')");
          }

          params.push(existing.id, kitchenId);
          db.prepare(
            `UPDATE shopping_list_items SET ${updates.join(', ')} WHERE id = ? AND kitchen_id = ?`,
          ).run(...params);

          mergedCount++;
          if (!affectedIds.includes(existing.id)) {
            affectedIds.push(existing.id);
          }
          continue;
        }

        const id = crypto.randomUUID();
        const cols: string[] = ['id', 'name', 'quantity', 'kitchen_id'];
        const vals: (string | number | null)[] = [
          id,
          resolvedName,
          roundQuantity(item.quantity),
          kitchenId,
        ];

        if (hasIngredientId) {
          cols.push('ingredient_id');
          // Avoid UNIQUE(kitchen_id, ingredient_id) violation when inserting a separate row
          // for an ingredient that is already on the list in an incompatible unit.
          const insertIngredientId =
            strictUniqueIngredientIndex && existing && (existing.checked ?? 0) === 0 && !canMerge
              ? null
              : ingredientId;
          vals.push(insertIngredientId);
        }
        if (hasCategory) {
          cols.push('category');
          vals.push(resolvedCategory);
        }
        if (hasUnit) {
          cols.push('unit');
          vals.push(unitText);
        }
        if (hasChecked) {
          cols.push('checked');
          vals.push(0);
        }
        if (hasEstimatedPrice) {
          cols.push('estimated_price');
          vals.push(0);
        }
        if (hasStoreId) {
          cols.push('store_id');
          vals.push(storeId);
        }
        if (hasStoreName) {
          cols.push('store_name');
          vals.push(storeName);
        }
        if (hasSource) {
          cols.push('source');
          vals.push('meal_plan');
        }
        if (hasCreatedBy) {
          cols.push('created_by');
          vals.push(userId);
        }
        if (hasUpdatedBy) {
          cols.push('updated_by');
          vals.push(userId);
        }

        const qMarks = cols.map(() => '?').join(', ');
        db.prepare(
          `INSERT INTO shopping_list_items (${cols.join(', ')}) VALUES (${qMarks})`,
        ).run(...vals);

        addedCount++;
        affectedIds.push(id);
      }

      const resultItems = this.loadItemsByIds(db, affectedIds, kitchenId, sliCols);
      return {
        addedCount,
        mergedCount,
        items: resultItems,
      };
    })();

    return Promise.resolve(txResult);
  }

  private chooseTargetUnit(
    lines: readonly AggregatedRequirementLine[],
    defaultUnit: UnitDTO | undefined,
    unitMap: Map<number, UnitDTO>,
  ): UnitDTO | undefined {
    if (defaultUnit) {
      const anyCompatible = lines.some((line) => {
        if (line.unitId === null || line.unitId === defaultUnit.id) return true;
        const lineUnit = unitMap.get(line.unitId);
        return convertBetweenUnits(1, lineUnit, defaultUnit) !== null;
      });
      if (anyCompatible) {
        return defaultUnit;
      }
    }

    for (const line of lines) {
      if (line.unitId !== null) {
        const lineUnit = unitMap.get(line.unitId);
        if (lineUnit) return lineUnit;
      }
    }

    return defaultUnit;
  }

  private loadItemsByIds(
    db: Database,
    ids: readonly string[],
    kitchenId: string,
    sliCols: Set<string>,
  ): ShoppingListItemDTO[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(', ');

    const hasIngredientId = sliCols.has('ingredient_id');
    const hasStoreId = sliCols.has('store_id');
    const hasIngredients = hasTable(db, 'ingredients');
    const hasGroups = hasTable(db, 'ingredient_groups');
    const hasCategories = hasTable(db, 'ingredient_categories');
    const hasUnits = hasTable(db, 'units');
    const hasStores = hasTable(db, 'stores');
    const hasUsers = hasTable(db, 'users');
    const hasProfiles = hasTable(db, 'profiles');

    const joins: string[] = [];
    const extraSelects: string[] = [];

    if (hasIngredientId && hasIngredients) {
      joins.push('LEFT JOIN ingredients i ON i.id = sli.ingredient_id');
      extraSelects.push('i.name AS ingredient_name');
      if (hasGroups) {
        joins.push('LEFT JOIN ingredient_groups ig ON ig.id = i.ingredient_group_id');
        extraSelects.push('ig.name AS ingredient_group_name');
        if (hasCategories) {
          joins.push('LEFT JOIN ingredient_categories ic ON ic.id = ig.ingredient_category_id');
          extraSelects.push('ic.name AS ingredient_category_name');
        }
      }
      if (hasUnits) {
        joins.push('LEFT JOIN units u ON u.id = i.default_unit_id');
        extraSelects.push('u.short_name AS ingredient_unit_short_name');
      }
    }
    if (hasStoreId && hasStores) {
      joins.push('LEFT JOIN stores s ON s.id = sli.store_id');
      extraSelects.push('s.name AS canonical_store_name');
    }
    if (hasUsers && sliCols.has('created_by')) {
      joins.push('LEFT JOIN users u_c ON sli.created_by = u_c.id');
      extraSelects.push('u_c.username AS created_by_username');
      if (hasProfiles) {
        joins.push('LEFT JOIN profiles p_c ON u_c.id = p_c.user_id');
        extraSelects.push('p_c.full_name AS created_by_full_name');
      }
    }
    if (hasUsers && sliCols.has('updated_by')) {
      joins.push('LEFT JOIN users u_u ON sli.updated_by = u_u.id');
      extraSelects.push('u_u.username AS updated_by_username');
      if (hasProfiles) {
        joins.push('LEFT JOIN profiles p_u ON u_u.id = p_u.user_id');
        extraSelects.push('p_u.full_name AS updated_by_full_name');
      }
    }

    const selectCols = [
      'sli.id',
      hasIngredientId ? 'sli.ingredient_id' : 'NULL AS ingredient_id',
      'sli.name',
      sliCols.has('category') ? 'sli.category' : "'General' AS category",
      'sli.quantity',
      sliCols.has('unit') ? 'sli.unit' : "'pcs' AS unit",
      sliCols.has('checked') ? 'sli.checked' : '0 AS checked',
      sliCols.has('estimated_price') ? 'sli.estimated_price' : '0 AS estimated_price',
      sliCols.has('store_name') ? 'sli.store_name' : "'' AS store_name",
      hasStoreId ? 'sli.store_id' : 'NULL AS store_id',
      sliCols.has('source') ? 'sli.source' : "'meal_plan' AS source",
      sliCols.has('recipe_name') ? 'sli.recipe_name' : 'NULL AS recipe_name',
      sliCols.has('created_at') ? 'sli.created_at' : 'NULL AS created_at',
      sliCols.has('updated_at') ? 'sli.updated_at' : 'NULL AS updated_at',
      sliCols.has('created_by') ? 'sli.created_by' : 'NULL AS created_by',
      sliCols.has('updated_by') ? 'sli.updated_by' : 'NULL AS updated_by',
      ...extraSelects,
    ];

    const rows = db.prepare(`
      SELECT ${selectCols.join(', ')}
      FROM shopping_list_items sli
      ${joins.join('\n      ')}
      WHERE sli.kitchen_id = ? AND sli.id IN (${placeholders})
    `).all(kitchenId, ...ids) as ShoppingListHydratedRow[];

    const byId = new Map<string, ShoppingListHydratedRow>(rows.map((r) => [r.id, r]));
    return ids
      .map((id) => byId.get(id))
      .filter((row): row is ShoppingListHydratedRow => Boolean(row))
      .map((row) => ({
        id: row.id,
        ingredientId: row.ingredient_id || undefined,
        name: row.ingredient_name || row.name,
        category: row.ingredient_category_name || row.ingredient_group_name || row.category ||
          'General',
        quantity: row.quantity,
        unit: row.ingredient_unit_short_name || row.unit || 'pcs',
        checked: Boolean(row.checked),
        estimatedPrice: row.estimated_price ?? 0,
        storeName: row.canonical_store_name || row.store_name || '',
        storeId: row.store_id || undefined,
        source: (row.source as ShoppingListItemDTO['source']) || 'manual',
        recipeName: row.recipe_name || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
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
      }));
  }
}

export const mealPlanSyncService = new MealPlanSyncService();
