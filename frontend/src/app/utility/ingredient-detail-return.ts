/** Only ingredient detail pages may be used as an editor return destination. */
export function ingredientDetailReturnTo(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^\/inventory\/ingredients\/([A-Za-z0-9_-]+)$/.exec(value);
  return match && match[0] === value && match[1] !== 'new' ? value : null;
}

/** Only ingredient or ingredient item detail pages may be used as an editor return destination. */
export function inventoryDetailReturnTo(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ingredient = ingredientDetailReturnTo(value);
  if (ingredient) return ingredient;
  const match = /^\/inventory\/items\/([A-Za-z0-9_-]+)$/.exec(value);
  return match && match[0] === value && match[1] !== 'new' ? value : null;
}

/** Only ingredient group detail pages with positive integer IDs may be used as a return destination. */
export function ingredientGroupDetailReturnTo(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^\/inventory\/groups\/([1-9]\d*)$/.exec(value);
  return match && match[0] === value ? value : null;
}
