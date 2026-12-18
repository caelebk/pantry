import { getDB } from '../db/client.ts';
import { IngredientMessages } from '../messages/ingredient.messages.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  BarcodeLookupResponseDTO,
  IngredientBarcodeDTO,
  SaveBarcodeMappingDTO,
} from '../models/data-models/barcode.model.ts';

const BARCODE_REGEX = /^[A-Za-z0-9-]{4,64}$/;
const OPENFOODFACTS_TIMEOUT_MS = 3000;

interface IngredientBarcodeJoinedRow {
  id: string;
  kitchen_id: string;
  barcode: string;
  ingredient_id: string;
  ingredient_name: string;
  default_quantity: number | null;
  default_unit_id: number | null;
  default_unit_name: string | null;
  default_unit_short_name: string | null;
  product_name: string | null;
  created_at: string;
}

interface OpenFoodFactsPayload {
  status?: number;
  product?: {
    product_name?: unknown;
    product_name_en?: unknown;
    generic_name?: unknown;
  };
}

export function normalizeBarcode(raw: string): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'Barcode must be 4 to 64 alphanumeric or hyphen characters.');
  }
  const trimmed = raw.trim();
  if (!BARCODE_REGEX.test(trimmed)) {
    throw new AppError(400, 'Barcode must be 4 to 64 alphanumeric or hyphen characters.');
  }
  return trimmed;
}

export class BarcodeService {
  normalizeBarcode(raw: string): string {
    return normalizeBarcode(raw);
  }

  async lookupByBarcode(
    barcode: string,
    kitchenId: string,
    fetchFn?: typeof fetch,
  ): Promise<BarcodeLookupResponseDTO> {
    if (!kitchenId) {
      throw new AppError(400, 'Kitchen workspace context required.');
    }

    const code = normalizeBarcode(barcode);
    const db = getDB();

    const row = db.prepare(`
      SELECT
        ib.id,
        ib.kitchen_id,
        ib.barcode,
        ib.ingredient_id,
        i.name AS ingredient_name,
        ib.default_quantity,
        ib.default_unit_id,
        u.name AS default_unit_name,
        u.short_name AS default_unit_short_name,
        ib.product_name,
        ib.created_at
      FROM ingredient_barcodes ib
      JOIN ingredients i ON i.id = ib.ingredient_id AND i.kitchen_id = ib.kitchen_id
      LEFT JOIN units u ON u.id = ib.default_unit_id
      WHERE ib.kitchen_id = ? AND ib.barcode = ?
    `).get(kitchenId, code) as IngredientBarcodeJoinedRow | undefined;

    if (row) {
      return {
        matched: true,
        source: 'kitchen',
        barcode: row.barcode,
        ingredientId: row.ingredient_id,
        ingredientName: row.ingredient_name,
        defaultQuantity: row.default_quantity ?? null,
        defaultUnitId: row.default_unit_id ?? null,
        ...(row.default_unit_name ? { defaultUnitName: row.default_unit_name } : {}),
        ...(row.default_unit_short_name
          ? { defaultUnitShortName: row.default_unit_short_name }
          : {}),
        productName: row.product_name ?? null,
      };
    }

    const isTestEnv = Deno.env.get('NODE_ENV') === 'test';
    if (!fetchFn && isTestEnv) {
      return {
        matched: false,
        source: 'none',
        barcode: code,
      };
    }

    const fetcher = fetchFn ?? fetch;
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`;

    try {
      const response = await fetcher(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(OPENFOODFACTS_TIMEOUT_MS),
      });

      if (response.ok) {
        const payload = (await response.json()) as OpenFoodFactsPayload;
        if (payload && payload.status !== 0 && payload.product) {
          const candidates = [
            payload.product.product_name,
            payload.product.product_name_en,
            payload.product.generic_name,
          ];
          const suggestedProductName = candidates
            .find((val): val is string => typeof val === 'string' && val.trim().length > 0)
            ?.trim();

          if (suggestedProductName) {
            return {
              matched: false,
              source: 'openfoodfacts',
              barcode: code,
              suggestedProductName,
            };
          }
        }
      }
    } catch {
      // Gracefully swallow network, timeout, and parse errors so barcode lookup never blocks stock entry.
    }

    return {
      matched: false,
      source: 'none',
      barcode: code,
    };
  }

  async saveBarcodeMapping(
    kitchenId: string,
    ingredientId: string,
    dto: SaveBarcodeMappingDTO,
  ): Promise<IngredientBarcodeDTO> {
    if (!kitchenId) {
      throw new AppError(400, 'Kitchen workspace context required.');
    }

    const barcode = normalizeBarcode(dto.barcode);
    const db = getDB();

    const ingredient = db.prepare(
      'SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?',
    ).get(ingredientId, kitchenId) as { id: string } | undefined;
    if (!ingredient) {
      throw new AppError(404, IngredientMessages.NOT_FOUND);
    }

    const defaultQuantity = dto.defaultQuantity ?? null;
    if (
      defaultQuantity !== null &&
      (typeof defaultQuantity !== 'number' || !Number.isFinite(defaultQuantity) ||
        defaultQuantity <= 0)
    ) {
      throw new AppError(400, 'Default quantity must be greater than 0.');
    }

    const defaultUnitId = dto.defaultUnitId ?? null;
    if (defaultUnitId !== null) {
      if (
        typeof defaultUnitId !== 'number' || !Number.isInteger(defaultUnitId) || defaultUnitId <= 0
      ) {
        throw new AppError(400, 'Invalid default unit ID.');
      }
      const unit = db.prepare('SELECT id FROM units WHERE id = ?').get(defaultUnitId);
      if (!unit) {
        throw new AppError(400, `Unknown unit ID: ${defaultUnitId}`);
      }
    }

    const productName = typeof dto.productName === 'string' && dto.productName.trim().length > 0
      ? dto.productName.trim()
      : null;

    db.prepare(`
      INSERT INTO ingredient_barcodes (
        id, kitchen_id, barcode, ingredient_id, default_quantity, default_unit_id, product_name
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(kitchen_id, barcode) DO UPDATE SET
        ingredient_id = excluded.ingredient_id,
        default_quantity = excluded.default_quantity,
        default_unit_id = excluded.default_unit_id,
        product_name = excluded.product_name
    `).run(
      crypto.randomUUID(),
      kitchenId,
      barcode,
      ingredientId,
      defaultQuantity,
      defaultUnitId,
      productName,
    );

    const savedRow = db.prepare(`
      SELECT
        ib.id,
        ib.kitchen_id,
        ib.barcode,
        ib.ingredient_id,
        i.name AS ingredient_name,
        ib.default_quantity,
        ib.default_unit_id,
        u.name AS default_unit_name,
        u.short_name AS default_unit_short_name,
        ib.product_name,
        ib.created_at
      FROM ingredient_barcodes ib
      JOIN ingredients i ON i.id = ib.ingredient_id AND i.kitchen_id = ib.kitchen_id
      LEFT JOIN units u ON u.id = ib.default_unit_id
      WHERE ib.kitchen_id = ? AND ib.barcode = ?
    `).get(kitchenId, barcode) as IngredientBarcodeJoinedRow;

    return await Promise.resolve(this.mapRowToDTO(savedRow));
  }

  async listBarcodesForIngredient(
    ingredientId: string,
    kitchenId: string,
  ): Promise<IngredientBarcodeDTO[]> {
    if (!kitchenId) {
      throw new AppError(400, 'Kitchen workspace context required.');
    }

    const db = getDB();
    const ingredient = db.prepare(
      'SELECT id FROM ingredients WHERE id = ? AND kitchen_id = ?',
    ).get(ingredientId, kitchenId) as { id: string } | undefined;
    if (!ingredient) {
      throw new AppError(404, IngredientMessages.NOT_FOUND);
    }

    const rows = db.prepare(`
      SELECT
        ib.id,
        ib.kitchen_id,
        ib.barcode,
        ib.ingredient_id,
        i.name AS ingredient_name,
        ib.default_quantity,
        ib.default_unit_id,
        u.name AS default_unit_name,
        u.short_name AS default_unit_short_name,
        ib.product_name,
        ib.created_at
      FROM ingredient_barcodes ib
      JOIN ingredients i ON i.id = ib.ingredient_id AND i.kitchen_id = ib.kitchen_id
      LEFT JOIN units u ON u.id = ib.default_unit_id
      WHERE ib.ingredient_id = ? AND ib.kitchen_id = ?
      ORDER BY ib.created_at DESC, ib.barcode ASC
    `).all(ingredientId, kitchenId) as IngredientBarcodeJoinedRow[];

    return await Promise.resolve(rows.map((row) => this.mapRowToDTO(row)));
  }

  async deleteBarcodeMapping(
    barcodeId: string,
    ingredientId: string,
    kitchenId: string,
  ): Promise<boolean> {
    if (!kitchenId) {
      throw new AppError(400, 'Kitchen workspace context required.');
    }

    const db = getDB();
    db.prepare(
      'DELETE FROM ingredient_barcodes WHERE id = ? AND ingredient_id = ? AND kitchen_id = ?',
    ).run(barcodeId, ingredientId, kitchenId);

    return await Promise.resolve(db.changes > 0);
  }

  private mapRowToDTO(row: IngredientBarcodeJoinedRow): IngredientBarcodeDTO {
    return {
      id: row.id,
      barcode: row.barcode,
      ingredientId: row.ingredient_id,
      ingredientName: row.ingredient_name,
      defaultQuantity: row.default_quantity ?? null,
      defaultUnitId: row.default_unit_id ?? null,
      ...(row.default_unit_name ? { defaultUnitName: row.default_unit_name } : {}),
      ...(row.default_unit_short_name ? { defaultUnitShortName: row.default_unit_short_name } : {}),
      productName: row.product_name ?? null,
      createdAt: row.created_at,
    };
  }
}

export const barcodeService = new BarcodeService();
