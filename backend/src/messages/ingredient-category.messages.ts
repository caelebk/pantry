import { CommonMessages } from './common.messages.ts';

export const IngredientCategoryMessages = {
  ...CommonMessages,
  INVALID_ID: 'Invalid ID provided.',
  INVALID_BODY: 'Invalid ingredient category payload.',
  NOT_FOUND: 'Ingredient category not found.',
  DUPLICATE_NAME: 'An ingredient category with this name already exists in this kitchen.',

  // Service errors
  DB_RETRIEVE_INGREDIENT_CATEGORIES_ERROR:
    'Failed to retrieve ingredient categories from the database.',
  DB_RETRIEVE_INGREDIENT_CATEGORY_ERROR:
    'Failed to retrieve ingredient category from the database.',
  DB_CREATE_INGREDIENT_CATEGORY_ERROR: 'Failed to create ingredient category in the database.',
  DB_UPDATE_INGREDIENT_CATEGORY_ERROR: 'Failed to update ingredient category in the database.',
  DB_DELETE_INGREDIENT_CATEGORY_ERROR: 'Failed to delete ingredient category from the database.',
};

// Legacy alias export
export const NutrientTypeMessages = IngredientCategoryMessages;
