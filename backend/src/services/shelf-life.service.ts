import { Database } from '@db/sqlite';
import { getDB } from '../db/client.ts';
import { IngredientMessages } from '../messages/ingredient.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  IngredientShelfLifeDTO,
  LowStockIngredientDTO,
  ShelfLifeInputDTO,
  SuggestedExpiryDTO,
} from '../models/data-models/ingredient.model.ts';
import { UnitDTO } from '../models/data-models/unit.model.ts';
import { IngredientShelfLifeRow } from '../models/schema-models/ingredient.model.ts';
import { isValidShelfLivesInput } from '../validators/ingredient.validator.ts';
import { convertBetweenUnits, unitService } from './units.service.ts';

const ROUND_PRECISION = 1e6;
const LOW_STOCK_EPSILON = 1e-6;

function roundQuantity(value: number): number {
  return Math.round(value * ROUND_PRECISION) / ROUND_PRECISION;
}

function parseBaseDateUtc(baseDate?: Date | string): Date {
  if (baseDate === undefined) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  if (baseDate instanceof Date) {
    if (isNaN(baseDate.getTime())) {
      throw new AppError(400, 'Invalid base date');
    }
    return new Date(
      Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate()),
    );
  }
  const calendarMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseDate.trim());
  if (calendarMatch) {
    const year = Number(calendarMatch[1]);
    const month = Number(calendarMatch[2]);
    const day = Number(calendarMatch[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new AppError(400, 'Invalid base date');
    }
    return parsed;
  }
  const parsed = new Date(baseDate);
  if (isNaN(parsed.getTime())) {
    throw new AppError(400, 'Invalid base date');
  }
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

export class ShelfLifeService {
  hasShelfLifeTable(db: Database = getDB()): boolean {
    const row = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ingredient_shelf_lives'",
    ).get();
    return Boolean(row);
  }

  getShelfLivesForIngredient(
    ingredientId: string,
    kitchenId: string,
  ): Promise<IngredientShelfLifeDTO[]> {
    const db = getDB();
    if (!this.hasShelfLifeTable(db)) {
      return Promise.resolve([]);
    }
    const rows = db.prepare(`
      SELECT isl.*, l.name AS location_name
      FROM ingredient_shelf_lives isl
      LEFT JOIN locations l ON l.id = isl.location_id
      WHERE isl.ingredient_id = ? AND isl.kitchen_id = ?
      ORDER BY l.name ASC, isl.location_id ASC
    `).all(ingredientId, kitchenId) as IngredientShelfLifeRow[];

    return Promise.resolve(rows.map(this.mapRowToDTO));
  }

  getShelfLivesMapForKitchen(kitchenId: string): Map<string, IngredientShelfLifeDTO[]> {
    const db = getDB();
    const map = new Map<string, IngredientShelfLifeDTO[]>();
    if (!this.hasShelfLifeTable(db)) {
      return map;
    }

    const rows = db.prepare(`
      SELECT isl.*, l.name AS location_name
      FROM ingredient_shelf_lives isl
      LEFT JOIN locations l ON l.id = isl.location_id
      WHERE isl.kitchen_id = ?
      ORDER BY l.name ASC, isl.location_id ASC
    `).all(kitchenId) as IngredientShelfLifeRow[];

    for (const row of rows) {
      const dto = this.mapRowToDTO(row);
      const list = map.get(row.ingredient_id) ?? [];
      list.push(dto);
      map.set(row.ingredient_id, list);
    }
    return map;
  }

  replaceShelfLivesInTransaction(
    db: Database,
    ingredientId: string,
    kitchenId: string,
    entries: ShelfLifeInputDTO[],
  ): IngredientShelfLifeDTO[] {
    if (!isValidShelfLivesInput(entries)) {
      throw new AppError(400, 'Invalid shelf-life entries');
    }

    const ingredient = db.prepare(
      'SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?',
    ).get(ingredientId, kitchenId) as { id: string } | undefined;
    if (!ingredient) {
      throw new AppError(404, IngredientMessages.NOT_FOUND);
    }

    if (entries.length > 0) {
      const placeholders = entries.map(() => '?').join(', ');
      const existingLocations = db.prepare(
        `SELECT id FROM locations WHERE id IN (${placeholders})`,
      ).all(...entries.map((e) => e.locationId)) as { id: number }[];
      const validIds = new Set(existingLocations.map((l) => l.id));
      for (const entry of entries) {
        if (!validIds.has(entry.locationId)) {
          throw new AppError(400, `Unknown location ID: ${entry.locationId}`);
        }
      }
    }

    if (entries.length === 0) {
      db.prepare(
        'DELETE FROM ingredient_shelf_lives WHERE kitchen_id = ? AND ingredient_id = ?',
      ).run(kitchenId, ingredientId);
    } else {
      const keepPlaceholders = entries.map(() => '?').join(', ');
      db.prepare(
        `DELETE FROM ingredient_shelf_lives WHERE kitchen_id = ? AND ingredient_id = ? AND location_id NOT IN (${keepPlaceholders})`,
      ).run(kitchenId, ingredientId, ...entries.map((e) => e.locationId));

      const upsertStmt = db.prepare(`
        INSERT INTO ingredient_shelf_lives (id, kitchen_id, ingredient_id, location_id, shelf_life_days)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(kitchen_id, ingredient_id, location_id) DO UPDATE SET
          shelf_life_days = excluded.shelf_life_days,
          updated_at = datetime('now')
      `);
      for (const entry of entries) {
        upsertStmt.run(
          crypto.randomUUID(),
          kitchenId,
          ingredientId,
          entry.locationId,
          entry.shelfLifeDays,
        );
      }
    }

    const rows = db.prepare(`
      SELECT isl.*, l.name AS location_name
      FROM ingredient_shelf_lives isl
      LEFT JOIN locations l ON l.id = isl.location_id
      WHERE isl.ingredient_id = ? AND isl.kitchen_id = ?
      ORDER BY l.name ASC, isl.location_id ASC
    `).all(ingredientId, kitchenId) as IngredientShelfLifeRow[];

    return rows.map(this.mapRowToDTO);
  }

  async upsertShelfLivesForIngredient(
    ingredientId: string,
    kitchenId: string,
    entries: ShelfLifeInputDTO[],
  ): Promise<IngredientShelfLifeDTO[]> {
    const db = getDB();
    const updated = db.transaction(() =>
      this.replaceShelfLivesInTransaction(db, ingredientId, kitchenId, entries)
    )();
    return await Promise.resolve(updated);
  }

  async getSuggestedExpiryDate(
    ingredientId: string,
    locationId: number,
    kitchenId: string,
    baseDate?: Date | string,
  ): Promise<SuggestedExpiryDTO | null> {
    const db = getDB();
    const ingredient = db.prepare(
      'SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?',
    ).get(ingredientId, kitchenId) as { id: string } | undefined;
    if (!ingredient) {
      throw new AppError(404, IngredientMessages.NOT_FOUND);
    }

    const baseUtc = parseBaseDateUtc(baseDate);

    if (!this.hasShelfLifeTable(db)) {
      return null;
    }

    const row = db.prepare(`
      SELECT shelf_life_days
      FROM ingredient_shelf_lives
      WHERE ingredient_id = ? AND location_id = ? AND kitchen_id = ?
    `).get(ingredientId, locationId, kitchenId) as { shelf_life_days: number } | undefined;

    if (!row) {
      return null;
    }

    const targetDate = new Date(baseUtc.getTime());
    targetDate.setUTCDate(targetDate.getUTCDate() + row.shelf_life_days);

    return await Promise.resolve({
      shelfLifeDays: row.shelf_life_days,
      suggestedExpirationDate: targetDate.toISOString().slice(0, 10),
    });
  }

  async getLowStockIngredients(kitchenId: string): Promise<LowStockIngredientDTO[]> {
    const db = getDB();
    const stapleRows = db.prepare(`
      SELECT i.id, i.name, i.default_unit_id, i.par_level_quantity, i.par_level_unit_id,
             ig.name AS ingredient_group_name
      FROM ingredients i
      LEFT JOIN ingredient_groups ig ON ig.id = i.ingredient_group_id
      WHERE i.kitchen_id = ?
        AND i.par_level_quantity IS NOT NULL
        AND i.par_level_quantity > 0
      ORDER BY i.name ASC
    `).all(kitchenId) as Array<{
      id: string;
      name: string;
      default_unit_id: number | null;
      par_level_quantity: number;
      par_level_unit_id: number | null;
      ingredient_group_name: string | null;
    }>;

    if (stapleRows.length === 0) {
      return [];
    }

    const units = await unitService.getAllUnits();
    const unitMap = new Map<number, UnitDTO>(units.map((u) => [u.id, u]));

    const itemRows = db.prepare(`
      SELECT ii.ingredient_id, ii.quantity, ii.unit_id
      FROM ingredient_items ii
      WHERE ii.kitchen_id = ?
        AND ii.ingredient_id IS NOT NULL
        AND ii.quantity > 0
        AND (ii.expiration_date IS NULL OR datetime(ii.expiration_date) >= datetime('now'))
    `).all(kitchenId) as Array<{
      ingredient_id: string;
      quantity: number;
      unit_id: number;
    }>;

    const itemsByIngredient = new Map<string, Array<{ quantity: number; unitId: number }>>();
    for (const row of itemRows) {
      const list = itemsByIngredient.get(row.ingredient_id) ?? [];
      list.push({ quantity: row.quantity, unitId: row.unit_id });
      itemsByIngredient.set(row.ingredient_id, list);
    }

    const shoppingRows = db.prepare(`
      SELECT DISTINCT ingredient_id
      FROM shopping_list_items
      WHERE kitchen_id = ? AND ingredient_id IS NOT NULL
    `).all(kitchenId) as Array<{ ingredient_id: string }>;
    const onShoppingListSet = new Set(shoppingRows.map((r) => r.ingredient_id));

    const results: LowStockIngredientDTO[] = [];

    for (const staple of stapleRows) {
      const targetUnitId = staple.par_level_unit_id ?? staple.default_unit_id;
      const targetUnit = targetUnitId ? unitMap.get(targetUnitId) : undefined;
      const stockItems = itemsByIngredient.get(staple.id) ?? [];

      let onHand = 0;
      for (const stock of stockItems) {
        if (targetUnitId && stock.unitId === targetUnitId) {
          onHand += stock.quantity;
          continue;
        }
        const fromUnit = unitMap.get(stock.unitId);
        const converted = convertBetweenUnits(stock.quantity, fromUnit, targetUnit);
        if (converted !== null) {
          onHand += converted;
        }
      }

      const currentQuantity = roundQuantity(onHand);
      if (currentQuantity < staple.par_level_quantity - LOW_STOCK_EPSILON) {
        const deficitQuantity = roundQuantity(staple.par_level_quantity - currentQuantity);
        results.push({
          ingredientId: staple.id,
          ingredientName: staple.name,
          parLevelQuantity: staple.par_level_quantity,
          parLevelUnitId: targetUnitId,
          parLevelUnitName: targetUnit?.name ?? '',
          parLevelUnitShortName: targetUnit?.shortName,
          ingredientGroupName: staple.ingredient_group_name ?? undefined,
          currentQuantity,
          deficitQuantity,
          alreadyOnShoppingList: onShoppingListSet.has(staple.id),
        });
      }
    }

    results.sort((a, b) => {
      const ratioDiff = b.deficitQuantity / b.parLevelQuantity -
        a.deficitQuantity / a.parLevelQuantity;
      if (Math.abs(ratioDiff) > LOW_STOCK_EPSILON) {
        return ratioDiff;
      }
      return a.ingredientName.localeCompare(b.ingredientName);
    });

    return results;
  }

  private mapRowToDTO(row: IngredientShelfLifeRow): IngredientShelfLifeDTO {
    return {
      id: row.id,
      ingredientId: row.ingredient_id,
      locationId: row.location_id,
      locationName: row.location_name ?? undefined,
      shelfLifeDays: row.shelf_life_days,
      createdAt: row.created_at ? new Date(row.created_at) : undefined,
      updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
    };
  }
}

export const shelfLifeService = new ShelfLifeService();
