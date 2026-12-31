import type {
  CreateIngredientCategoryDTO,
  UpdateIngredientCategoryDTO,
} from '../models/data-models/ingredient-category.model.ts';

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const NAME_MIN_LENGTH = 2;
const NAME_MAX_LENGTH = 80;
const DESCRIPTION_MAX_LENGTH = 240;
const ICON_MAX_LENGTH = 16;

export type ValidationResult<T> =
  | { valid: true; data: T }
  | { valid: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateOptionalText(
  value: unknown,
  field: string,
  maxLength: number,
  allowNull: boolean,
): ValidationResult<string | null | undefined> {
  if (value === undefined) return { valid: true, data: undefined };
  if (value === null) {
    if (allowNull) return { valid: true, data: null };
    return { valid: true, data: undefined };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: `${field} must be a string.` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { valid: true, data: allowNull ? null : undefined };
  }
  if (trimmed.length > maxLength) {
    return { valid: false, error: `${field} must be at most ${maxLength} characters.` };
  }
  return { valid: true, data: trimmed };
}

function validateOptionalColor(
  value: unknown,
  allowNull: boolean,
): ValidationResult<string | null | undefined> {
  if (value === undefined) return { valid: true, data: undefined };
  if (value === null) {
    return { valid: true, data: allowNull ? null : undefined };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: 'Color must be a string.' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { valid: true, data: allowNull ? null : undefined };
  }
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    return { valid: false, error: 'Color must be a valid 6-digit hex code (e.g. #10b981).' };
  }
  return { valid: true, data: trimmed };
}

export function validateCreateIngredientCategoryDTO(
  input: unknown,
): ValidationResult<CreateIngredientCategoryDTO> {
  if (!isPlainObject(input)) {
    return { valid: false, error: 'Invalid ingredient category payload.' };
  }

  if (typeof input.name !== 'string') {
    return { valid: false, error: 'Name is required and must be a string.' };
  }
  const name = input.name.trim();
  if (name.length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH) {
    return {
      valid: false,
      error: `Name must be between ${NAME_MIN_LENGTH} and ${NAME_MAX_LENGTH} characters.`,
    };
  }

  const descriptionResult = validateOptionalText(
    input.description,
    'Description',
    DESCRIPTION_MAX_LENGTH,
    false,
  );
  if (!descriptionResult.valid) return descriptionResult;

  const iconResult = validateOptionalText(input.icon, 'Icon', ICON_MAX_LENGTH, false);
  if (!iconResult.valid) return iconResult;

  const colorResult = validateOptionalColor(input.color, false);
  if (!colorResult.valid) return colorResult;

  const data: CreateIngredientCategoryDTO = { name };
  if (typeof descriptionResult.data === 'string') data.description = descriptionResult.data;
  if (typeof iconResult.data === 'string') data.icon = iconResult.data;
  if (typeof colorResult.data === 'string') data.color = colorResult.data;

  return { valid: true, data };
}

export function validateUpdateIngredientCategoryDTO(
  input: unknown,
): ValidationResult<UpdateIngredientCategoryDTO> {
  if (!isPlainObject(input)) {
    return { valid: false, error: 'Invalid ingredient category payload.' };
  }

  const data: UpdateIngredientCategoryDTO = {};

  if (input.name !== undefined) {
    if (typeof input.name !== 'string') {
      return { valid: false, error: 'Name must be a string.' };
    }
    const name = input.name.trim();
    if (name.length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH) {
      return {
        valid: false,
        error: `Name must be between ${NAME_MIN_LENGTH} and ${NAME_MAX_LENGTH} characters.`,
      };
    }
    data.name = name;
  }

  const descriptionResult = validateOptionalText(
    input.description,
    'Description',
    DESCRIPTION_MAX_LENGTH,
    true,
  );
  if (!descriptionResult.valid) return descriptionResult;
  if (input.description !== undefined) data.description = descriptionResult.data;

  const iconResult = validateOptionalText(input.icon, 'Icon', ICON_MAX_LENGTH, true);
  if (!iconResult.valid) return iconResult;
  if (input.icon !== undefined) data.icon = iconResult.data;

  const colorResult = validateOptionalColor(input.color, true);
  if (!colorResult.valid) return colorResult;
  if (input.color !== undefined) data.color = colorResult.data;

  return { valid: true, data };
}
