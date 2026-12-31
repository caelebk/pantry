export interface DefaultIngredientCategory {
  readonly name: string;
  readonly icon: string;
  readonly color: string;
  readonly description: string;
}

/**
 * Canonical default Tier-1 Ingredient Categories seeded for every kitchen.
 * Mirrors backend/scripts/seed_data.ts -> seedData.ingredient_categories.
 */
export const DEFAULT_INGREDIENT_CATEGORIES: readonly DefaultIngredientCategory[] = [
  {
    name: 'Protein & Eggs',
    icon: '🥩',
    color: '#ef4444',
    description: 'Meat, seafood, eggs, legumes, and other protein-rich ingredients.',
  },
  {
    name: 'Dairy',
    icon: '🥛',
    color: '#38bdf8',
    description: 'Milk, cream, cheese, yogurt, cultured dairy, and butter.',
  },
  {
    name: 'Grains & Bakery',
    icon: '🌾',
    color: '#f59e0b',
    description: 'Grains, pasta, bread, baked goods, and baking ingredients.',
  },
  {
    name: 'Oils, Nuts & Seeds',
    icon: '🫒',
    color: '#22c55e',
    description: 'Cooking oils, nuts, seeds, nut butters, and other shelf-stable fats.',
  },
  {
    name: 'Produce',
    icon: '🥬',
    color: '#10b981',
    description: 'Fresh fruits, vegetables, leafy greens, herbs, and aromatics.',
  },
  {
    name: 'Herbs, Spices & Seasonings',
    icon: '🧂',
    color: '#8b5cf6',
    description: 'Spices, herbs, seasonings, and flavor enhancers for culinary prep.',
  },
  {
    name: 'Condiments & Sauces',
    icon: '🍶',
    color: '#06b6d4',
    description: 'Sauces, dressings, vinegars, dips, and table condiments.',
  },
  {
    name: 'Beverages',
    icon: '☕',
    color: '#64748b',
    description: 'Hot and cold beverages, juices, coffees, teas, and liquid refreshments.',
  },
  {
    name: 'Snacks & Prepared Foods',
    icon: '📦',
    color: '#94a3b8',
    description: 'Snacks, sweets, frozen foods, and ready-to-eat or instant meals.',
  },
] as const;
