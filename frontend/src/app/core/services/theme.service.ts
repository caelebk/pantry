import { Injectable, inject, signal } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { updatePrimaryPalette, updateSurfacePalette } from '@primeng/themes';
import {
  ColorPaletteId,
  DEFAULT_COLOR_PALETTE,
  getColorPalette,
  isValidColorPalette,
} from '../themes/color-palettes';

export type ThemePreference = 'dark' | 'light' | 'system';

/** localStorage key shared with the pre-boot script in `index.html`. */
export const THEME_STORAGE_KEY = 'pantry.theme';

/** localStorage key shared with the pre-boot script in `index.html`. */
export const PALETTE_STORAGE_KEY = 'pantry.palette';

/** Stored explicit choice if there is one, otherwise the OS colour scheme. */
function readStoredTheme(): 'dark' | 'light' | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // Storage can be blocked; treat as no stored choice.
  }
  return null;
}

function readStoredPalette(): ColorPaletteId | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(PALETTE_STORAGE_KEY);
    if (isValidColorPalette(stored)) return stored;
  } catch {
    // Storage can be blocked; treat as no stored choice.
  }
  return null;
}

function resolveInitialDarkMode(): boolean {
  if (typeof window === 'undefined') return true;
  const stored = readStoredTheme();
  if (stored) return stored === 'dark';
  return !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolveInitialPalette(): ColorPaletteId {
  return readStoredPalette() ?? DEFAULT_COLOR_PALETTE;
}

function persistTheme(value: 'dark' | 'light' | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.localStorage.setItem(THEME_STORAGE_KEY, value);
    else window.localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Storage can be blocked; the theme still applies for this session.
  }
}

function persistPalette(value: ColorPaletteId | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.localStorage.setItem(PALETTE_STORAGE_KEY, value);
    else window.localStorage.removeItem(PALETTE_STORAGE_KEY);
  } catch {
    // Storage can be blocked; the palette still applies for this session.
  }
}

/**
 * Single source of truth for application theming.
 *
 * All dark-mode toggling and color palette switching must go through this
 * service so that the `.dark` class and `data-palette` attribute on `<html>`
 * stay consistent across the app shell and standalone surfaces (auth pages).
 * Do not manipulate `documentElement.classList` or `dataset.palette` directly elsewhere.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  /** Reactive current mode. `true` = dark, `false` = light. */
  readonly darkMode = signal(resolveInitialDarkMode());
  /** Reactive current color palette. */
  readonly colorPalette = signal<ColorPaletteId>(resolveInitialPalette());
  private meta = inject(Meta);

  /** Re-syncs the signals from whatever document state is already applied. */
  initializeFromDocument(): void {
    if (typeof document === 'undefined') return;
    this.darkMode.set(document.documentElement.classList.contains('dark'));
    const attrPalette = document.documentElement.dataset['palette'];
    if (isValidColorPalette(attrPalette)) {
      this.colorPalette.set(attrPalette);
    }
  }

  /** Applies an explicit light/dark mode to the document root. */
  apply(isDark: boolean): void {
    this.darkMode.set(isDark);
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', isDark);
    this.syncThemeColorMeta(isDark, this.colorPalette());
  }

  /** Applies a color palette to the document root and PrimeNG theme without persisting. */
  applyPalette(paletteId: ColorPaletteId): void {
    const palette = getColorPalette(paletteId);
    this.colorPalette.set(palette.id);
    if (typeof document === 'undefined') return;
    document.documentElement.dataset['palette'] = palette.id;
    updatePrimaryPalette(palette.primary);
    updateSurfacePalette(palette.surface);
    this.syncThemeColorMeta(this.darkMode(), palette.id);
  }

  private syncThemeColorMeta(isDark: boolean, paletteId: ColorPaletteId): void {
    const palette = getColorPalette(paletteId);
    this.meta.updateTag({
      name: 'theme-color',
      content: isDark ? palette.surface[900] : palette.surface[50],
    });
  }

  /** Flips the current mode. Returns the resulting mode. */
  toggle(): boolean {
    const next = !this.darkMode();
    this.apply(next);
    persistTheme(next ? 'dark' : 'light');
    return next;
  }

  /**
   * Applies the account preference loaded from the server. A local explicit choice
   * (stored by the toggle) wins, and a server 'system' never overrides it.
   * Only 'light' or 'dark' is applied, and only when nothing is stored locally.
   */
  syncFromUserPreference(preference: string): void {
    if (preference !== 'dark' && preference !== 'light') return;
    if (readStoredTheme()) return;
    persistTheme(preference);
    this.apply(preference === 'dark');
  }

  /**
   * Applies the account color palette loaded from the server when nothing
   * valid is stored locally yet.
   */
  syncFromUserPalette(palette?: string | null): void {
    if (!isValidColorPalette(palette)) return;
    if (readStoredPalette()) return;
    persistPalette(palette);
    this.applyPalette(palette);
  }

  /**
   * Applies a preference the user just chose on the profile page.
   * Explicit choices replace the stored value; 'system' clears it and follows the OS.
   */
  setUserPreference(preference: string): void {
    if (preference === 'dark' || preference === 'light') {
      persistTheme(preference);
      this.apply(preference === 'dark');
      return;
    }
    persistTheme(null);
    const prefersDark =
      typeof window !== 'undefined' &&
      !!window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    this.apply(prefersDark);
  }

  /** Persists and applies a color palette chosen by the user. */
  setUserPalette(palette: string): void {
    const resolved = isValidColorPalette(palette) ? palette : DEFAULT_COLOR_PALETTE;
    persistPalette(resolved);
    this.applyPalette(resolved);
  }
}
