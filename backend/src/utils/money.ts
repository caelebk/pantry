import {
  ChargeKind,
  DiningOrderChargeDTO,
  DiningOrderItemDTO,
} from '../models/data-models/dining.model.ts';

/** Single app-wide currency constant until kitchen currency settings exist. */
export const APP_CURRENCY = 'USD';

/** Charge kinds that subtract from the order total. */
export const NEGATIVE_CHARGE_KINDS = new Set<ChargeKind>(['discount']);

export interface ComputedDiningTotals {
  subtotalCents: number;
  chargesCents: number;
  totalCents: number;
  isTotalManual: boolean;
}

/** Returns the signed cent contribution of a charge row. */
export function chargeSignedCents(
  charge: Pick<DiningOrderChargeDTO, 'kind' | 'amountCents'>,
): number {
  return NEGATIVE_CHARGE_KINDS.has(charge.kind) ? -charge.amountCents : charge.amountCents;
}

/**
 * Computes dining order subtotal, signed charges, total, and manual-total flag.
 * Manual total override is honored only when there are 0 items and 0 charges.
 */
export function computeTotals(
  items: ReadonlyArray<Pick<DiningOrderItemDTO, 'unitPriceCents' | 'quantity'>>,
  charges: ReadonlyArray<Pick<DiningOrderChargeDTO, 'kind' | 'amountCents'>>,
  manualTotalCents?: number | null,
): ComputedDiningTotals {
  const subtotalCents = items.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  const chargesCents = charges.reduce((sum, charge) => sum + chargeSignedCents(charge), 0);
  const isTotalManual = items.length === 0 &&
    charges.length === 0 &&
    manualTotalCents !== undefined &&
    manualTotalCents !== null;
  const totalCents = isTotalManual
    ? Math.max(0, manualTotalCents)
    : Math.max(0, subtotalCents + chargesCents);

  return { subtotalCents, chargesCents, totalCents, isTotalManual };
}

/** Computes the pre-tax tip basis: item subtotal minus discount charges, floored at 0. */
export function tipBasisCents(
  items: ReadonlyArray<Pick<DiningOrderItemDTO, 'unitPriceCents' | 'quantity'>>,
  charges: ReadonlyArray<Pick<DiningOrderChargeDTO, 'kind' | 'amountCents'>>,
): number {
  const subtotalCents = items.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  const discountCents = charges
    .filter((charge) => NEGATIVE_CHARGE_KINDS.has(charge.kind))
    .reduce((sum, charge) => sum + charge.amountCents, 0);
  return Math.max(0, subtotalCents - discountCents);
}

/** Computes a rounded tip in cents from a tip basis and percentage. */
export function tipFromPercent(basisCents: number, pct: number): number {
  return Math.round((basisCents * pct) / 100);
}
