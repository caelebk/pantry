export type ColorPaletteId = 'ember' | 'ocean' | 'sage' | 'plum';

export interface PaletteScale {
  50: string;
  100: string;
  200: string;
  300: string;
  400: string;
  500: string;
  600: string;
  700: string;
  800: string;
  900: string;
  950: string;
}

export interface SurfaceScale extends PaletteScale {
  0: string;
}

export interface ColorPaletteDefinition {
  id: ColorPaletteId;
  labelKey: string;
  primary: PaletteScale;
  primaryRgb: string;
  surface: SurfaceScale;
  navy900: string;
  navy950: string;
}

export const DEFAULT_COLOR_PALETTE: ColorPaletteId = 'ember';

export const COLOR_PALETTES: readonly ColorPaletteDefinition[] = [
  {
    id: 'ember',
    labelKey: 'profile.palette.options.ember',
    primary: {
      50: '#fff7ed',
      100: '#ffedd5',
      200: '#fed7aa',
      300: '#fdba74',
      400: '#fb923c',
      500: '#f97316',
      600: '#ea580c',
      700: '#c2410c',
      800: '#9a3412',
      900: '#7c2d12',
      950: '#431407',
    },
    primaryRgb: '249, 115, 22',
    surface: {
      0: '#ffffff',
      50: '#f8fafc',
      100: '#f1f5f9',
      200: '#e2e8f0',
      300: '#cbd5e1',
      400: '#94a3b8',
      500: '#64748b',
      600: '#475569',
      700: '#334155',
      800: '#1e293b',
      900: '#0f172a',
      950: '#020617',
    },
    navy900: '#141c2e',
    navy950: '#0d1322',
  },
  {
    id: 'ocean',
    labelKey: 'profile.palette.options.ocean',
    primary: {
      50: '#eff6ff',
      100: '#dbeafe',
      200: '#bfdbfe',
      300: '#93c5fd',
      400: '#60a5fa',
      500: '#3b82f6',
      600: '#2563eb',
      700: '#1d4ed8',
      800: '#1e40af',
      900: '#1e3a8a',
      950: '#172554',
    },
    primaryRgb: '59, 130, 246',
    surface: {
      0: '#ffffff',
      50: '#f5f8fc',
      100: '#ebf1f8',
      200: '#dce4f0',
      300: '#c2cee0',
      400: '#8f9fb5',
      500: '#607189',
      600: '#445369',
      700: '#313e52',
      800: '#1c273a',
      900: '#0e1627',
      950: '#050a14',
    },
    navy900: '#111c33',
    navy950: '#0a1222',
  },
  {
    id: 'sage',
    labelKey: 'profile.palette.options.sage',
    primary: {
      50: '#f0fdfa',
      100: '#ccfbf1',
      200: '#99f6e4',
      300: '#5eead4',
      400: '#2dd4bf',
      500: '#14b8a6',
      600: '#0d9488',
      700: '#0f766e',
      800: '#115e59',
      900: '#134e4a',
      950: '#042f2e',
    },
    primaryRgb: '20, 184, 166',
    surface: {
      0: '#ffffff',
      50: '#f7f8f6',
      100: '#eef0ec',
      200: '#dfe3dc',
      300: '#c6cdc2',
      400: '#919b8d',
      500: '#626c5f',
      600: '#485145',
      700: '#353c33',
      800: '#20261f',
      900: '#121611',
      950: '#070907',
    },
    navy900: '#18201a',
    navy950: '#0e1410',
  },
  {
    id: 'plum',
    labelKey: 'profile.palette.options.plum',
    primary: {
      50: '#f5f3ff',
      100: '#ede9fe',
      200: '#ddd6fe',
      300: '#c4b5fd',
      400: '#a78bfa',
      500: '#8b5cf6',
      600: '#7c3aed',
      700: '#6d28d9',
      800: '#5b21b6',
      900: '#4c1d95',
      950: '#2e1065',
    },
    primaryRgb: '139, 92, 246',
    surface: {
      0: '#ffffff',
      50: '#f8f7fa',
      100: '#f1eff5',
      200: '#e3dfe9',
      300: '#ccc6d6',
      400: '#9790a3',
      500: '#686175',
      600: '#4d4759',
      700: '#383342',
      800: '#221e2b',
      900: '#13101a',
      950: '#08060c',
    },
    navy900: '#191526',
    navy950: '#100d19',
  },
] as const;

const PALETTE_MAP = new Map<ColorPaletteId, ColorPaletteDefinition>(
  COLOR_PALETTES.map((palette) => [palette.id, palette]),
);

export function isValidColorPalette(value: unknown): value is ColorPaletteId {
  return typeof value === 'string' && PALETTE_MAP.has(value as ColorPaletteId);
}

export function getColorPalette(id?: string | null): ColorPaletteDefinition {
  if (isValidColorPalette(id)) {
    return PALETTE_MAP.get(id)!;
  }
  return PALETTE_MAP.get(DEFAULT_COLOR_PALETTE)!;
}
