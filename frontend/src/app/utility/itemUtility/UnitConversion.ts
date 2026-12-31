import { Unit } from '@models/unit.model';

/**
 * Converts a quantity between two units of the same measurable type.
 * Returns null when the units cannot be converted (missing unit, different types, Count units).
 */
export function convertQuantity(
  quantity: number,
  from?: Unit | null,
  to?: Unit | null,
): number | null {
  if (!from || !to) return null;
  if (from.id === to.id) return quantity;
  const fromType = (from.type || '').toLowerCase();
  const toType = (to.type || '').toLowerCase();
  if (fromType !== toType || fromType === 'count') return null;
  if (!from.toBaseFactor || !to.toBaseFactor) return null;
  return (quantity * from.toBaseFactor) / to.toBaseFactor;
}
