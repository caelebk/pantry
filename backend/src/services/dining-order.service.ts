import type { Database } from '@db/sqlite';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  ChargeKind,
  DiningOrderChargeDTO,
  DiningOrderDTO,
  DiningOrderInput,
  DiningOrderItemDTO,
  DiningOrderSource,
  OrderType,
} from '../models/data-models/dining.model.ts';
import { APP_CURRENCY, computeTotals } from '../utils/money.ts';
import { upsertLastPaidProviderFee } from './delivery-provider.service.ts';
import {
  upsertDishByName,
  upsertDishPrice,
  upsertDishProviderPrice,
} from './restaurant-dish.service.ts';
import { restaurantService } from './restaurant.service.ts';

export interface DiningOrderRow {
  id: string;
  kitchen_id: string;
  meal_plan_id: string;
  restaurant_id: string | null;
  restaurant_name: string;
  order_type: OrderType;
  delivery_provider_id: string | null;
  delivery_provider_name?: string | null;
  is_direct_delivery: number;
  ordered_on: string;
  subtotal_cents: number;
  charges_cents: number;
  total_cents: number;
  is_total_manual: number;
  currency: string;
  receipt_photo_id: string | null;
  source: DiningOrderSource;
  notes: string | null;
}

interface DiningOrderItemRow {
  id: string;
  order_id: string;
  dish_id: string | null;
  name: string;
  unit_price_cents: number;
  quantity: number;
  sort_order: number;
}

interface DiningOrderChargeRow {
  id: string;
  order_id: string;
  kind: ChargeKind;
  label: string | null;
  amount_cents: number;
  rate_percent: number | null;
  sort_order: number;
}

const CHUNK_SIZE = 500;

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/** Batch-loads items and charges for the given dining order IDs within a kitchen. */
export function loadOrderChildren(
  db: Database,
  kitchenId: string,
  orderIds: string[],
): {
  itemsByOrder: Map<string, DiningOrderItemDTO[]>;
  chargesByOrder: Map<string, DiningOrderChargeDTO[]>;
} {
  const itemsByOrder = new Map<string, DiningOrderItemDTO[]>();
  const chargesByOrder = new Map<string, DiningOrderChargeDTO[]>();
  if (orderIds.length === 0) return { itemsByOrder, chargesByOrder };

  for (let i = 0; i < orderIds.length; i += CHUNK_SIZE) {
    const chunk = orderIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');

    const itemRows = db.prepare(
      `SELECT id, order_id, dish_id, name, unit_price_cents, quantity, sort_order
       FROM dining_order_items
       WHERE kitchen_id = ? AND order_id IN (${placeholders})
       ORDER BY order_id ASC, sort_order ASC`,
    ).all(kitchenId, ...chunk) as DiningOrderItemRow[];

    for (const row of itemRows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push({
        id: row.id,
        dishId: row.dish_id,
        name: row.name,
        unitPriceCents: row.unit_price_cents,
        quantity: row.quantity,
      });
      itemsByOrder.set(row.order_id, list);
    }

    const chargeRows = db.prepare(
      `SELECT id, order_id, kind, label, amount_cents, rate_percent, sort_order
       FROM dining_order_charges
       WHERE kitchen_id = ? AND order_id IN (${placeholders})
       ORDER BY order_id ASC, sort_order ASC`,
    ).all(kitchenId, ...chunk) as DiningOrderChargeRow[];

    for (const row of chargeRows) {
      const list = chargesByOrder.get(row.order_id) ?? [];
      list.push({
        id: row.id,
        kind: row.kind,
        label: row.label,
        amountCents: row.amount_cents,
        ratePercent: row.rate_percent,
      });
      chargesByOrder.set(row.order_id, list);
    }
  }

  return { itemsByOrder, chargesByOrder };
}

/** Maps a dining_orders row and its children into a DiningOrderDTO. */
export function mapDiningOrderRow(
  row: DiningOrderRow,
  items: DiningOrderItemDTO[],
  charges: DiningOrderChargeDTO[],
): DiningOrderDTO {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    restaurantName: row.restaurant_name,
    orderType: row.order_type,
    deliveryProviderId: row.delivery_provider_id ?? null,
    deliveryProviderName: row.delivery_provider_name ?? null,
    isDirectDelivery: Boolean(row.is_direct_delivery),
    orderedOn: row.ordered_on,
    items,
    charges,
    subtotalCents: row.subtotal_cents,
    chargesCents: row.charges_cents,
    totalCents: row.total_cents,
    isTotalManual: Boolean(row.is_total_manual),
    currency: row.currency,
    receiptPhotoId: row.receipt_photo_id,
    source: row.source,
    notes: row.notes,
  };
}

export class DiningOrderService {
  /**
   * Upserts the dining order for a meal plan slot.
   * Designed to be invoked inside the meal plan's SQLite transaction.
   */
  upsertForMealPlan(
    mealPlanId: string,
    kitchenId: string,
    userId: string,
    input: DiningOrderInput,
    plannedDate: string,
  ): DiningOrderDTO {
    const db = getDB();

    const receiptPhotoId = input.receiptPhotoId ?? null;
    if (receiptPhotoId) {
      const media = db.prepare(
        'SELECT id FROM media_assets WHERE id = ? AND kitchen_id = ?',
      ).get(receiptPhotoId, kitchenId) as { id: string } | undefined;
      if (!media) {
        throw new AppError(404, 'Receipt photo not found.');
      }
    }

    const inputRestaurantName = normalizeName(input.restaurantName || '');
    let restaurantId: string;
    let restaurantNameSnapshot: string;

    if (input.restaurantId) {
      const existingRestaurant = db.prepare(
        'SELECT id, name FROM restaurants WHERE id = ? AND kitchen_id = ?',
      ).get(input.restaurantId, kitchenId) as { id: string; name: string } | undefined;
      if (!existingRestaurant) {
        throw new AppError(404, 'Restaurant not found.');
      }
      restaurantId = existingRestaurant.id;
      restaurantNameSnapshot = inputRestaurantName || existingRestaurant.name;
    } else {
      const upserted = restaurantService.upsertByName(inputRestaurantName, kitchenId, userId);
      if (!upserted) {
        throw new AppError(400, 'Restaurant name is required.');
      }
      restaurantId = upserted.id;
      restaurantNameSnapshot = inputRestaurantName || upserted.name;
    }

    const rawItems = input.items ?? [];
    const resolvedItems: Array<{
      id: string;
      dishId: string;
      name: string;
      unitPriceCents: number;
      quantity: number;
    }> = [];

    for (const item of rawItems) {
      const itemName = normalizeName(item.name || '');
      let dishId: string;

      if (item.dishId) {
        const existingDish = db.prepare(
          `SELECT id FROM restaurant_dishes
           WHERE id = ? AND restaurant_id = ? AND kitchen_id = ?`,
        ).get(item.dishId, restaurantId, kitchenId) as { id: string } | undefined;
        if (!existingDish) {
          throw new AppError(404, 'Dish not found for this restaurant.');
        }
        dishId = existingDish.id;
      } else {
        dishId = upsertDishByName(db, restaurantId, kitchenId, itemName).id;
      }

      resolvedItems.push({
        id: crypto.randomUUID(),
        dishId,
        name: itemName,
        unitPriceCents: item.unitPriceCents,
        quantity: item.quantity,
      });
    }

    const rawCharges = input.charges ?? [];
    const resolvedCharges: Array<{
      id: string;
      kind: ChargeKind;
      label: string | null;
      amountCents: number;
      ratePercent: number | null;
    }> = rawCharges.map((charge) => ({
      id: crypto.randomUUID(),
      kind: charge.kind,
      label: charge.label?.trim() || null,
      amountCents: charge.amountCents,
      ratePercent: charge.ratePercent ?? null,
    }));

    const totals = computeTotals(resolvedItems, resolvedCharges, input.totalCents);
    const source: DiningOrderSource = input.source ?? 'manual';
    const notes = input.notes ?? null;

    let deliveryProviderId: string | null = null;
    let deliveryProviderName: string | null = null;
    let isDirectDelivery = false;

    if (input.orderType === 'delivery') {
      isDirectDelivery = Boolean(input.isDirectDelivery);
      if (!isDirectDelivery && input.deliveryProviderId) {
        const provider = db.prepare(
          'SELECT id, name FROM delivery_providers WHERE id = ? AND kitchen_id = ?',
        ).get(input.deliveryProviderId, kitchenId) as { id: string; name: string } | undefined;
        if (!provider) {
          throw new AppError(404, 'Delivery provider not found.');
        }
        deliveryProviderId = provider.id;
        deliveryProviderName = provider.name;
      }
    }

    const existingOrder = db.prepare(
      'SELECT id FROM dining_orders WHERE meal_plan_id = ? AND kitchen_id = ?',
    ).get(mealPlanId, kitchenId) as { id: string } | undefined;

    const orderId = existingOrder?.id ?? crypto.randomUUID();

    if (existingOrder) {
      db.prepare(
        `UPDATE dining_orders
         SET restaurant_id = ?, restaurant_name = ?, order_type = ?,
             delivery_provider_id = ?, is_direct_delivery = ?,
             ordered_on = ?, subtotal_cents = ?, charges_cents = ?, total_cents = ?,
             is_total_manual = ?, currency = ?, receipt_photo_id = ?, source = ?, notes = ?,
             updated_by = ?, updated_at = datetime('now')
         WHERE id = ? AND kitchen_id = ?`,
      ).run(
        restaurantId,
        restaurantNameSnapshot,
        input.orderType,
        deliveryProviderId,
        isDirectDelivery ? 1 : 0,
        plannedDate,
        totals.subtotalCents,
        totals.chargesCents,
        totals.totalCents,
        totals.isTotalManual ? 1 : 0,
        APP_CURRENCY,
        receiptPhotoId,
        source,
        notes,
        userId,
        orderId,
        kitchenId,
      );
    } else {
      db.prepare(
        `INSERT INTO dining_orders (
           id, kitchen_id, meal_plan_id, restaurant_id, restaurant_name, order_type,
           delivery_provider_id, is_direct_delivery,
           ordered_on, subtotal_cents, charges_cents, total_cents, is_total_manual,
           currency, receipt_photo_id, source, notes, created_by, updated_by
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        orderId,
        kitchenId,
        mealPlanId,
        restaurantId,
        restaurantNameSnapshot,
        input.orderType,
        deliveryProviderId,
        isDirectDelivery ? 1 : 0,
        plannedDate,
        totals.subtotalCents,
        totals.chargesCents,
        totals.totalCents,
        totals.isTotalManual ? 1 : 0,
        APP_CURRENCY,
        receiptPhotoId,
        source,
        notes,
        userId,
        userId,
      );
    }

    db.prepare('DELETE FROM dining_order_items WHERE order_id = ? AND kitchen_id = ?').run(
      orderId,
      kitchenId,
    );
    if (resolvedItems.length > 0) {
      const insertItem = db.prepare(
        `INSERT INTO dining_order_items
           (id, order_id, kitchen_id, dish_id, name, unit_price_cents, quantity, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      resolvedItems.forEach((item, index) => {
        insertItem.run(
          item.id,
          orderId,
          kitchenId,
          item.dishId,
          item.name,
          item.unitPriceCents,
          item.quantity,
          index,
        );
      });
    }

    db.prepare('DELETE FROM dining_order_charges WHERE order_id = ? AND kitchen_id = ?').run(
      orderId,
      kitchenId,
    );
    if (resolvedCharges.length > 0) {
      const insertCharge = db.prepare(
        `INSERT INTO dining_order_charges
           (id, order_id, kitchen_id, kind, label, amount_cents, rate_percent, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      resolvedCharges.forEach((charge, index) => {
        insertCharge.run(
          charge.id,
          orderId,
          kitchenId,
          charge.kind,
          charge.label,
          charge.amountCents,
          charge.ratePercent,
          index,
        );
      });
    }

    // Update last-paid price memory for this order type (and provider if applicable) when price > 0
    for (const item of resolvedItems) {
      if (item.unitPriceCents > 0) {
        upsertDishPrice(db, item.dishId, input.orderType, item.unitPriceCents);
        if (input.orderType === 'delivery' && deliveryProviderId) {
          upsertDishProviderPrice(db, item.dishId, deliveryProviderId, item.unitPriceCents);
        }
      }
    }

    // Update last-paid delivery fee memory when saving a delivery order with a positive fee
    if (input.orderType === 'delivery') {
      const deliveryFeeCharge = resolvedCharges.find(
        (c) => c.kind === 'delivery_fee' && c.amountCents > 0,
      );
      if (deliveryProviderId && deliveryFeeCharge) {
        upsertLastPaidProviderFee(
          db,
          restaurantId,
          deliveryProviderId,
          kitchenId,
          deliveryFeeCharge.amountCents,
        );
      } else if (isDirectDelivery) {
        if (deliveryFeeCharge) {
          db.prepare(
            `UPDATE restaurants
             SET offers_direct_delivery = 1,
                 direct_delivery_fee_cents = ?,
                 updated_by = ?,
                 updated_at = datetime('now')
             WHERE id = ? AND kitchen_id = ?`,
          ).run(deliveryFeeCharge.amountCents, userId, restaurantId, kitchenId);
        } else {
          db.prepare(
            `UPDATE restaurants
             SET offers_direct_delivery = 1,
                 updated_by = ?,
                 updated_at = datetime('now')
             WHERE id = ? AND kitchen_id = ?`,
          ).run(userId, restaurantId, kitchenId);
        }
      }
    }

    return {
      id: orderId,
      restaurantId,
      restaurantName: restaurantNameSnapshot,
      orderType: input.orderType,
      deliveryProviderId,
      deliveryProviderName,
      isDirectDelivery,
      orderedOn: plannedDate,
      items: resolvedItems.map((item) => ({
        id: item.id,
        dishId: item.dishId,
        name: item.name,
        unitPriceCents: item.unitPriceCents,
        quantity: item.quantity,
      })),
      charges: resolvedCharges.map((charge) => ({
        id: charge.id,
        kind: charge.kind,
        label: charge.label,
        amountCents: charge.amountCents,
        ratePercent: charge.ratePercent,
      })),
      subtotalCents: totals.subtotalCents,
      chargesCents: totals.chargesCents,
      totalCents: totals.totalCents,
      isTotalManual: totals.isTotalManual,
      currency: APP_CURRENCY,
      receiptPhotoId,
      source,
      notes,
    };
  }

  deleteForMealPlan(mealPlanId: string, kitchenId: string): void {
    getDB().prepare(
      'DELETE FROM dining_orders WHERE meal_plan_id = ? AND kitchen_id = ?',
    ).run(mealPlanId, kitchenId);
  }

  syncOrderedOn(mealPlanId: string, kitchenId: string, plannedDate: string): void {
    getDB().prepare(
      `UPDATE dining_orders
       SET ordered_on = ?, updated_at = datetime('now')
       WHERE meal_plan_id = ? AND kitchen_id = ?`,
    ).run(plannedDate, mealPlanId, kitchenId);
  }

  /** Batch-loads dining orders keyed by meal_plan_id for the given kitchen. */
  loadByMealPlanIds(kitchenId: string, mealPlanIds: string[]): Map<string, DiningOrderDTO> {
    const result = new Map<string, DiningOrderDTO>();
    if (mealPlanIds.length === 0) return result;

    const db = getDB();
    const orderRows: DiningOrderRow[] = [];

    for (let i = 0; i < mealPlanIds.length; i += CHUNK_SIZE) {
      const chunk = mealPlanIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db.prepare(
        `SELECT o.*, dp.name AS delivery_provider_name
         FROM dining_orders o
         LEFT JOIN delivery_providers dp ON dp.id = o.delivery_provider_id AND dp.kitchen_id = o.kitchen_id
         WHERE o.kitchen_id = ? AND o.meal_plan_id IN (${placeholders})`,
      ).all(kitchenId, ...chunk) as DiningOrderRow[];
      orderRows.push(...rows);
    }

    if (orderRows.length === 0) return result;

    const { itemsByOrder, chargesByOrder } = loadOrderChildren(
      db,
      kitchenId,
      orderRows.map((row) => row.id),
    );

    for (const row of orderRows) {
      result.set(
        row.meal_plan_id,
        mapDiningOrderRow(
          row,
          itemsByOrder.get(row.id) ?? [],
          chargesByOrder.get(row.id) ?? [],
        ),
      );
    }

    return result;
  }
}

export const diningOrderService = new DiningOrderService();
