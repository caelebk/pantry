export interface IngredientCategory {
  id: number;
  name: string;
  icon?: string;
  color?: string;
  description?: string;
}

export interface CreateIngredientCategoryPayload {
  name: string;
  icon?: string;
  color?: string;
  description?: string;
}

export interface UpdateIngredientCategoryPayload {
  name?: string;
  icon?: string | null;
  color?: string | null;
  description?: string | null;
}

export interface CategoryAccentColor {
  name: string;
  hex: string;
}

export const CATEGORY_EMOJI_PRESETS: readonly string[] = [
  '🥩',
  '🍗',
  '🐟',
  '🥚',
  '🫘',
  '🥛',
  '🧀',
  '🧈',
  '🌾',
  '🍞',
  '🍝',
  '🥐',
  '🫒',
  '🥜',
  '🥬',
  '🥦',
  '🥕',
  '🍅',
  '🍎',
  '🍋',
  '🧄',
  '🌶️',
  '🧂',
  '🌿',
  '🍶',
  '🍯',
  '🥫',
  '☕',
  '🍵',
  '🧃',
  '🍷',
  '🍪',
  '🍫',
  '🧊',
  '🍱',
  '📦',
  '🐾',
  '🍼',
  '💊',
  '🧼',
];

export const CATEGORY_ACCENT_COLORS: readonly CategoryAccentColor[] = [
  { name: 'Slate', hex: '#64748b' },
  { name: 'Sky', hex: '#0284c7' },
  { name: 'Cyan', hex: '#0891b2' },
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Indigo', hex: '#4f46e5' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Purple', hex: '#9333ea' },
  { name: 'Fuchsia', hex: '#c026d3' },
  { name: 'Teal', hex: '#0d9488' },
];
