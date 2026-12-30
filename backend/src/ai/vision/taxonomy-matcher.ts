/**
 * Shared kitchen-scoped taxonomy matching helpers for AI vision services.
 */

import { getDB } from '../../db/client.ts';
import { LocationDTO } from '../../models/data-models/location.model.ts';
import { UnitDTO } from '../../models/data-models/unit.model.ts';
import { calculateStringSimilarity } from '../../utils/similarity.ts';

export type SuggestedStorageLocation = 'Fridge' | 'Freezer' | 'Pantry';

export const UNIT_ALIASES: Record<string, string[]> = {
  piece: ['pc', 'pcs', 'piece', 'pieces', 'ea', 'each', 'ct', 'count'],
  gram: ['g', 'gr', 'gm', 'gms', 'gram', 'grams'],
  kilogram: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  ounce: ['oz', 'ozs', 'ounce', 'ounces'],
  pound: ['lb', 'lbs', 'pound', 'pounds'],
  milliliter: ['ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  liter: ['l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres'],
  cup: ['c', 'cup', 'cups'],
  tablespoon: ['tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons'],
  teaspoon: ['tsp', 'tsps', 'teaspoon', 'teaspoons'],
  clove: ['clv', 'clove', 'cloves'],
  pinch: ['pin', 'pinch', 'pinches'],
  can: ['can', 'cans'],
};

export interface KitchenIngredientLookupRow {
  id: string;
  name: string;
  default_unit_id: number | null;
  ingredient_group_name: string | null;
}

export interface KitchenIngredientGroupLookupRow {
  id: string;
  name: string;
}

export interface IngredientMatchCandidate {
  row: KitchenIngredientLookupRow;
  confidence: number;
}

export function normalizeSuggestedLocation(value: unknown): SuggestedStorageLocation | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'fridge' || lower === 'refrigerator') return 'Fridge';
  if (lower === 'freezer') return 'Freezer';
  if (lower === 'pantry' || lower === 'pantry shelf') return 'Pantry';
  return null;
}

export function buildUnitMatcher(units: UnitDTO[]): (rawUnit: string | null) => UnitDTO | null {
  const byToken = new Map<string, UnitDTO>();

  for (const unit of units) {
    const nameKey = unit.name.trim().toLowerCase();
    const shortKey = unit.shortName.trim().toLowerCase();
    byToken.set(nameKey, unit);
    byToken.set(shortKey, unit);

    for (const [canonical, aliases] of Object.entries(UNIT_ALIASES)) {
      if (nameKey === canonical || aliases.includes(shortKey) || aliases.includes(nameKey)) {
        for (const alias of aliases) {
          if (!byToken.has(alias)) {
            byToken.set(alias, unit);
          }
        }
      }
    }
  }

  return (rawUnit: string | null): UnitDTO | null => {
    if (!rawUnit) return null;
    const cleaned = rawUnit.trim().toLowerCase().replace(/\.+$/, '');
    if (!cleaned) return null;
    return byToken.get(cleaned) ?? null;
  };
}

export function resolveLocation(
  suggested: SuggestedStorageLocation | null,
  locations: LocationDTO[],
): LocationDTO | null {
  if (locations.length === 0) return null;

  if (suggested) {
    const target = suggested.toLowerCase();
    const exact = locations.find((l) => l.name.trim().toLowerCase() === target);
    if (exact) return exact;

    const partial = locations.find((l) => l.name.trim().toLowerCase().includes(target));
    if (partial) return partial;
  }

  const pantryFallback = locations.find((l) => l.name.trim().toLowerCase().includes('pantry'));
  return pantryFallback ?? null;
}

export function loadKitchenIngredients(kitchenId: string): KitchenIngredientLookupRow[] {
  const db = getDB();
  const hasGroupsTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ingredient_groups'")
      .get(),
  );

  return db.prepare(`
    SELECT i.id,
           i.name,
           i.default_unit_id,
           ${hasGroupsTable ? 'ig.name AS ingredient_group_name' : 'NULL AS ingredient_group_name'}
    FROM ingredients i
    ${hasGroupsTable ? 'LEFT JOIN ingredient_groups ig ON ig.id = i.ingredient_group_id' : ''}
    WHERE i.kitchen_id = ?
    ORDER BY i.name ASC
  `).all(kitchenId) as KitchenIngredientLookupRow[];
}

export function loadKitchenIngredientGroups(
  kitchenId: string,
): KitchenIngredientGroupLookupRow[] {
  const db = getDB();
  const hasGroupsTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ingredient_groups'")
      .get(),
  );
  if (!hasGroupsTable) return [];

  const rows = db.prepare(`
    SELECT id, name
    FROM ingredient_groups
    WHERE kitchen_id = ?
    ORDER BY name ASC
  `).all(kitchenId) as Array<{ id: string | number; name: string }>;

  return rows.map((row) => ({
    id: String(row.id),
    name: row.name,
  }));
}

export function matchKitchenIngredients(
  rawName: string,
  kitchenIngredients: KitchenIngredientLookupRow[],
  minConfidence = 0.5,
): { best: IngredientMatchCandidate | null; alternatives: IngredientMatchCandidate[] } {
  const scored: IngredientMatchCandidate[] = [];

  for (const row of kitchenIngredients) {
    const confidence = calculateStringSimilarity(rawName, row.name);
    if (confidence > 0) {
      scored.push({ row, confidence });
    }
  }

  scored.sort((a, b) => b.confidence - a.confidence);

  const top = scored[0] ?? null;
  const best = top && top.confidence >= minConfidence ? top : null;

  const alternatives = scored
    .filter((candidate) =>
      candidate.confidence > 0.25 && (!best || candidate.row.id !== best.row.id)
    )
    .slice(0, 3);

  return { best, alternatives };
}
