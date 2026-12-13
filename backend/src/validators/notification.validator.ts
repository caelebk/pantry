import { DigestFrequency } from '../models/data-models/notification.model.ts';
import { ValidationResult } from './auth.validator.ts';

export const VALID_DIGEST_FREQUENCIES: readonly DigestFrequency[] = ['daily', 'weekly'];

const PREFERENCE_FIELDS = [
  'digestEnabled',
  'digestFrequency',
  'digestHour',
  'expiryWindowDays',
  'includeTonightDinner',
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates notification preference update payloads before reaching the digest service.
 */
export function validateUpdateNotificationPreferences(body: unknown): ValidationResult {
  if (!isPlainObject(body)) {
    return { isValid: false, errors: ['Request body must be a JSON object.'] };
  }

  const hasAnyField = PREFERENCE_FIELDS.some((field) => body[field] !== undefined);
  if (!hasAnyField) {
    return {
      isValid: false,
      errors: ['At least one notification preference field must be provided.'],
    };
  }

  const errors: string[] = [];

  if (body.digestEnabled !== undefined && typeof body.digestEnabled !== 'boolean') {
    errors.push('digestEnabled must be a boolean.');
  }

  if (body.digestFrequency !== undefined) {
    if (
      typeof body.digestFrequency !== 'string' ||
      !(VALID_DIGEST_FREQUENCIES as readonly string[]).includes(body.digestFrequency)
    ) {
      errors.push('digestFrequency must be either "daily" or "weekly".');
    }
  }

  if (body.digestHour !== undefined) {
    if (
      typeof body.digestHour !== 'number' ||
      !Number.isInteger(body.digestHour) ||
      body.digestHour < 0 ||
      body.digestHour > 23
    ) {
      errors.push('digestHour must be an integer between 0 and 23.');
    }
  }

  if (body.expiryWindowDays !== undefined) {
    if (
      typeof body.expiryWindowDays !== 'number' ||
      !Number.isInteger(body.expiryWindowDays) ||
      body.expiryWindowDays < 1 ||
      body.expiryWindowDays > 30
    ) {
      errors.push('expiryWindowDays must be an integer between 1 and 30.');
    }
  }

  if (
    body.includeTonightDinner !== undefined &&
    typeof body.includeTonightDinner !== 'boolean'
  ) {
    errors.push('includeTonightDinner must be a boolean.');
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}
