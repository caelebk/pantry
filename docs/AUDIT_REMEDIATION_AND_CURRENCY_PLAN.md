# Audit Remediation & Custom Kitchen Currency Plan

This plan captures all verified findings from the 2027-01-02 repository audit together with the design for per-kitchen custom currency support (including `CAD`, `USD`, and other 2-decimal ISO 4217 currencies). It is structured so a parallel session in a new worktree can execute each phase cleanly following TDD (`RULE-01`) and Pantry's 3-step verification workflow (`RULE-06`).

---

## Overview & Execution Order

| Phase | Goal | Priority |
| :--- | :--- | :--- |
| **Phase 1** | Critical data loss & production infrastructure (`media.service.ts`, `plan-meal-page`, `nginx.conf`) | Immediate |
| **Phase 2** | Security, tenancy isolation, concurrency & backend validation hardening | High |
| **Phase 3** | Custom per-kitchen currency setting (`CAD`, `USD`, etc.) replacing hardcoded USD | Feature |
| **Phase 4** | Functional correctness, viewer RBAC UI gating & client/server bug fixes | High |
| **Phase 5** | Design system WCAG AA contrast, `@ui` primitive adoption, `DESIGN.md` sync & tech debt cleanup | Polish |

---

## Phase 1 — Critical Data Loss & Production Infrastructure

### 1.1 Media cleanup deletes dining receipts & AI chat attachments
- **Files:** `backend/src/services/media.service.ts:329-368`, `backend/src/cron/cleanup.ts:89-95`
- **Also:** `backend/src/services/ingredient-item.service.ts:302-322` (`bulkDeleteIngredientItems`), `backend/src/services/cooking.service.ts:278-280` (`cookRecipe` depletion), `backend/src/services/kitchen.service.ts:299-305` (`deleteKitchen`)
- **Action:**
  - Update both `deleteUnreferencedMedia()` and `cleanupOrphanedMedia(olderThanHours)` to check references in:
    - `dining_orders.receipt_photo_id` (`AND NOT EXISTS (SELECT 1 FROM dining_orders d WHERE d.receipt_photo_id = ma.id)`)
    - `ai_messages.attachments_json` (via `json_each` check against `ai_messages.attachments_json`, or migrate to a normalized join table with FK to `media_assets(id)`)
  - Collect `photo_id` values before deletion in `bulkDeleteIngredientItems` and `cookRecipe` depletion and invoke `mediaService.deleteUnreferencedMedia(...)` best-effort after commit.
  - Add `mediaService.deleteKitchenMediaDir(kitchenId)` (with `validateKitchenId` + path-containment check) and call it best-effort after deleting a kitchen.
- **Tests:** Add regression tests proving `cleanupOrphanedMedia` and `deleteUnreferencedMedia` retain dining receipt photos and AI chat attachments while still deleting true orphans.

### 1.2 Delivery order edit hydration silently drops `deliveryProviderId` and `isDirectDelivery`
- **File:** `frontend/src/app/pages/meal-planner/plan-meal-page/plan-meal-page.component.ts:212-233`
- **Action:** In `hydrateFromMeal()`, copy:
  - `deliveryProviderId: order.deliveryProviderId ?? null`
  - `isDirectDelivery: Boolean(order.isDirectDelivery)`
  into the hydrated `DiningOrderInput`.
- **Tests:** Add a spec asserting editing and re-saving a delivery dining order preserves both `deliveryProviderId` and `isDirectDelivery`.

### 1.3 Nginx SSE/MCP streaming & `/i18n/` cache rules
- **File:** `frontend/nginx.conf:25-72`
- **Action:**
  - Change `location ^~ /api` to `location /api` so the regex `location ~ ^/api/v1/(ai|mcp|shopping-list/stream)(/|$)` matches and applies `proxy_buffering off` and `300s` timeouts.
  - Change `location /i18n/` to `location ^~ /i18n/` so `location ~* \.(...json)$` does not shadow it with a 1-year `immutable` cache header.
  - Repeat `X-Frame-Options`, `X-Content-Type-Options`, and `X-XSS-Protection` headers inside child location blocks that define `add_header`.

---

## Phase 2 — Security, Tenancy & Concurrency Hardening

### 2.1 Cross-kitchen IDOR in `IngredientGroupService` & downstream joins
- **Files:** `backend/src/services/ingredient-group.service.ts:41,85,124-163`, `backend/src/routes/ingredient-groups.routes.ts:69-74`, `backend/src/services/shopping-list.service.ts:365`, `backend/src/services/shelf-life.service.ts:235`
- **Action:**
  - Validate `SELECT id FROM ingredient_categories WHERE id = ? AND kitchen_id = ?` (throw `AppError(404/400)`) in `createIngredientGroup` and `updateIngredientGroup`.
  - Add `isValidCreateIngredientGroupDTO` validating `ingredientCategoryId` type.
  - Add `AND ic.kitchen_id = ig.kitchen_id` / `AND ig.kitchen_id = i.kitchen_id` on all three read joins.

### 2.2 `SubstitutionService.getSubstitutions` tenancy
- **File:** `backend/src/services/substitution.service.ts:23-58`
- **Action:**
  - Make `kitchenId: string` required; throw `AppError(400, ...)` if empty.
  - Filter `i.kitchen_id = ?`, `ing.kitchen_id = ?`, `it.kitchen_id = ?`, and `ig.kitchen_id = ing.kitchen_id` unconditionally.
  - Update `backend/tests/substitution.service.test.ts` to pass `kitchenId`.

### 2.3 AI provider SSRF & multi-owner key exfiltration
- **Files:** `backend/src/services/ai-provider.service.ts:109-182,404-415`, `backend/src/routes/ai.routes.ts:127-134`, `backend/src/validators/ai.validator.ts:23-74`
- **Action:**
  - Add `redirect: 'error'` to both `fetch` calls in `detectVisionSupport()`.
  - Only run Ollama/LM Studio root-origin probes when `isLocalBaseUrl(baseUrl)` is true (never send cloud API keys to `{origin}/api/show` or `/api/v0/models`).
  - In `updateProvider()`, when `baseUrl` origin changes and `dto.apiKey` is omitted, require a new `apiKey` (400) or clear `encryptedKey`/`keyHint` before probing.
  - Restrict `baseUrl` and `apiKeyHint` on `GET /api/v1/ai/providers` to `owner` (return a minimal picker DTO for non-owners).
  - Add DNS resolution check in `validateProviderBaseUrl()` blocking link-local / cloud metadata IPs (`169.254.0.0/16`, `100.100.100.200`, `fe80::/10`, `fd00:ec2::254`).

### 2.4 Rate limiter DoS & IP spoofing
- **Files:** `backend/src/middleware/rate-limit.ts:23-29`, `backend/src/routes/auth.routes.ts:94,114,198`
- **Action:**
  - Read real remote IP from Deno `info.remoteAddr.hostname` when `TRUST_PROXY=false`.
  - When `TRUST_PROXY=true`, trust only the proxy-appended hop (not client-spoofable leftmost `X-Forwarded-For` / `X-Real-IP`).
  - Share a `getClientIp(c)` helper gated on `config.trustProxy` for session audit logs in `auth.routes.ts`.
  - Pair IP with normalized account identifier on auth endpoints.

### 2.5 Async `await` inside raw SQLite transactions on singleton DB
- **Files:** `backend/src/services/auth.service.ts:49-105`, `backend/src/services/shopping-list.service.ts:160-173`, `backend/src/ai/tools/planning.tools.ts:880-943`
- **Action:**
  - Compute `await hashPassword(request.password)` **before** `db.exec('BEGIN TRANSACTION;')` in `signupUser()`.
  - Extract a synchronous `createItemSync(...)` and run `createMultipleItems()` inside `db.transaction(() => { ... })()`.
  - Move `restock_purchased_items` into a synchronous `db.transaction(...)` service method and reject/deduplicate duplicate `shoppingListItemId` entries.
  - Replace raw `BEGIN`/`COMMIT`/`ROLLBACK` in `ingredient-item.service.ts` and `recipe.service.ts` with `db.transaction(...)`.

### 2.6 Frontend auth interceptor & reset-token URL exposure
- **Files:** `frontend/src/app/core/interceptors/auth.interceptor.ts:12-34`, `frontend/src/app/pages/auth/reset-password/reset-password.component.ts:102-116`
- **Action:**
  - Restrict `Authorization`, `X-Kitchen-Id`, and `withCredentials: true` injection to same-origin `/api/` URLs.
  - Add `/auth/forgot-password` and `/auth/reset-password` to `AUTH_BYPASS_PATHS`.
  - Strip `?token=` from the URL via `replaceUrl: true` immediately after capturing it into the form.

### 2.7 Backend validators & security hardening
- Add `backend/src/validators/shopping-list.validator.ts` enforcing types, finite numeric bounds, `source` enum, and UUID checks; catch `AppError` in `POST /api/v1/shopping-list/bulk`.
- `backend/src/validators/item.validator.ts`: validate `unitId` and `locationId` (create & update).
- `backend/src/validators/recipe.validator.ts`: guard non-object `ingredients` (`[null]`) and require object steps (reject plain strings that silently persist `''`).
- `backend/src/validators/meal-plan.validator.ts`: validate `missingIngredients`/`tags` as string arrays, `cookedAt`, `recipeId`, `recipeName` length, and `servings > 0`.
- `backend/src/validators/auth.validator.ts`: validate `avatarUrl` scheme (`http:`/`https:` allowlist) and length, `locale`, and guard non-object JSON payloads.
- `backend/src/validators/kitchen.validator.ts`: validate `description` type/length and guard non-object payloads.
- `backend/src/utils/validators.ts`: enforce `Number.isFinite` in `isPositiveNumber`/`isNonNegativeNumber` and `Number.isInteger` on integer IDs.
- `backend/src/services/email.service.ts:227-238`: refuse cleartext `AUTH PLAIN` without explicit dev flag (e.g. `SMTP_ALLOW_INSECURE=true`) and add socket/read timeouts.
- `backend/src/services/recipe-import.service.ts:238-246,783-905`: guard `String.fromCodePoint` with `code >= 0 && code <= 0x10ffff`; block IPv4-mapped IPv6 and `::` in `assertResolvedIpsArePublic`; extend `clearTimeout` across `readResponseWithCap()`.
- `backend/src/cron/cleanup.ts:57-64`: use `datetime('now', '-7 days')` for `password_reset_tokens` cleanup instead of comparing SQLite timestamps against ISO strings.
- Standardize `getActiveKitchenOr400(c)` helper and `SyntaxError` -> `400` handling across all domain routers.

---

## Phase 3 — Custom Per-Kitchen Currency Setting (`CAD`, `USD`, etc.)

### Design Decision
Store currency at the **kitchen** level (`kitchens.currency TEXT NOT NULL DEFAULT 'USD'`). Household inventory values, shopping prices, restaurant menus, delivery fees, and dining orders are shared per kitchen. Existing `dining_orders.currency` preserves historical currency per order when displaying past orders, while new orders and all price inputs use the active kitchen's currency.

### Supported Currencies (2-decimal ISO 4217 allowlist)
Keep cent-based integer math exact by supporting 2-decimal ISO 4217 currencies first:
`USD`, `CAD`, `EUR`, `GBP`, `AUD`, `NZD`, `CHF`, `MXN`, `SGD`, `HKD`, `INR`, `BRL`, `SEK`, `NOK`, `DKK` (with `CAD` and `USD` prominently selectable).

### 3.1 Backend Changes
1. **Migration:** Create `backend/migrations/0037_kitchen_currency.sql`:
   ```sql
   ALTER TABLE kitchens ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';
   ```
   Verify with a scratch DB: `DB_PATH=$(mktemp -d)/s.db deno task db:migrate && deno task db:seed`.
2. **Shared currency constants:** Add `DEFAULT_CURRENCY = 'USD'`, `SUPPORTED_CURRENCIES`, and `isSupportedCurrency(code)` in `backend/src/constants/currencies.ts` (or re-export from `backend/src/utils/money.ts`).
3. **Models & Validator:**
   - Update `backend/src/models/data-models/kitchen.model.ts`: add `currency: string` to `KitchenDTO`, and `currency?: string` to `CreateKitchenRequest` and `UpdateKitchenRequest`.
   - Update `backend/src/validators/kitchen.validator.ts`: validate `currency` with `isSupportedCurrency`.
4. **Service & Routes:**
   - Update `backend/src/services/kitchen.service.ts`: persist/return `currency` in `createKitchen`, `getUserKitchens`, and `updateKitchen`; add `getKitchenCurrency(kitchenId: string): string` falling back to `DEFAULT_CURRENCY`.
   - Update `backend/src/routes/kitchen.routes.ts`: pass `body.currency` in `POST /kitchens` and `PATCH /kitchens/:kitchenId`.
5. **Dining & AI Receipt Integration:**
   - Update `backend/src/services/dining-order.service.ts` to stamp `getKitchenCurrency(kitchenId)` on created/updated orders instead of hardcoded `APP_CURRENCY`.
   - Update `backend/src/services/ai-dining-receipt.service.ts` to compare printed receipt currency against `getKitchenCurrency(kitchenId)` instead of hardcoded `'USD'` (and import shared constants / `computeTotals` from `backend/src/utils/money.ts`).

### 3.2 Frontend Changes
1. **Config:** Update `frontend/src/app/core/config/currency.ts` to export `DEFAULT_CURRENCY = 'USD'`, `SUPPORTED_CURRENCIES` (with code, display name/labelKey, and symbol), and `isSupportedCurrency`.
2. **Model & Service:**
   - Add `currency: string` to `Kitchen` in `frontend/src/app/core/models/auth.model.ts`.
   - Add `updateKitchen(kitchenId, dto)` to `frontend/src/app/core/services/kitchen.service.ts` (updating both `authService.userKitchens` and `authService.activeKitchen` signals on save).
   - Create `frontend/src/app/core/services/currency.service.ts` exposing:
     - `currency = computed(() => this.authService.activeKitchen()?.currency ?? DEFAULT_CURRENCY)`
     - `formatCents(cents: number, currencyOverride?: string): string`
     - `formatAmount(amount: number, currencyOverride?: string): string`
3. **UI Settings Control:**
   - Add a **Kitchen currency** selector (`p-select` with `[filter]="true" appendTo="body"`) in `frontend/src/app/pages/profile/profile.component.ts` inside the active kitchen / workspace card (editable by `owner`/`editor`, read-only for `viewer`).
   - Optionally include a currency selector defaulting to `USD` in `KitchenCreateDialogComponent`.
4. **Migrate all price inputs & displays** from hardcoded `currency="USD"`, `$`, or static `APP_CURRENCY` to `currencyService.currency()` (using `order.currency` for historical dining orders):
   - **Dining:** `dining-order-form`, `plan-meal-page`, `dining-receipt-scan`, `restaurant-detail-page`, `restaurant-form-page`, `restaurant-dish-form-page`, `delivery-provider-form-page`, `restaurants-page`, `weekly-view`, `home`/`today-meals-container`
   - **Shopping List:** `frontend/src/app/pages/shopping-list/shopping-list.component.html:516` (`currency: currencyService.currency()`), `frontend/src/app/pages/shopping-list/add-item-page/add-item-page.component.html:131`
   - **Inventory:** `frontend/src/app/pages/inventory/item-detail-page/item-detail-page.component.html:452`
5. **i18n & Known Debt:** Add translation keys in `frontend/public/i18n/en.json` and mark the hardcoded `currency="USD"` item in `.agents/AGENTS.md` Known-Debt Register as resolved.

### 3.3 Acceptance Criteria
- Switching a kitchen's currency from `USD` to `CAD` updates price inputs, formatted totals, and shopping list prices reactively across the app without reload.
- Creating a dining order in a `CAD` kitchen stores `currency: 'CAD'`.
- Historical `USD` orders remain displayed as `USD` after switching the kitchen to `CAD`.
- Invalid currency codes are rejected with HTTP `400`.
- Viewers see the active kitchen currency as read-only.

---

## Phase 4 — Functional Correctness & Viewer RBAC Gating

### 4.1 Viewer RBAC UI gating
Gate all mutating buttons, dialogs, and forms behind `canEdit()` (and consider an editor route guard for add/edit routes):
- `frontend/src/app/pages/inventory/inventory.component.html:175-849` (mobile actions, row checkboxes, bulk bar) + other inventory list/detail pages
- `frontend/src/app/pages/shopping-list/shopping-list.component.html:233-579` (Quick Add, row delete, Clear, Restock)
- `frontend/src/app/pages/meal-planner/weekly-view/weekly-view.component.html`, `meal-planner.component.html:152-303`, and dining add/edit form routes
- `frontend/src/app/pages/recipes/cooking-mode/cooking-mode.component.ts:392-403` → `recipe-detail.component.ts:153-204` (`?openCook=true` must check `canEdit()`)
- `frontend/src/app/pages/recipes/recipes.component.html:201-204` (empty-state `Create recipe` CTA)

### 4.2 Backend bug fixes
- `backend/src/ai/tools/planning.tools.ts:50`: import `VALID_MEAL_TYPES` (`'Snacks'`, not `'Snack'`) from `meal-plan.validator.ts`.
- `backend/src/services/meal-plan.service.ts:207-318`: delete orphaned `dining_orders` when switching a dining meal to `recipeId`; shift `plannedDate` relative to `existing.plannedDate` when only `day` changes; return `changes > 0` from `deleteMealPlan()` so `DELETE` returns `404` when not found.
- `backend/src/services/delivery-provider.service.ts:85-105`: check `subscriptionStartsOn` in `computeSubscriptionStatus()` so future-dated subscriptions do not waive fees early.
- `backend/src/services/ai-receipt-import.service.ts:191-235`: reuse `resolveVisionProvider`, `isImageUnsupportedError`, and `markVisionUnsupported`.
- `backend/src/services/ai-dining-receipt.service.ts:389-425`: preserve negative sign on non-`'other'` refund/waiver lines and derive `lineTotal / quantity` when `unitPriceCents === 0 && lineTotalCents > 0`.
- `backend/src/services/units.service.ts:67-85`: delegate `convert()` to `convertBetweenUnits()` with zero-factor guard and throw `AppError(400/404)`.

### 4.3 Frontend bug fixes
- Add 5 missing i18n keys to `frontend/public/i18n/en.json`: `mealPlanner.toast.addedItems`, `mealPlanner.toast.syncFailed`, `shoppingList.toast.deleteFailed`, `shoppingList.toast.restockFailed`, `shoppingList.toast.updateFailed`.
- `dining-receipt-scan.component.ts:246-333`: recompute `differenceCents = printedTotalCents - currentTotalCents` dynamically instead of applying a stale fixed delta.
- `dining-order-form.component.ts:649-716,801-1017`: pass `deliveryProviderId` into autocomplete price previews, refresh dish hints on provider switch, clear waived label on paid providers, reset provider on restaurant switch, and surface undo-delete errors.
- `dining-form-state.ts:535-596`: treat percent-mode charge rows (`ratePercent > 0`) as populated when switching order type or scanning receipts.
- `meal-plan-sync-dialog.component.ts:210-226`: key mutations and `inputId` by `rowKey(row)` instead of `ingredientId`.
- `meal-planner.service.ts:494-499`: fix `unit` -> `unitName`/`unitId` or remove dead `addAllMissingToShoppingList()`.
- `ItemUtility.ts:55-92`: use `Math.round` on `startOfLocalDay` diffs (DST-safe) and guard `quantity <= 0` in `getItemTimeStatus()`.
- `add-ingredient-group-page.component.ts:210-236`: remove hardcoded `defaultUnitId: 1` fallback and handle partial-write failures cleanly.
- `shopping-list.service.ts:134-221`: remove root `this.destroyRef.onDestroy(cleanup)` leak in `connectStream()` and add exponential backoff / retry cap.
- `shopping-list-offline.service.ts:203-298`: surface dropped 4xx replay failures (403/409) to the user.
- `restock-review-page.component.ts:590-628`: use bulk delete instead of unawaited per-item DELETE loop emitting N toasts.
- `provider-settings-dialog.component.ts:461-492`: pass saved `providerId` (or call `testProvider`) when discovering models with blank `apiKey`.
- `ai-assistant.service.ts:567-582,865-918`: check `signal?.aborted` after token refresh and flush trailing SSE buffer on EOF.
- `auth.service.ts:171,242`: wrap `localStorage` access in safe `try/catch` helpers.
- `auth.guard.ts:12-77`: return teardown callback so cancelled navigation clears polling timers.
- Cancel or kitchen-check in-flight requests on kitchen switch across `HomeComponent`, `InventoryComponent`, `ShoppingListService`, `RecipesComponent`, `NotificationPreferencesCard`, and Dining list/detail/form pages.
- Unify `todayDate` reads on `MealPlannerService.todayDate()`.
- Reset transient state on route param changes in `plan-meal-page` and `restaurant-detail-page`.
- Use `[pt]="{ pcInputText: { root: { inputmode: 'decimal' } } }"` on `p-inputNumber` instead of `[attr.inputmode]`.

---

## Phase 5 — Design System WCAG Contrast, `@ui` Adoption & Tech Debt Cleanup

### 5.1 Light-mode WCAG 2.2 AA contrast fixes
- `search-input.component.ts:21-38`: replace `text-surface-400` / placeholder on `bg-surface-100` (2.34:1) with accessible slate token.
- `styles.scss:754-817`: raise `.p-select-label.p-placeholder`, `.p-select-dropdown`, and `::placeholder` contrast.
- `styles.scss:2183-2189`: use `rose-700` for `.btn-danger` light-mode text (currently 4.30:1).
- `styles.scss:1836-1840`, `spinner.component.ts:65`, `confirm-dialog.component.ts:56`: switch `primary-600` (3.56:1) to `primary-700`.
- Replace low-contrast `text-surface-400` informative icons in `home.component.html`, `cookable-recipes-container.component.html`, `restaurants-page.component.html`, `shopping-list.component.html`, and `recipe-detail.component.html`.

### 5.2 Named Design Rules
- `today-meals-container.component.html`: change `"N missing"` from `variant="expiring"` to `variant="neutral"` + hollow dot, translate `mealType`, and prefix un-eaten dining totals with `"Est."`.
- Change non-clickable `<pantry-badge variant="primary">` to `variant="neutral"` in `ingredient-group-detail-page`, `provider-settings-dialog`, `shopping-list/add-item-page`, and `shopping-list.component.html`.
- Decide link vs neutral/allowlist for the non-clickable orange skillet tile across the 4 Auth pages.

### 5.3 `@ui` accessibility & primitive adoption
- `pantry-disclosure`: add `[attr.inert]="!open() ? '' : null"` on collapsed panel.
- `pantry-tooltip`: wire `aria-describedby` to the trigger element while visible.
- `pantry-spinner`: respect `prefers-reduced-motion` (`motion-reduce:animate-none`).
- `pantry-search-input`: upgrade clear button to `.btn-icon-sm` (42px on mobile/touch) and respect `disabled()`.
- `pantry-confirm-dialog`: add `appendTo="body"`, unique IDs, and viewport-safe width.
- `sidebar.component.html:516`: prevent duplicate `aria-current="page"` on `/dining` when expanded.
- `assistant.component.html`: enlarge mobile controls to 42px and add focus trap/restore on the mobile history drawer.
- Add `pantry-confirm-dialog` confirmation for destructive actions in Profile (`onRemoveMember`) and Assistant (`deleteConversation`, `onDelete` provider, `onRevoke` MCP token).
- Replace hand-rolled autocomplete in `add-ingredient-group-page` with `p-autoComplete appendTo="body"`, and replace `$ | %` toggle in `dining-order-form` with `pantry-segmented-control`.
- Progressively migrate remaining pages to `<pantry-page-header [centered]="true">`, `<pantry-dialog>`, `<pantry-checkbox-row>`, `<pantry-filter-select>`, `<pantry-alert>`, and add the `"Add to shopping list"` inline action to the Meal Planner footer.

### 5.4 `DESIGN.md`, Guardrails & Tech Debt Sync
- Update `DESIGN.md`: document single global `<pantry-confirm-dialog />` mount in `app.component.html`, remove stale claims about missing Forgot Password link and Profile native `<select>`, sync `button-secondary` frontmatter & `scale` value, and list `reset-password.component.html` if password strength meter stays duplicated.
- Tighten `frontend/tools/check-design-system.mjs`: expand `no-hardcoded-brand-hex`, support multiline class scanning in `no-uppercase-tracking-label`, scan inline `.ts` templates in `no-page-root-wrapper`, and sync `ALLOWLIST` with `DESIGN.md`.
- Backend layer & dead-code cleanup: move SQL out of `mcp-server.ts` into `dining-order.service.ts`; move AI request validators from `services/` into `validators/`; remove unused `nutrient-type.messages.ts`, `NutrientGroup*` aliases, `item.service.ts` wrapper, `AddItemFormComponent`, `category.model.ts`, `nutrient-type.model.ts`, `Tab.Dashboard`, `restockCheckedItems()`, unused CSS & duplicate `.p-datepicker-panel` in `styles.scss`.
- Fix `AppComponent` `#` fragment stripping and `Tab.Dining`, add missing `BreadcrumbsComponent` routes (`/inventory/categories/*`, `/meal-planner/plan`), and unify password policy across Signup, Reset Password, and Profile.

---

## Verification Gate (Per Phase)

- **Backend:** `cd backend && deno lint && deno fmt --check && deno task test`
- **Scratch DB migration check (Phase 3):** `DB_PATH=$(mktemp -d)/s.db deno task db:migrate && deno task db:seed`
- **Frontend:** `cd frontend && npm run validate:design-system`
- **UI Impact Report:** Include a compact `Design-system impact` report for all frontend phases per `RULE-07 §6`.
