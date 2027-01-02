/**
 * Taxonomy (Tiers 1-3) and Physical Stock (Tier 4: Ingredient Items) tools.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import { ShelfLifeInputDTO } from '../../models/data-models/ingredient.model.ts';
import { UpdateIngredientItemDTO } from '../../models/data-models/ingredient-item.model.ts';
import { barcodeService } from '../../services/barcode.service.ts';
import { ingredientCategoryService } from '../../services/ingredient-category.service.ts';
import { ingredientGroupService } from '../../services/ingredient-group.service.ts';
import { ingredientItemService } from '../../services/ingredient-item.service.ts';
import { ingredientService } from '../../services/ingredients.service.ts';
import { locationService } from '../../services/location.service.ts';
import { shelfLifeService } from '../../services/shelf-life.service.ts';
import { substitutionService } from '../../services/substitution.service.ts';
import { unitService } from '../../services/units.service.ts';
import { isValidUUID } from '../../utils/validators.ts';
import { isValidSaveBarcodeMappingDTO } from '../../validators/barcode.validator.ts';
import {
  validateCreateIngredientCategoryDTO,
  validateUpdateIngredientCategoryDTO,
} from '../../validators/ingredient-category.validator.ts';
import { isValidShelfLivesInput } from '../../validators/ingredient.validator.ts';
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

function assertStrictISODate(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new AppError(400, `${field} must be a valid YYYY-MM-DD date.`);
  }
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new AppError(400, `${field} must be a valid YYYY-MM-DD date.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new AppError(400, `${field} must be a valid YYYY-MM-DD date.`);
  }
  return trimmed;
}

async function resolveParAndShelfLives(args: Record<string, unknown>): Promise<{
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
  shelfLives?: ShelfLifeInputDTO[];
}> {
  const result: {
    parLevelQuantity?: number | null;
    parLevelUnitId?: number | null;
    shelfLives?: ShelfLifeInputDTO[];
  } = {};

  if (args.parLevelQuantity === null) {
    result.parLevelQuantity = null;
  } else if (args.parLevelQuantity !== undefined) {
    if (
      typeof args.parLevelQuantity !== 'number' ||
      !Number.isFinite(args.parLevelQuantity) ||
      args.parLevelQuantity <= 0
    ) {
      throw new AppError(400, 'parLevelQuantity must be a positive number or null.');
    }
    result.parLevelQuantity = args.parLevelQuantity;
  }

  if (args.parLevelUnitId === null && args.parLevelUnitName === undefined) {
    result.parLevelUnitId = null;
  } else if (args.parLevelUnitId !== undefined || args.parLevelUnitName !== undefined) {
    if (
      args.parLevelUnitId !== undefined &&
      args.parLevelUnitId !== null &&
      (typeof args.parLevelUnitId !== 'number' || !Number.isInteger(args.parLevelUnitId))
    ) {
      throw new AppError(400, 'parLevelUnitId must be a positive integer or null.');
    }
    const resolvedUnitId = await resolveUnitId(
      { unitId: args.parLevelUnitId, unitName: args.parLevelUnitName },
      false,
    );
    if (resolvedUnitId !== undefined) {
      result.parLevelUnitId = resolvedUnitId;
    }
  }

  if (args.shelfLives !== undefined) {
    if (!Array.isArray(args.shelfLives)) {
      throw new AppError(400, 'shelfLives must be an array.');
    }
    const resolvedEntries: ShelfLifeInputDTO[] = [];
    for (const rawEntry of args.shelfLives) {
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        throw new AppError(
          400,
          'Each shelfLives entry must be an object with locationId or locationName and shelfLifeDays.',
        );
      }
      const entry = rawEntry as Record<string, unknown>;
      const locationId = await resolveLocationId({
        locationId: entry.locationId,
        locationName: entry.locationName,
      });
      const shelfLifeDays = entry.shelfLifeDays;
      if (
        typeof shelfLifeDays !== 'number' ||
        !Number.isInteger(shelfLifeDays) ||
        shelfLifeDays <= 0
      ) {
        throw new AppError(400, 'shelfLives[].shelfLifeDays must be a positive integer.');
      }
      resolvedEntries.push({ locationId, shelfLifeDays });
    }
    if (!isValidShelfLivesInput(resolvedEntries)) {
      throw new AppError(
        400,
        'shelfLives entries must have unique locations and positive integer shelfLifeDays.',
      );
    }
    result.shelfLives = resolvedEntries;
  }

  return result;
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
    name: 'create_ingredient_category',
    description: 'Create a new Tier 1 Ingredient Category in the active kitchen.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Name of the Ingredient Category (e.g. "Protein & Dairy")',
        },
        color: {
          type: 'string',
          description: 'Optional 6-digit hex color code (e.g. "#10b981")',
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const payload: Record<string, unknown> = { name: args.name };
      if (args.color !== undefined) payload.color = args.color;
      const validation = validateCreateIngredientCategoryDTO(payload);
      if (!validation.valid) {
        throw new AppError(400, validation.error);
      }
      const existingCategories = await ingredientCategoryService.getAllIngredientCategories(
        ctx.kitchenId,
      );
      const duplicate = existingCategories.find(
        (c) => c.name.trim().toLowerCase() === validation.data.name.trim().toLowerCase(),
      );
      if (duplicate) {
        return {
          alreadyExisted: true,
          message: `Ingredient Category "${duplicate.name}" already exists in this kitchen.`,
          ingredientCategory: duplicate,
        };
      }
      return await ingredientCategoryService.createIngredientCategory(
        validation.data,
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_ingredient_category',
    description: 'Update a Tier 1 Ingredient Category name or color.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Ingredient Category ID' },
        name: { type: 'string', description: 'Updated Ingredient Category name' },
        color: {
          type: ['string', 'null'],
          description: 'Updated 6-digit hex color code (e.g. "#10b981"), or null to clear',
        },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = Number(args.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(400, 'Valid positive integer Ingredient Category id is required.');
      }
      const payload: Record<string, unknown> = {};
      if (args.name !== undefined) payload.name = args.name;
      if (args.color !== undefined) payload.color = args.color;
      const validation = validateUpdateIngredientCategoryDTO(payload);
      if (!validation.valid) {
        throw new AppError(400, validation.error);
      }
      return await ingredientCategoryService.updateIngredientCategory(
        id,
        validation.data,
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'delete_ingredient_category',
    description:
      'Permanently delete a Tier 1 Ingredient Category and unclassify its child Ingredient Groups.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete Ingredient Category #${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Ingredient Category ID to delete' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = Number(args.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(400, 'Valid positive integer Ingredient Category id is required.');
      }
      await ingredientCategoryService.deleteIngredientCategory(id, ctx.kitchenId);
      return { deleted: true, id };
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
      'Create a new Tier 3 Ingredient in the catalog (accepts unitId or unitName, optional ingredientGroupId or ingredientGroupName, optional staple par level, and per-location shelf-life defaults).',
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
        parLevelQuantity: {
          type: ['number', 'null'],
          description: 'Optional target staple par-level quantity (> 0, or null)',
        },
        parLevelUnitId: {
          type: ['integer', 'null'],
          description: 'Optional unit ID for parLevelQuantity',
        },
        parLevelUnitName: {
          type: 'string',
          description: 'Optional human-readable unit name or symbol for parLevelQuantity',
        },
        shelfLives: {
          type: 'array',
          description: 'Optional per-location default shelf-life durations in days',
          items: {
            type: 'object',
            properties: {
              locationId: { type: 'integer' },
              locationName: { type: 'string', description: 'e.g. "Fridge", "Freezer", "Pantry"' },
              shelfLifeDays: { type: 'integer', description: 'Positive integer days' },
            },
            required: ['shelfLifeDays'],
          },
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
      const parAndShelf = await resolveParAndShelfLives(args);
      return await ingredientService.createIngredient(
        {
          name,
          defaultUnitId: defaultUnitId!,
          ingredientGroupId,
          ...(parAndShelf.parLevelQuantity !== undefined
            ? { parLevelQuantity: parAndShelf.parLevelQuantity }
            : {}),
          ...(parAndShelf.parLevelUnitId !== undefined
            ? { parLevelUnitId: parAndShelf.parLevelUnitId }
            : {}),
          ...(parAndShelf.shelfLives !== undefined ? { shelfLives: parAndShelf.shelfLives } : {}),
        },
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_ingredient',
    description:
      'Update an existing Tier 3 Ingredient name, group, default unit, staple par level, or per-location shelf-life defaults.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ingredient UUID' },
        name: { type: 'string' },
        defaultUnitId: { type: 'integer' },
        unitName: { type: 'string' },
        ingredientGroupId: { type: ['integer', 'null'] },
        parLevelQuantity: {
          type: ['number', 'null'],
          description: 'Optional target staple par-level quantity (> 0, or null to clear)',
        },
        parLevelUnitId: {
          type: ['integer', 'null'],
          description: 'Optional unit ID for parLevelQuantity (or null to clear)',
        },
        parLevelUnitName: {
          type: 'string',
          description: 'Optional human-readable unit name or symbol for parLevelQuantity',
        },
        shelfLives: {
          type: 'array',
          description: 'Optional replacement list of per-location default shelf-life durations',
          items: {
            type: 'object',
            properties: {
              locationId: { type: 'integer' },
              locationName: { type: 'string', description: 'e.g. "Fridge", "Freezer", "Pantry"' },
              shelfLifeDays: { type: 'integer', description: 'Positive integer days' },
            },
            required: ['shelfLifeDays'],
          },
        },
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
      const parAndShelf = await resolveParAndShelfLives(args);
      const updated = await ingredientService.updateIngredient(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(unitId !== undefined ? { defaultUnitId: unitId } : {}),
          ...(resolvedGroupId !== undefined ? { ingredientGroupId: resolvedGroupId } : {}),
          ...(parAndShelf.parLevelQuantity !== undefined
            ? { parLevelQuantity: parAndShelf.parLevelQuantity }
            : {}),
          ...(parAndShelf.parLevelUnitId !== undefined
            ? { parLevelUnitId: parAndShelf.parLevelUnitId }
            : {}),
          ...(parAndShelf.shelfLives !== undefined ? { shelfLives: parAndShelf.shelfLives } : {}),
        },
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Ingredient ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'get_low_stock_ingredients',
    description:
      'List staple Tier 3 Ingredients whose current usable stock is below their configured par level.',
    accessLevel: 'read',
    inputSchema: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const lowStockIngredients = await shelfLifeService.getLowStockIngredients(ctx.kitchenId);
      return { count: lowStockIngredients.length, lowStockIngredients };
    },
  },
  {
    name: 'get_suggested_expiry',
    description:
      'Calculate the suggested expiration date for a Tier 3 Ingredient at a Storage Location based on its configured shelf-life default.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: 'Ingredient UUID' },
        ingredientName: { type: 'string', description: 'Or human-readable Ingredient name' },
        locationId: { type: 'integer' },
        locationName: { type: 'string', description: 'e.g. "Fridge", "Freezer", "Pantry"' },
        baseDate: {
          type: 'string',
          description: 'Optional ISO base date YYYY-MM-DD (defaults to today)',
        },
      },
    },
    execute: async (args, ctx) => {
      const ingredientId = await resolveIngredientId(
        ctx.kitchenId,
        { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
        true,
      );
      const locationId = await resolveLocationId({
        locationId: args.locationId,
        locationName: args.locationName,
      });
      const baseDate = args.baseDate !== undefined && args.baseDate !== null
        ? assertStrictISODate(args.baseDate, 'baseDate')
        : undefined;
      return await shelfLifeService.getSuggestedExpiryDate(
        ingredientId!,
        locationId,
        ctx.kitchenId,
        baseDate,
      );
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
    name: 'lookup_barcode',
    description:
      'Look up a product barcode in the active kitchen barcode memory or fall back to OpenFoodFacts.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Barcode string (4-64 alphanumeric/hyphen chars)' },
      },
      required: ['code'],
    },
    execute: async (args, ctx) => {
      const code = typeof args.code === 'string' ? args.code.trim() : '';
      if (!code) {
        throw new AppError(400, 'code is required.');
      }
      return await barcodeService.lookupByBarcode(code, ctx.kitchenId);
    },
  },
  {
    name: 'list_ingredient_barcodes',
    description: 'List saved barcode mappings for a Tier 3 Ingredient in the active kitchen.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: 'Ingredient UUID' },
        ingredientName: { type: 'string', description: 'Or human-readable Ingredient name' },
      },
    },
    execute: async (args, ctx) => {
      const ingredientId = await resolveIngredientId(
        ctx.kitchenId,
        { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
        true,
      );
      const barcodes = await barcodeService.listBarcodesForIngredient(
        ingredientId!,
        ctx.kitchenId,
      );
      return { ingredientId: ingredientId!, count: barcodes.length, barcodes };
    },
  },
  {
    name: 'save_barcode_mapping',
    description:
      'Create or update a barcode mapping linking a barcode to a Tier 3 Ingredient in the active kitchen.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: 'Ingredient UUID' },
        ingredientName: { type: 'string', description: 'Or human-readable Ingredient name' },
        barcode: {
          type: 'string',
          description: 'Barcode string (4-64 alphanumeric/hyphen characters)',
        },
        productName: {
          type: ['string', 'null'],
          description: 'Optional product display name (max 200 characters)',
        },
        defaultQuantity: {
          type: ['number', 'null'],
          description: 'Optional default stock quantity (> 0)',
        },
        unitId: {
          type: ['integer', 'null'],
          description: 'Optional default unit ID (mapped to defaultUnitId)',
        },
        unitName: {
          type: 'string',
          description: 'Optional human-readable default unit name or symbol',
        },
      },
      required: ['barcode'],
    },
    execute: async (args, ctx) => {
      const ingredientId = await resolveIngredientId(
        ctx.kitchenId,
        { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
        true,
      );
      let defaultUnitId: number | null | undefined = undefined;
      if (args.unitId === null && args.unitName === undefined) {
        defaultUnitId = null;
      } else if (args.unitId !== undefined || args.unitName !== undefined) {
        if (
          args.unitId !== undefined &&
          args.unitId !== null &&
          (typeof args.unitId !== 'number' || !Number.isInteger(args.unitId))
        ) {
          throw new AppError(400, 'unitId must be a positive integer or null.');
        }
        defaultUnitId = await resolveUnitId(
          { unitId: args.unitId, unitName: args.unitName },
          false,
        );
      }

      const payload: Record<string, unknown> = {
        barcode: args.barcode,
        ...(args.productName !== undefined ? { productName: args.productName } : {}),
        ...(args.defaultQuantity !== undefined ? { defaultQuantity: args.defaultQuantity } : {}),
        ...(defaultUnitId !== undefined ? { defaultUnitId } : {}),
      };
      if (!isValidSaveBarcodeMappingDTO(payload)) {
        throw new AppError(400, 'Invalid barcode mapping payload.');
      }

      return await barcodeService.saveBarcodeMapping(ctx.kitchenId, ingredientId!, payload);
    },
  },
  {
    name: 'delete_barcode_mapping',
    description: 'Permanently delete a saved barcode mapping for a Tier 3 Ingredient.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete barcode mapping ${args.barcodeId}`,
    inputSchema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: 'Ingredient UUID' },
        ingredientName: { type: 'string', description: 'Or human-readable Ingredient name' },
        barcodeId: { type: 'string', description: 'Barcode mapping UUID to delete' },
      },
      required: ['barcodeId'],
    },
    execute: async (args, ctx) => {
      const barcodeId = assertUUID(args.barcodeId, 'barcodeId');
      const ingredientId = await resolveIngredientId(
        ctx.kitchenId,
        { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
        true,
      );
      const deleted = await barcodeService.deleteBarcodeMapping(
        barcodeId,
        ingredientId!,
        ctx.kitchenId,
      );
      if (!deleted) {
        throw new AppError(404, `Barcode mapping ${barcodeId} not found.`);
      }
      return { deleted: true, id: barcodeId, ingredientId: ingredientId! };
    },
  },
  {
    name: 'find_similar_ingredient_items',
    description: 'Find existing physical stock Ingredient Items similar in name to a query string.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Item name or label to match against existing stock' },
        threshold: {
          type: 'number',
          description: 'Optional similarity score threshold between 0 and 1 (default 0.45)',
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) {
        throw new AppError(400, 'name is required.');
      }
      let threshold = 0.45;
      if (args.threshold !== undefined) {
        if (
          typeof args.threshold !== 'number' ||
          !Number.isFinite(args.threshold) ||
          args.threshold < 0 ||
          args.threshold > 1
        ) {
          throw new AppError(400, 'threshold must be a number between 0 and 1.');
        }
        threshold = args.threshold;
      }
      const candidates = await ingredientItemService.findSimilarItems(
        ctx.kitchenId,
        name,
        threshold,
      );
      return { count: candidates.length, candidates };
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
        openedDate: {
          type: ['string', 'null'],
          description: 'Optional ISO date YYYY-MM-DD when opened',
        },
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
      let openedDate: string | undefined;
      if (args.openedDate !== undefined && args.openedDate !== null) {
        if (typeof args.openedDate !== 'string' || !args.openedDate.trim()) {
          throw new AppError(400, 'openedDate must be a valid ISO date string (e.g. YYYY-MM-DD).');
        }
        openedDate = assertValidDateString(args.openedDate.trim(), 'openedDate');
      }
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
          ...(openedDate !== undefined ? { openedDate } : {}),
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
      'Update quantity, location, dates, linked Tier 3 Ingredient, or notes on an existing Ingredient Item.',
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
        ingredientId: {
          type: ['string', 'null'],
          description: 'Optional Tier 3 Ingredient UUID to link, or null to unlink',
        },
        ingredientName: {
          type: 'string',
          description: 'Optional Tier 3 Ingredient name to link',
        },
        purchaseDate: {
          type: 'string',
          description: 'Optional ISO date YYYY-MM-DD when purchased',
        },
        openedDate: {
          type: ['string', 'null'],
          description: 'Optional ISO date YYYY-MM-DD when opened, or null to clear',
        },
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

      let resolvedIngredientId: string | null | undefined = undefined;
      if (args.ingredientId === null && args.ingredientName === undefined) {
        resolvedIngredientId = null;
      } else if (args.ingredientId !== undefined || args.ingredientName !== undefined) {
        resolvedIngredientId = await resolveIngredientId(
          ctx.kitchenId,
          { ingredientId: args.ingredientId, ingredientName: args.ingredientName },
          true,
        );
      }

      if (args.quantity !== undefined) {
        const q = Number(args.quantity);
        if (!Number.isFinite(q) || q < 0) {
          throw new AppError(400, 'quantity must be a non-negative number.');
        }
      }

      let expirationDate: string | null | undefined = undefined;
      if (args.expirationDate !== undefined) {
        expirationDate = args.expirationDate === null
          ? null
          : assertStrictISODate(args.expirationDate, 'expirationDate');
      }

      let openedDate: string | null | undefined = undefined;
      if (args.openedDate !== undefined) {
        openedDate = args.openedDate === null
          ? null
          : assertStrictISODate(args.openedDate, 'openedDate');
      }

      let purchaseDate: string | undefined = undefined;
      if (args.purchaseDate !== undefined) {
        purchaseDate = assertStrictISODate(args.purchaseDate, 'purchaseDate');
      }

      const updates: UpdateIngredientItemDTO = {
        ...(typeof args.label === 'string' ? { label: args.label.trim() } : {}),
        ...(args.quantity !== undefined ? { quantity: Number(args.quantity) } : {}),
        ...(unitId !== undefined ? { unitId } : {}),
        ...(locationId !== undefined ? { locationId } : {}),
        ...(resolvedIngredientId !== undefined ? { ingredientId: resolvedIngredientId } : {}),
        ...(purchaseDate !== undefined ? { purchaseDate } : {}),
        ...(openedDate !== undefined ? { openedDate: openedDate as string } : {}),
        ...(expirationDate !== undefined ? { expirationDate } : {}),
        ...(typeof args.notes === 'string' ? { notes: args.notes } : {}),
      };

      return await ingredientItemService.updateIngredientItem(
        id,
        ctx.kitchenId,
        updates,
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
