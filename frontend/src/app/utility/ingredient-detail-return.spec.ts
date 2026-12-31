import { describe, expect, it } from 'vitest';
import {
  ingredientDetailReturnTo,
  ingredientGroupDetailReturnTo,
  inventoryDetailReturnTo,
} from './ingredient-detail-return';

describe('ingredientDetailReturnTo', () => {
  it.each([
    '/inventory/ingredients/ing-99',
    '/inventory/ingredients/28',
    '/inventory/ingredients/64b67ff7-5b3e-4eba-8857-2a2e2652b725',
  ])('accepts the local ingredient detail destination %s', (destination) => {
    expect(ingredientDetailReturnTo(destination)).toBe(destination);
  });

  it.each([
    null,
    undefined,
    ['/inventory/ingredients/ing-99'],
    'https://example.com/inventory/ingredients/ing-99',
    '//example.com/inventory/ingredients/ing-99',
    '/inventory/ingredients',
    '/inventory/ingredients/new',
    '/inventory/ingredients/ing-99/edit',
    '/inventory/ingredients/ing-99/unit-reconciliation',
    '/inventory/ingredients/../items',
    '/inventory/ingredients/%2e%2e',
    '/inventory/ingredients/ing-99?redirect=elsewhere',
    '/inventory/ingredients/ing-99#section',
    '/inventory/ingredients/ing-99\n',
  ])('rejects destinations outside the exact detail path: %s', (destination) => {
    expect(ingredientDetailReturnTo(destination)).toBeNull();
  });
});

describe('inventoryDetailReturnTo', () => {
  it.each([
    '/inventory/ingredients/ing-99',
    '/inventory/ingredients/28',
    '/inventory/items/item-42',
    '/inventory/items/64b67ff7-5b3e-4eba-8857-2a2e2652b725',
  ])('accepts the local inventory detail destination %s', (destination) => {
    expect(inventoryDetailReturnTo(destination)).toBe(destination);
  });

  it.each([
    null,
    undefined,
    ['/inventory/items/item-42'],
    'https://example.com/inventory/items/item-42',
    '//example.com/inventory/items/item-42',
    '/inventory/items',
    '/inventory/items/new',
    '/inventory/items/item-42/edit',
    '/inventory/ingredients/new',
    '/inventory/ingredients/ing-99/edit',
    '/inventory/items/../ingredients',
    '/inventory/items/%2e%2e',
    '/inventory/items/item-42?redirect=elsewhere',
    '/inventory/items/item-42#section',
    '/inventory/items/item-42\n',
  ])('rejects destinations outside exact detail paths: %s', (destination) => {
    expect(inventoryDetailReturnTo(destination)).toBeNull();
  });
});

describe('ingredientGroupDetailReturnTo', () => {
  it.each(['/inventory/groups/1', '/inventory/groups/42'])(
    'accepts the local ingredient group detail destination %s',
    (destination) => {
      expect(ingredientGroupDetailReturnTo(destination)).toBe(destination);
    },
  );

  it.each([
    null,
    undefined,
    ['/inventory/groups/1'],
    'https://evil.example/inventory/groups/1',
    '//evil.example/inventory/groups/1',
    '/inventory/groups',
    '/inventory/groups/new',
    '/inventory/groups/0',
    '/inventory/groups/1/edit',
    '/inventory/groups/abc',
    '/inventory/groups/1?redirect=elsewhere',
    '/inventory/groups/1#section',
    '/inventory/groups/1\n',
  ])('rejects destinations outside the exact group detail path: %s', (destination) => {
    expect(ingredientGroupDetailReturnTo(destination)).toBeNull();
  });
});
