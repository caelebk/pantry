---
name: Pantry
description: A calm, trustworthy household ledger for stock, recipes, meal plans, and shopping.
colors:
  ember-orange: "#ea580c"
  ember-orange-bright: "#f97316"
  ember-orange-deep: "#c2410c"
  ember-orange-deeper: "#9a3412"
  ember-orange-deepest: "#7c2d12"
  ember-orange-soft: "#fb923c"
  slate-50: "#f8fafc"
  slate-100: "#f1f5f9"
  slate-200: "#e2e8f0"
  slate-300: "#cbd5e1"
  slate-400: "#94a3b8"
  slate-500: "#64748b"
  slate-600: "#475569"
  slate-700: "#334155"
  slate-800: "#1e293b"
  slate-900: "#0f172a"
  slate-950: "#020617"
  night-navy: "#141c2e"
  night-navy-deep: "#0d1322"
  fresh-emerald: "#059669"
  expiring-amber: "#d97706"
  expired-rose: "#e11d48"
  white: "#ffffff"
typography:
  page-title:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "clamp(1.5rem, 1.25rem + 1vw, 1.875rem)"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  section-title:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.015em"
  value:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
    fontFeature: "tnum"
  body:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "normal"
  meta:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  badge-sm: "6px"
  badge: "8px"
  control: "12px"
  card: "16px"
  pill: "9999px"
spacing:
  gutter-phone: "16px"
  gutter-sm: "24px"
  gutter-lg: "32px"
  section-gap: "24px"
  action-gap: "12px"
  workspace-max: "1280px"
components:
  button-primary:
    backgroundColor: "{colors.ember-orange-deep}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: "0 20px"
    height: "42px"
    typography: "{typography.body}"
  button-primary-hover:
    backgroundColor: "{colors.ember-orange-deeper}"
  button-primary-active:
    backgroundColor: "{colors.ember-orange-deepest}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.slate-700}"
    rounded: "{rounded.control}"
    padding: "0 20px"
    height: "42px"
  button-secondary-hover:
    backgroundColor: "{colors.slate-100}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.slate-500}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "42px"
  button-icon:
    backgroundColor: "transparent"
    textColor: "{colors.slate-500}"
    rounded: "{rounded.control}"
    size: "42px"
  input:
    backgroundColor: "{colors.slate-100}"
    textColor: "{colors.slate-900}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "42px"
  card:
    backgroundColor: "rgba(255, 255, 255, 0.94)"
    rounded: "{rounded.card}"
    padding: "20px"
  sub-card:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.control}"
  badge-neutral:
    backgroundColor: "{colors.slate-100}"
    textColor: "{colors.slate-700}"
    rounded: "{rounded.badge}"
    padding: "4px 10px"
    typography: "{typography.meta}"
  nav-item-active:
    backgroundColor: "rgba(249, 115, 22, 0.1)"
    textColor: "{colors.ember-orange-deep}"
---

# Design System: Pantry

> This is the single source of truth for Pantry's visual design. Product context lives in [PRODUCT.md](PRODUCT.md). Older specs are archived in `docs/archive/`; see [Implementation](#implementation).

## Overview

**Creative North Star: "The Calm Kitchen Ledger"**

Pantry is a quiet, trustworthy record of a household's food. The interface behaves like a well-kept ledger. Content sits on clean, nearly opaque surfaces with even rhythm and predictable controls, so you can trust a glance on a phone in the kitchen as much as a planning session at a desk. The system shows information plainly and does not perform.

The atmosphere stays in the background. The app shell carries a static flat slate surface with subtle matte grain behind every page—no gradients, particles, utensils, waves, or pattern. Content never competes with it. Cards are 92–96% opaque. Ember Orange is the one warm note in a cool slate world. It marks where you act and where you are. It does nothing else. Status colors (emerald, amber, rose) carry the food's condition. They never decorate.

Density is moderate and intentional. Body text starts at 14px. Every single-line control is 42px tall. Pages keep useful information visible. They do not hide it behind extra framing. Minimalism here means fewer decisions and clearer relationships. It does not mean less information. Light and dark themes are first-class peers. Neither theme is the fallback. The theme follows the stored choice. If no stored choice exists, the theme follows the operating system.

**Key Characteristics:**

- Cool slate neutrals on a flat matte shell surface; Ember Orange reserved for actions and the current location.
- Nearly opaque cards, quietly layered on borders and tone rather than shadow.
- One 42px control height and soft 12px corners across buttons, inputs, selects, and date pickers.
- Native system sans with five named type roles; natural case, no tracked uppercase labels.
- Emerald / amber / rose status language for fresh / expiring / expired stock.
- Full light and dark themes, toggled by a `.dark` class. The first visit follows `prefers-color-scheme`.
- Text and control colors meet WCAG 2.2 AA (4.5:1 for text, 3:1 for icons and control edges) in both themes.

## Colors

A cool, restrained palette: slate structure and a single warm accent that means "act here."

### Primary

- **Ember Orange Deep** (`ember-orange-deep`, `primary-700`, `#c2410c`): the primary button fill, links, accent text, the active navigation item, and the `primary` badge text in light mode. White text on this fill has a 5.18:1 contrast ratio. Hover goes to `ember-orange-deeper` (`primary-800`). Active (pressed) goes to `ember-orange-deepest` (`primary-900`).
- **Ember Orange** (`ember-orange`, `primary-600`, `#ea580c`): the 3.5px left rule of the active navigation item, tints and selected-state fills, and large decorative accents. Do not use it as a fill behind white text. Do not use it for light-mode text or links, because it has 3.6:1 contrast on white.
- **Ember Orange Soft** (`ember-orange-soft`): in dark mode, accent text, links, and the active navigation item use `ember-orange-soft` or the 300–400 range.
- **Ember Orange Bright** (`ember-orange-bright`): focus borders and focus rings (`ring` at 25% opacity in light, 35% in dark), and status dots for the `primary` badge.
- **Links:** light mode uses `primary-700`. Dark mode uses `primary-300` or `primary-400`. Links keep a visible focus ring.

### Neutral

- **Slate 50 → 950** (`slate-50` … `slate-950`): the entire structural range. Slate 50 is the light page base. Slate 900 is the dark page base. Use Slate 950 only for the deepest dark tints. Never use it as a page base. Slate 900 / 100 is primary text in light / dark. Slate 600 / 300 is labels and secondary text. Slate 200 / 700 is borders and separators. Slate 100 is the light input fill.
- **Night Navy** (`night-navy`, `night-navy-deep`): floating menus and workspace popovers that need to sit above both themes.
- **Minimum text contrast:** secondary and meta text uses Slate 500 or darker in light mode. In dark mode, it uses Slate 400 or lighter. Do not use `text-surface-400` for meta text in light mode.

### Status

- **Fresh Emerald** (`fresh-emerald`): fresh stock, in-cart items, positive metrics.
- **Expiring Amber** (`expiring-amber`): expiring soon, warnings.
- **Expired Rose** (`expired-rose`): expired stock, errors, destructive actions.

Status badges use the hue at 10% fill with a 20% border. Badge and alert text uses the 700 level in light mode. In dark mode, it uses the 300–400 level. The 600 level fails AA at 12px.

Error text is the exception. Error text and the `btn-danger` text use `rose-600` in light mode (4.7:1) and `rose-400` in dark mode. Do not change error text to `rose-700`.

**Expiry window:** an item is "expiring soon" when it expires in 7 days or fewer. Home, the stock utilities, and delivery subscription alerts use this one value. Do not add a second window.

### Named Rules

**The One Warm Note Rule.** Ember Orange is the only warm hue outside status. It marks an action, a selection, or where you are. If an orange element is not clickable or current, it is wrong.

**The Status Is Not Decoration Rule.** Emerald, amber, and rose describe the food's condition. Never use them for category color, branding, or emphasis. Always pair them with a label or icon. Color alone never carries status. Category and group colors never use the status hues. See Documented Exceptions for the allowed palette clamp.

**The Orange Means Clickable Rule.** A non-clickable orange fill is wrong. A `primary` badge is not clickable. Use it only where it is a link or a filter. A taxonomy reference that has no link uses a `neutral` badge. Documented Exceptions lists the only non-clickable orange exceptions.

## Typography

**Body Font:** native system sans (`system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`), used for everything including PrimeNG fields and dialogs.

**Character:** the platform's own voice. It is familiar, legible at small sizes, and free to load. Hierarchy comes from five named roles and semibold weight, never from extra-bold or tracked capitals.

### Hierarchy

- **Page title** (600, fluid 24–30px, 1.2, −0.025em): one per page, in the page header.
- **Section title** (600, 18px, 1.35, −0.015em): headings for cards and page sections.
- **Value** (600, 24px, 1.2, tabular numerals): summary numbers such as stock counts and totals. Do not use Value for counts inside list rows.
- **Body** (400, 14px, 1.5): default text and control text.
- **Label** (500, 13px, 1.4, natural case): field and table labels, and counts in list rows (`type-label tabular-nums`). Labels can wrap. Label rows use a minimum height, not a fixed one.
- **Meta** (400, 12px, 1.5): supporting metadata, timestamps, and badge text (badges use 500 weight).

### Named Rules

**The Natural Case Rule.** Use sentence case for all UI text: headings, labels, buttons, navigation, and menu items. Capitalize only the first word and proper nouns. Uppercase is only for a deliberate short overline, never for routine field labels. Do not combine `uppercase` with `tracking-*`.

**The Minimum Size Rule.** Do not use text smaller than `text-xs` (12px). Do not use arbitrary 9–11px sizes. Do not use `font-extrabold`.

**The Role, Not Size Rule.** Use the named role classes (`type-page-title`, `type-section-title`, `type-body`, `type-label`, `type-meta`, `type-value`) instead of ad hoc size and weight utilities. Keep each role's color token; a quieter weight must not make help text unreadable.

## Layout

The app shell owns the outer gutters across the full width beside the sidebar: 16px on phones, 24px from 640px, 32px from 1024px. Pages must not add another outer horizontal or vertical padding wrapper. The breadcrumb, Back link, and page root sit flush against the left shell edge next to the sidebar.

- **Page layout:** full workspace width, 24px gaps between sections. The root element of a page template must not set `max-w-*` with `mx-auto`. Use `page-layout` and `page-header`.
- **Auth pages:** the login and sign-up halves sit on the same continuous shell surface. Neither half has decorative floating drawings, a tinted or blurred side panel, or a divider. The theme toggle is opaque. The form sits inside a `pantry-card`, not directly on the surface.
- **Form layout:** all Add, Edit, and management pages keep `.page-layout` as the un-narrowed page root (never put `max-w-*` with `mx-auto` on the template's first root element — enforced by `no-page-root-wrapper`). The Back link sits in a full-width wrapper above the header with `-ms-3.5` so the breadcrumb and Back link span full width and sit left-aligned directly next to the sidebar. The `.page-header` (title, subtitle, actions), form-level alerts, stacked `pantry-card`s, loading skeletons, and bottom action footers all share a centered column (`w-full md:w-[50vw] max-w-full mx-auto`, full width below `md` and capped so it never overflows the workspace) so the title header aligns with the cards. Multi-section forms stack cards vertically (`flex flex-col gap-6`, `w-full min-w-0`), placing optional disclosure sections (such as "More details") inside the primary card above secondary cards (such as "Photo details"). Card headings (`h2` / `h3`, section hints, and section header action rows) remain left-aligned at the card padding edge; inner form fields and row lists sit centered at `w-full md:w-4/5 mx-auto` (80% width, leaving 10% left and 10% right breathing room on `md+`).

#### Canonical Add/Edit Form Page Template

Live reference implementation: `add-item-page`, `edit-item-page`, and `item-editor` (`frontend/src/app/pages/inventory/`). Every Add and Edit page must follow these 6 rules:

1. **Page root:** `.page-layout` with no `max-w-*` or `mx-auto` on the root element.
2. **Back link:** Always flush-left aligned with the breadcrumb in a full-width wrapper above the centered title row (`pantry-page-header [centered]="true"` does this automatically).
3. **Centered column:** Title row, alerts, loading skeletons, stacked `pantry-card`s (`flex flex-col gap-6`), and bottom footer all share `w-full md:w-[50vw] max-w-full mx-auto`.
4. **Card measure:** Card headings (`h2.type-section-title`) stay left-aligned at the card padding edge; inner form fields sit at `w-full md:w-4/5 mx-auto`.
5. **Header actions rule:** Top-right `[headerActions]` is **only** for contextual intake utilities (e.g. `Scan barcode`, `Fill from photo`) or minimalist icon-only lifecycle actions (`btn-icon` wrapped in `pantry-tooltip` for Archive/Restore on edit pages). **Never put `Cancel` or `Save`/`Update` submit buttons in the top header.**
6. **Bottom form footer:** Always right-aligned inside the `<form>` with `flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-surface-200/60 dark:border-surface-800/60`, pairing `Cancel` (`btn-secondary`) and the primary submit (`btn-primary`, `type="submit"`).

```html
<div class="page-layout">
  <pantry-page-header
    [centered]="true"
    [title]="isEditMode() ? ('feature.editTitle' | transloco) : ('feature.createTitle' | transloco)"
    [backLabel]="'feature.back' | transloco"
    backLink="/feature">
    <!-- Edit-only lifecycle actions (optional): minimalist icon-only buttons -->
    @if (isEditMode()) {
      <div headerActions class="flex items-center gap-1">
        <pantry-tooltip [text]="'common.archive' | transloco" position="bottom">
          <button
            type="button"
            class="btn-icon shrink-0 hover:!text-rose-600 dark:hover:!text-rose-400"
            (click)="confirmArchive()"
            [attr.aria-label]="'common.archive' | transloco">
            <i class="pi pi-inbox" aria-hidden="true"></i>
          </button>
        </pantry-tooltip>
      </div>
    }
  </pantry-page-header>

  <div class="w-full md:w-[50vw] max-w-full mx-auto flex flex-col gap-6">
    @if (errorMessage()) {
      <pantry-alert variant="danger">{{ errorMessage() }}</pantry-alert>
    }

    <form (ngSubmit)="save()" class="flex flex-col gap-6">
      <pantry-card class="block w-full min-w-0">
        <h2 class="type-section-title text-surface-900 dark:text-white mb-5">
          {{ 'feature.detailsTitle' | transloco }}
        </h2>
        <div class="w-full md:w-4/5 mx-auto flex flex-col gap-4">
          <pantry-form-field [label]="'feature.name' | transloco" forId="name" [required]="true">
            <input id="name" pInputText type="text" class="w-full" />
          </pantry-form-field>
        </div>
      </pantry-card>

      <div
        class="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-surface-200/60 dark:border-surface-800/60">
        <a routerLink="/feature" class="btn-secondary">{{ 'common.cancel' | transloco }}</a>
        <button type="submit" class="btn-primary" [disabled]="!canSubmit()">
          {{ 'common.save' | transloco }}
        </button>
      </div>
    </form>
  </div>
</div>
```
- **Page header:** title and context first, then actions. It stacks on phones and goes horizontal from 640px. The action group wraps with 12px gaps.
- **Compact header:** If a page has a back link, put the back link above the title, inside the header. Align the back link flush with the left edge of the title. Do not put the back action on the same row as the title.
- **Toolbars** wrap instead of squeezing. Search keeps a 240px minimum on desktop. Filter buttons keep 42px targets and unbroken labels.
- **Tables** keep full workspace width and scroll horizontally inside their card. Never shrink a desktop table to fit a phone; on phones, put names and next actions first.
- **Skip link and main landmark:** the first focusable element in the shell is a "Skip to content" link. It moves focus to `<main id="main" tabindex="-1">`.
- Breakpoints follow Tailwind defaults (640 / 768 / 1024 / 1280). Primary flows must reflow at 320px without clipping.

## Elevation & Depth

Quietly layered. Depth comes mostly from tone and borders: nearly opaque cards over the flat slate shell, white or translucent sub-panels inside them, and 1px slate borders that define every edge. Card shadows are ambient and barely visible in light mode. Only floating layers (select overlays, date pickers, popovers, dialogs) visibly lift off the page.

### Shadow Vocabulary

- **Card ambient** (`0 4px 14px -4px rgba(15,23,42,0.05), 0 1px 3px 0 rgba(15,23,42,0.03)`; dark: `0 4px 14px -4px rgba(0,0,0,0.3), 0 1px 3px 0 rgba(0,0,0,0.2)`): main cards.
- **Sub-panel inset** (`inset 0 1px 2px #fff, 0 1px 3px rgba(15,23,42,0.04)`; dark: `inset 0 1px 1px rgba(255,255,255,0.05), 0 2px 4px rgba(0,0,0,0.25)`): panels nested inside a card.
- **Floating overlay** (`0 10px 25px -5px rgba(0,0,0,0.15), 0 8px 10px -6px rgba(0,0,0,0.1)`; dark at 0.5 / 0.4): select overlays, date pickers, popovers, dialogs, and toasts. This is Tailwind `shadow-xl`. Overlays and toasts use `rounded-xl` and an opaque background.
- **Focus ring** (`0 0 0 2px rgba(249,115,22,0.25)`; dark 0.35): focused fields, paired with an Ember Orange Bright border.

### Named Rules

**The Only Floaters Lift Rule.** A surface casts a noticeable shadow only when it floats above the page (menus, overlays, dialogs). Content cards stay flat-feeling; to separate content, add a border or a tonal step, not a bigger shadow.

**The One Frame Rule.** Don't nest framed surfaces more than one level deep (a card can hold sub-panels; a sub-panel never holds another card).

## Shapes

Soft, consistent corners at two main sizes. Controls (buttons, inputs, selects, date pickers, overlays) use a 12px radius. Cards and structural containers use 16px. Sub-panels use 12px. Badges use 8px (6px at the small size), and progress tracks and legacy pill badges are fully rounded. Every surface has a 1px border; there are no borderless floating panels and no sharp corners.

## Components

Refined and restrained: polished, low-contrast chrome that steps back behind the food data. Shared primitives are exported from `@ui` (`frontend/src/app/components/ui/index.ts`); check `@ui` before building anything, and never hand-roll a local copy of a primitive. The dev-only `/design-system` route renders every primitive in its key states.

### Buttons

Buttons are global CSS classes in `frontend/src/styles.scss`, applied as `<button class="btn-*">`. Layout utilities (`w-full`, margins, positioning) compose freely; visual styling is never re-declared inline.

- **Shape:** gently rounded (12px), always 42px tall.
- **Primary (`btn-primary`):** Ember Orange Deep (`primary-700`) fill, white 14px semibold text, 20px side padding, 8px icon gap, no shadow. Hover goes to `primary-800`. Active goes to `primary-900` and scales to 0.98. Disabled is 50% opacity.
- **Secondary (`btn-secondary`):** soft filled Slate 100 surface with a 1px Slate 200 border and Slate 800 text; hover fills with Slate 200. In dark mode it uses `rgba(255, 255, 255, 0.08)` fill and border with Slate 100 text, and `rgba(255, 255, 255, 0.14)` on hover.
- **Ghost (`btn-ghost`):** transparent, Slate 500 text (dark: Slate 300), 14px padding. Hover darkens the text and fills with Slate 100 (dark: Slate 800).
- **Danger (`btn-danger`):** rose at 10% fill with a 20% rose border and `rose-600` text (dark: `rose-400`). Hover goes to 20% fill. It uses 16px side padding, not 20px. When you next change button padding, align it with the other buttons.
- **Icon (`btn-icon`):** 42×42, transparent background with no border outline at rest (bare icon — no button-esque box styling), Slate 500 icon (dark: Slate 400). Hover/focus adds a subtle surface tint (`Slate 100`, dark: `Slate 800`) and keyboard focus ring. Destructive icon buttons use rose hover color (`rose-600`, dark: `rose-400`). The icon must have at least 3:1 contrast and always carry an `aria-label`.
- **Compact icon (`btn-icon-sm`):** 32×32 with an 8px radius. Follows the same borderless, bare-icon rule and colors as `btn-icon`. It must always carry an `aria-label`. There are no further sizes. See [Sizing](#sizing) for where to use it.
- **Icon-only button rule:** If a button contains only an icon (no visible text label), omit resting background fill and border/outline styling. Never wrap an icon-only control in `.btn-secondary`, `.btn-danger`, or a bordered box; use `.btn-icon` / `.btn-icon-sm` instead.
- **Labels:** all `btn-*` classes use `white-space: nowrap`. Keep button labels short.
- **Disclosure toggle variant:** the category disclosure on the Ingredient Groups page is a `btn-ghost`. It has a documented restyle: full-width, left-aligned, and a rotating chevron. Do not copy it to other pages.
- **Transitions:** `180ms` ease on color, border, and background; `120ms` on active `scale(0.98)` press (never `transition: all`).

### Motion Tokens

Motion follows Operate-mode restraint: fast feedback (`120–240ms`), compositor-only properties (`transform`, `opacity`, or bounded `grid-template-rows` for disclosures), no `transition: all`, and `transform: none` at rest so fixed/sticky descendants are never trapped. Under `prefers-reduced-motion: reduce`, spatial movement and infinite pulses stop while `100–120ms` opacity/color state transitions remain legible.

- **Durations (`frontend/src/styles.scss`):** `--motion-duration-instant` (`120ms`), `--motion-duration-control` (`180ms`), `--motion-duration-state` (`220ms`), `--motion-duration-overlay` (`240ms`).
- **Easings:** `--motion-ease-enter` (`cubic-bezier(0.16, 1, 0.3, 1)`), `--motion-ease-exit` (`cubic-bezier(0.4, 0, 1, 1)`), `--motion-ease-nav` (`cubic-bezier(0.22, 1, 0.36, 1)`), `--motion-ease-standard` (`cubic-bezier(0.4, 0, 0.2, 1)`).
- **Angular triggers (`frontend/src/app/utility/animationUtility/animations.ts`):** `routeTransition` (overlapping cross-fade with zero boot/inter-page blank frames), `fadeInOut`, `backdropFade`, `popoverMotion`, `toastMotion`, and `disclosureMotion` (all disabled via `[@.disabled]="reducedMotion()"` on the app shell). Lazy route chunks preload via `PreloadAllModules` and `pantry-skeleton` defers visual reveal by `80ms` to prevent fast-load flicker.

### Badges (`pantry-badge`)

- **Style:** tinted fill (hue at 10%), 20% border, 12px medium text, 8px radius (6px at `sm`). Text is the 700 level in light mode. In dark mode, it is the 400 level.
- **Variants:** `fresh` (emerald), `expiring` (amber), `expired` (rose), `primary` (orange, clickable use only), `neutral` (slate), `location` (slate with no dot, for Fridge / Freezer / Pantry), `outline`. Sizes: `sm`, `md`. Request a new variant rather than inventing markup.
- **Options:** `icon`; `dot` (6px status dot); `live` pulses the dot and is only for data that updates continuously; `borderless` drops the outline for subtle unit and tag chips in tables (for example, the Default Unit column).
- **Taxonomy reference columns:** when a table column shows a reference to another taxonomy entity (Ingredient, Ingredient Group, Ingredient Category), render it as a link if a filter or detail page exists. If no link exists, render it as `<pantry-badge variant="neutral">`. Do not use `variant="primary"` for a non-clickable reference. A missing reference renders as muted italic "Unassigned" meta text (`type-meta italic text-surface-500 dark:text-surface-400`). Never use a hand-rolled pill for it.

### Cards / Containers (`pantry-card`)

- **Variants:** `glass` (default, the main card), `sub` (a panel nested inside a card), `elevated` (solid white / Slate 800 with a stronger shadow, for the rare surface that must stand above its neighbors). `hover` makes a sub-panel interactive. Padding: `none`, `sm` (12–16px), `md` (20–24px, default), `lg` (24–32px); each grows at 640px.
- **Corner Style:** 16px for cards, 12px for sub-panels.
- **Background:** white at 94% (dark: Slate 800 at 92%). Sub-panels are solid white (dark: Slate 800 at 45%).
- **Shadow Strategy:** card ambient and sub-panel inset (see Elevation & Depth).
- **Border:** 1px Slate 200 at 80–90% (dark: white at 8%).
- **Card surface directive (`[pantryCard]`):** applies the same surface classes to an existing element, with the same `variant`, `padding`, and `hover` inputs. Use it instead of `<pantry-card>` when the element itself must be the card, for example an `<article>` that is a subgrid item with a stretched link.
- **Hover (interactive sub-panels and clickable cards):** border steps up to Slate 300. In dark mode, it raises the fill to 65%. Do not lift or scale the card. Do not use a shadow on hover.

### Inputs / Fields

- **Style:** 42px fixed height, 12px radius, 1px Slate 200 border, 14px medium text, 14px side padding. Standalone fields fill with Slate 100. Textareas keep their multiline height.
- **Hover:** border steps up one tone.
- **Focus:** Ember Orange Bright border plus a 2px orange ring at 25% (35% in dark). There is no browser outline.
- **Form fields (`pantry-form-field`):** owns the label, required asterisk, hint, error, and optional badge. Inside it, inputs, selects, number inputs, textareas, and date-picker containers share one quiet elevated surface: white (`#ffffff`) with a Slate 300 border in light mode, and `color-mix(in srgb, var(--color-surface-700) 45%, var(--color-surface-800))` with a `rgba(255, 255, 255, 0.14)` border in dark mode. Date-picker inner inputs stay transparent so the container supplies one continuous surface. `forId` must match the native focus target or the PrimeNG `inputId`. Labels wrap. Error text uses `rose-600` (dark: `rose-400`) with an icon. Long forms may focus an actionable validation summary after an invalid submit. Each error button focuses its field.
- **Leading icon:** set `icon` on `pantry-form-field` to a PrimeIcons class (for example `pi pi-envelope`). The icon is decorative and sits at the left of the control. The projected text input gets extra left padding.
- **Form-field accessibility contract:**
  - The field exposes `labelId()`, `hintId()`, and `errorId()`. Each ID derives from `forId`, or from a generated ID when `forId` is empty.
  - The field sets `aria-describedby` on projected `NgControl` targets and on elements marked `#fieldControl`. It points to the error ID when an error shows, and to the hint ID otherwise. It keeps external `aria-describedby` tokens.
  - The field sets `aria-invalid="true"` on the target while an error shows. It removes the attribute after the error hides. It restores an external value.
  - The error element has `role="alert"`.
  - A plain input without Angular forms needs `#fieldControl`.
  - A PrimeNG combobox (`p-select`, `p-autoComplete`) uses a template reference on the field and binds the label: `<pantry-form-field #f ...><p-select [ariaLabelledBy]="f.labelId()" /></pantry-form-field>`. The field finds `[role="combobox"]` in the projected content.
- **Search (`pantry-search-input`):** the only search field. 42px, leading search icon, clear button, Escape clears, focus managed.
- **Photo picker (`pantry-photo-picker`):** empty state uses a taller, centered dropzone (`min-h-48 py-8 px-6`) with vertically and horizontally centered icon, helper copy, and "Add photo" button.
- **Filled from photo:** report the result with one `pantry-alert` that offers Undo, and mark low-confidence values using the `pantry-form-field` hint—never add per-field badges.

### Segmented control (`pantry-segmented-control`)

Use it for a single choice among two to five short options: view toggles, filters, and state selectors. Do not hand-roll a segmented control.

- **API:** `[options]` is an array of `{ value, label, icon? }`. Two-way bind the selection with `[(value)]`. Optional inputs are `disabled`, `ariaLabel`, and `ariaLabelledBy`. Always set one of `ariaLabel` or `ariaLabelledBy`.
- **Semantics:** the control is a `radiogroup` of `radio` buttons. The selected option is the only tab stop (roving `tabindex`). The arrow keys, Home, and End move and select.
- **Style:** each option is at least 42px tall. The selected option uses the primary button fill (`primary-700`, Ember Orange Deep) with semibold white text (matching `btn-primary` and maintaining 5.18:1 contrast in both themes). Orange for selection is intentional (see The One Warm Note Rule).

### Checkbox

Use PrimeNG `p-checkbox`. Put it in a hit area of at least 42×42px. Include its label in the hit area. Do not use a native `<input type="checkbox">` or a 16px target on phones.

A checked shopping-list item in the in-cart tray uses Fresh Emerald instead of the orange checked state. Add the class `checkbox-in-cart` to the `p-checkbox` host. The global rule in `frontend/src/styles.scss` sets the emerald fill and border. Use it only for in-cart items.

### Checkbox row (`pantry-checkbox-row`)

Use `<pantry-checkbox-row>` (`CheckboxRowComponent`, `CheckboxRowVariant = 'default' | 'in-cart'`) from `@ui` to wrap a PrimeNG `p-checkbox [binary]="true"` inside a 42px minimum `<label>` hit target.

- **API:** `checked` (two-way model), `label`, `hint`, `disabled`, `variant` (`'default' | 'in-cart'`), and `inputId`. Falls back to `<ng-content />` when `label` is empty.
- **Behavior:** the full `<label>` row is clickable, meeting the 42px touch-target contract without manual checkbox wrapper markup. Use `variant="in-cart"` only for in-cart shopping-list items.

### Alert (`pantry-alert`)

Use it for an inline message inside a page or form: info, success, warning, or danger. Do not hand-roll a colored message box.

- **API:** `variant` (`info`, `success`, `warning`, `danger`). The default is `info`. The API also has `title`, `dismissible`, `dismissLabel`, and the `dismissed` output. Put the message in the content.
- **Semantics:** `danger` has `role="alert"` (assertive). The other variants have `role="status"` (polite).
- **Style:** 10% hue fill, 20% border, `rounded-xl`, an icon for each variant. Text is the 700 level in light mode. In dark mode, it is the 300 level. The `info` variant is neutral slate.
- **Use with forms:** an actionable save error uses `pantry-alert` with `variant="danger"` next to the form. A toast does not replace it.

### Sizing

- **Touch targets:** keep 42px as the standard target. Do not use a target smaller than 42px on phones. Pantry does not adopt the 44px platform guideline.
- **`btn-icon-sm` (32px):** use it in dense desktop tables and card headers. Below `sm` (640px) or on `@media (pointer: coarse)` touch devices (such as tablets and hybrids), the class grows to 42px automatically, so touch users always get a full touch target.
- **Forced heights:** do not use `!h-[...]`. Use the primitive size variants or a token.

### Selects / Dropdowns

- Always PrimeNG `p-select` (with `[filter]="true"` for type-to-filter) or `p-autoComplete`. Never a native `<select>` or a hand-rolled `<ul><li>` menu.
- Always `appendTo="body"` on `p-select`, `p-dialog`, and `p-datepicker` to prevent clipping.
- **Trigger:** 42px, 12px radius, 1px Slate 200 border (dark: Slate 700). Form selects are the default (`data-select-variant="form"` is optional). Outside `pantry-form-field` they inherit the global input surface.
- **Filter variant:** toolbar filters and sort controls carry `data-select-variant="filter"` to keep the segmented pill-bar surface (Slate 100 / Slate 800) and always format the closed trigger as **`<filter type>: <selected option>`** (e.g., `Sort: Available`, `Group: All`, `Ingredient: All`, `Location: All`, `Store: All`):
  - **Descriptor label:** muted and normal weight (`text-surface-500 dark:text-surface-400 font-normal`).
  - **Selected value:** higher contrast and medium weight (`text-surface-900 dark:text-white`), truncating long labels with `truncate`.
  - **Default option:** include an explicit unfiltered option displayed as `All` (or `Any` for time ranges) rather than falling back to a greyed-out placeholder, a redundant `All <items>` label, or a leading icon.
  - **Clear button (`[showClear]`):** show the trailing `×` button only while a non-default filter value is active; clicking `×` resets the filter to its default (`All` / `Any`) option.
  - Table filters use `styleClass="pantry-filter-select"` with `panelStyleClass="pantry-filter-select-overlay"` so triggers fit their content cleanly.
- **Overlay:** Slate 100 (dark: Slate 800), 12px radius, floating overlay shadow.

### Filter select (`pantry-filter-select`)

Use `<pantry-filter-select>` (`FilterSelectComponent<T>`, `FilterSelectOption<T>`) from `@ui` for toolbar filters and sort controls instead of configuring `p-select` templates per page.

- **API:** `label`, `options`, `value` (two-way model), `defaultValue`, `filter`, `inputId`, and `ariaLabel`.
- **Behavior & style:** wraps PrimeNG `p-select` with `data-select-variant="filter"` and `appendTo="body"`, formats the closed trigger as `Descriptor: SelectedValue`, and resets `value` to `defaultValue` when cleared.

### Feedback & Loading

- **Spinner (`pantry-spinner`):** sizes `xs`–`lg`; colors `primary`, `white`, `surface`; `inline` or `stacked`. It announces itself (`role="status"`, polite). Set `[announce]="false"` when it sits in a button or beside visible loading text, so screen readers do not hear it twice. Never copy an `animate-spin` SVG or border spinner into a page.
- **Skeleton (`pantry-skeleton`):** `card`, `row`, `text`, `circle`, `custom`, with `count`. Never use raw `animate-pulse` placeholder divs.
- **Loading:** show a `pantry-skeleton` for page and list content. Show a `pantry-spinner` (`inline`) inside a button or beside a short action. Do not use `pi-spin`. Give a loading region an accessible name (for example, "Loading recipe"). A load failure shows an error state with a retry action, not an endless spinner.
- **Empty state (`pantry-empty-state`):** title, optional description, icon, and one action; `glass` or `plain`.
- **Notifications:** success is a polite status announcement. Errors are assertive alerts that persist until dismissed. Neither moves focus. Toasts wrap long text, respect safe areas, and fit a narrow viewport. Toasts use an opaque background, `rounded-xl`, and the floating overlay shadow. An actionable save error belongs next to the form, with retry and retained input. A toast only complements confirmed success.

### Tooltips (`pantry-tooltip`)

Use `<pantry-tooltip>` from `@ui` to label icon-only controls (`btn-icon`, `btn-icon-sm`) or provide brief hover/focus hints instead of relying solely on native `title` attributes.

- **API:** `text` (required string), `position` (`'top' | 'bottom' | 'left' | 'right'`, default `'top'`), `disabled` (boolean, default `false`).
- **Behavior & accessibility:** displays on pointer hover (`mouseenter`) and keyboard focus (`focusin`), hides on `mouseleave`, `focusout`, or `Escape`. Always keep an explicit `aria-label` on the wrapped icon button.
- **Style:** opaque floating pill (`rounded-lg`, `px-2.5 py-1.5`, `type-meta font-medium`, `shadow-lg`), `surface-900` with white text in light mode and `surface-700` with `surface-50` text and a `white/15` hairline border in dark mode. Uses `--motion-duration-instant` entrance and respects `prefers-reduced-motion`.

### Dialogs

All PrimeNG `p-dialog` modals and `pantry-confirm-dialog` share one unified elevated surface tuned to the active color palette (`ember`, `ocean`, `sage`, `plum`) in both light and dark modes:

- **Surface & elevation:** opaque `#ffffff` in light mode (`1px solid rgba(var(--color-surface-200-rgb), 0.9)`) and opaque `surface-800` in dark mode (`1px solid rgba(255, 255, 255, 0.1)` with a subtle `1px` top inner highlight), `16px` (`rounded-2xl`) corners, and the floating overlay shadow so dialogs visibly lift above the `surface-900` dark page base and match `.glass-card` and overlay chrome.
- **Backdrop scrim:** `.p-dialog-mask.p-overlay-mask` uses a solid tinted scrim (`rgba(var(--color-surface-900-rgb), 0.45)` light, `rgba(0, 0, 0, 0.62)` dark) without backdrop blur.
- **Header, title & close button:** `.p-dialog-header` (`20px 24px 16px 24px`) sits above a subtle hairline divider (`surface-200/75` light, `white/8` dark). `.p-dialog-title` uses the `type-section-title` scale (`18px`, 600 weight, `−0.015em` tracking). The close button follows `.btn-icon-sm` / `.btn-icon` (36px desktop, 42px on phones and coarse pointers, `12px` radius, bare icon at rest, soft hover tint, Ember Orange focus ring).
- **Content, controls & footer:** `.p-dialog-content` uses `20px 24px 24px 24px` padding; `.p-dialog-footer` uses `16px 24px 20px 24px` with a top hairline divider and `12px` action gap. Form inputs inside dialogs share the same quiet elevated surface as form cards (`#ffffff` light with `surface-300` border, `color-mix(in srgb, var(--color-surface-700) 45%, var(--color-surface-800))` dark with `rgba(255, 255, 255, 0.14)` border), info alerts use an opaque recessed neutral surface (`color-mix(in srgb, surface-900 48%, surface-800)` in dark mode), and secondary/ghost buttons use `white/8` hover on dark modal surfaces.

Body-mounted dialogs have viewport bounds and restore focus to a visible, non-inert opener (breakpoint changes may update `returnFocusTo`). Kitchen creation always uses the shared `KitchenCreateDialogComponent` (sidebar and Profile): it owns validation, the pending request, the `KitchenService` cache update, translated success feedback, and persistent inline failure. A pending create blocks dismissal and duplicate submission. Full-size photo previews use the shared `ImageLightboxComponent` (`pantry-image-lightbox` from `@ui`), a body-mounted modal dialog (`w-[94vw] max-w-4xl`) that displays authenticated images via `pantry-auth-image`, supports an optional caption, and restores focus to `returnFocusTo` or the captured opener on close.

### Dialog (`pantry-dialog`)

Use `<pantry-dialog>` (`DialogComponent`, `DialogSize = 'sm' | 'md' | 'lg' | 'xl'`) from `@ui` for standard modal dialogs instead of repeating PrimeNG `p-dialog` boilerplate.

- **API:** `header`, `visible` (two-way model), `size` (`'sm' | 'md' | 'lg' | 'xl'`), `closable`, `closeOnEscape`, `dismissableMask`, `blockScroll`, `closeAriaLabel`, and `styleClass`. Outputs: `shown`, `hidden`.
- **Slots:** default body content and `[dialogFooter]` for action buttons.
- **Behavior & style:** wraps PrimeNG `p-dialog` with `appendTo="body"`, modal scrim, non-draggable/non-resizable bounds, and responsive viewport sizing (`calc(100vw - 2rem)`, `calc(100dvh - 2rem)`).

### Confirmation (`pantry-confirm-dialog`)

Use it for every confirmation. Never call native `confirm()`.

- **Mount:** put one `<pantry-confirm-dialog />` in the page template. It needs no provider.
- **Call:** `const ok = await confirmDialog.confirm({ title, message, acceptLabel?, rejectLabel?, destructive?, icon? })` with `ConfirmDialogService` from `@ui`. The promise resolves `true` on accept. It resolves `false` on cancel, Escape, or backdrop dismissal.
- **Destructive:** set `destructive: true` for an action that removes data or signs the user out. The accept button becomes `btn-danger` and the icon becomes a warning triangle. Focus goes to Cancel first.
- **Copy:** the title names the action as a question ("Log out of all devices?"). The message states the effect. Use specific button labels, not "OK".

### Page header (`pantry-page-header`)

Use `<pantry-page-header>` (`PageHeaderComponent`) from `@ui` for routed page titles, optional back navigation, metadata, and header actions.

- **API:** `title`, `subtitle`, `backLabel`, `backAriaLabel`, `backLink`, `backDisabled`, and `centered`. Output: `backClick`.
- **Slots:** `[headerMeta]` and `[headerActions]`.
- **Behavior & layout:** renders a flush-left back link/button (`-ms-3.5`) above `h1.type-page-title` and optional `subtitle`. Setting `centered` applies the standard form-page column (`w-full md:w-[50vw] max-w-full mx-auto`).

### Disclosure (`pantry-disclosure`)

Use `<pantry-disclosure>` (`DisclosureComponent`, `DisclosureVariant = 'ghost' | 'card'`) from `@ui` for accessible collapsible sections.

- **API:** `label`, `meta`, `open` (two-way model), and `variant` (`'ghost' | 'card'`).
- **Behavior & accessibility:** renders a 42px trigger wired with `aria-expanded`, `aria-controls`, and a rotating chevron. Body expansion uses a bounded `grid-template-rows` animation that respects `prefers-reduced-motion`.

### Progress bar (`pantry-progress-bar`)

Use `<pantry-progress-bar>` (`ProgressBarComponent`, `ProgressBarVariant = 'primary' | 'fresh' | 'expiring' | 'expired'`, `ProgressBarSize = 'sm' | 'md' | 'lg'`) from `@ui` for horizontal progress meters.

- **API:** `value` (clamped 0–100), `variant`, `size`, and optional `ariaLabel`.
- **Behavior & accessibility:** uses `.progress-track` with `role="progressbar"`, `aria-valuenow`, `aria-valuemin`, and `aria-valuemax`.

### Quantity stepper (`pantry-quantity-stepper`)

Use `<pantry-quantity-stepper>` (`QuantityStepperComponent`) from `@ui` for inline numeric adjustments.

- **API:** `value` (two-way model), `min`, `max`, `step`, `unit`, `disabled`, `decrementLabel`, and `incrementLabel`.
- **Style:** renders an inline `- / value / +` control using `.btn-icon-sm` (which grows to 42px on phones and coarse pointers) and `tabular-nums` for the value readout.

### Menu button (`pantry-menu-button`)

Use `<pantry-menu-button>` (`MenuButtonComponent`) from `@ui` for overflow or secondary action menus behind an icon trigger.

- **API:** `icon`, `ariaLabel`, `items`, and `disabled`.
- **Behavior & accessibility:** pairs a bare `.btn-icon` trigger (`aria-haspopup="menu"`) with a PrimeNG `p-menu [popup]="true" appendTo="body"`.

### Pagination

One quiet range status and a plain page indicator with `aria-current="page"`; every control uses the 42px contract. Inventory table footers sit inside their table cards with the same border, padding, and type roles. Phones show previous / current / next and a labeled row-count selector; desktop adds first / last. Filtering or shrinking a result set resets or clamps the page. Static results never pulse.

### Navigation

- **Sidebar:** `.glass-sidebar` has a faint tint and a hairline right border. It has no backdrop blur, so it reads as the same surface as the page. Items use 500-weight Slate 600 text (dark: Slate 300). All navigation labels use sentence case.
- **Order:** the sub-navigation items follow the taxonomy tier order (Categories and groups, Ingredients, Ingredient items). The shopping sub-pages (stores, restock review) are not in the navigation. Reach them from the shopping list.
- **Tablet rail:** from 768px to 1023px the sidebar shows as a collapsed icon rail. Below 768px it is the mobile drawer. From 1024px it is the full sidebar.
- **Icons:** navigation icons are PrimeIcons (`pi pi-*`). The brand mark is the Material Symbols `skillet` glyph. `index.html` loads the Material Symbols font, subset to this one glyph. Use the `pantry-skillet-icon` component to show it. Do not use Material Symbols for other icons.
- **Logo:** the orange logo tile on mobile is a link to Home (`routerLink`) and has an accessible name. It is a brand mark, not an action. See Documented Exceptions.
- **Hover:** soft Slate 200 at 50% fill (dark: white at 10%, with the text tinted orange).
- **Active:** Ember Orange at 10% fill (dark: 20%), a 3.5px Ember Orange left rule, and semibold orange text. The current-page marker requires an exact normalized path match.
- **Sub-navigation:** text-only. Slate 500 at rest, darker on hover, semibold orange when active, with no fill.
- **Semantics:** destinations are native `RouterLink` anchors; disclosure and action controls stay buttons. Navigation targets keep a 42px minimum height.
- **Breadcrumbs:** quiet text in a semantic ordered list, with only the final item marked current. Deep paths show parent / current on phones and the full path on desktop.
- **Mobile drawer:** a modal drawer, almost opaque so it stays readable over the shell surface. Closed content is inert; opening focuses its close button; Tab stays inside; Escape, the backdrop, and choosing a destination close it, and focus returns to the menu trigger. Desktop collapse is a separate preference and never hides mobile sub-navigation.
- **Motion:** 240ms `cubic-bezier(0.22, 1, 0.36, 1)` on background, border, and shadow. Under `prefers-reduced-motion`, the app disables Angular animations. It reads the media query into a signal and binds `[@.disabled]`. Use Tailwind `motion-reduce:` utilities for CSS transitions and animations.
- **Header:** white at 96% (dark: Slate 900 at 96%) with a hairline bottom border.

### Shopping list and meal planner

The shopping list and the meal planner follow these layout and content rules.

- **Shopping list:** Uses the full `1280px` workspace (`.page-layout`) aligned with the shell breadcrumb edge.
  - Below `page-header`, an `8 / 4` desktop toolbar (`grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-6 items-center`) aligns with the store cards and cart panel below it: a unified inline Quick Add bar with a leading `+` icon and an embedded right-edge submit action spans `lg:col-span-8`, and the full-width store filter `p-select` (`data-select-variant="filter"`) sits in `lg:col-span-4`. Default store filter is "All stores."
  - Below the toolbar, the body uses an `8 / 4` two-pane desktop grid (`lg:grid-cols-12 gap-6 items-start`):
    - **Left pane (`lg:col-span-8`):** Unchecked items grouped by store in A to Z order ("Any store" last), stacked in a single column (`flex-col gap-5`). Each group is one bordered `pantryCard` (`padding="none"`) with its store header (icon, store name, and remaining count `pantry-badge`) inside the top of the card (`border-b`).
    - **Right pane (`lg:col-span-4 lg:sticky lg:top-6`):** On `lg+`, holds the collapsible "In cart" & Restock card (with checked items, `Clear`, ready hint, and full-width primary `Restock` footer) — or a calm empty-cart placeholder card when nothing is checked so the layout stays balanced.
  - Each row has a checkbox in a 42px hit area and a link to the item edit page showing the name above a meta line ("For <recipe>" or the category, and the price when set).
  - Unchecked rows show inline `-` / quantity+unit / `+` stepper controls (`btn-icon-sm`) and an inline `btn-icon-sm` remove button on the right.
  - Checking off an item moves it to the cart section and shows an info toast with an `Undo` action (`duration: 5000`) to restore it.
- **In-cart section & Restock dock:**
  - When nothing is checked on `<lg`, no cart section or Restock bar is shown (on `lg+`, the calm empty-cart card holds the right pane).
  - When items are checked, the collapsible "In cart" card is expanded by default with a 42px disclosure toggle, item count, and a quiet `Clear` action backed by `pantry-confirm-dialog`.
  - When "All stores" is selected, in-cart rows include the item's store name in their meta line so items keep their store context.
  - On `<lg` only, a sticky bottom Restock bar pins within the workspace while items are in the cart (with `pb-28` scroll clearance on the page layout, reset on `lg:pb-0`). It displays a Fresh Emerald `pantry-badge` (`N in cart`) that jumps to the inline cart section, plus the primary `Restock` action. At rest it uses a flat card border and ambient shadow; when pinned above scrolling checklist rows it lifts with the floating overlay shadow.
  - With one store selected, Restock sends only that store's checked items in the `ids` query parameter, and Clear removes only that store's checked items.
- **Secondary actions:** Stores and Add from meal plan are shown as borderless `btn-ghost` buttons in the header on `md+` (leaving `+ Add item` as the sole primary CTA) and inside a `p-menu` popup (opened by a `btn-icon` ellipsis button) on `<md`.
- **Meal planner:** The planner is one table.
  - The rows are Breakfast, Lunch, Dinner, and Snacks. The columns are the days, from Monday to Sunday.
  - Today's day name and its "Today" label are orange. Today's column header has `aria-current="date"`.
  - A filled recipe cell shows the recipe name and one status. The status is "Cooked", "N missing", or "In stock."
  - A filled dining (eat-out) cell shows the restaurant name (`type-label`) on the first line and a meta line with the order-type icon and label (`pantry-icon-utensils` Dine-in, `pi-shopping-bag` Takeout, `pi-truck` Delivery) followed by the per-meal total in `tabular-nums`: prefixed with `"Est."` before it is eaten (e.g. `· Est. $45.00`) or plain after (e.g. `· $47.20`). Status is neutral `"Eaten"` or omitted—never `"N missing"` or `"In stock"`, and never orange because the cell is not a link target.
  - A "N missing" status has a neutral hollow dot. Missing is not a food condition. It never uses a status hue.
  - The cell actions (cooked/eaten toggle, **Edit** opening `/meal-planner/plan?mealId=…`, and remove) are hidden until the cell is hovered or focused. The empty-cell "Add <meal type>" pills reveal vertically down the hovered or focused day column.
  - On devices without hover, these controls are always visible.
  - One footer line under the table counts the missing ingredients. It offers "Add to shopping list."
- **Below md:** The table becomes one card with a list of days.
  - Each day shows only its planned meals with the same recipe or dining content.
  - The actions are 42px and always visible.
  - Each day has an "Add" button.
- **Not shown:** These pages do not show budget roll-ups, progress bars, calories, prep time, bulk select, or "added by" metadata. Per-meal totals are allowed on dining cells and order history rows; never add weekly/monthly budget totals back.

#### Dining order form

Used on `/meal-planner/plan` when the source toggle (`pantry-segmented-control`: `Cook a recipe` | `Eat out`) is set to `Eat out`. It follows the standard form layout (`.page-layout` root, centered `w-full md:w-[50vw] max-w-full mx-auto` column, stacked `pantry-card`s with `gap-6`, inner fields at `w-full md:w-4/5 mx-auto`).

- **Receipt-shaped order card:** Top-to-bottom reading order mirrors a receipt—header row (optional step number badge such as `2` matching the meal-plan flow, `Order` title, and right-aligned `Cook a recipe | Eat out` source toggle, with no internal divider lines across the card), scan status alert, order type row (`pantry-segmented-control` with icons on the left; optional `Scan receipt` `btn-secondary` with `pi-receipt` right-aligned at the same level), restaurant `p-autoComplete` (`appendTo="body"`, recent first, inline `Add "X"` row), dish ledger, fees and tax rows, tip control, summary ledger inset panel (`type-value`, right-aligned `tabular-nums`, polite live region debounced 500 ms), and a disclosure for notes and receipt photo thumbnail (`pantry-image-lightbox`).
- **Dish ledger anatomy:** Always shows at least 1 dish row (removing the last row is disabled/hidden). `+ Add dish` (`btn-ghost`) sits top-right in the section header. Desktop places `[dish name p-autoComplete (flex-1)] [pantry-quantity-stepper] [price 7.5rem, right-aligned] [btn-icon-sm remove 2rem]` on one line; line totals (`qty × unit = total`) align under the Price column. Rows use subtle hover/focus-within tonal bands (`rounded-xl`, `-mx-2.5 px-2.5 py-1.5`) without divider lines; remove buttons soften at rest on desktop (`sm:opacity-45`) and brighten on hover/focus (always visible on touch/mobile). Phones reflow to a 2-line layout.
- **Fees and tax rows:** Mirror the Dishes header grammar (`+ Add fee` `btn-ghost` top-right, immediately appending a fee row with no popup menu) and the right-edge currency column (`7.5rem` + `2rem` remove gutter) with subtle hover/focus-within tonal row bands. Each row uses a PrimeNG `p-select` (`appendTo="body"`) to choose the fee type (selecting `Custom` / `other` shows an inline text input side-by-side next to the dropdown) and a compact `$ | %` toggle so users can enter either a fixed dollar amount or a percentage calculated live from the dishes subtotal (displaying `= $X.XX` beneath the input).
- **Tip control:** Uses `pantry-segmented-control` presets with live dollar previews shown only when the pre-tax basis (**subtotal minus discounts**, never fees or tax) is greater than `$0.00`, keeping presets clean (`15%`, `18%`, `20%`) before dishes are entered, plus a `Custom` option switching between `$` and `%`. Presets recalculate as dishes change; a custom `$` amount does not.
- **Summary ledger & total-only mode:** Summary totals render inside a quiet tonal inset container (`rounded-xl`) at the bottom of the receipt card, keeping both itemized totals and the total-only currency input right-aligned to the ledger column. When there are 0 dishes and 0 fees, the summary Total becomes an editable currency input (`p-inputNumber mode="currency"`) with a helper hint inviting users to itemize or just enter what they paid.
- **Reconciliation alert:** When a scanned receipt's printed total differs from the calculated total, a warning `pantry-alert` reports both amounts and offers `Use receipt total` (adds a single `adjustment` or `discount` row labeled `"Receipt adjustment"`) and `Keep mine`.
- **Sticky mobile summary bar:** On `<lg`, a sticky bottom bar reuses the Restock dock pattern (flat card border and ambient shadow at rest, floating overlay shadow when pinned) to keep **Total** and **Save** reachable.

#### Restaurants, delivery providers, and detail pages

- **Lean navigation (Inventory & Dining):** Sidebar **Inventory** links directly to **Ingredient items** (`/inventory/items`, with `/inventory` redirecting there), matching **Dining** (`/dining`) so neither section carries a redundant overview page.
- **Home (`/home`):** App-wide dashboard, notification, and status hub composed of: (1) header with date, kitchen name, and editor-only quick actions (`Plan meal` `btn-secondary`, `Add item` `btn-primary`); (2) conditional notifications band using `pantry-alert` with inline trailing `[alertActions]` `btn-ghost` links (expiring/expired delivery subscriptions and checked shopping items ready to restock — omitted when clear); (3) a unified `pantryCard` (`.glass-card`, `padding="none"`, `overflow-hidden`) 4-column clickable status ledger (`In stock`, `Meals today`, `To buy`, `Dining (<month>)`, 2×2 on `<lg`) divided by 1px slate hairlines, pairing an inline leading icon + `type-label` heading, subtle hover/focus `pi-arrow-up-right` cue, `type-value tabular-nums` readout, and 6px semantic status dots; and (4) an asymmetric `8 / 4` desktop workspace (`lg:grid-cols-12 items-start`) pairing a primary column (`lg:col-span-8`: `Today's meals`, `Cookable recipes`, and conditional `Running low` staples) with a utility rail (`lg:col-span-4`: `Stock attention` / compact all-clear card, `Shopping list` preview, and `Storage locations`).
- **Dining navigation:** Sidebar **Dining** is an expandable group matching Inventory, containing **Restaurants** (`/dining`) and **Delivery providers** (`/dining/providers`). The order-type label for `'restaurant'` is **Dine-in**.
- **`/dining` (list):** Uses `pantry-page-header` with a subtitle and an `Add restaurant` primary action linking to `/dining/new`, a borderless toolbar pairing `pantry-search-input`, `pantry-segmented-control` status filter (`Active` / `All` / `Archived`), and a `pantry-filter-select` (`Options: All | Dine-in | Takeout | Delivery`), and a full-width `glass-card` table card. Desktop renders a sortable table (`Restaurant | Options | Dishes | Orders | Last ordered | Status`) with subtle fulfillment icons (`pantry-tooltip`, muted when inferred from past orders), `tabular-nums` counts, neutral status text or an `Archived` `pantry-badge` (`variant="neutral"` — never status hues), and row-click navigation to `/dining/:id`. Phones (`<md`) render a stacked list with restaurant name, optional `Archived` badge, trailing chevron, and order/dish meta (`N orders · last on <date> · M dishes`). Footer uses `pantry-data-table-pagination`.
- **`/dining/new` & `/dining/:id/edit` (add/edit):** Follows the **Canonical Add/Edit Form Page Template** (`pantry-page-header [centered]="true"` with flush-left Back link, edit-only minimalist `btn-icon` Archive/Restore action wrapped in `pantry-tooltip`, stacked `pantry-card`s for Details, Fulfillment options, and Direct delivery with `w-full md:w-4/5 mx-auto` inner fields, and bottom `border-t` right-aligned `Cancel` + `Add restaurant`/`Save` footer).
- **`/dining/:id` (detail):** Uses `pantry-page-header` with Back, the name (optional `Archived` `pantry-badge` in `headerMeta`), and icon-only `btn-icon` actions wrapped in `pantry-tooltip` for Edit (linking to `/dining/:id/edit`) and Archive/Restore (confirmed via `pantry-confirm-dialog`). A summary `<dl>` metrics card displays `Dishes`, `Orders`, and `Last ordered` (`type-value tabular-nums`) alongside inline 42px fulfillment toggle chips (`Dine-in | Takeout | Delivery`; inferred options render with a dashed border and `(Inferred)` label). Below it, an `8 / 4` desktop grid pairs **Dishes** (`lg:col-span-8`, `.glass-card` table with `Dine-in | Takeout | Delivery` click-to-edit inline currency cells, muted non-clickable `"N/A"` when an option is explicitly unavailable, and a compact `pantry-segmented-control` delivery provider price switcher above the table when delivery options exist) with a right column holding **Delivery** (linked providers plus direct `"<Name> Delivery"`, sorted by effective delivery fee with a neutral `Lowest` badge, waived-subscription label, min-subtotal hint, optional external menu link, and Add/Edit `pantry-dialog`) above **Recent orders** (last 10 orders linking to `/meal-planner/plan?mealId=…`).
- **`/dining/:id/dishes/new` & `/dining/:id/dishes/:dishId/edit` (add/edit dish):** Follows the **Canonical Add/Edit Form Page Template** (`pantry-page-header [centered]="true"` with flush-left Back link and restaurant subtitle, edit-only minimalist `btn-icon` Archive action, stacked `pantry-card`s for Details and Prices with `w-full md:w-4/5 mx-auto` inner fields, hiding explicitly unavailable order types and surfacing per-provider delivery app prices when linked, plus bottom `border-t` right-aligned `Cancel` + `Add dish`/`Save` footer).
- **`/dining/providers` & `/dining/providers/new|/dining/providers/:id/edit`:** Matches the `/dining` list table (`Provider | Subscription | Default fee | Restaurants | Status`, with neutral `Active` subscription badges and `Expiring soon`/`Expired` status badges plus auto-renew/expiry meta) and the standard centered form layout (`pantry-page-header [centered]="true"`, stacked `pantry-card`s with inner `w-full md:w-4/5 mx-auto`) for Provider defaults and Subscription dates/auto-renew.
- **Meal Planner eat-out form:** Disables order types explicitly marked unavailable on an existing restaurant (newly created inline restaurants keep all 3 enabled), and when `orderType === 'delivery'` shows a **Delivery provider** `p-select` (`appendTo="body"`, auto-selecting the last-used provider and auto-filling/waiving the delivery fee charge row and dish price hints).

### Shell Surface (flat slate + matte grain)

The app shell paints one static surface behind every page. It is painted once, on the app root `.shell-atmosphere`. The surface has two layers:

1. **Base:** Slate 50 in light mode. Slate 900 in dark mode.
2. **Matte grain:** a barely visible 256px SVG noise tile on top (`grain-light.svg`, `grain-dark.svg`).

The surface is static and solid. It has no gradients, no motion, no transition, and no dot grid. Do not add patterns, illustrations, or decorative drawings. Print is white.

### Theme

The theme is the stored choice (`localStorage` key `pantry.theme`) when it exists. Otherwise it follows `prefers-color-scheme`. The color palette (`ember` default, `ocean`, `sage`, `plum`) is stored in `localStorage` (`pantry.palette`) and synced with the user profile (`colorPalette`). A script in `index.html` sets the `.dark` class and `data-palette` attribute before the first paint, so the page does not flash the wrong theme or palette. `ThemeService` keeps both attributes, the PrimeNG preset (`updatePrimaryPalette` / `updateSurfacePalette`), and the `theme-color` meta tag in sync afterward (using the active palette's `surface-50` in light mode and `surface-900` in dark mode). `color-scheme` on `html` follows the `.dark` class, so native scrollbars and form controls match the theme. The page is never "always dark" before boot.

## Do's and Don'ts

### Do:

- **Do** keep every single-line control at exactly 42px tall with a 12px radius.
- **Do** use Ember Orange only for primary actions, focus, selection, and the current navigation location.
- **Do** use the five named type roles and natural-case labels.
- **Do** separate content with 1px slate borders and tonal steps before reaching for shadow.
- **Do** pair every status color with a text label or icon, in both themes.
- **Do** let the shell own outer gutters; pages set only their content measure.
- **Do** verify light and dark themes together; check contrast against the composited card surface, not the raw token.
- **Do** provide `prefers-reduced-motion` fallbacks for any animation.
- **Do** use design tokens (`primary-*`, `surface-*`, `navy-900`) instead of hex values in templates.
- **Do** use `pantry-confirm-dialog` for confirmations, `pantry-alert` for inline messages, `pantry-segmented-control` for single-choice toggles, and the shared `@ui` primitives (`pantry-dialog`, `pantry-page-header`, `pantry-checkbox-row`, `pantry-disclosure`, `pantry-progress-bar`, `pantry-filter-select`, `pantry-quantity-stepper`, `pantry-menu-button`) instead of hand-rolled equivalents.
- **Do** use sentence case for all UI text.
- **Do** keep touch targets at 42px or larger on phones.

### Don't:

- **Don't** use emerald, amber, or rose for decoration, categories, or branding.
- **Don't** use tracked uppercase field labels or extra-bold headings.
- **Don't** nest a card inside a sub-panel, or add competing headings and badge clusters around a task.
- **Don't** add outer horizontal or vertical padding wrappers to pages.
- **Don't** put content directly on the shell background; it belongs on a card.
- **Don't** add patterns, illustrations, or decorative drawings to the background.
- **Don't** animate the background.
- **Don't** add a second background layer or a per-page background.
- **Don't** put backdrop blur on panels over the surface.
- **Don't** use translucent fills for status surfaces. Alerts and status call-outs stay opaque, so the shell surface does not show through them.
- **Don't** shrink desktop tables or controls to fit phones; restructure instead.
- **Don't** hand-roll search inputs, spinners, skeletons, empty states, badge pills, segmented controls, alerts, confirm dialogs, dialogs, page headers, checkbox rows, disclosures, progress bars, filter selects, quantity steppers, menu buttons, native selects, or popup menus. Use the `@ui` primitive or PrimeNG control.
- **Don't** write long inline Tailwind button strings; use the `btn-*` classes.
- **Don't** hardcode brand hexes (`#ea580c`, `#141c2e`, `#0d1322`, `#f8fafc`) in templates.
- **Don't** use native `confirm()`, `pi-spin`, `font-extrabold`, `text-gray-*`, `red-*` colors, or text smaller than 12px.
- **Don't** use an orange fill on an element that is not clickable or current.
- **Don't** introduce new control heights, radii, button variants, or badge variants without recording them in this file.

## Implementation

This file is the single source of truth for Pantry's visual design. If another document disagrees with it, this file wins; fix the other document or archive it. Product facts live in `PRODUCT.md`; the sidecar `.impeccable/design.json` carries machine-readable extensions and is regenerated with this file.

### Where to change things

| To change                                                                                                 | Location                                                                                       | Notes                                                                                                                                                                                                                                                          |
| :-------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Color, font, and type-role tokens                                                                         | `frontend/src/styles.scss` (`@theme`, `type-*` classes)                                        | Update the frontmatter here in the same change.                                                                                                                                                                                                                |
| Brand primary palette & color palettes                                                                      | `frontend/src/app/core/themes/color-palettes.ts` + `frontend/src/styles.scss` (`:root[data-palette]`) | `app.config.ts` (`MyPreset`) reads the default `ember` palette from `color-palettes.ts`; keep both files in sync. |
| Navy popovers                                                                                             | `@theme` `--color-navy-900`                                                                    | Consume via `bg-navy-900`.                                                                                                                                                                                                                                     |
| All buttons                                                                                               | `frontend/src/styles.scss` button contract classes                                             | Every `btn-*` consumer inherits.                                                                                                                                                                                                                               |
| All inputs, selects, overlays, date pickers                                                               | `frontend/src/styles.scss` PrimeNG override block                                              | Every PrimeNG control inherits.                                                                                                                                                                                                                                |
| Card surfaces and shell surface                                                                           | `frontend/src/styles.scss` (`.glass-card`, `.sub-card`, `.shell-atmosphere`) and `pantry-card` |                                                                                                                                                                                                                                                                |
| Search, spinner, skeleton, empty state, badge, form field, card, alert, segmented control, confirm dialog | `frontend/src/app/components/ui/<name>/`                                                       | Edit the primitive. Add a typed variant prop for page-specific needs. Use a scoped override only when no prop genuinely fits. Record it under Documented Exceptions.                                                                                           |
| Dark mode & color palette                                                                                 | `frontend/src/app/core/services/theme.service.ts`                                              | `ThemeService` is the only writer of `.dark` and `data-palette` on `<html>`. It syncs with `themePreference` and `colorPalette`. `index.html` applies them before boot to prevent a flash. Never touch `documentElement` theming attributes elsewhere. |

### Documented Exceptions

These are the only sanctioned deviations. Each is allowlisted in `frontend/tools/check-design-system.mjs` and must keep its reason here.

| Location                                          | Pattern                                                  | Why it remains                                                                                                                                       |
| :------------------------------------------------ | :------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toast-container.component.ts` (status icon tile) | Emerald / rose / amber tinted tile behind the toast icon | A status icon tile, not a badge. The toast also shows a text title.                                                                                  |
| `signup.component.ts` (password strength meter)   | Rose / amber / emerald meter segments                    | The meter shows password strength, not food status. It always shows a text verdict next to the color. Color is never the only signal.                |
| `sidebar.component.html` (mobile logo tile)       | Orange fill on the logo tile                             | The tile is a brand mark and a link to Home. It is clickable, so it follows The One Warm Note Rule.                                                  |
| Ingredient category and group colors              | A clamped data-driven palette                            | Users pick category and group colors. The palette excludes the status hues (emerald, amber, rose), so a category color is never read as food status. |

Anything else that trips the guardrails is a regression; fix it with the canonical pattern. To request a new exception, add an entry to `ALLOWLIST` in `frontend/tools/check-design-system.mjs` **and** a row above. Unexplained allowlist entries are rejected in review.

### Enforcement

- `npm run lint:design-system` scans page and component templates (including inline `.ts` templates and the app shell). It fails on two kinds of rule.
  - **Hard rules** (no legacy offenders allowed): native `<select>`, `animate-spin` spinners, `animate-pulse` skeletons, inline primary-button strings, inline badge pills, and hardcoded brand hexes.
  - **Ratchet rules** (legacy offenders are counted per file): `pi-spin`, native `confirm()`, `font-extrabold`, `uppercase` with `tracking-*`, arbitrary 9–11px text, Tailwind `red-*` colors, `text-gray-*`, forced heights (`!h-[...]`), a page root with `max-w-*` and `mx-auto` (first root element only), and the remaining native `<select>` in Profile. A file can never exceed its stored count. A new file starts at zero.
- `npm run lint:i18n` fails on a template without Transloco and on user-visible English literals. The literal detector finds text nodes outside `{{ }}` and literal `placeholder`, `title`, `aria-label`, and `alt` attributes. The literal detector excludes the `ui/` primitives.
- **Ratchet files:** `frontend/tools/design-system-ratchet.json` and `frontend/tools/i18n-literals-ratchet.json` store the counts. The check scripts hold the `ALLOWLIST` and the `I18N_DEBT` list.
- **Regenerate the counts:** run `npm run lint:ratchet:update` in `frontend/` only after you fix offenders. Counts only go down. Never run it to hide a new offender. Review the diff of both JSON files before you commit.
- `npm run validate:design-system` is the full gate for every UI task: Prettier → ESLint → design-system guardrails → i18n guardrail → Vitest → production build.
- Component specs in `frontend/src/app/components/ui/*/` cover each primitive's variants and states.
- When replacing a pattern, migrate every caller, then remove the dead styles; never leave a parallel "temporary" implementation.

### Current state notes

- **Typography** is the October 2026 system-font prototype (it replaced Inter). Validate wrapping and platform font differences before treating it as final. Background: `docs/typography-prototype.md`.
- **Page geometry** (`page-layout`, `page-header`) is used by all routed pages except the auth pages, the design-system page and the unused categories page. Page titles are `h1`. A back link sits above the title in the header.
- **Open follow-ups:**
  - `text-surface-400` meta text in about 35 pages.
  - The dark `glass-card` contrast against the Slate 900 body.
  - Migration of existing call sites to `pantry-confirm-dialog`, `pantry-segmented-control`, and `pantry-alert`.
  - The legacy `Tab` enum (now in `core/models/tab.model.ts`).
  - The "Forgot password" flow. It is a follow-up feature. The login page has no link for it.
- **Inventory rollback (2026-10-04):** the Ingredient, Ingredient Item, and Ingredient Group pages and forms were restored to their original implementations at the user's request. The cleanup-specific inventory toolbar, table, shared editor, and centered-form classes are gone; earlier I-phase screenshots and contracts no longer describe the live inventory pages. See `docs/design-evidence/inventory-rollback/README.md`.

### Related records (history, not authority)

- `docs/design-review-2026-10-03.md`: the full-application design review and its findings.
- `docs/ui-cleanup-plan.md`: the living cleanup plan and task progress.
- `docs/design-evidence/`: rendered verification evidence (for example, `S03-S07/README.md`).
- `docs/archive/`: superseded specifications (`design-system.md`, `design-system-index.md`, `design-system-audit.md`, `DESIGN_SYSTEM.md`).
