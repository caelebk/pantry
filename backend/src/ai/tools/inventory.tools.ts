/**
 * Taxonomy (Tiers 1-3) and Physical Stock (Tier 4: Ingredient Items) tools.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import { ingredientCategoryService } from '../../services/ingredient-category.service.ts';
import { ingredientGroupService } from '../../services/ingredient-group.service.ts';
import { ingredientItemService } from '../../services/ingredient-item.service.ts';
import { ingredientService } from '../../services/ingredients.service.ts';
import { locationService } from '../../services/location.service.ts';
import { substitutionService } from '../../services/substitution.service.ts';
import { unitService } from '../../services/units.service.ts';
import { isValidUUID } from '../../utils/validators.ts';
import {
  resolveIngredientGroupId,
  resolveIngredientId,
  resolveLocationId,
  resolveUnitId,
} from './resolvers.ts';
import { ToolDefinition } from './tool-registry.ts';

function assertUUID(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isValidUUID(value.trim())) {
    throw new AppError(400, `${field} must be a valid UUID.`);
  }
  return value.trim();
}

function assertValidDateString(value: string, field: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, `${field} must be a valid ISO date string (e.g. YYYY-MM-DD).`);
  }
  return value;
}

export const inventoryTools: ToolDefinition[] = [
  {
    name: 'list_locations_and_units',
    description:
      'List all valid Storage Locations (e.g. Fridge, Freezer, Pantry) and Measurement Units with their IDs.',
    accessLevel: 'read',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      const [locations, units] = await Promise.all([
        locationService.getAllLocations(),
        unitService.getAllUnits(),
      ]);
      return { locations, units };
    },
  },
  {
    name: 'list_ingredient_groups_and_categories',
    description:
      'List Tier 1 Ingredient Categories and Tier 2 Ingredient Groups in the active kitchen.',
    accessLevel: 'read',
    inputSchema: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const [categories, groups] = await Promise.all([
        ingredientCategoryService.getAllIngredientCategories(ctx.kitchenId),
        ingredientGroupService.getAllIngredientGroups(ctx.kitchenId),
      ]);
      return { ingredientCategories: categories, ingredientGroups: groups };
    },
  },
  {
    name: 'create_ingredient_group',
    description:
      'Create a new Tier 2 Ingredient Group under an optional Tier 1 Ingredient Category.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name of the Ingredient Group (e.g. "Seafood")' },
        ingredientCategoryId: {
          type: 'integer',
          description: 'Optional Tier 1 Ingredient Category ID',
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) throw new AppError(400, 'Ingredient Group name is required.');
      const existingGroups = await ingredientGroupService.getAllIngredientGroups(ctx.kitchenId);
      const duplicate = existingGroups.find(
        (g) => g.name.trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          alreadyExisted: true,
          message: `Ingredient Group "${duplicate.name}" already exists in this kitchen.`,
          ingredientGroup: duplicate,
        };
      }
      const ingredientCategoryId = typeof args.ingredientCategoryId === 'number'
        ? args.ingredientCategoryId
        : undefined;
      return await ingredientGroupService.createIngredientGroup(
        { name, ingredientCategoryId },
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_ingredient_group',
    description: 'Rename a Tier 2 Ingredient Group or reassign its Tier 1 Ingredient Category.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Ingredient Group ID' },
        name: { type: 'string' },
        ingredientCategoryId: { type: ['integer', 'null'] },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = Number(args.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(400, 'Valid positive integer Ingredient Group id is required.');
      }
      const updated = await ingredientGroupService.updateIngredientGroup(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(args.ingredientCategoryId !== undefined
            ? { ingredientCategoryId: args.ingredientCategoryId as number | null }
            : {}),
        },
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Ingredient Group ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'delete_ingredient_group',
    description: 'Permanently delete a Tier 2 Ingredient Group.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete Ingredient Group #${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Ingredient Group ID to delete' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = Number(args.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(400, 'Valid positive integer Ingredient Group id is required.');
      }
      const deleted = await ingredientGroupService.deleteIngredientGroup(id, ctx.kitchenId);
      if (!deleted) throw new AppError(404, `Ingredient Group ${id} not found.`);
      return { deleted: true, id };
    },
  },
  {
    name: 'list_ingredients',
    description:
      'List Tier 3 Ingredients in the kitchen catalog. Optional search string or ingredientGroupId filter.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional substring filter on Ingredient name' },
        ingredientGroupId: { type: 'integer', description: 'Optional Tier 2 Ingredient Group ID' },
      },
    },
    execute: async (args, ctx) => {
      let list = typeof args.ingredientGroupId === 'number'
        ? await ingredientService.getIngredientsByGroup(args.ingredientGroupId, ctx.kitchenId)
        : await ingredientService.getAllIngredients(ctx.kitchenId);
      if (typeof args.search === 'string' && args.search.trim()) {
        const q = args.search.trim().toLowerCase();
        list = list.filter((i) => i.name.toLowerCase().includes(q));
      }
      return { count: list.length, ingredients: list };
    },
  },
  {
    name: 'create_ingredient',
    description:
      'Create a new Tier 3 Ingredient in the catalog (accepts unitId or unitName, and optional ingredientGroupId or ingredientGroupName).',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Canonical Ingredient name (e.g. "Chicken Breast")' },
        defaultUnitId: { type: 'integer' },
        unitName: {
          type: 'string',
          description: 'Human-readable unit name or symbol (e.g. "g", "pcs", "ml")',
        },
        ingredientGroupId: { type: 'integer' },
        ingredientGroupName: {
          type: 'string',
          description: 'Optional Tier 2 Ingredient Group name',
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) throw new AppError(400, 'Ingredient name is required.');
      const existingIngredients = await ingredientService.getAllIngredients(ctx.kitchenId);
      const duplicate = existingIngredients.find(
        (i) => i.name.trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          alreadyExisted: true,
          message: `Ingredient "${duplicate.name}" already exists in this kitchen.`,
          ingredient: duplicate,
        };
      }
      const defaultUnitId = await resolveUnitId(
        { unitId: args.defaultUnitId, unitName: args.unitName },
        true,
      );
      let ingredientGroupId: number | undefined;
      if (args.ingredientGroupId !== undefined || args.ingredientGroupName !== undefined) {
        ingredientGroupId = await resolveIngredientGroupId(ctx.kitchenId, {
          ingredientGroupId: args.ingredientGroupId,
          ingredientGroupName: args.ingredientGroupName,
        });
      }
      return await ingredientService.createIngredient(
        { name, defaultUnitId: defaultUnitId!, ingredientGroupId },
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_ingredient',
    description: 'Update an existing Tier 3 Ingredient name, group, or default unit.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ingredient UUID' },
        name: { type: 'string' },
        defaultUnitId: { type: 'integer' },
        unitName: { type: 'string' },
        ingredientGroupId: { type: ['integer', 'null'] },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const unitId = args.defaultUnitId !== undefined || args.unitName !== undefined
        ? await resolveUnitId({ unitId: args.defaultUnitId, unitName: args.unitName }, false)
        : undefined;
      let resolvedGroupId: number | null | undefined = undefined;
      if (args.ingredientGroupId === null) {
        resolvedGroupId = null;
      } else if (args.ingredientGroupId !== undefined) {
        resolvedGroupId = await resolveIngredientGroupId(ctx.kitchenId, {
          ingredientGroupId: args.ingredientGroupId,
        });
      }
      const updated = await ingredientService.updateIngredient(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(unitId !== undefined ? { defaultUnitId: unitId } : {}),
          ...(resolvedGroupId !== undefined ? { ingredientGroupId: resolvedGroupId } : {}),
        },
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Ingredient ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'reconcile_ingredient_units',
    description:
      'Change an Ingredient default unit and update associated Ingredient Item quantities in one transaction.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: 'Ingredient UUID' },
        newDefaultUnitId: { type: 'integer' },
        newDefaultUnitName: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              quantity: { type: 'number' },
            },
            required: ['id', 'quantity'],
          },
        },
      },
      required: ['ingredientId', 'items'],
    },
    execute: async (args, ctx) => {
      const ingredientId = assertUUID(args.ingredientId, 'ingredientId');
      const newDefaultUnitId = await resolveUnitId(
        { unitId: args.newDefaultUnitId, unitName: args.newDefaultUnitName },
        true,
      );
      if (!Array.isArray(args.items)) {
        throw new AppError(400, 'items must be an array of { id, quantity }.');
      }
      const items = args.items.map((entry) => {
        const row = entry as Record<string, unknown>;
        const id = assertUUID(row.id, 'items[].id');
        const quantity = Number(row.quantity);
        if (!Number.isFinite(quantity) || quantity < 0) {
          throw new AppError(400, 'items[].quantity must be a non-negative number.');
        }
        return { id, quantity };
      });
      const updated = await ingredientService.reconcileIngredientUnit(
        ingredientId,
        ctx.kitchenId,
        newDefaultUnitId!,
        items,
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Ingredient ${ingredientId} not found.`);
      return updated;
    },
  },
  {
    name: 'delete_ingredient',
    description: 'Permanently delete a Tier 3 Ingredient from the kitchen catalog.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete Ingredient ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ingredient UUID to delete' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const existing = await ingredientService.getIngredientById(id, ctx.kitchenId);
      if (!existing) throw new AppError(404, `Ingredient ${id} not found.`);
      await ingredientService.deleteIngredient(id, ctx.kitchenId);
      return { deleted: true, id, name: existing.name };
    },
  },
  {
    name: 'get_ingredient_substitutions',
    description:
      'Find in-stock Ingredient substitutions for a missing Ingredient (ranked by same Ingredient Group, then Ingredient Category).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: 'Ingredient UUID' },
        ingredientName: { type: 'string', description: 'Or human-readable Ingredient name' },
      },
    },
    execute: async (args, ctx) => {
      const id = await resolveIngredientId(
        ctx.kitchenId,
        { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
        true,
      );
      const suggestions = await substitutionService.getSubstitutions(id!, ctx.kitchenId);
      return { ingredientId: id, suggestions };
    },
  },
  {
    name: 'list_ingredient_items',
    description:
      'List Tier 4 physical stock Ingredient Items in the active kitchen. Optional filters: search, locationName/locationId, inStockOnly.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional substring match on label or notes' },
        locationId: { type: 'integer' },
        locationName: { type: 'string', description: 'e.g. "Fridge", "Freezer", "Pantry"' },
        inStockOnly: { type: 'boolean', description: 'If true, only items with quantity > 0' },
      },
    },
    execute: async (args, ctx) => {
      let items = await ingredientItemService.getAllIngredientItems(ctx.kitchenId);
      if (args.locationId !== undefined || args.locationName !== undefined) {
        const locId = await resolveLocationId({
          locationId: args.locationId,
          locationName: args.locationName,
        });
        items = items.filter((i) => i.locationId === locId);
      }
      if (args.inStockOnly === true) {
        items = items.filter((i) => i.quantity > 0);
      }
      if (typeof args.search === 'string' && args.search.trim()) {
        const q = args.search.trim().toLowerCase();
        items = items.filter(
          (i) =>
            i.label.toLowerCase().includes(q) ||
            (i.notes && i.notes.toLowerCase().includes(q)),
        );
      }
      return { count: items.length, ingredientItems: items };
    },
  },
  {
    name: 'get_expiring_ingredient_items',
    description:
      'Find physical Ingredient Items that are expired or expiring within the next N days (default 7).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'Lookahead window in days (default 7)' },
      },
    },
    execute: async (args, ctx) => {
      const days = typeof args.days === 'number' && args.days > 0 ? Math.min(args.days, 365) : 7;
      const items = await ingredientItemService.findExpiringSoon(ctx.kitchenId, days);
      return { days, count: items.length, ingredientItems: items };
    },
  },
  {
    name: 'log_ingredient_item',
    description:
      'Add a new physical stock Ingredient Item to Fridge, Freezer, or Pantry. Accepts human-readable locationName, unitName, and optional ingredientName.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Item label (e.g. "Organic Whole Milk")' },
        quantity: { type: 'number', description: 'Quantity (> 0)' },
        unitId: { type: 'integer' },
        unitName: { type: 'string', description: 'e.g. "g", "ml", "pcs", "L"' },
        locationId: { type: 'integer' },
        locationName: { type: 'string', description: 'e.g. "Fridge", "Freezer", "Pantry"' },
        ingredientId: { type: 'string' },
        ingredientName: { type: 'string', description: 'Optional Tier 3 Ingredient name to link' },
        purchaseDate: { type: 'string', description: 'ISO date YYYY-MM-DD (defaults to today)' },
        expirationDate: { type: ['string', 'null'], description: 'Optional ISO date YYYY-MM-DD' },
        notes: { type: 'string' },
      },
      required: ['label', 'quantity'],
    },
    execute: async (args, ctx) => {
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      const quantity = Number(args.quantity);
      if (!label) throw new AppError(400, 'label is required.');
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new AppError(400, 'quantity must be a positive number.');
      }

      const locationId = await resolveLocationId({
        locationId: args.locationId,
        locationName: args.locationName,
      });
      const unitId = await resolveUnitId(
        { unitId: args.unitId, unitName: args.unitName },
        true,
      );
      const ingredientId = await resolveIngredientId(
        ctx.kitchenId,
        { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
        false,
      );

      const purchaseDate = typeof args.purchaseDate === 'string' && args.purchaseDate.trim()
        ? assertValidDateString(args.purchaseDate.trim(), 'purchaseDate')
        : new Date().toISOString().slice(0, 10);
      const expirationDate = typeof args.expirationDate === 'string' && args.expirationDate.trim()
        ? assertValidDateString(args.expirationDate.trim(), 'expirationDate')
        : null;

      return await ingredientItemService.createIngredientItem(
        {
          label,
          quantity,
          unitId: unitId!,
          locationId,
          ingredientId: ingredientId ?? null,
          purchaseDate,
          expirationDate,
          notes: typeof args.notes === 'string' ? args.notes : undefined,
        },
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_ingredient_item',
    description:
      'Update quantity, location, expiration date, or notes on an existing Ingredient Item.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ingredient Item UUID' },
        label: { type: 'string' },
        quantity: { type: 'number' },
        unitId: { type: 'integer' },
        unitName: { type: 'string' },
        locationId: { type: 'integer' },
        locationName: { type: 'string' },
        expirationDate: { type: ['string', 'null'] },
        notes: { type: 'string' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const existing = await ingredientItemService.getIngredientItemById(id, ctx.kitchenId);
      if (!existing) throw new AppError(404, `Ingredient Item ${id} not found.`);

      const locationId = args.locationId !== undefined || args.locationName !== undefined
        ? await resolveLocationId({ locationId: args.locationId, locationName: args.locationName })
        : undefined;
      const unitId = args.unitId !== undefined || args.unitName !== undefined
        ? await resolveUnitId({ unitId: args.unitId, unitName: args.unitName }, false)
        : undefined;

      if (args.quantity !== undefined) {
        const q = Number(args.quantity);
        if (!Number.isFinite(q) || q < 0) {
          throw new AppError(400, 'quantity must be a non-negative number.');
        }
      }

      if (args.expirationDate !== undefined && args.expirationDate !== null) {
        if (
          typeof args.expirationDate !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(args.expirationDate.trim()) ||
          Number.isNaN(Date.parse(args.expirationDate.trim()))
        ) {
          throw new AppError(400, 'expirationDate must be a valid YYYY-MM-DD date.');
        }
      }

      return await ingredientItemService.updateIngredientItem(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.label === 'string' ? { label: args.label.trim() } : {}),
          ...(args.quantity !== undefined ? { quantity: Number(args.quantity) } : {}),
          ...(unitId !== undefined ? { unitId } : {}),
          ...(locationId !== undefined ? { locationId } : {}),
          ...(args.expirationDate !== undefined
            ? {
              expirationDate: typeof args.expirationDate === 'string'
                ? args.expirationDate.trim()
                : null,
            }
            : {}),
          ...(typeof args.notes === 'string' ? { notes: args.notes } : {}),
        },
        ctx.userId,
      );
    },
  },
  {
    name: 'delete_ingredient_item',
    description: 'Permanently delete a single physical stock Ingredient Item by UUID.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete Ingredient Item ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ingredient Item UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const existing = await ingredientItemService.getIngredientItemById(id, ctx.kitchenId);
      if (!existing) throw new AppError(404, `Ingredient Item ${id} not found.`);
      await ingredientItemService.deleteIngredientItemById(id, ctx.kitchenId);
      return { deleted: true, id, label: existing.label };
    },
  },
  {
    name: 'bulk_clear_stock',
    description:
      'Set quantity to 0 and clear expiration dates for multiple Ingredient Items (e.g. clearing expired stock).',
    accessLevel: 'destructive',
    summarize: (args) => {
      const count = Array.isArray(args.ids) ? args.ids.length : 0;
      return `Clear stock on ${count} Ingredient Item(s)`;
    },
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of Ingredient Item UUIDs to clear',
        },
      },
      required: ['ids'],
    },
    execute: async (args, ctx) => {
      if (!Array.isArray(args.ids) || args.ids.length === 0) {
        throw new AppError(400, 'ids must be a non-empty array of UUIDs.');
      }
      const ids = args.ids.map((id) => assertUUID(id, 'ids[]'));
      const clearedCount = await ingredientItemService.bulkClearStock(ids, ctx.kitchenId);
      return { clearedCount };
    },
  },
  {
    name: 'bulk_delete_ingredient_items',
    description: 'Permanently delete multiple Ingredient Items by their UUIDs.',
    accessLevel: 'destructive',
    summarize: (args) => {
      const count = Array.isArray(args.ids) ? args.ids.length : 0;
      return `Permanently delete ${count} Ingredient Item(s)`;
    },
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of Ingredient Item UUIDs to delete',
        },
      },
      required: ['ids'],
    },
    execute: async (args, ctx) => {
      if (!Array.isArray(args.ids) || args.ids.length === 0) {
        throw new AppError(400, 'ids must be a non-empty array of UUIDs.');
      }
      const ids = args.ids.map((id) => assertUUID(id, 'ids[]'));
      const deletedCount = await ingredientItemService.bulkDeleteIngredientItems(
        ids,
        ctx.kitchenId,
      );
      return { deletedCount };
    },
  },
];
