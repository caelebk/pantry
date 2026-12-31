/**
 * Meal Planner, Stores, Shopping List, and Restock tools for AI Assistant & MCP Server.
 */

import { getDB } from '../../db/client.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { DiningOrderInput } from '../../models/data-models/dining.model.ts';
import { ingredientItemService } from '../../services/ingredient-item.service.ts';
import { mealPlanService } from '../../services/meal-plan.service.ts';
import { recipeService } from '../../services/recipe.service.ts';
import {
  shoppingListBackendService,
  ShoppingListDuplicateError,
} from '../../services/shopping-list.service.ts';
import { storeService } from '../../services/store.service.ts';
import { isValidUUID } from '../../utils/validators.ts';
import {
  DINING_MAX_CHARGES,
  DINING_MAX_ITEMS,
  isValidDiningOrderInput,
  VALID_CHARGE_KINDS,
  VALID_DINING_ORDER_SOURCES,
  VALID_ORDER_TYPES,
} from '../../validators/dining-order.validator.ts';
import {
  resolveIngredientId,
  resolveLocationId,
  resolveStore,
  resolveUnitId,
} from './resolvers.ts';
import { ToolDefinition } from './tool-registry.ts';

const VALID_MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DINING_ORDER_INPUT_SCHEMA = {
  type: 'object',
  description:
    'Optional nested dining order for an eat-out meal (cannot be combined with recipeId).',
  properties: {
    restaurantId: { type: ['string', 'null'], description: 'Optional existing Restaurant UUID' },
    restaurantName: { type: 'string', description: 'Restaurant name (1-120 chars)' },
    orderType: { type: 'string', enum: [...VALID_ORDER_TYPES] },
    items: {
      type: 'array',
      maxItems: DINING_MAX_ITEMS,
      items: {
        type: 'object',
        properties: {
          dishId: { type: ['string', 'null'] },
          name: { type: 'string' },
          unitPriceCents: { type: 'integer', minimum: 0 },
          quantity: { type: 'integer', minimum: 1, maximum: 99 },
        },
        required: ['name', 'unitPriceCents', 'quantity'],
      },
    },
    charges: {
      type: 'array',
      maxItems: DINING_MAX_CHARGES,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...VALID_CHARGE_KINDS] },
          label: { type: ['string', 'null'] },
          amountCents: { type: 'integer', minimum: 0 },
          ratePercent: { type: ['number', 'null'], minimum: 0, maximum: 100 },
        },
        required: ['kind', 'amountCents'],
      },
    },
    totalCents: {
      type: ['integer', 'null'],
      minimum: 0,
      description: 'Manual total in cents (only allowed when items and charges are empty).',
    },
    receiptPhotoId: { type: ['string', 'null'] },
    source: { type: 'string', enum: [...VALID_DINING_ORDER_SOURCES] },
    notes: { type: ['string', 'null'] },
  },
  required: ['restaurantName', 'orderType'],
};

function assertUUID(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isValidUUID(value.trim())) {
    throw new AppError(400, `${field} must be a valid UUID.`);
  }
  return value.trim();
}

export const planningTools: ToolDefinition[] = [
  {
    name: 'list_meal_plans',
    description:
      'List planned meals in the active kitchen. Optional filters: startDate (YYYY-MM-DD), endDate (YYYY-MM-DD), cooked (boolean).',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        startDate: { type: 'string', description: 'YYYY-MM-DD' },
        endDate: { type: 'string', description: 'YYYY-MM-DD' },
        cooked: { type: 'boolean' },
      },
    },
    execute: async (args, ctx) => {
      const startDate = typeof args.startDate === 'string' && ISO_DATE_RE.test(args.startDate)
        ? args.startDate
        : undefined;
      const endDate = typeof args.endDate === 'string' && ISO_DATE_RE.test(args.endDate)
        ? args.endDate
        : undefined;
      const cooked = typeof args.cooked === 'boolean' ? args.cooked : undefined;
      const plans = await mealPlanService.getAllMealPlans(ctx.kitchenId, {
        startDate,
        endDate,
        cooked,
      });
      return { count: plans.length, mealPlans: plans };
    },
  },
  {
    name: 'create_meal_plan',
    description:
      'Schedule a planned meal on a date (YYYY-MM-DD) for Breakfast, Lunch, Dinner, or Snack. Provide either recipeName/recipeId or a nested diningOrder for eating out.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        plannedDate: { type: 'string', description: 'ISO date YYYY-MM-DD' },
        mealType: { type: 'string', enum: VALID_MEAL_TYPES },
        recipeName: { type: 'string', description: 'Required unless diningOrder is provided' },
        recipeId: { type: 'string', description: 'Optional linked Recipe UUID' },
        diningOrder: DINING_ORDER_INPUT_SCHEMA,
        servings: { type: 'integer' },
        prepTimeMinutes: { type: 'integer' },
        cooked: { type: 'boolean' },
      },
      required: ['plannedDate', 'mealType'],
    },
    execute: async (args, ctx) => {
      const plannedDate = typeof args.plannedDate === 'string' ? args.plannedDate.trim() : '';
      if (!ISO_DATE_RE.test(plannedDate)) {
        throw new AppError(400, 'plannedDate must be in YYYY-MM-DD format.');
      }
      const mealType = typeof args.mealType === 'string' ? args.mealType.trim() : '';
      if (!VALID_MEAL_TYPES.includes(mealType)) {
        throw new AppError(400, `mealType must be one of: ${VALID_MEAL_TYPES.join(', ')}.`);
      }

      const hasDiningOrder = args.diningOrder !== undefined && args.diningOrder !== null;
      const hasRecipeId = typeof args.recipeId === 'string' && args.recipeId.trim().length > 0;
      if (hasRecipeId && hasDiningOrder) {
        throw new AppError(400, 'A meal plan cannot have both a recipe and a dining order.');
      }

      let diningOrder: DiningOrderInput | undefined;
      let recipeName = typeof args.recipeName === 'string' ? args.recipeName.trim() : '';
      let recipeId: string | undefined;

      if (hasDiningOrder) {
        if (!isValidDiningOrderInput(args.diningOrder)) {
          throw new AppError(400, 'Invalid diningOrder payload.');
        }
        diningOrder = args.diningOrder;
        if (!recipeName) {
          recipeName = diningOrder.restaurantName.trim();
        }
      } else {
        if (!recipeName) throw new AppError(400, 'recipeName is required.');
        if (hasRecipeId) {
          recipeId = assertUUID(args.recipeId, 'recipeId');
          const recipe = await recipeService.getRecipeById(recipeId, ctx.kitchenId);
          if (!recipe) {
            throw new AppError(404, `Recipe ${recipeId} not found in this kitchen.`);
          }
        }
      }

      return await mealPlanService.createMealPlan(
        {
          plannedDate,
          mealType,
          recipeName,
          recipeId,
          diningOrder,
          servings: typeof args.servings === 'number' ? args.servings : undefined,
          prepTimeMinutes: typeof args.prepTimeMinutes === 'number'
            ? args.prepTimeMinutes
            : undefined,
          cooked: Boolean(args.cooked),
        },
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_meal_plan',
    description:
      'Update a planned meal (e.g. reschedule date, change mealType, or mark cooked=true).',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meal plan UUID' },
        plannedDate: { type: 'string' },
        mealType: { type: 'string', enum: VALID_MEAL_TYPES },
        recipeName: { type: 'string' },
        cooked: { type: 'boolean' },
        servings: { type: 'integer' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      if (args.plannedDate !== undefined && !ISO_DATE_RE.test(String(args.plannedDate))) {
        throw new AppError(400, 'plannedDate must be in YYYY-MM-DD format.');
      }
      if (args.mealType !== undefined && !VALID_MEAL_TYPES.includes(String(args.mealType))) {
        throw new AppError(400, `mealType must be one of: ${VALID_MEAL_TYPES.join(', ')}.`);
      }
      const updated = await mealPlanService.updateMealPlan(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.plannedDate === 'string' ? { plannedDate: args.plannedDate } : {}),
          ...(typeof args.mealType === 'string' ? { mealType: args.mealType } : {}),
          ...(typeof args.recipeName === 'string' ? { recipeName: args.recipeName.trim() } : {}),
          ...(typeof args.cooked === 'boolean' ? { cooked: args.cooked } : {}),
          ...(typeof args.servings === 'number' ? { servings: args.servings } : {}),
        },
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Meal plan ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'delete_meal_plan',
    description: 'Delete a planned meal by UUID.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete meal plan ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meal plan UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const existing = await mealPlanService.getMealPlanById(id, ctx.kitchenId);
      if (!existing) throw new AppError(404, `Meal plan ${id} not found.`);
      await mealPlanService.deleteMealPlan(id, ctx.kitchenId);
      return { deleted: true, id, recipeName: existing.recipeName };
    },
  },
  {
    name: 'list_stores',
    description: 'List all grocery stores configured for the active kitchen.',
    accessLevel: 'read',
    inputSchema: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const stores = await storeService.list(ctx.kitchenId);
      return { count: stores.length, stores };
    },
  },
  {
    name: 'create_store',
    description: 'Add a new grocery store to the active kitchen.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Store name (e.g. "Trader Joe\'s")' },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) throw new AppError(400, 'Store name is required.');
      const existingStores = await storeService.list(ctx.kitchenId);
      const duplicate = existingStores.find(
        (s) => s.name.trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          alreadyExisted: true,
          message: `Store "${duplicate.name}" already exists in this kitchen.`,
          store: duplicate,
        };
      }
      return await storeService.create({ name }, ctx.kitchenId);
    },
  },
  {
    name: 'update_store',
    description: 'Rename an existing grocery store.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Store UUID' },
        name: { type: 'string' },
      },
      required: ['id', 'name'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) throw new AppError(400, 'Store name is required.');
      const updated = await storeService.update(id, { name }, ctx.kitchenId);
      if (!updated) throw new AppError(404, `Store ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'list_shopping_list_items',
    description:
      'List shopping list items in the active kitchen. Optional filter: checked (boolean) or storeName.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        checked: { type: 'boolean', description: 'Filter by bought/checked state' },
        storeName: { type: 'string', description: 'Optional store name filter' },
      },
    },
    execute: async (args, ctx) => {
      let items = await shoppingListBackendService.getAllItems(ctx.kitchenId);
      if (typeof args.checked === 'boolean') {
        items = items.filter((i) => i.checked === args.checked);
      }
      if (typeof args.storeName === 'string' && args.storeName.trim()) {
        const q = args.storeName.trim().toLowerCase();
        items = items.filter((i) => (i.storeName || '').toLowerCase().includes(q));
      }
      return { count: items.length, shoppingListItems: items };
    },
  },
  {
    name: 'add_shopping_list_items',
    description:
      'Add one or more items to the shopping list (merges quantity automatically if a linked Ingredient is already on the list).',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              quantity: { type: 'number' },
              unit: { type: 'string' },
              storeName: { type: 'string' },
              storeId: { type: 'string' },
              ingredientId: { type: 'string' },
              ingredientName: { type: 'string' },
              recipeName: { type: 'string' },
              source: { type: 'string', enum: ['manual', 'low_stock', 'recipe_plan'] },
            },
            required: ['name'],
          },
        },
      },
      required: ['items'],
    },
    execute: async (args, ctx) => {
      if (!Array.isArray(args.items) || args.items.length === 0) {
        throw new AppError(400, 'items must be a non-empty array.');
      }
      const results = [];
      for (const raw of args.items) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new AppError(400, 'Each shopping list item must be an object.');
        }
        const rec = raw as Record<string, unknown>;
        const name = typeof rec.name === 'string' ? rec.name.trim() : '';
        if (!name) throw new AppError(400, 'Each shopping list item requires a non-empty name.');
        const ingredientId = await resolveIngredientId(
          ctx.kitchenId,
          { ingredientId: rec.ingredientId, ingredientName: rec.ingredientName },
          false,
        );
        const store = await resolveStore(ctx.kitchenId, {
          storeId: rec.storeId,
          storeName: rec.storeName,
        });
        try {
          const created = await shoppingListBackendService.createItem(
            {
              name,
              quantity: typeof rec.quantity === 'number' && rec.quantity > 0 ? rec.quantity : 1,
              unit: typeof rec.unit === 'string' && rec.unit.trim() ? rec.unit.trim() : 'pcs',
              ingredientId,
              storeId: store.storeId,
              storeName: store.storeName,
              duplicateMode: 'merge',
              source: (rec.source as 'manual' | 'low_stock' | 'recipe_plan') || 'manual',
              recipeName: typeof rec.recipeName === 'string' ? rec.recipeName : undefined,
            },
            ctx.kitchenId,
            ctx.userId,
          );
          results.push(created);
        } catch (err) {
          if (err instanceof ShoppingListDuplicateError) {
            throw new AppError(409, err.message);
          }
          throw err;
        }
      }
      return { addedCount: results.length, items: results };
    },
  },
  {
    name: 'update_shopping_list_item',
    description: 'Update quantity, unit, store, or checked status of a shopping list item.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Shopping list item UUID' },
        name: { type: 'string' },
        quantity: { type: 'number' },
        unit: { type: 'string' },
        storeName: { type: 'string' },
        checked: { type: 'boolean' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const updated = await shoppingListBackendService.updateItem(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(typeof args.quantity === 'number' && args.quantity > 0
            ? { quantity: args.quantity }
            : {}),
          ...(typeof args.unit === 'string' ? { unit: args.unit.trim() } : {}),
          ...(typeof args.storeName === 'string' ? { storeName: args.storeName.trim() } : {}),
          ...(typeof args.checked === 'boolean' ? { checked: args.checked } : {}),
        },
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Shopping list item ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'mark_shopping_items_bought',
    description: 'Mark one or more shopping list items as checked/bought.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
      },
      required: ['ids'],
    },
    execute: async (args, ctx) => {
      if (!Array.isArray(args.ids) || args.ids.length === 0) {
        throw new AppError(400, 'ids must be a non-empty array of UUIDs.');
      }
      const ids = args.ids.map((id) => assertUUID(id, 'ids[]'));
      const count = await shoppingListBackendService.markBought(ids, ctx.kitchenId, ctx.userId);
      return { markedBoughtCount: count };
    },
  },
  {
    name: 'restock_purchased_items',
    description:
      'Close the shopping loop: move checked/purchased shopping list items into physical Pantry stock (Ingredient Items) and remove them from the shopping list.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          description: 'Items to restock into physical inventory',
          items: {
            type: 'object',
            properties: {
              shoppingListItemId: { type: 'string' },
              locationId: { type: 'integer' },
              locationName: { type: 'string', description: 'e.g. "Fridge", "Freezer", "Pantry"' },
              unitId: { type: 'integer' },
              unitName: { type: 'string' },
              expirationDate: { type: ['string', 'null'], description: 'Optional YYYY-MM-DD' },
            },
            required: ['shoppingListItemId'],
          },
        },
      },
      required: ['entries'],
    },
    execute: async (args, ctx) => {
      if (!Array.isArray(args.entries) || args.entries.length === 0) {
        throw new AppError(400, 'entries must be a non-empty array.');
      }

      const restocked = [];
      const today = new Date().toISOString().slice(0, 10);
      const preparedEntries: Array<{
        itemId: string;
        shopItem: NonNullable<Awaited<ReturnType<typeof shoppingListBackendService.getItemById>>>;
        locationId: number;
        unitId: number;
        expirationDate: string | null;
      }> = [];

      for (const raw of args.entries) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new AppError(400, 'Each entry in entries must be an object.');
        }
        const rec = raw as Record<string, unknown>;
        const itemId = assertUUID(rec.shoppingListItemId, 'entries[].shoppingListItemId');
        const shopItem = await shoppingListBackendService.getItemById(itemId, ctx.kitchenId);
        if (!shopItem) {
          throw new AppError(404, `Shopping list item ${itemId} not found.`);
        }

        const locationId = await resolveLocationId({
          locationId: rec.locationId,
          locationName: rec.locationName ?? 'Pantry',
        });
        const unitId = await resolveUnitId(
          { unitId: rec.unitId, unitName: rec.unitName ?? shopItem.unit ?? 'pcs' },
          true,
        );

        let expirationDate: string | null = null;
        if (rec.expirationDate !== undefined && rec.expirationDate !== null) {
          if (
            typeof rec.expirationDate !== 'string' ||
            !ISO_DATE_RE.test(rec.expirationDate.trim()) ||
            Number.isNaN(Date.parse(rec.expirationDate.trim()))
          ) {
            throw new AppError(400, 'entries[].expirationDate must be a valid YYYY-MM-DD date.');
          }
          expirationDate = rec.expirationDate.trim();
        }

        preparedEntries.push({
          itemId,
          shopItem,
          locationId,
          unitId: unitId!,
          expirationDate,
        });
      }

      const db = getDB();
      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const entry of preparedEntries) {
          const createdStock = await ingredientItemService.createIngredientItem(
            {
              label: entry.shopItem.name,
              quantity: entry.shopItem.quantity > 0 ? entry.shopItem.quantity : 1,
              unitId: entry.unitId,
              locationId: entry.locationId,
              ingredientId: entry.shopItem.ingredientId ?? null,
              purchaseDate: today,
              expirationDate: entry.expirationDate,
            },
            ctx.kitchenId,
            ctx.userId,
          );

          await shoppingListBackendService.deleteItem(entry.itemId, ctx.kitchenId);
          restocked.push(createdStock);
        }
        db.exec('COMMIT;');
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore if no active transaction
        }
        throw err;
      }

      return { restockedCount: restocked.length, ingredientItems: restocked };
    },
  },
  {
    name: 'delete_shopping_list_item',
    description: 'Delete a single item from the shopping list by UUID.',
    accessLevel: 'destructive',
    summarize: (args) => `Remove shopping list item ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Shopping list item UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const existing = await shoppingListBackendService.getItemById(id, ctx.kitchenId);
      if (!existing) throw new AppError(404, `Shopping list item ${id} not found.`);
      await shoppingListBackendService.deleteItem(id, ctx.kitchenId);
      return { deleted: true, id, name: existing.name };
    },
  },
  {
    name: 'clear_checked_shopping_items',
    description: 'Delete all checked/bought items from the shopping list.',
    accessLevel: 'destructive',
    summarize: () => 'Clear all checked items from the shopping list',
    inputSchema: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const deletedCount = await shoppingListBackendService.deleteCheckedItems(ctx.kitchenId);
      return { deletedCount };
    },
  },
];
