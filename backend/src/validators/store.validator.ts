export interface StoreGroupOrderValidationResult {
  isValid: boolean;
  errors: string[];
  groupIds?: string[];
}

/** Validates `{ groupIds: string[] }` payload for store aisle ordering updates. */
export function validateStoreGroupOrder(body: unknown): StoreGroupOrderValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Request body must be an object with groupIds array'] };
  }

  const record = body as { groupIds?: unknown };
  if (!Array.isArray(record.groupIds)) {
    return { isValid: false, errors: ['groupIds must be an array of ingredient group IDs'] };
  }

  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const rawId of record.groupIds) {
    if (typeof rawId !== 'string' || rawId.trim() === '') {
      return {
        isValid: false,
        errors: ['Each ingredient group ID in groupIds must be a non-empty string'],
      };
    }
    const id = rawId.trim();
    if (seen.has(id)) {
      return {
        isValid: false,
        errors: ['Duplicate ingredient group IDs are not allowed'],
      };
    }
    seen.add(id);
    normalized.push(id);
  }

  return { isValid: true, errors: [], groupIds: normalized };
}
