/**
 * Recipe domain tools for AI Assistant & MCP Server.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import type { CookRecipeRequestDTO } from '../../models/data-models/cooking.model.ts';
import { cookingService } from '../../services/cooking.service.ts';
import {
  recipeImportService,
  validateImportRecipeRequest,
} from '../../services/recipe-import.service.ts';
import {
  type AvailableRecipeDTO,
  isValidRecipeSortMode,
} from '../../services/recipe-ranking.service.ts';
import { recipeService } from '../../services/recipe.service.ts';
import { isValidUUID } from '../../utils/validators.ts';
import { isValidCookPreviewDTO, isValidCookRecipeDTO } from '../../validators/cooking.validator.ts';
import { resolveIngredientId, resolveLocationId, resolveUnitId } from './resolvers.ts';
import { ToolDefinition } from './tool-registry.ts';

const DIFFICULTY_MAP: Record<string, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

function resolveDifficultyId(args: Record<string, unknown>): number | undefined {
  if (args.difficultyId !== undefined) {
    if (
      typeof args.difficultyId !== 'number' ||
      !Number.isInteger(args.difficultyId) ||
      args.difficultyId < 1 ||
      args.difficultyId > 3
    ) {
      throw new AppError(
        400,
        'difficultyId must be an integer: 1 (Easy), 2 (Medium), or 3 (Hard).',
      );
    }
    return args.difficultyId;
  }
  if (args.difficulty !== undefined) {
    if (typeof args.difficulty !== 'string') {
      throw new AppError(400, 'difficulty must be "Easy", "Medium", or "Hard".');
    }
    const mapped = DIFFICULTY_MAP[args.difficulty.trim().toLowerCase()];
    if (!mapped) {
      throw new AppError(400, 'difficulty must be "Easy", "Medium", or "Hard".');
    }
    return mapped;
  }
  return undefined;
}

function assertUUID(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isValidUUID(value.trim())) {
    throw new AppError(400, `${field} must be a valid UUID.`);
  }
  return value.trim();
}

async function resolveRecipeIngredients(
  kitchenId: string,
  rawIngredients: unknown,
): Promise<Array<{ ingredientId: string; quantity: number; unitId?: number }> | undefined> {
  if (rawIngredients === undefined) return undefined;
  if (!Array.isArray(rawIngredients)) {
    throw new AppError(400, 'ingredients must be an array.');
  }

  const resolved: Array<{ ingredientId: string; quantity: number; unitId?: number }> = [];
  const seenIngredientIds = new Set<string>();
  for (const item of rawIngredients) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AppError(400, 'Each recipe ingredient must be an object.');
    }
    const rec = item as Record<string, unknown>;
    const ingredientId = await resolveIngredientId(
      kitchenId,
      { ingredientId: rec.ingredientId, ingredientName: rec.ingredientName },
      true,
    );
    if (seenIngredientIds.has(ingredientId!)) {
      throw new AppError(
        400,
        'Duplicate ingredient in recipe ingredients list. Combine quantities into a single entry.',
      );
    }
    seenIngredientIds.add(ingredientId!);
    const quantity = Number(rec.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(400, 'Each recipe ingredient requires a positive numeric quantity.');
    }
    const unitId = await resolveUnitId(
      { unitId: rec.unitId, unitName: rec.unitName },
      false,
    );
    resolved.push({ ingredientId: ingredientId!, quantity, unitId });
  }
  return resolved;
}

function normalizeSteps(rawSteps: unknown) {
  if (rawSteps === undefined) return undefined;
  if (!Array.isArray(rawSteps)) {
    throw new AppError(400, 'steps must be an array.');
  }
  return rawSteps.map((step, idx) => {
    if (typeof step === 'string') {
      return { stepNumber: idx + 1, instructionText: step.trim() };
    }
    const rec = step as Record<string, unknown>;
    const instructionText = typeof rec.instructionText === 'string'
      ? rec.instructionText.trim()
      : '';
    if (!instructionText) {
      throw new AppError(400, `Step ${idx + 1} requires instructionText.`);
    }
    return {
      stepNumber: typeof rec.stepNumber === 'number' ? rec.stepNumber : idx + 1,
      instructionText,
      timerSeconds: typeof rec.timerSeconds === 'number' ? rec.timerSeconds : undefined,
    };
  });
}

export const recipeTools: ToolDefinition[] = [
  {
    name: 'list_recipes',
    description:
      'List recipes in the active kitchen. Set onlyCookableNow=true to return only recipes that can be cooked right now from unexpired pantry stock, optionally ranked with sort="use_it_up".',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        onlyCookableNow: {
          type: 'boolean',
          description: 'If true, only return recipes fully covered by current unexpired stock',
        },
        sort: {
          type: 'string',
          enum: ['use_it_up', 'availability', 'name'],
          description:
            'Optional sort mode when onlyCookableNow=true. "use_it_up" ranks recipes by expiring-soon stock priority.',
        },
        search: { type: 'string', description: 'Optional substring filter on recipe name' },
      },
    },
    execute: async (args, ctx) => {
      const sort = isValidRecipeSortMode(args.sort) ? args.sort : undefined;
      let recipes: AvailableRecipeDTO[] = args.onlyCookableNow === true
        ? await recipeService.getAvailableRecipes(ctx.kitchenId, sort)
        : await recipeService.getAllRecipes(ctx.kitchenId);
      if (typeof args.search === 'string' && args.search.trim()) {
        const q = args.search.trim().toLowerCase();
        recipes = recipes.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.description && r.description.toLowerCase().includes(q)),
        );
      }
      return {
        onlyCookableNow: Boolean(args.onlyCookableNow),
        ...(args.onlyCookableNow === true && sort ? { sort } : {}),
        count: recipes.length,
        recipes: recipes.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          difficulty: r.difficulty,
          servings: r.servings,
          prepTime: r.prepTime,
          cookTime: r.cookTime,
          ingredientCount: r.ingredients?.length ?? 0,
          stepCount: r.steps?.length ?? 0,
          ...(r.expiringMatchCount !== undefined
            ? { expiringMatchCount: r.expiringMatchCount }
            : {}),
          ...(r.soonestExpiringDays !== undefined
            ? { soonestExpiringDays: r.soonestExpiringDays }
            : {}),
          ...(r.useItUpScore !== undefined ? { useItUpScore: r.useItUpScore } : {}),
        })),
      };
    },
  },
  {
    name: 'get_recipe_details',
    description: 'Get full details (ingredients and cooking steps) for a single recipe by UUID.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Recipe UUID' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const recipe = await recipeService.getRecipeById(id, ctx.kitchenId);
      if (!recipe) throw new AppError(404, `Recipe ${id} not found.`);
      return recipe;
    },
  },
  {
    name: 'create_recipe',
    description:
      'Create a new recipe with optional ingredients (accepts ingredientId or ingredientName) and ordered steps.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        difficultyId: {
          type: 'integer',
          description: 'Difficulty ID: 1=Easy, 2=Medium, 3=Hard',
        },
        difficulty: {
          type: 'string',
          enum: ['Easy', 'Medium', 'Hard'],
          description:
            'Difficulty label (mapped to difficultyId 1/2/3 when difficultyId is omitted)',
        },
        servings: { type: 'integer' },
        prepTime: { type: 'integer', description: 'Minutes' },
        cookTime: { type: 'integer', description: 'Minutes' },
        ingredients: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ingredientId: { type: 'string' },
              ingredientName: { type: 'string' },
              quantity: { type: 'number' },
              unitId: { type: 'integer' },
              unitName: { type: 'string' },
            },
            required: ['quantity'],
          },
        },
        steps: {
          type: 'array',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: {
                  stepNumber: { type: 'integer' },
                  instructionText: { type: 'string' },
                  timerSeconds: { type: 'integer' },
                },
                required: ['instructionText'],
              },
            ],
          },
        },
      },
      required: ['name'],
    },
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) throw new AppError(400, 'Recipe name is required.');
      const difficultyId = resolveDifficultyId(args);
      const ingredients = await resolveRecipeIngredients(ctx.kitchenId, args.ingredients);
      const steps = normalizeSteps(args.steps);
      return await recipeService.createRecipe(
        {
          name,
          description: typeof args.description === 'string' ? args.description : undefined,
          difficultyId,
          servings: typeof args.servings === 'number' ? args.servings : undefined,
          prepTime: typeof args.prepTime === 'number' ? args.prepTime : undefined,
          cookTime: typeof args.cookTime === 'number' ? args.cookTime : undefined,
          ingredients,
          steps,
        },
        ctx.kitchenId,
        ctx.userId,
      );
    },
  },
  {
    name: 'update_recipe',
    description:
      'Update an existing recipe by UUID (name, description, times, ingredients, or steps).',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Recipe UUID' },
        name: { type: 'string' },
        description: { type: 'string' },
        difficultyId: {
          type: 'integer',
          description: 'Difficulty ID: 1=Easy, 2=Medium, 3=Hard',
        },
        difficulty: {
          type: 'string',
          enum: ['Easy', 'Medium', 'Hard'],
          description:
            'Difficulty label (mapped to difficultyId 1/2/3 when difficultyId is omitted)',
        },
        servings: { type: 'integer' },
        prepTime: { type: 'integer' },
        cookTime: { type: 'integer' },
        ingredients: { type: 'array' },
        steps: { type: 'array' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const difficultyId = resolveDifficultyId(args);
      const ingredients = await resolveRecipeIngredients(ctx.kitchenId, args.ingredients);
      const steps = normalizeSteps(args.steps);
      const updated = await recipeService.updateRecipe(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(typeof args.description === 'string' ? { description: args.description } : {}),
          ...(difficultyId !== undefined ? { difficultyId } : {}),
          ...(typeof args.servings === 'number' ? { servings: args.servings } : {}),
          ...(typeof args.prepTime === 'number' ? { prepTime: args.prepTime } : {}),
          ...(typeof args.cookTime === 'number' ? { cookTime: args.cookTime } : {}),
          ...(ingredients !== undefined ? { ingredients } : {}),
          ...(steps !== undefined ? { steps } : {}),
        },
        ctx.userId,
      );
      if (!updated) throw new AppError(404, `Recipe ${id} not found.`);
      return updated;
    },
  },
  {
    name: 'delete_recipe',
    description: 'Permanently delete a recipe by UUID.',
    accessLevel: 'destructive',
    summarize: (args) => `Delete recipe ${args.id}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Recipe UUID to delete' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const id = assertUUID(args.id, 'id');
      const existing = await recipeService.getRecipeById(id, ctx.kitchenId);
      if (!existing) throw new AppError(404, `Recipe ${id} not found.`);
      await recipeService.deleteRecipe(id, ctx.kitchenId);
      return { deleted: true, id, name: existing.name };
    },
  },
  {
    name: 'preview_cook_recipe',
    description:
      'Preview FIFO pantry stock deductions (expiring-soonest first) and missing ingredients before cooking a recipe. Does not modify inventory.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        recipeId: { type: 'string', description: 'Recipe UUID' },
        servingsMultiplier: {
          type: 'number',
          description: 'Optional positive servings multiplier (defaults to 1)',
        },
      },
      required: ['recipeId'],
    },
    execute: async (args, ctx) => {
      const recipeId = assertUUID(args.recipeId, 'recipeId');
      const previewReq = args.servingsMultiplier !== undefined
        ? { servingsMultiplier: args.servingsMultiplier }
        : {};
      if (!isValidCookPreviewDTO(previewReq)) {
        throw new AppError(400, 'servingsMultiplier must be a positive finite number.');
      }
      const servingsMultiplier = previewReq.servingsMultiplier ?? 1;
      return await cookingService.previewCook(recipeId, ctx.kitchenId, servingsMultiplier);
    },
  },
  {
    name: 'cook_recipe',
    description:
      'Cook a recipe: deduct pantry ingredient items (explicitly or via autoDeductFromPreview=true), optionally mark a linked mealPlanId as cooked, optionally log a leftover ingredient item, and return lowStockIngredients.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        recipeId: { type: 'string', description: 'Recipe UUID' },
        servingsMultiplier: {
          type: 'number',
          description: 'Optional positive servings multiplier (defaults to 1)',
        },
        deductions: {
          type: 'array',
          description:
            'Explicit ingredient item deductions. Omit when using autoDeductFromPreview=true.',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string', description: 'Ingredient item UUID to deduct from' },
              quantity: { type: 'number', description: 'Positive quantity to deduct' },
            },
            required: ['itemId', 'quantity'],
          },
        },
        autoDeductFromPreview: {
          type: 'boolean',
          description:
            'When true and deductions is omitted, calls preview_cook_recipe and deducts all selected FIFO preview items.',
        },
        mealPlanId: {
          type: ['string', 'null'],
          description: 'Optional meal plan UUID to mark as cooked',
        },
        leftover: {
          type: 'object',
          description:
            'Optional leftover ingredient item to create after cooking (accepts unitName/locationName/ingredientName or IDs).',
          properties: {
            enabled: { type: 'boolean' },
            label: { type: 'string' },
            quantity: { type: 'number' },
            unitId: { type: 'integer' },
            unitName: { type: 'string' },
            locationId: { type: 'integer' },
            locationName: { type: 'string' },
            expirationDate: { type: ['string', 'null'] },
            ingredientId: { type: ['string', 'null'] },
            ingredientName: { type: 'string' },
          },
          required: ['enabled'],
        },
      },
      required: ['recipeId'],
    },
    execute: async (args, ctx) => {
      const recipeId = assertUUID(args.recipeId, 'recipeId');
      const previewReq = args.servingsMultiplier !== undefined
        ? { servingsMultiplier: args.servingsMultiplier }
        : {};
      if (!isValidCookPreviewDTO(previewReq)) {
        throw new AppError(400, 'servingsMultiplier must be a positive finite number.');
      }
      const servingsMultiplier = previewReq.servingsMultiplier ?? 1;

      let deductions: unknown = args.deductions;
      if (deductions === undefined) {
        if (args.autoDeductFromPreview === true) {
          const preview = await cookingService.previewCook(
            recipeId,
            ctx.kitchenId,
            servingsMultiplier,
          );
          deductions = preview.deductions
            .filter((d) => d.selected)
            .map((d) => ({ itemId: d.itemId, quantity: d.deductQuantity }));
        } else {
          deductions = [];
        }
      }

      let leftover: CookRecipeRequestDTO['leftover'] = undefined;
      if (args.leftover !== undefined && args.leftover !== null) {
        if (typeof args.leftover !== 'object' || Array.isArray(args.leftover)) {
          throw new AppError(400, 'leftover must be an object.');
        }
        const rawLeftover = args.leftover as Record<string, unknown>;
        if (rawLeftover.enabled === true) {
          const unitId = await resolveUnitId(
            { unitId: rawLeftover.unitId, unitName: rawLeftover.unitName },
            true,
          );
          const locationId = await resolveLocationId({
            locationId: rawLeftover.locationId,
            locationName: rawLeftover.locationName,
          });
          let ingredientId: string | null | undefined = undefined;
          if (rawLeftover.ingredientId === null) {
            ingredientId = null;
          } else if (
            rawLeftover.ingredientId !== undefined || rawLeftover.ingredientName !== undefined
          ) {
            ingredientId = await resolveIngredientId(
              ctx.kitchenId,
              {
                ingredientId: rawLeftover.ingredientId,
                ingredientName: rawLeftover.ingredientName,
              },
              false,
            );
          }
          leftover = {
            enabled: true,
            ...(rawLeftover.label !== undefined ? { label: rawLeftover.label as string } : {}),
            quantity: rawLeftover.quantity as number,
            unitId,
            locationId,
            ...(rawLeftover.expirationDate !== undefined
              ? { expirationDate: rawLeftover.expirationDate as string | null }
              : {}),
            ...(ingredientId !== undefined ? { ingredientId } : {}),
          };
        } else if (rawLeftover.enabled === false) {
          leftover = { enabled: false };
        } else {
          throw new AppError(400, 'leftover.enabled must be a boolean.');
        }
      }

      const payload: Record<string, unknown> = {
        servingsMultiplier,
        deductions,
        ...(args.mealPlanId !== undefined ? { mealPlanId: args.mealPlanId } : {}),
        ...(leftover !== undefined ? { leftover } : {}),
      };

      if (!isValidCookRecipeDTO(payload)) {
        throw new AppError(400, 'Invalid cook recipe payload.');
      }

      return await cookingService.cookRecipe(recipeId, ctx.kitchenId, ctx.userId, payload);
    },
  },
  {
    name: 'import_recipe_from_url',
    description:
      'Extract a structured recipe draft (ImportedRecipeDraftDTO) from a public http/https recipe URL without persisting it, so you can review and then call create_recipe.',
    accessLevel: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Public http:// or https:// recipe URL',
        },
        providerId: {
          type: 'string',
          description: 'Optional AI provider ID for fallback extraction when JSON-LD is missing',
        },
      },
      required: ['url'],
    },
    execute: async (args, ctx) => {
      const validation = validateImportRecipeRequest({
        mode: 'url',
        url: args.url,
        providerId: args.providerId,
      });
      if (!validation.isValid) {
        throw new AppError(400, validation.errors.join(' '));
      }
      const url = (args.url as string).trim();
      const providerId = typeof args.providerId === 'string' && args.providerId.trim()
        ? args.providerId.trim()
        : undefined;
      return await recipeImportService.importFromUrl(url, ctx.kitchenId, { providerId });
    },
  },
];
