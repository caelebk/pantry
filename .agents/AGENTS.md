# AGENTS.md - Workspace Agent Rules & Guidelines

This file defines project-wide rules, architecture contracts, domain taxonomy, and coding standards for all AI models working in the **Pantry** codebase.

---

## 🌐 Universal Model & Tool Compatibility

This harness is **model-agnostic** and compatible with any AI model (Gemini, Claude, GPT, Codex, Inflection Pi) and IDE/CLI assistant (Cursor, Windsurf, OpenCode, Pi, Aider, GitHub Copilot).

All model-specific entry point files bridge directly to this file (`.agents/AGENTS.md`):
- `GEMINI.md` (Gemini / Antigravity entry point)
- `CLAUDE.md` (Claude Code / Anthropic entry point)
- `OPENCODE.md` (OpenCode CLI / Agent entry point)
- `PI.md` (Pi CLI / Agent entry point)
- `.cursorrules` (Cursor IDE entry point)
- `.windsurfrules` (Windsurf IDE entry point)
- `.github/copilot-instructions.md` (GitHub Copilot entry point)

Directory-scoped conventions extend this file — read them when working in those trees:
- [`backend/AGENTS.md`](../backend/AGENTS.md) (Deno/Hono layout, tenancy rule, SQL safety, test strategy)
- [`frontend/AGENTS.md`](../frontend/AGENTS.md) (Angular standards, design-system contracts, i18n rules)

Product and design context lives at the repository root — read these before planning features or touching UI:
- [`PRODUCT.md`](../PRODUCT.md) (who Pantry is for, where it is used, positioning, product principles, accessibility needs). Read it before planning any feature or user-facing change.
- [`DESIGN.md`](../DESIGN.md) (the single source of truth for visual design: tokens, components, `@ui` primitives, interaction contracts, documented exceptions, and enforcement; machine-readable tokens in its frontmatter, with extensions in `.impeccable/design.json`). Read it before any UI work.

If any other document, skill, or comment disagrees with `DESIGN.md`, `DESIGN.md` wins. Update it in the same change as any visual token or rule, and keep it strictly visual — product facts belong in `PRODUCT.md`. Older design specs in `docs/archive/` are history only.

**Any AI assistant loading this repository MUST inspect `.agents/AGENTS.md` and trigger appropriate skills in `.agents/skills/`.**

---

## 📜 Mandatory Workspace Rules

### RULE-01: Test-Driven Development (TDD) Methodology
All feature development, bug fixes, API endpoint modifications, and refactoring MUST strictly follow TDD:
1. **Clarify Requirements:** Work with the user to discover requirements and establish precise acceptance criteria.
2. **Red Phase (Write Tests First):** Write failing unit/integration tests (`backend/tests/` or frontend `.spec.ts`) validating requirements BEFORE writing implementation code. Run `deno task test` or `npm run test` to confirm test failure.
3. **Green Phase (Minimal Implementation):** Write minimal implementation code to satisfy tests. Confirm all tests pass.
4. **Refactor & Regression Verification:** Format, lint, and run the full test suite to guarantee zero regressions. Never delete or disable failing tests.

### RULE-02: Strict Domain Taxonomy & Terminology
Always strictly enforce the 4-tier domain hierarchy across database schemas, backend DTOs, frontend models, UI labels, and documentation:

```
[ Ingredient Category ] (Tier 1: Protein & Dairy, Fiber & Produce, Carbs & Grains, etc.)
       │
       ▼
[ Ingredient Group ]    (Tier 2: Meat, Seafood, Beans, Vegetables, Fruits, Grains, etc.)
       │
       ▼
[ Ingredient ]        (Tier 3: Master definition e.g. Chicken Breast, Gala Apple, Jasmine Rice)
       │
       ▼
[ Ingredient Item ]   (Physical stock instance in Fridge/Pantry with qty, exp date, location)
```

- **`Ingredient Category`** — *Never use "Nutrient Group" or "Nutrient Type"*.
- **`Ingredient Group`** — *Never use generic "Category"*.
- **`Ingredient`** — *Never use "Master Ingredient"*.
- **`Ingredient Item`** — *Never use plain "Item" when referring to physical inventory stock*.

### RULE-03: Security & Database Integrity
1. **Parameterized Queries:** All SQL queries in `backend/src/services/` MUST use prepared parameters (`db.prepare(...)`). Never concatenate raw user input into SQL strings.
2. **SQLite WAL Mode:** Database access must preserve Write-Ahead Logging (WAL) mode and enforce foreign keys (`PRAGMA foreign_keys = ON;`).
3. **Input Validation:** All HTTP route parameters and request bodies MUST be validated in `backend/src/validators/` before invoking business logic.
4. **Immutable Migration Logs:** Never edit past SQL migration files (e.g. `0001_initial_schema.sql`). All database schema alterations must be added as new sequential migration files in `backend/migrations/`.


### RULE-04: Frontend Architecture & UI Aesthetics
1. **Standalone Components:** All Angular components must use Angular Standalone architecture (`standalone: true`).
2. **UI & Glassmorphism Theme:** Use PrimeNG 20 controls (`@primeng/themes`), TailwindCSS v4 flexbox/grid layout, and custom SCSS `.glass-card` styling for card elements. Follow the tokens and rules in [`DESIGN.md`](../DESIGN.md).
3. **Transloco i18n:** User-facing strings MUST be defined in `frontend/public/i18n/en.json` (and locale dictionaries) and rendered via Transloco pipes/directives.

### RULE-05: Code Formatting & Quality Safeguards
1. **Backend Formatting & Linting:** Always run `deno fmt` and `deno lint` before completing tasks.
2. **Frontend Formatting & Linting:** Always run `npm run format` and `npm run lint` before completing tasks.
3. **Type Safety:** Always define explicit interfaces in `models/` for DTOs and state. Do not use `any`.

### RULE-06: Mandatory 3-Step Verification Workflow Before Task Completion
NEVER declare a task resolved, a bug fixed, or a feature complete without performing and confirming the full 3-step verification workflow:
1. **Code & Logic Audit (Bug Check):** Inspect all modified files, template bindings, and imports to ensure there are no logic bugs, missing imports/modules, or broken component contracts.
2. **Automated Test Suite:** Run tests to confirm zero regressions (`cd backend && deno task test` and `cd frontend && npm run test`).
3. **Build Compilation:** Run production build checks to guarantee full type safety and template compilation (`cd frontend && npm run build`).

### RULE-07: Design System Compliance & Canonical UI Primitives
All frontend modifications MUST strictly comply with the centralized design system:
1. **Source of Truth:** Consult [`DESIGN.md`](../DESIGN.md) before making UI changes.
2. **Canonical `@ui` Primitives:** Always reuse canonical components from `@ui` (`SearchInputComponent`, `SpinnerComponent`, `EmptyStateComponent`, `BadgeComponent`, `SkeletonComponent`, `FormFieldComponent`, `CardComponent`). Never hand-roll local copies of search inputs, loading spinners, empty states, or skeletons.
3. **Button Contract:** Standardize all button elements using `.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn-ghost`, or `.btn-icon`. Avoid long arbitrary inline Tailwind button strings.
4. **Dropdown Contract:** Use PrimeNG `p-select` with `appendTo="body"`. Never introduce raw unstyled `<select>` elements or hand-coded `<ul><li>` popup menus.
5. **Design System Validation:** Run `cd frontend && npm run validate:design-system` on all UI tasks.
6. **UI Impact Report:** Every frontend change must include a compact `Design-system impact` report in the final response.

---

## ✅ Runtime Reality (verified 2026-08-21)

Facts that override older documentation (README, stale plans):

1. **Frontend unit tests run on Vitest** (`npm run test` → `vitest run`). The `ng test`
   architect target (`@analogjs/vitest-angular:test`) also runs Vitest and is verified green
   (verified 2026-08-22); either entry point is acceptable — do not reintroduce Karma/Jasmine specs.
2. **Deno 2.x is required** (lockfile v4, CI uses 2.x). Ignore any "Deno v1.37+" references.
3. **Root `docker-compose.yml` is the only working full-stack setup.** `frontend/docker-compose.yml` has no backend service, so its `/api` proxy fails — do not follow old instructions pointing there.
4. **Transloco dictionaries live at `frontend/public/i18n/*.json`.**
5. **Backend route integration tests must not touch the dev database** — set `DB_PATH` to a temp file when running them manually.

## 🧾 Known-Debt Register

These are *recognized* inconsistencies. Do not silently "fix" them as side effects of unrelated tasks; fix them deliberately via their tracked work:

| Debt | Location | Status |
| :--- | :--- | :--- |
| Legacy API aliases mounted alongside `/api/v1` | `backend/src/routes/index.ts` | **Resolved 2026-08-22** — all endpoints unified under `/api/v1`; frontend updated in step |
| Missing per-domain validators for meal-plans, stores, shopping-list | `backend/src/routes/` | Pending Phase-2 security work |
| Sentinel-string errors instead of typed `AppError` throws | `auth.service.ts`, `kitchen.service.ts` + matching routes | **Resolved 2026-08-22** — services throw typed `AppError(status, clientSafeMessage)`; routes translate via `instanceof AppError`, unexpected errors never leak internals |
| `@ui` canonical primitives partially adopted (raw skeleton/spinner markup persists) | `frontend/src/app/pages/` | **Resolved 2026-08-22** — migration completed on `feat/design-system-completion`; guardrails (`npm run lint:design-system`) now block regressions |
| Inventory-domain writes lacked role checks; `kitchen_id` columns lacked FKs | domain routers · migrations 0011–0012 | **Resolved 2026-08-22** — `requireEditorForMutations` wired everywhere (`tests/rbac.routes.test.ts`); migration `0016_add_kitchen_foreign_keys.sql` adds FKs + NOT NULL |
| `meal_plans.restaurant_id` is deprecated (always NULL) | `backend/migrations/0034_dining_orders.sql` | Pending — kept because of its FK and `cooking_logs` `ON DELETE SET NULL`; drop on the next safe `meal_plans` rebuild |
| `currency="USD"` hard-coded in inventory, shopping, and other non-dining price inputs | `frontend/src/app/pages/` | Pending — dining uses `APP_CURRENCY`; migrate the remaining non-dining inputs to `APP_CURRENCY` or a kitchen currency setting |

**Failure baseline:** expected-green commands are `cd backend && deno task test`,
`cd backend && deno lint && deno fmt --check`, `cd frontend && npm run test &&
npm run lint && npm run build`. Known-broken/known-incomplete: frontend e2e
without a backend running on `localhost:8000`. If these fail, they are
pre-existing — report, don't rabbit-hole.

---

## 🤖 Specialized Coding Agents & Skill Mapping

Agents operating in this workspace adopt specialized roles mapped to `.agents/skills/`:

| Agent Role | Primary Responsibilities | Skill Reference |
| :--- | :--- | :--- |
| **Backend Endpoint Engineer** | New REST endpoints, validation rules, service design, route tests | [.agents/skills/backend-endpoint/SKILL.md](skills/backend-endpoint/SKILL.md) |
| **Frontend Component Engineer** | Angular standalone components, PrimeNG + Tailwind, Transloco i18n | [.agents/skills/frontend-component/SKILL.md](skills/frontend-component/SKILL.md) |
| **Domain Model Migration** | DB schema changes, SQL migrations, seeders, cross-stack DTO types | [.agents/skills/domain-model-migration/SKILL.md](skills/domain-model-migration/SKILL.md) |
| **UI/UX Design Specialist** | Consistent themeing, element height & baseline alignment, minimalism, contrast, visual hierarchy | [.agents/skills/ui-ux-design/SKILL.md](skills/ui-ux-design/SKILL.md) |
| **Code Reviewer** | Security audit, taxonomy compliance, test coverage, code quality reviews | [.agents/skills/code-reviewer/SKILL.md](skills/code-reviewer/SKILL.md) |
| **Refactoring Specialist** | Safe code simplification, decoupling, DRY enforcement, design token adoption | [.agents/skills/refactoring-specialist/SKILL.md](skills/refactoring-specialist/SKILL.md) |
| **Bug Investigator** | Log inspection, stack trace analysis, TDD bug reproduction, root cause fixes | [.agents/skills/bug-investigator/SKILL.md](skills/bug-investigator/SKILL.md) |
| **Documentation Architect** | API specs, DB schema docs, README updates, Transloco i18n keys | [.agents/skills/documentation-architect/SKILL.md](skills/documentation-architect/SKILL.md) |
| **QA Specialist** | Pre-commit verification suites, formatting, linting, regression testing | [.agents/skills/quality-assurance/SKILL.md](skills/quality-assurance/SKILL.md) |
| **TDD Specialist** | Requirement discovery, red/green testing loops, assertion verification | [.agents/skills/test-driven-development/SKILL.md](skills/test-driven-development/SKILL.md) |

---

## 🚀 Development & Verification Commands

- **Concurrent Watch Mode:** `./dev.sh`
- **Backend Test Suite:** `cd backend && deno task test`
- **Backend Migration:** `cd backend && deno task db:migrate`
- **Backend Lint & Format:** `cd backend && deno lint && deno fmt`
- **Frontend Test Suite:** `cd frontend && npm run test`
- **Frontend Build Check:** `cd frontend && npm run build`
- **Frontend Lint & Format:** `cd frontend && npm run lint && npm run format`
- **Frontend Design System Validation:** `cd frontend && npm run validate:design-system`
- **Frontend i18n Guardrail:** `cd frontend && npm run lint:i18n`
