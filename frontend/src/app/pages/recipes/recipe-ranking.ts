import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { parseItemDate } from '@utility/itemUtility/ItemMapper';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EXPIRING_WINDOW_DAYS = 7;

export interface ClientRecipeRankingMetrics {
  expiringMatchCount: number;
  soonestExpiringDays: number | null;
  useItUpScore: number;
}

/**
 * Returns whole non-negative days until expiry relative to `now` (calendar day granularity),
 * or `null` if missing, invalid, or already expired.
 */
export function getNonNegativeDaysUntilExpiry(
  expirationDate: Date | string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!expirationDate) return null;
  const parsed =
    typeof expirationDate === 'string' ? parseItemDate(expirationDate) : expirationDate;
  if (!Number.isFinite(parsed.getTime())) return null;
  const expDayMs = Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const todayDayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((expDayMs - todayDayMs) / MS_PER_DAY);
  if (diffDays < 0) return null;
  return diffDays;
}

/**
 * Computes deterministic "Use it up" score mirroring backend recipe-ranking.service.ts.
 */
export function computeUseItUpScore(
  expiringMatchCount: number,
  soonestExpiringDays: number | null,
  availabilityPercentage = 100,
): number {
  const clampedAvailability = Math.max(0, Math.min(100, availabilityPercentage));
  const expiringComponent = expiringMatchCount * 1000;

  let urgencyComponent = 0;
  if (soonestExpiringDays !== null && soonestExpiringDays >= 0) {
    if (expiringMatchCount > 0) {
      const boundedDays = Math.min(EXPIRING_WINDOW_DAYS, soonestExpiringDays);
      urgencyComponent = (EXPIRING_WINDOW_DAYS + 1 - boundedDays) * 50;
    } else {
      urgencyComponent = Number((1 / (soonestExpiringDays + 1)).toFixed(4));
    }
  }

  return Number((expiringComponent + urgencyComponent + clampedAvailability).toFixed(4));
}

/**
 * Computes `expiringMatchCount`, `soonestExpiringDays`, and `useItUpScore`
 * from a recipe's ingredients and non-expired in-stock pantry items.
 */
export function computeClientRecipeRanking(
  recipe: Pick<Recipe, 'ingredients'>,
  pantryItems: readonly Pick<Item, 'ingredientId' | 'quantity' | 'expirationDate'>[],
  availabilityPercentage = 100,
  now: Date = new Date(),
): ClientRecipeRankingMetrics {
  const ingredients = recipe.ingredients ?? [];
  const distinctIds = new Set<string>();
  for (const ing of ingredients) {
    if (ing.ingredientId) {
      distinctIds.add(ing.ingredientId);
    }
  }

  if (distinctIds.size === 0) {
    return {
      expiringMatchCount: 0,
      soonestExpiringDays: null,
      useItUpScore: computeUseItUpScore(0, null, availabilityPercentage),
    };
  }

  const expiringIngredientIds = new Set<string>();
  let soonestExpiringDays: number | null = null;

  for (const item of pantryItems) {
    if (!item.ingredientId || !(item.quantity > 0)) continue;
    if (!distinctIds.has(item.ingredientId)) continue;

    const days = getNonNegativeDaysUntilExpiry(item.expirationDate, now);
    if (days === null) continue;

    if (soonestExpiringDays === null || days < soonestExpiringDays) {
      soonestExpiringDays = days;
    }
    if (days <= EXPIRING_WINDOW_DAYS) {
      expiringIngredientIds.add(item.ingredientId);
    }
  }

  const expiringMatchCount = expiringIngredientIds.size;
  return {
    expiringMatchCount,
    soonestExpiringDays,
    useItUpScore: computeUseItUpScore(
      expiringMatchCount,
      soonestExpiringDays,
      availabilityPercentage,
    ),
  };
}

/**
 * Resolves ranking metrics for a recipe: uses server-provided metrics when present,
 * otherwise computes from client pantry items.
 */
export function resolveRecipeRanking(
  recipe: Recipe,
  pantryItems: readonly Pick<Item, 'ingredientId' | 'quantity' | 'expirationDate'>[],
  availabilityPercentage = 100,
  now: Date = new Date(),
): ClientRecipeRankingMetrics {
  if (typeof recipe.expiringMatchCount === 'number' && typeof recipe.useItUpScore === 'number') {
    return {
      expiringMatchCount: recipe.expiringMatchCount,
      soonestExpiringDays: recipe.soonestExpiringDays ?? null,
      useItUpScore: recipe.useItUpScore,
    };
  }
  if (typeof recipe.expiringMatchCount === 'number' && pantryItems.length === 0) {
    return {
      expiringMatchCount: recipe.expiringMatchCount,
      soonestExpiringDays: recipe.soonestExpiringDays ?? null,
      useItUpScore: computeUseItUpScore(
        recipe.expiringMatchCount,
        recipe.soonestExpiringDays ?? null,
        availabilityPercentage,
      ),
    };
  }
  return computeClientRecipeRanking(recipe, pantryItems, availabilityPercentage, now);
}
