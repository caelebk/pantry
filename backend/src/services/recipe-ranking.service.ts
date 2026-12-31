/**
 * Pure, testable expiry-weighted "Use It Up" recipe ranking helpers.
 */

import type { RecipeDTO } from '../models/data-models/recipe.model.ts';

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const EXPIRING_WINDOW_DAYS = 7;

export type RecipeSortMode = 'use_it_up' | 'availability' | 'name';

export interface RankableRecipeIngredient {
  ingredientId: string;
  quantity?: number;
  unitId?: number | null;
}

export interface RankablePantryItem {
  ingredientId: string | null | undefined;
  quantity: number;
  expirationDate?: string | Date | null;
}

export interface RecipeRankingMetrics {
  expiringMatchCount: number;
  soonestExpiringDays: number | null;
  useItUpScore: number;
}

export interface AvailableRecipeDTO extends RecipeDTO {
  expiringMatchCount?: number;
  soonestExpiringDays?: number | null;
  useItUpScore?: number;
}

export interface SortableRankedRecipe extends Partial<RecipeRankingMetrics> {
  name: string;
  availabilityPercentage?: number;
}

/** Validates whether a raw query param is a supported recipe sort mode. */
export function isValidRecipeSortMode(value: unknown): value is RecipeSortMode {
  return value === 'use_it_up' || value === 'availability' || value === 'name';
}

/**
 * Returns whole non-negative days until expiry relative to `now`,
 * or `null` if the date is missing, invalid, or already expired.
 */
export function getNonNegativeDaysUntilExpiry(
  expirationDate: string | Date | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!expirationDate) return null;
  let expDayMs: number;
  if (typeof expirationDate === 'string') {
    const calendar = /^(\d{4})-(\d{2})-(\d{2})/.exec(expirationDate.trim());
    if (calendar) {
      expDayMs = Date.UTC(Number(calendar[1]), Number(calendar[2]) - 1, Number(calendar[3]));
    } else {
      const parsed = new Date(expirationDate);
      if (!Number.isFinite(parsed.getTime())) return null;
      expDayMs = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
    }
  } else {
    if (!Number.isFinite(expirationDate.getTime())) return null;
    expDayMs = Date.UTC(
      expirationDate.getUTCFullYear(),
      expirationDate.getUTCMonth(),
      expirationDate.getUTCDate(),
    );
  }
  const todayDayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diffDays = Math.round((expDayMs - todayDayMs) / MS_PER_DAY);
  if (diffDays < 0) return null;
  return diffDays;
}

/**
 * Deterministic score combining expiring-ingredient match count (heavily weighted),
 * soonest-expiring urgency (0..7 days prioritized steeply), and availability percentage.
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
 * for a recipe given a kitchen's pantry items (filtering out expired and empty stock).
 */
export function computeRecipeRanking(
  ingredients: readonly RankableRecipeIngredient[],
  items: readonly RankablePantryItem[],
  availabilityPercentage = 100,
  now: Date = new Date(),
): RecipeRankingMetrics {
  const distinctIngredientIds = new Set<string>();
  for (const ing of ingredients) {
    if (ing.ingredientId) {
      distinctIngredientIds.add(ing.ingredientId);
    }
  }

  if (distinctIngredientIds.size === 0) {
    return {
      expiringMatchCount: 0,
      soonestExpiringDays: null,
      useItUpScore: computeUseItUpScore(0, null, availabilityPercentage),
    };
  }

  const expiringIngredientIds = new Set<string>();
  let soonestExpiringDays: number | null = null;

  for (const item of items) {
    if (!item.ingredientId || !(item.quantity > 0)) continue;
    if (!distinctIngredientIds.has(item.ingredientId)) continue;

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
  const useItUpScore = computeUseItUpScore(
    expiringMatchCount,
    soonestExpiringDays,
    availabilityPercentage,
  );

  return {
    expiringMatchCount,
    soonestExpiringDays,
    useItUpScore,
  };
}

/**
 * Sorts recipes deterministically according to `sort`.
 * When `sort` is omitted, returns a shallow copy preserving input order.
 */
export function sortRankedRecipes<T extends SortableRankedRecipe>(
  recipes: readonly T[],
  sort?: RecipeSortMode,
): T[] {
  const copy = [...recipes];
  if (!sort) return copy;

  switch (sort) {
    case 'use_it_up':
      return copy.sort((a, b) => {
        const scoreDiff = (b.useItUpScore ?? 0) - (a.useItUpScore ?? 0);
        if (scoreDiff !== 0) return scoreDiff;

        const matchDiff = (b.expiringMatchCount ?? 0) - (a.expiringMatchCount ?? 0);
        if (matchDiff !== 0) return matchDiff;

        const soonA = a.soonestExpiringDays ?? Number.POSITIVE_INFINITY;
        const soonB = b.soonestExpiringDays ?? Number.POSITIVE_INFINITY;
        if (soonA !== soonB) return soonA - soonB;

        return a.name.localeCompare(b.name);
      });

    case 'availability':
      return copy.sort((a, b) => {
        const availDiff = (b.availabilityPercentage ?? 100) - (a.availabilityPercentage ?? 100);
        if (availDiff !== 0) return availDiff;
        return a.name.localeCompare(b.name);
      });

    case 'name':
      return copy.sort((a, b) => a.name.localeCompare(b.name));

    default:
      return copy;
  }
}
