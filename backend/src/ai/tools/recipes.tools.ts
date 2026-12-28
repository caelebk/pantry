/**
 * Recipe domain tools for AI Assistant & MCP Server.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import { recipeService } from '../../services/recipe.service.ts';
import { isValidUUID } from '../../utils/validators.ts';
import { resolveIngredientId, resolveUnitId } from './resolvers.ts';
import { ToolDefinition } from './tool-registry.ts';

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
      'List recipes in the active kitchen. Set onlyCookableNow=true to return only recipes that can be cooked right now from unexpired pantry stock.',
    accessLevel: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        onlyCookableNow: {
          type: 'boolean',
          description: 'If true, only return recipes fully covered by current unexpired stock',
        },
        search: { type: 'string', description: 'Optional substring filter on recipe name' },
      },
    },
    execute: async (args, ctx) => {
      let recipes = args.onlyCookableNow === true
        ? await recipeService.getAvailableRecipes(ctx.kitchenId)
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
      const ingredients = await resolveRecipeIngredients(ctx.kitchenId, args.ingredients);
      const steps = normalizeSteps(args.steps);
      return await recipeService.createRecipe(
        {
          name,
          description: typeof args.description === 'string' ? args.description : undefined,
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
      const ingredients = await resolveRecipeIngredients(ctx.kitchenId, args.ingredients);
      const steps = normalizeSteps(args.steps);
      const updated = await recipeService.updateRecipe(
        id,
        ctx.kitchenId,
        {
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(typeof args.description === 'string' ? { description: args.description } : {}),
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
];
