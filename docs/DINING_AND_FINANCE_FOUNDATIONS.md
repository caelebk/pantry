# Dining and Finance Foundations

This document captures the schema, money invariants, snapshot semantics, and future finance-tracker integration established by the Dining Orders redesign (`backend/migrations/0034_dining_orders.sql`).

For UI and visual rules, see [DESIGN.md](../DESIGN.md). For product context, see [PRODUCT.md](../PRODUCT.md).

---

## 1. Data Model

Dining orders are modeled as their own aggregate (`dining_orders`) linked 1:1 to a `meal_plans` calendar slot. Saved restaurants and dishes belong to a kitchen workspace (`kitchen_id`), and dish prices remember the **last price paid per order type** (`restaurant`, `takeout`, `delivery`) rather than maintaining a static menu.

```mermaid
erDiagram
    meal_plans ||--o| dining_orders : "meal_plan_id (UNIQUE, ON DELETE CASCADE)"
    restaurants ||--o{ restaurant_dishes : "restaurant_id (ON DELETE CASCADE)"
    restaurant_dishes ||--o{ restaurant_dish_prices : "dish_id (ON DELETE CASCADE)"
    restaurants o|--o{ dining_orders : "restaurant_id (ON DELETE SET NULL)"
    dining_orders ||--o{ dining_order_items : "order_id (ON DELETE CASCADE)"
    dining_orders ||--o{ dining_order_charges : "order_id (ON DELETE CASCADE)"
    restaurant_dishes o|--o{ dining_order_items : "dish_id (ON DELETE SET NULL)"

    meal_plans {
        TEXT id PK
        TEXT kitchen_id FK
        TEXT planned_date
        TEXT meal_type
        INTEGER cooked "0 = planned/estimate, 1 = eaten/actual"
    }

    restaurants {
        TEXT id PK
        TEXT kitchen_id FK
        TEXT name
        TEXT archived_at
        TEXT created_by FK
        TEXT updated_by FK
    }

    restaurant_dishes {
        TEXT id PK
        TEXT restaurant_id FK
        TEXT kitchen_id FK
        TEXT name
        TEXT name_normalized "UNIQUE with restaurant_id"
        TEXT archived_at
    }

    restaurant_dish_prices {
        TEXT dish_id PK, FK
        TEXT order_type PK "restaurant | takeout | delivery"
        INTEGER price_cents ">= 0"
        TEXT updated_at
    }

    dining_orders {
        TEXT id PK
        TEXT kitchen_id FK
        TEXT meal_plan_id UK, FK
        TEXT restaurant_id FK
        TEXT restaurant_name "snapshot"
        TEXT order_type "restaurant | takeout | delivery"
        TEXT ordered_on "YYYY-MM-DD, mirrors meal_plans.planned_date"
        INTEGER subtotal_cents ">= 0"
        INTEGER charges_cents "may be negative (discounts)"
        INTEGER total_cents ">= 0"
        INTEGER is_total_manual "1 = total-only order"
        TEXT currency "default 'USD'"
        TEXT receipt_photo_id FK "media_assets(id), ON DELETE SET NULL"
        TEXT source "manual | receipt_scan"
        TEXT notes
    }

    dining_order_items {
        TEXT id PK
        TEXT order_id FK
        TEXT kitchen_id FK
        TEXT dish_id FK
        TEXT name "snapshot"
        INTEGER unit_price_cents ">= 0"
        INTEGER quantity "1..99"
        INTEGER sort_order
    }

    dining_order_charges {
        TEXT id PK
        TEXT order_id FK
        TEXT kitchen_id FK
        TEXT kind "tax | tip | delivery_fee | service_fee | small_order_fee | bag_fee | utensil_fee | discount | adjustment | other"
        TEXT label "e.g. GST, PST, Receipt adjustment"
        INTEGER amount_cents ">= 0; sign derived from kind"
        REAL rate_percent "0..100 or NULL"
        INTEGER sort_order
    }
```

### Legacy note

`meal_plans.restaurant_id` is retained as `NULL` because SQLite cannot drop a column referenced by a foreign key without rebuilding `meal_plans` (which would trigger `cooking_logs` `ON DELETE SET NULL`). It is tracked in the Known-Debt Register in [AGENTS.md](../.agents/AGENTS.md).

---

## 2. Money Rules

Both backend (`backend/src/utils/money.ts`) and frontend (`frontend/src/app/utility/dining.ts`) enforce identical rules:

1. **Integer cents only:** All monetary columns and DTO fields store non-negative integers in minor units (`*_cents`). Floating-point dollars are never persisted.
2. **Server-owned totals:** On create and update, the server recomputes `subtotal_cents`, `charges_cents`, and `total_cents`. Any client-supplied `totalCents` is ignored whenever the order has at least one item or charge.
3. **Total-only orders:** `is_total_manual = 1` is permitted only when the order has **0 items and 0 charges**.
4. **Signed charges:** `amount_cents` is always stored as a non-negative integer (`>= 0`). Its sign is derived from `kind`:
   - `NEGATIVE_KINDS = { 'discount' }` contributes `-amount_cents`.
   - All other kinds (including `adjustment`) contribute `+amount_cents`. Negative receipt adjustments are stored as `kind = 'discount'`.
5. **Tip basis:** Tip percentages are calculated on the **pre-tax subtotal minus discounts**, never on taxes or fees:

```ts
signed(c) = c.kind === 'discount' ? -c.amountCents : c.amountCents;
subtotalCents = sum(item.unitPriceCents * item.quantity);
chargesCents = sum(signed(charge));
totalCents = isTotalManual ? input.totalCents : Math.max(0, subtotalCents + chargesCents);

tipBasisCents = Math.max(0, subtotalCents - sum(discount.amountCents));
tipFromPercent(pct) = Math.round((tipBasisCents * pct) / 100);
```

6. **Currency readiness:** Dining inputs read a single `APP_CURRENCY` constant (`'USD'`) and persist `currency` on every `dining_orders` row so switching to `CAD` or adding a kitchen-level currency setting later requires no schema change.

---

## 3. Snapshot Rule

Every order copies historical display values onto the order itself:

- `dining_orders.restaurant_name` snapshots the restaurant name at save time.
- `dining_order_items.name` and `dining_order_items.unit_price_cents` snapshot each dish's name and price at save time.

Renaming or archiving a restaurant or dish (setting `archived_at`) never mutates past orders. Foreign keys (`restaurant_id`, `dish_id`) use `ON DELETE SET NULL` so hard deletion of unreferenced or cleaned-up catalog rows preserves ledger history.

---

## 4. Estimate vs. Actual

For dining meals, `meal_plans.cooked` means **"eaten"**:

| State | Meaning | Meal planner display | Finance tracker |
| :--- | :--- | :--- | :--- |
| `cooked = 0` | Planned meal (**estimate**) | `Est. $45.00` (no status pill) | Excluded |
| `cooked = 1` | Consumed meal (**actual spend**) | `$47.20` with neutral `Eaten` status | Included |

Planner pages never display budget roll-ups; only individual per-meal totals appear.

---

## 5. Receipt Photo Retention

When an order is populated via the receipt scanner (`POST /api/v1/ai/parse-dining-receipt`):

- The uploaded image is stored as a kitchen-scoped `media_assets` record and linked via `dining_orders.receipt_photo_id` (`ON DELETE SET NULL`).
- `dining_orders.source` is recorded as `'receipt_scan'` (versus `'manual'` for hand-entered orders).
- AI parsing returns a suggestion only and never writes to the database directly. Any mismatch between the printed receipt total and the computed total can be resolved with an explicit `"Receipt adjustment"` charge (`adjustment` or `discount`).

---

## 6. Future Finance Tracker (`expenses` View Sketch)

When a future `grocery_purchases` table records actual grocery receipts, dining spend and grocery spend can be unified under a single read-only SQL view:

```sql
-- Future view once grocery_purchases exists:
CREATE VIEW expenses AS
SELECT
  'dining' AS source,
  d.id,
  d.kitchen_id,
  d.ordered_on AS spent_on,
  d.total_cents,
  d.currency,
  d.restaurant_name AS merchant
FROM dining_orders d
JOIN meal_plans m ON m.id = d.meal_plan_id
WHERE m.cooked = 1

UNION ALL

SELECT
  'grocery' AS source,
  g.id,
  g.kitchen_id,
  g.purchased_on AS spent_on,
  g.total_cents,
  g.currency,
  g.store_name AS merchant
FROM grocery_purchases g;
```

> **Note:** `shopping_list_items.estimated_price` represents a **plan**, not actual spend, and must not be unioned into `expenses`. Only actual `dining_orders` (where `meal_plans.cooked = 1`) and future confirmed `grocery_purchases` receipts belong in the ledger.
