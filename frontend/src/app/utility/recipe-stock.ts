import { Ingredient } from '@models/ingredient.model';
import { RecipeIngredientDTO } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { parseItemDate } from '@utility/itemUtility/ItemMapper';

const TOLERANCE = 1e-6;

export interface StockItem {
  ingredientId?: string | null;
  quantity: number;
  expirationDate?: Date | string | null;
  unit?: { id?: number | null; type?: string | null; toBaseFactor?: number | null } | null;
}

export type ShortageReason = 'absent' | 'insufficient' | 'expired';

export interface RecipeShortage {
  ingredientId: string;
  name: string;
  reason: ShortageReason;
}

export interface RecipeAvailability {
  availableCount: number;
  totalCount: number;
  percentage: number;
  isFullyMakeable: boolean;
}

function startOfLocalDay(value: Date | string): Date {
  const date = typeof value === 'string' ? parseItemDate(value) : value;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function unitBucketKey(
  ingredientId: string,
  unitType: string | null | undefined,
  unitId: number | null | undefined,
): string {
  const normalizedType = (unitType || 'count').toLowerCase();
  return normalizedType === 'count'
    ? `${ingredientId}:count:${unitId ?? 'none'}`
    : `${ingredientId}:${normalizedType}`;
}

/** Sums non-expired stock per ingredient and compatible unit bucket, in base units. */
export function buildAvailableBaseMap(
  items: readonly StockItem[],
  now: Date = new Date(),
): Map<string, number> {
  const todayStart = startOfLocalDay(now);
  const map = new Map<string, number>();
  for (const item of items) {
    if (!item.ingredientId) continue;
    if (item.expirationDate && startOfLocalDay(item.expirationDate) < todayStart) continue;
    const factor = item.unit?.toBaseFactor || 1;
    const baseQty = item.quantity * factor;
    if (item.unit?.type) {
      const key = unitBucketKey(item.ingredientId, item.unit.type, item.unit.id);
      map.set(key, (map.get(key) || 0) + baseQty);
    } else {
      // Fallback for callers/mocks without unit type metadata
      map.set(item.ingredientId, (map.get(item.ingredientId) || 0) + baseQty);
    }
  }
  return map;
}

/** Whether the stock covers the quantity a recipe ingredient needs. */
export function isIngredientAvailable(
  ing: Pick<RecipeIngredientDTO, 'ingredientId' | 'quantity' | 'unitId'>,
  unitMap: ReadonlyMap<number, Unit>,
  availableBaseMap: ReadonlyMap<string, number>,
): boolean {
  const unit = ing.unitId ? unitMap.get(ing.unitId) : null;
  const requiredBase = ing.quantity * (unit?.toBaseFactor || 1);
  let available = 0;
  if (unit?.type) {
    const bucketKey = unitBucketKey(ing.ingredientId, unit.type, unit.id);
    available = availableBaseMap.get(bucketKey) ?? availableBaseMap.get(ing.ingredientId) ?? 0;
  } else {
    available = availableBaseMap.get(ing.ingredientId) || 0;
  }
  return available >= requiredBase - TOLERANCE;
}

/** Counts how many of the recipe's ingredients are in stock. A recipe without ingredients is makeable. */
export function recipeAvailability(
  ingredients: readonly Pick<RecipeIngredientDTO, 'ingredientId' | 'quantity' | 'unitId'>[],
  unitMap: ReadonlyMap<number, Unit>,
  availableBaseMap: ReadonlyMap<string, number>,
): RecipeAvailability {
  const totalCount = ingredients.length;
  const availableCount = ingredients.filter((ing) =>
    isIngredientAvailable(ing, unitMap, availableBaseMap),
  ).length;
  return {
    availableCount,
    totalCount,
    percentage: totalCount ? Math.round((availableCount / totalCount) * 100) : 100,
    isFullyMakeable: availableCount === totalCount,
  };
}

/** Recipe ingredients the stock does not cover, with the reason for each. */
export function recipeShortages(
  ingredients: readonly Pick<RecipeIngredientDTO, 'ingredientId' | 'quantity' | 'unitId'>[],
  items: readonly StockItem[],
  unitMap: ReadonlyMap<number, Unit>,
  ingredientMap: ReadonlyMap<string, Pick<Ingredient, 'name'>>,
  availableBaseMap: ReadonlyMap<string, number> = buildAvailableBaseMap(items),
): RecipeShortage[] {
  const todayStart = startOfLocalDay(new Date());
  return ingredients
    .filter((ing) => !isIngredientAvailable(ing, unitMap, availableBaseMap))
    .map((ing) => {
      const unit = ing.unitId ? unitMap.get(ing.unitId) : null;
      const available = unit?.type
        ? (availableBaseMap.get(unitBucketKey(ing.ingredientId, unit.type, unit.id)) ??
          availableBaseMap.get(ing.ingredientId) ??
          0)
        : availableBaseMap.get(ing.ingredientId) || 0;
      const expiredStock = items.some(
        (item) =>
          item.ingredientId === ing.ingredientId &&
          item.quantity > 0 &&
          item.expirationDate &&
          startOfLocalDay(item.expirationDate) < todayStart,
      );
      const reason: ShortageReason =
        available > 0 ? 'insufficient' : expiredStock ? 'expired' : 'absent';
      return {
        ingredientId: ing.ingredientId,
        name: ingredientMap.get(ing.ingredientId)?.name || ing.ingredientId,
        reason,
      };
    });
}
