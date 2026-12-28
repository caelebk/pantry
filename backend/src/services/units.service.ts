import { getDB } from '../db/client.ts';
import { UnitMessages } from '../messages/unit.messages.ts';
import { UnitDTO } from '../models/data-models/unit.model.ts';
import { UnitRow } from '../models/schema-models/unit.model.ts';

/**
 * Converts a quantity between two compatible units.
 * Returns `null` if units are missing, have different types, or are distinct count units.
 */
export function convertBetweenUnits(
  quantity: number,
  fromUnit: Pick<UnitDTO, 'id' | 'type' | 'toBaseFactor'> | null | undefined,
  toUnit: Pick<UnitDTO, 'id' | 'type' | 'toBaseFactor'> | null | undefined,
): number | null {
  if (!fromUnit || !toUnit) return null;
  if (fromUnit.id === toUnit.id) return quantity;
  if (fromUnit.type !== toUnit.type) return null;
  if (fromUnit.type.toLowerCase() === 'count') return null;
  if (!fromUnit.toBaseFactor || !toUnit.toBaseFactor) return null;
  return quantity * (fromUnit.toBaseFactor / toUnit.toBaseFactor);
}

export class UnitService {
  /**
   * Retrieves all units from the database.
   * @returns {Promise<UnitDTO[]>}
   */
  getAllUnits(): Promise<UnitDTO[]> {
    try {
      const db = getDB();
      const rows = db.prepare('SELECT * FROM units').all() as UnitRow[];
      return Promise.resolve(rows.map(this.mapRowToDTO));
    } catch (error: unknown) {
      console.error('Error finding units:', error);
      throw new Error(UnitMessages.DB_RETRIEVE_UNITS_ERROR);
    }
  }

  /**
   * Retrieves a unit by its ID.
   * @param {number} id
   * @returns {Promise<UnitDTO | null>}
   */
  getUnitById(id: number): Promise<UnitDTO | null> {
    try {
      const db = getDB();
      const row = db.prepare('SELECT * FROM units WHERE id = ?').get(id) as UnitRow | undefined;
      return Promise.resolve(row ? this.mapRowToDTO(row) : null);
    } catch (error: unknown) {
      console.error('Error finding unit by ID:', error);
      throw new Error(UnitMessages.DB_RETRIEVE_UNIT_ERROR);
    }
  }

  /**
   * Converts a quantity from one unit to another.
   * @param {number} quantity - Quantity to convert
   * @param {number} fromUnitId - Source unit ID
   * @param {number} toUnitId - Target unit ID
   * @returns {Promise<number>} Converted quantity
   * @throws Error if unit types don't match or units not found.
   */
  async convert(quantity: number, fromUnitId: number, toUnitId: number): Promise<number> {
    const fromUnit = await this.getUnitById(fromUnitId);
    const toUnit = await this.getUnitById(toUnitId);

    if (!fromUnit || !toUnit) {
      throw new Error(UnitMessages.NOT_FOUND);
    }

    if (fromUnit.type !== toUnit.type) {
      throw new Error(UnitMessages.INVALID_CONVERSION_TYPE);
    }

    if (fromUnit.type === 'count' && fromUnit.id !== toUnit.id) {
      throw new Error(UnitMessages.INVALID_CONVERSION_TYPE);
    }

    // Formula: Target = Source * (SourceFactor / TargetFactor)
    // e.g. 1000g (factor 1) -> kg (factor 1000)
    // 1000 * (1 / 1000) = 1
    const sourceFactor = fromUnit.toBaseFactor;
    const targetFactor = toUnit.toBaseFactor;

    return quantity * (sourceFactor / targetFactor);
  }

  private mapRowToDTO(row: UnitRow): UnitDTO {
    return {
      id: row.id,
      name: row.name,
      shortName: row.short_name,
      type: row.type,
      toBaseFactor: row.to_base_factor,
    };
  }
}

export const unitService = new UnitService();
