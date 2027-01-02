import { describe, expect, it } from 'vitest';
import { APP_CURRENCY } from '../core/config/currency';
import {
  CHARGE_PRESETS,
  chargeSign,
  computeTotals,
  formatCents,
  fromCents,
  NEGATIVE_CHARGE_KINDS,
  ORDER_TYPE_ICON,
  signedChargeCents,
  TIP_PRESETS,
  tipBasisCents,
  tipFromPercent,
  toCents,
} from './dining';

describe('dining utility', () => {
  it('exposes APP_CURRENCY as USD', () => {
    expect(APP_CURRENCY).toBe('USD');
  });

  it('defines negative charge kinds and charge sign rules', () => {
    expect(NEGATIVE_CHARGE_KINDS.has('discount')).toBe(true);
    expect(NEGATIVE_CHARGE_KINDS.has('adjustment')).toBe(false);
    expect(NEGATIVE_CHARGE_KINDS.has('tax')).toBe(false);

    expect(chargeSign('discount')).toBe(-1);
    expect(chargeSign('adjustment')).toBe(1);
    expect(chargeSign('tax')).toBe(1);
    expect(chargeSign('tip')).toBe(1);
    expect(chargeSign('delivery_fee')).toBe(1);

    expect(signedChargeCents({ kind: 'discount', amountCents: 500 })).toBe(-500);
    expect(signedChargeCents({ kind: 'tax', amountCents: 270 })).toBe(270);
    expect(signedChargeCents({ kind: 'adjustment', amountCents: 125 })).toBe(125);
  });

  it('defines order-type charge presets, tip presets, and icons', () => {
    expect(CHARGE_PRESETS).toEqual({
      restaurant: ['tax', 'tip'],
      takeout: ['tax', 'bag_fee'],
      delivery: ['delivery_fee', 'service_fee', 'tax', 'tip'],
    });

    expect(TIP_PRESETS).toEqual({
      restaurant: [15, 18, 20],
      takeout: [0, 10, 15],
      delivery: [10, 15, 20],
    });

    expect(ORDER_TYPE_ICON).toEqual({
      restaurant: 'pantry-icon-utensils',
      takeout: 'pi-shopping-bag',
      delivery: 'pi-truck',
    });
  });

  describe('computeTotals and tip math', () => {
    it('computes subtotal, charges, and total for delivery scenario from handoff plan', () => {
      // Khao soi x2 @ $18.00 + Spring rolls x1 @ $9.00 = $45.00
      const items = [
        { name: 'Khao soi', unitPriceCents: 1800, quantity: 2 },
        { name: 'Spring rolls', unitPriceCents: 900, quantity: 1 },
      ];
      // Delivery fee $3.99, service fee $4.50, promo -$5.00, GST $2.70
      const preTipCharges = [
        { kind: 'delivery_fee' as const, amountCents: 399 },
        { kind: 'service_fee' as const, amountCents: 450 },
        { kind: 'discount' as const, label: 'Promo', amountCents: 500 },
        { kind: 'tax' as const, label: 'GST', amountCents: 270 },
      ];

      const basis = tipBasisCents(items, preTipCharges);
      expect(basis).toBe(4000); // $45 - $5 promo (excludes fees and tax)

      const tip = tipFromPercent(basis, 15);
      expect(tip).toBe(600);

      const totals = computeTotals(items, [
        ...preTipCharges,
        { kind: 'tip' as const, amountCents: tip, ratePercent: 15 },
      ]);
      expect(totals).toEqual({
        subtotalCents: 4500,
        chargesCents: 399 + 450 - 500 + 270 + 600,
        totalCents: 4500 + 1219,
        isTotalManual: false,
      });
    });

    it('supports total-only manual mode when there are 0 items and 0 charges', () => {
      expect(computeTotals([], [], 2340)).toEqual({
        subtotalCents: 0,
        chargesCents: 0,
        totalCents: 2340,
        isTotalManual: true,
      });
    });

    it('returns non-manual zero total when empty and no manual total provided', () => {
      expect(computeTotals([], [])).toEqual({
        subtotalCents: 0,
        chargesCents: 0,
        totalCents: 0,
        isTotalManual: false,
      });
      expect(computeTotals([], [], null)).toEqual({
        subtotalCents: 0,
        chargesCents: 0,
        totalCents: 0,
        isTotalManual: false,
      });
    });

    it('ignores manualTotalCents whenever items or charges exist', () => {
      const items = [{ name: 'Pad Thai', unitPriceCents: 1500, quantity: 1 }];
      expect(computeTotals(items, [], 9999)).toEqual({
        subtotalCents: 1500,
        chargesCents: 0,
        totalCents: 1500,
        isTotalManual: false,
      });

      const charges = [{ kind: 'tax' as const, amountCents: 200 }];
      expect(computeTotals([], charges, 9999)).toEqual({
        subtotalCents: 0,
        chargesCents: 200,
        totalCents: 200,
        isTotalManual: false,
      });
    });

    it('clamps totalCents and tipBasisCents at 0 when discounts exceed subtotal', () => {
      const items = [{ name: 'Tea', unitPriceCents: 300, quantity: 1 }];
      const charges = [{ kind: 'discount' as const, amountCents: 500 }];

      expect(tipBasisCents(items, charges)).toBe(0);
      expect(tipFromPercent(tipBasisCents(items, charges), 20)).toBe(0);
      expect(computeTotals(items, charges)).toEqual({
        subtotalCents: 300,
        chargesCents: -500,
        totalCents: 0,
        isTotalManual: false,
      });
    });

    it('rounds tipFromPercent to the nearest integer cent', () => {
      expect(tipFromPercent(3333, 15)).toBe(500); // 499.95 -> 500
      expect(tipFromPercent(1001, 18)).toBe(180); // 180.18 -> 180
      expect(tipFromPercent(0, 20)).toBe(0);
      expect(tipFromPercent(1000, 0)).toBe(0);
      expect(tipFromPercent(-500, 15)).toBe(0);
    });
  });

  describe('currency conversion and formatting', () => {
    it('converts dollars to integer cents safely', () => {
      expect(toCents(19.99)).toBe(1999);
      expect(toCents(0.1 + 0.2)).toBe(30);
      expect(toCents(0)).toBe(0);
      expect(toCents(null)).toBe(0);
      expect(toCents(undefined)).toBe(0);
      expect(toCents(Number.NaN)).toBe(0);
    });

    it('converts cents to dollars', () => {
      expect(fromCents(1999)).toBe(19.99);
      expect(fromCents(0)).toBe(0);
      expect(fromCents(null)).toBe(0);
      expect(fromCents(undefined)).toBe(0);
      expect(fromCents(Number.NaN)).toBe(0);
    });

    it('formats cents using APP_CURRENCY by default and supports overrides', () => {
      expect(formatCents(4720)).toBe('$47.20');
      expect(formatCents(0)).toBe('$0.00');
      expect(formatCents(-500)).toBe('-$5.00');
      expect(formatCents(1250, 'CAD')).toContain('12.50');
    });
  });
});
