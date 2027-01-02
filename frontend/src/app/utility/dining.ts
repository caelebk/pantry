import {
  ChargeKind,
  DiningOrderChargeDTO,
  DiningOrderItemDTO,
  OrderType,
} from '@models/dining.model';
import { APP_CURRENCY } from '../core/config/currency';

export const NEGATIVE_CHARGE_KINDS: ReadonlySet<ChargeKind> = new Set<ChargeKind>(['discount']);

export const CHARGE_PRESETS: Record<OrderType, ChargeKind[]> = {
  restaurant: ['tax', 'tip'],
  takeout: ['tax', 'bag_fee'],
  delivery: ['delivery_fee', 'service_fee', 'tax', 'tip'],
};

export const TIP_PRESETS: Record<OrderType, number[]> = {
  restaurant: [15, 18, 20],
  takeout: [0, 10, 15],
  delivery: [10, 15, 20],
};

export const ORDER_TYPE_ICON: Record<OrderType, string> = {
  restaurant: 'pantry-icon-utensils',
  takeout: 'pi-shopping-bag',
  delivery: 'pi-truck',
};

export interface ComputedDiningTotals {
  subtotalCents: number;
  chargesCents: number;
  totalCents: number;
  isTotalManual: boolean;
}

export function chargeSign(kind: ChargeKind): 1 | -1 {
  return NEGATIVE_CHARGE_KINDS.has(kind) ? -1 : 1;
}

export function signedChargeCents(
  charge: Pick<DiningOrderChargeDTO, 'kind' | 'amountCents'>,
): number {
  return chargeSign(charge.kind) * charge.amountCents;
}

export function computeTotals(
  items: readonly Pick<DiningOrderItemDTO, 'unitPriceCents' | 'quantity'>[],
  charges: readonly Pick<DiningOrderChargeDTO, 'kind' | 'amountCents'>[],
  manualTotalCents?: number | null,
): ComputedDiningTotals {
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const chargesCents = charges.reduce((sum, charge) => sum + signedChargeCents(charge), 0);
  const isTotalManual =
    items.length === 0 &&
    charges.length === 0 &&
    manualTotalCents !== null &&
    manualTotalCents !== undefined &&
    Number.isFinite(manualTotalCents);
  const totalCents = isTotalManual
    ? Math.max(0, Math.round(manualTotalCents))
    : Math.max(0, subtotalCents + chargesCents);

  return { subtotalCents, chargesCents, totalCents, isTotalManual };
}

export function tipBasisCents(
  items: readonly Pick<DiningOrderItemDTO, 'unitPriceCents' | 'quantity'>[],
  charges: readonly Pick<DiningOrderChargeDTO, 'kind' | 'amountCents'>[],
): number {
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const discountCents = charges
    .filter((charge) => NEGATIVE_CHARGE_KINDS.has(charge.kind))
    .reduce((sum, charge) => sum + charge.amountCents, 0);
  return Math.max(0, subtotalCents - discountCents);
}

export function tipFromPercent(basisCents: number, pct: number): number {
  return Math.round((Math.max(0, basisCents) * pct) / 100);
}

export function toCents(dollars: number | null | undefined): number {
  if (dollars == null || !Number.isFinite(dollars)) {
    return 0;
  }
  return Math.round(dollars * 100);
}

export function fromCents(cents: number | null | undefined): number {
  if (cents == null || !Number.isFinite(cents)) {
    return 0;
  }
  return cents === 0 ? 0 : cents / 100;
}

export function formatCents(cents: number, currency: string = APP_CURRENCY): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(fromCents(cents));
}
