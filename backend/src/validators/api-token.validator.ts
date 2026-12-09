/**
 * Validators for Kitchen Personal Access Tokens (PATs) used by MCP / Hermes Agent.
 */

import { ApiTokenScope } from '../models/data-models/ai.model.ts';

const VALID_SCOPES: readonly ApiTokenScope[] = ['read', 'read_write', 'read_write_destructive'];

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

export function validateCreateApiTokenRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }

  const record = body as Record<string, unknown>;

  if (typeof record.name !== 'string' || record.name.trim().length < 2) {
    errors.push('Token name must be at least 2 characters.');
  } else if (record.name.trim().length > 80) {
    errors.push('Token name must be 80 characters or fewer.');
  }

  if (
    typeof record.scope !== 'string' ||
    !VALID_SCOPES.includes(record.scope as ApiTokenScope)
  ) {
    errors.push(`Scope must be one of: ${VALID_SCOPES.join(', ')}.`);
  }

  if (record.expiresInDays !== undefined && record.expiresInDays !== null) {
    if (
      typeof record.expiresInDays !== 'number' ||
      !Number.isInteger(record.expiresInDays) ||
      record.expiresInDays < 1 ||
      record.expiresInDays > 3650
    ) {
      errors.push('expiresInDays must be an integer between 1 and 3650.');
    }
  }

  return { isValid: errors.length === 0, errors };
}
