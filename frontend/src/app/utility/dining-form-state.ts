import {
  ChargeKind,
  DiningOrderChargeDTO,
  DiningOrderDTO,
  DiningOrderInput,
  DiningOrderItemDTO,
  DiningOrderSource,
  DiningReceiptSuggestionDTO,
  OrderType,
} from '@models/dining.model';
import { RestaurantDishDTO } from '@models/restaurant.model';
import {
  CHARGE_PRESETS,
  computeTotals,
  fromCents,
  NEGATIVE_CHARGE_KINDS,
  TIP_PRESETS,
  tipBasisCents,
  tipFromPercent,
  toCents,
} from './dining';

export type TipMode = 'none' | 'preset' | 'custom_amount' | 'custom_percent';

export const MIN_SUGGESTION_CONFIDENCE = 0.5;
export const LOW_SUGGESTION_CONFIDENCE = 0.75;

const ORDER_TYPE_HINT_PRIORITY: OrderType[] = ['restaurant', 'takeout', 'delivery'];

let nextFormRowKey = 1;

export function allocateDiningRowKey(): number {
  return nextFormRowKey++;
}

export interface DiningDishPriceHint {
  priceCents: number;
  orderType: OrderType;
  sameType: boolean;
}

export interface DiningFormItemRow {
  key: number;
  dishId: string | null;
  name: string;
  quantity: number;
  unitPriceDollars: number | null;
  priceTouched: boolean;
  priceHint?: DiningDishPriceHint | null;
}

export type ChargeAmountMode = 'amount' | 'percent';

export interface DiningFormChargeRow {
  key: number;
  kind: ChargeKind;
  label: string;
  amountDollars: number | null;
  ratePercent: number | null;
  amountMode?: ChargeAmountMode;
  suggested: boolean;
}

export interface DiningFormState {
  restaurantId: string | null;
  restaurantName: string;
  orderType: OrderType;
  orderTypeTouched: boolean;
  deliveryProviderId?: string | null;
  isDirectDelivery?: boolean;
  items: DiningFormItemRow[];
  /** Non-tip charges. Tip is stored explicitly in tipMode / tipPercent / tipAmountDollars. */
  charges: DiningFormChargeRow[];
  tipMode: TipMode;
  tipPercent: number | null;
  tipAmountDollars: number | null;
  manualTotalDollars: number | null;
  receiptPhotoId: string | null;
  source: DiningOrderSource;
  notes: string;
  touched: boolean;
}

export interface DiningFormSnapshot {
  restaurantId: string | null;
  restaurantName: string;
  orderType: OrderType;
  orderTypeTouched: boolean;
  deliveryProviderId?: string | null;
  isDirectDelivery?: boolean;
  items: DiningFormItemRow[];
  charges: DiningFormChargeRow[];
  tipMode: TipMode;
  tipPercent: number | null;
  tipAmountDollars: number | null;
  manualTotalDollars: number | null;
  receiptPhotoId: string | null;
  source: DiningOrderSource;
  notes: string;
  touched: boolean;
}

export interface DiningFormComputedTotals {
  subtotalCents: number;
  feesCents: number;
  taxCents: number;
  tipBasisCents: number;
  tipCents: number;
  chargesCents: number;
  totalCents: number;
  isTotalManual: boolean;
  isTotalOnlyMode: boolean;
}

export interface ApplyDiningSuggestionResult {
  next: DiningFormState;
  filled: number;
  lowConfidence: string[];
  snapshot: DiningFormSnapshot;
}

export function nonTipSuggestedKinds(orderType: OrderType): ChargeKind[] {
  return CHARGE_PRESETS[orderType].filter((kind) => kind !== 'tip');
}

export function createBlankChargeRow(kind: ChargeKind, suggested: boolean): DiningFormChargeRow {
  return {
    key: allocateDiningRowKey(),
    kind,
    label: '',
    amountDollars: null,
    ratePercent: null,
    amountMode: 'amount',
    suggested,
  };
}

export function createBlankDishRow(): DiningFormItemRow {
  return {
    key: allocateDiningRowKey(),
    dishId: null,
    name: '',
    quantity: 1,
    unitPriceDollars: null,
    priceTouched: false,
    priceHint: null,
  };
}

export function createEmptyDiningFormState(orderType: OrderType = 'restaurant'): DiningFormState {
  return {
    restaurantId: null,
    restaurantName: '',
    orderType,
    orderTypeTouched: false,
    deliveryProviderId: null,
    isDirectDelivery: false,
    items: [],
    charges: nonTipSuggestedKinds(orderType).map((kind) => createBlankChargeRow(kind, true)),
    tipMode: 'none',
    tipPercent: null,
    tipAmountDollars: null,
    manualTotalDollars: null,
    receiptPhotoId: null,
    source: 'manual',
    notes: '',
    touched: false,
  };
}

export function findDishPriceHint(
  dish: Pick<RestaurantDishDTO, 'prices' | 'providerPrices'> | undefined,
  orderType: OrderType,
  deliveryProviderId?: string | null,
): DiningDishPriceHint | null {
  if (!dish) return null;
  if (orderType === 'delivery' && deliveryProviderId && dish.providerPrices) {
    const providerPrice = dish.providerPrices[deliveryProviderId];
    if (typeof providerPrice === 'number' && Number.isFinite(providerPrice)) {
      return { priceCents: providerPrice, orderType: 'delivery', sameType: true };
    }
  }
  if (!dish.prices) return null;
  const currentPrice = dish.prices[orderType];
  if (typeof currentPrice === 'number' && Number.isFinite(currentPrice)) {
    return { priceCents: currentPrice, orderType, sameType: true };
  }
  for (const fallbackType of ORDER_TYPE_HINT_PRIORITY) {
    if (fallbackType === orderType) continue;
    const otherPrice = dish.prices[fallbackType];
    if (typeof otherPrice === 'number' && Number.isFinite(otherPrice)) {
      return { priceCents: otherPrice, orderType: fallbackType, sameType: false };
    }
  }
  return null;
}

export function fromDiningOrder(order: DiningOrderDTO): DiningFormState {
  const items: DiningFormItemRow[] = (order.items ?? []).map((item) => ({
    key: allocateDiningRowKey(),
    dishId: item.dishId ?? null,
    name: item.name,
    quantity: Math.min(99, Math.max(1, Math.round(item.quantity || 1))),
    unitPriceDollars: fromCents(item.unitPriceCents),
    priceTouched: true,
    priceHint: null,
  }));

  const nonTipCharges: DiningFormChargeRow[] = [];
  let tipMode: TipMode = 'none';
  let tipPercent: number | null = null;
  let tipAmountDollars: number | null = null;
  let tipExtracted = false;

  for (const charge of order.charges ?? []) {
    if (charge.kind === 'tip' && !tipExtracted) {
      tipExtracted = true;
      if (charge.ratePercent !== null && charge.ratePercent !== undefined) {
        const presets = TIP_PRESETS[order.orderType];
        if (presets.includes(charge.ratePercent) && charge.ratePercent > 0) {
          tipMode = 'preset';
          tipPercent = charge.ratePercent;
        } else if (charge.ratePercent === 0 && presets.includes(0)) {
          tipMode = 'none';
          tipPercent = null;
        } else {
          tipMode = 'custom_percent';
          tipPercent = charge.ratePercent;
        }
        tipAmountDollars = null;
      } else if (charge.amountCents > 0) {
        tipMode = 'custom_amount';
        tipPercent = null;
        tipAmountDollars = fromCents(charge.amountCents);
      }
      continue;
    }

    nonTipCharges.push({
      key: allocateDiningRowKey(),
      kind: charge.kind,
      label: charge.label ?? '',
      amountDollars: fromCents(charge.amountCents),
      ratePercent: charge.ratePercent ?? null,
      amountMode:
        charge.ratePercent !== null && charge.ratePercent !== undefined && charge.ratePercent > 0
          ? 'percent'
          : 'amount',
      suggested: false,
    });
  }

  return {
    restaurantId: order.restaurantId ?? null,
    restaurantName: order.restaurantName ?? '',
    orderType: order.orderType,
    orderTypeTouched: true,
    deliveryProviderId: order.deliveryProviderId ?? null,
    isDirectDelivery: Boolean(order.isDirectDelivery),
    items,
    charges: nonTipCharges,
    tipMode,
    tipPercent,
    tipAmountDollars,
    manualTotalDollars: order.isTotalManual ? fromCents(order.totalCents) : null,
    receiptPhotoId: order.receiptPhotoId ?? null,
    source: order.source ?? 'manual',
    notes: order.notes ?? '',
    touched: true,
  };
}

export function fromDiningOrderInput(input: DiningOrderInput): DiningFormState {
  const items: DiningFormItemRow[] = (input.items ?? []).map((item) => ({
    key: allocateDiningRowKey(),
    dishId: item.dishId ?? null,
    name: item.name,
    quantity: Math.min(99, Math.max(1, Math.round(item.quantity || 1))),
    unitPriceDollars: fromCents(item.unitPriceCents),
    priceTouched: true,
    priceHint: null,
  }));

  const nonTipCharges: DiningFormChargeRow[] = [];
  let tipMode: TipMode = 'none';
  let tipPercent: number | null = null;
  let tipAmountDollars: number | null = null;
  let tipExtracted = false;

  for (const charge of input.charges ?? []) {
    if (charge.kind === 'tip' && !tipExtracted) {
      tipExtracted = true;
      if (charge.ratePercent !== null && charge.ratePercent !== undefined) {
        const presets = TIP_PRESETS[input.orderType];
        if (presets.includes(charge.ratePercent) && charge.ratePercent > 0) {
          tipMode = 'preset';
          tipPercent = charge.ratePercent;
        } else if (charge.ratePercent === 0 && presets.includes(0)) {
          tipMode = 'none';
          tipPercent = null;
        } else {
          tipMode = 'custom_percent';
          tipPercent = charge.ratePercent;
        }
      } else if (charge.amountCents > 0) {
        tipMode = 'custom_amount';
        tipAmountDollars = fromCents(charge.amountCents);
      }
      continue;
    }

    nonTipCharges.push({
      key: allocateDiningRowKey(),
      kind: charge.kind,
      label: charge.label ?? '',
      amountDollars: fromCents(charge.amountCents),
      ratePercent: charge.ratePercent ?? null,
      amountMode:
        charge.ratePercent !== null && charge.ratePercent !== undefined && charge.ratePercent > 0
          ? 'percent'
          : 'amount',
      suggested: false,
    });
  }

  const isManual =
    items.length === 0 &&
    nonTipCharges.length === 0 &&
    !tipExtracted &&
    input.totalCents !== null &&
    input.totalCents !== undefined;

  return {
    restaurantId: input.restaurantId ?? null,
    restaurantName: input.restaurantName ?? '',
    orderType: input.orderType,
    orderTypeTouched: true,
    deliveryProviderId: input.deliveryProviderId ?? null,
    isDirectDelivery: Boolean(input.isDirectDelivery),
    items,
    charges:
      nonTipCharges.length > 0
        ? nonTipCharges
        : nonTipSuggestedKinds(input.orderType).map((kind) => createBlankChargeRow(kind, true)),
    tipMode,
    tipPercent,
    tipAmountDollars,
    manualTotalDollars: isManual ? fromCents(input.totalCents) : null,
    receiptPhotoId: input.receiptPhotoId ?? null,
    source: input.source ?? 'manual',
    notes: input.notes ?? '',
    touched: true,
  };
}

function activeItemsFromState(state: DiningFormState): DiningOrderItemDTO[] {
  return state.items
    .filter((row) => row.name.trim().length > 0)
    .map((row) => ({
      ...(row.dishId ? { dishId: row.dishId } : {}),
      name: row.name.trim(),
      unitPriceCents: Math.max(0, toCents(row.unitPriceDollars)),
      quantity: Math.min(99, Math.max(1, Math.round(row.quantity || 1))),
    }));
}

export function computeChargeAmountCents(
  row: Pick<DiningFormChargeRow, 'amountDollars' | 'ratePercent' | 'amountMode'>,
  subtotalCents: number,
): number {
  if (row.amountMode === 'percent') {
    const pct = row.ratePercent ?? 0;
    if (pct <= 0 || subtotalCents <= 0) return 0;
    return Math.round((subtotalCents * pct) / 100);
  }
  return Math.max(0, toCents(row.amountDollars));
}

function activeNonTipChargesFromState(
  state: DiningFormState,
  subtotalCents: number,
): DiningOrderChargeDTO[] {
  return state.charges
    .map((row) => {
      const amountCents = computeChargeAmountCents(row, subtotalCents);
      return {
        row,
        amountCents,
      };
    })
    .filter(({ amountCents }) => amountCents > 0)
    .map(({ row, amountCents }) => ({
      kind: row.kind,
      label: row.label.trim() || null,
      amountCents,
      ratePercent: row.amountMode === 'percent' ? (row.ratePercent ?? null) : null,
    }));
}

export function computeDiningFormTotals(state: DiningFormState): DiningFormComputedTotals {
  const activeItems = activeItemsFromState(state);
  const itemsSubtotalCents = activeItems.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  const nonTipCharges = activeNonTipChargesFromState(state, itemsSubtotalCents);

  const basisCents = tipBasisCents(activeItems, nonTipCharges);
  let tipCents = 0;
  if (state.tipMode === 'preset' || state.tipMode === 'custom_percent') {
    const pct = state.tipPercent ?? 0;
    if (pct > 0) {
      tipCents = tipFromPercent(basisCents, pct);
    }
  } else if (state.tipMode === 'custom_amount') {
    tipCents = Math.max(0, toCents(state.tipAmountDollars));
  }

  const allCharges: DiningOrderChargeDTO[] =
    tipCents > 0
      ? [
          ...nonTipCharges,
          {
            kind: 'tip',
            label: null,
            amountCents: tipCents,
            ratePercent:
              state.tipMode === 'preset' || state.tipMode === 'custom_percent'
                ? (state.tipPercent ?? null)
                : null,
          },
        ]
      : nonTipCharges;

  const isTotalOnlyMode = activeItems.length === 0 && allCharges.length === 0;
  const manualTotalCents =
    isTotalOnlyMode && state.manualTotalDollars !== null && state.manualTotalDollars >= 0
      ? toCents(state.manualTotalDollars)
      : null;

  const computed = computeTotals(activeItems, allCharges, manualTotalCents);

  const taxCents = nonTipCharges
    .filter((c) => c.kind === 'tax')
    .reduce((sum, c) => sum + c.amountCents, 0);

  const feesCents = nonTipCharges
    .filter((c) => c.kind !== 'tax')
    .reduce(
      (sum, c) => sum + (NEGATIVE_CHARGE_KINDS.has(c.kind) ? -c.amountCents : c.amountCents),
      0,
    );

  return {
    subtotalCents: computed.subtotalCents,
    feesCents,
    taxCents,
    tipBasisCents: basisCents,
    tipCents,
    chargesCents: computed.chargesCents,
    totalCents: computed.totalCents,
    isTotalManual: computed.isTotalManual,
    isTotalOnlyMode,
  };
}

export function toDiningOrderInput(state: DiningFormState): DiningOrderInput {
  const items = activeItemsFromState(state);
  const itemsSubtotalCents = items.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  const nonTipCharges = activeNonTipChargesFromState(state, itemsSubtotalCents);
  const totals = computeDiningFormTotals(state);

  const charges: DiningOrderChargeDTO[] =
    totals.tipCents > 0
      ? [
          ...nonTipCharges,
          {
            kind: 'tip',
            label: null,
            amountCents: totals.tipCents,
            ratePercent:
              state.tipMode === 'preset' || state.tipMode === 'custom_percent'
                ? (state.tipPercent ?? null)
                : null,
          },
        ]
      : nonTipCharges;

  const payload: DiningOrderInput = {
    restaurantId: state.restaurantId ?? null,
    restaurantName: state.restaurantName.trim(),
    orderType: state.orderType,
    deliveryProviderId:
      state.orderType === 'delivery' && !state.isDirectDelivery
        ? (state.deliveryProviderId ?? null)
        : null,
    isDirectDelivery: state.orderType === 'delivery' ? Boolean(state.isDirectDelivery) : false,
    items,
    charges,
    receiptPhotoId: state.receiptPhotoId ?? null,
    source: state.source,
    notes: state.notes.trim() || null,
  };

  if (items.length === 0 && charges.length === 0 && state.manualTotalDollars !== null) {
    payload.totalCents = Math.max(0, toCents(state.manualTotalDollars));
  }

  return payload;
}

export function switchFormOrderType(
  state: DiningFormState,
  nextOrderType: OrderType,
  dishesCatalog: readonly RestaurantDishDTO[] = [],
  userInitiated = true,
): DiningFormState {
  if (state.orderType === nextOrderType) {
    return userInitiated && !state.orderTypeTouched
      ? { ...state, orderTypeTouched: true, touched: true }
      : state;
  }

  // Keep any charge row that has an amount, a custom label, or was manually added.
  const keptCharges = state.charges.filter((row) => {
    const hasAmount = row.amountDollars !== null && row.amountDollars > 0;
    const hasLabel = row.label.trim().length > 0;
    return !row.suggested || hasAmount || hasLabel;
  });

  const existingKinds = new Set(keptCharges.map((row) => row.kind));
  const nextSuggested = nonTipSuggestedKinds(nextOrderType)
    .filter((kind) => !existingKinds.has(kind))
    .map((kind) => createBlankChargeRow(kind, true));

  // Preserve order: keep filled/custom rows in place and append missing suggested rows cleanly.
  const charges = [...keptCharges, ...nextSuggested];

  const dishMap = new Map(dishesCatalog.map((d) => [d.id, d]));
  const items = state.items.map((row) => {
    if (!row.dishId) return row;
    const dish = dishMap.get(row.dishId);
    if (!dish) return row;

    const hint = findDishPriceHint(dish, nextOrderType);
    if (row.priceTouched) {
      return { ...row, priceHint: hint };
    }
    if (hint?.sameType) {
      return { ...row, unitPriceDollars: fromCents(hint.priceCents), priceHint: hint };
    }
    return { ...row, unitPriceDollars: null, priceHint: hint };
  });

  let tipMode = state.tipMode;
  const tipPercent = state.tipPercent;
  if (tipMode === 'preset' && tipPercent !== null) {
    const nextPresets = TIP_PRESETS[nextOrderType];
    if (!nextPresets.includes(tipPercent)) {
      tipMode = 'custom_percent';
    }
  }

  return {
    ...state,
    orderType: nextOrderType,
    orderTypeTouched: userInitiated ? true : state.orderTypeTouched,
    items,
    charges,
    tipMode,
    tipPercent,
    touched: userInitiated ? true : state.touched,
  };
}

export function hasDiningUserEntries(state: DiningFormState): boolean {
  if (state.restaurantName.trim().length > 0) return true;
  if (state.items.some((r) => r.name.trim().length > 0 || (r.unitPriceDollars ?? 0) > 0)) {
    return true;
  }
  if (state.charges.some((r) => (r.amountDollars ?? 0) > 0 || r.label.trim().length > 0)) {
    return true;
  }
  if (state.tipMode !== 'none') return true;
  if (state.manualTotalDollars !== null && state.manualTotalDollars > 0) return true;
  if (state.notes.trim().length > 0) return true;
  return false;
}

export function snapshotDiningForm(state: DiningFormState): DiningFormSnapshot {
  return {
    restaurantId: state.restaurantId,
    restaurantName: state.restaurantName,
    orderType: state.orderType,
    orderTypeTouched: state.orderTypeTouched,
    deliveryProviderId: state.deliveryProviderId ?? null,
    isDirectDelivery: Boolean(state.isDirectDelivery),
    items: state.items.map((item) => ({
      ...item,
      priceHint: item.priceHint ? { ...item.priceHint } : item.priceHint,
    })),
    charges: state.charges.map((charge) => ({ ...charge })),
    tipMode: state.tipMode,
    tipPercent: state.tipPercent,
    tipAmountDollars: state.tipAmountDollars,
    manualTotalDollars: state.manualTotalDollars,
    receiptPhotoId: state.receiptPhotoId,
    source: state.source,
    notes: state.notes,
    touched: state.touched,
  };
}

export function restoreDiningForm(snapshot: DiningFormSnapshot): DiningFormState {
  return {
    restaurantId: snapshot.restaurantId,
    restaurantName: snapshot.restaurantName,
    orderType: snapshot.orderType,
    orderTypeTouched: snapshot.orderTypeTouched,
    deliveryProviderId: snapshot.deliveryProviderId ?? null,
    isDirectDelivery: Boolean(snapshot.isDirectDelivery),
    items: snapshot.items.map((item) => ({
      ...item,
      priceHint: item.priceHint ? { ...item.priceHint } : item.priceHint,
    })),
    charges: snapshot.charges.map((charge) => ({ ...charge })),
    tipMode: snapshot.tipMode,
    tipPercent: snapshot.tipPercent,
    tipAmountDollars: snapshot.tipAmountDollars,
    manualTotalDollars: snapshot.manualTotalDollars,
    receiptPhotoId: snapshot.receiptPhotoId,
    source: snapshot.source,
    notes: snapshot.notes,
    touched: snapshot.touched,
  };
}

export function applyDiningSuggestion(
  state: DiningFormState,
  suggestion: DiningReceiptSuggestionDTO,
  mode: 'fillEmpty' | 'replace',
): ApplyDiningSuggestionResult {
  const snapshot = snapshotDiningForm(state);
  let next: DiningFormState = restoreDiningForm(snapshot);
  const lowConfidence: string[] = [];
  let filled = 0;

  // 1. Order type (apply before charges & tip presets so suggestions match the receipt context)
  if (
    suggestion.orderType.value &&
    suggestion.orderType.confidence >= MIN_SUGGESTION_CONFIDENCE &&
    (mode === 'replace' || !next.orderTypeTouched)
  ) {
    next = switchFormOrderType(next, suggestion.orderType.value, [], false);
    filled += 1;
    if (suggestion.orderType.confidence < LOW_SUGGESTION_CONFIDENCE) {
      lowConfidence.push('orderType');
    }
  }

  // 2. Restaurant
  const suggestedRestaurantName =
    suggestion.restaurant.matchedName?.trim() || suggestion.restaurant.rawName?.trim() || '';
  if (
    suggestedRestaurantName.length > 0 &&
    suggestion.restaurant.confidence >= MIN_SUGGESTION_CONFIDENCE &&
    (mode === 'replace' || next.restaurantName.trim().length === 0)
  ) {
    next.restaurantId = suggestion.restaurant.matchedRestaurantId ?? null;
    next.restaurantName = suggestedRestaurantName;
    filled += 1;
    if (suggestion.restaurant.confidence < LOW_SUGGESTION_CONFIDENCE) {
      lowConfidence.push('restaurant');
    }
  }

  // 3. Items
  const validItems = suggestion.items.filter(
    (item) => item.confidence >= MIN_SUGGESTION_CONFIDENCE && item.name.trim().length > 0,
  );
  const hasExistingItems = next.items.some(
    (row) =>
      row.name.trim().length > 0 || (row.unitPriceDollars !== null && row.unitPriceDollars > 0),
  );
  if (validItems.length > 0 && (mode === 'replace' || !hasExistingItems)) {
    next.items = validItems.map((item, index) => {
      if (item.confidence < LOW_SUGGESTION_CONFIDENCE) {
        lowConfidence.push(`item:${index}`);
      }
      filled += 1;
      return {
        key: allocateDiningRowKey(),
        dishId: item.matchedDishId ?? null,
        name: item.name.trim(),
        quantity: Math.min(99, Math.max(1, Math.round(item.quantity || 1))),
        unitPriceDollars: fromCents(item.unitPriceCents),
        priceTouched: true,
        priceHint: null,
      };
    });
  } else if (mode === 'replace' && validItems.length === 0) {
    next.items = [];
  }

  // 4. Charges (non-tip) and tip
  const validCharges = suggestion.charges.filter(
    (charge) => charge.confidence >= MIN_SUGGESTION_CONFIDENCE && charge.amountCents > 0,
  );
  const nonTipSuggestions = validCharges.filter((c) => c.kind !== 'tip');
  const tipSuggestion = validCharges.find((c) => c.kind === 'tip') ?? null;

  if (mode === 'replace') {
    next.charges = nonTipSuggestions.map((charge) => {
      const rowKey = allocateDiningRowKey();
      if (charge.confidence < LOW_SUGGESTION_CONFIDENCE) {
        lowConfidence.push(`charge:${charge.kind}`);
        lowConfidence.push(`charge:${rowKey}`);
      }
      filled += 1;
      return {
        key: rowKey,
        kind: charge.kind,
        label: charge.label?.trim() ?? '',
        amountDollars: fromCents(charge.amountCents),
        ratePercent: charge.ratePercent ?? null,
        suggested: false,
      };
    });
  } else {
    const updatedCharges = [...next.charges];
    for (const charge of nonTipSuggestions) {
      const blankMatchIdx = updatedCharges.findIndex(
        (row) =>
          row.kind === charge.kind &&
          (row.amountDollars === null || row.amountDollars === 0) &&
          row.label.trim().length === 0,
      );
      if (blankMatchIdx >= 0) {
        const target = updatedCharges[blankMatchIdx];
        updatedCharges[blankMatchIdx] = {
          ...target,
          label: charge.label?.trim() ?? '',
          amountDollars: fromCents(charge.amountCents),
          ratePercent: charge.ratePercent ?? null,
          suggested: false,
        };
        if (charge.confidence < LOW_SUGGESTION_CONFIDENCE) {
          lowConfidence.push(`charge:${charge.kind}`);
          lowConfidence.push(`charge:${target.key}`);
        }
        filled += 1;
      } else {
        const existingSameKindWithLabel =
          charge.label?.trim() &&
          updatedCharges.some(
            (row) =>
              row.kind === charge.kind &&
              row.label.trim().toLowerCase() === charge.label!.trim().toLowerCase() &&
              (row.amountDollars ?? 0) > 0,
          );
        const existingSameKindNoLabel =
          !charge.label?.trim() &&
          charge.kind !== 'tax' &&
          charge.kind !== 'other' &&
          updatedCharges.some((row) => row.kind === charge.kind && (row.amountDollars ?? 0) > 0);
        if (!existingSameKindWithLabel && !existingSameKindNoLabel) {
          const rowKey = allocateDiningRowKey();
          updatedCharges.push({
            key: rowKey,
            kind: charge.kind,
            label: charge.label?.trim() ?? '',
            amountDollars: fromCents(charge.amountCents),
            ratePercent: charge.ratePercent ?? null,
            suggested: false,
          });
          if (charge.confidence < LOW_SUGGESTION_CONFIDENCE) {
            lowConfidence.push(`charge:${charge.kind}`);
            lowConfidence.push(`charge:${rowKey}`);
          }
          filled += 1;
        }
      }
    }
    next.charges = updatedCharges;
  }

  if (tipSuggestion && (mode === 'replace' || next.tipMode === 'none')) {
    if (tipSuggestion.ratePercent !== null && tipSuggestion.ratePercent !== undefined) {
      const presets = TIP_PRESETS[next.orderType];
      if (presets.includes(tipSuggestion.ratePercent) && tipSuggestion.ratePercent > 0) {
        next.tipMode = 'preset';
        next.tipPercent = tipSuggestion.ratePercent;
      } else if (tipSuggestion.ratePercent === 0 && presets.includes(0)) {
        next.tipMode = 'none';
        next.tipPercent = null;
      } else {
        next.tipMode = 'custom_percent';
        next.tipPercent = tipSuggestion.ratePercent;
      }
      next.tipAmountDollars = null;
    } else {
      next.tipMode = 'custom_amount';
      next.tipPercent = null;
      next.tipAmountDollars = fromCents(tipSuggestion.amountCents);
    }
    filled += 1;
    if (tipSuggestion.confidence < LOW_SUGGESTION_CONFIDENCE) {
      lowConfidence.push('tip');
    }
  } else if (mode === 'replace' && !tipSuggestion) {
    next.tipMode = 'none';
    next.tipPercent = null;
    next.tipAmountDollars = null;
  }

  // 5. Fallback manual total when no items and no charges could be read
  const hasAnyItem = next.items.some((r) => r.name.trim().length > 0);
  const hasAnyCharge = next.charges.some((r) => (r.amountDollars ?? 0) > 0);
  if (
    !hasAnyItem &&
    !hasAnyCharge &&
    next.tipMode === 'none' &&
    suggestion.printed.totalCents !== null &&
    (mode === 'replace' || next.manualTotalDollars === null)
  ) {
    next.manualTotalDollars = fromCents(suggestion.printed.totalCents);
    filled += 1;
  }

  next.source = 'receipt_scan';
  return {
    next,
    filled,
    lowConfidence: [...new Set(lowConfidence)],
    snapshot,
  };
}
