/**
 * Native MCP (Model Context Protocol) JSON-RPC 2.0 server handler (protocol 2025-03-26).
 * Shares Pantry's Tool Registry with the in-app AI Assistant and enforces per-tool RBAC & PAT scopes.
 */

import { ensureToolsRegistered, ToolExecutionContext } from '../ai/tools/index.ts';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { deliveryProviderService } from '../services/delivery-provider.service.ts';
import { digestService } from '../services/digest.service.ts';
import { ingredientItemService } from '../services/ingredient-item.service.ts';
import { mealPlanService } from '../services/meal-plan.service.ts';
import { recipeService } from '../services/recipe.service.ts';
import { restaurantService } from '../services/restaurant.service.ts';
import { shelfLifeService } from '../services/shelf-life.service.ts';
import { shoppingListBackendService } from '../services/shopping-list.service.ts';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const MCP_RESOURCES = [
  {
    uri: 'pantry://kitchen/summary',
    name: 'Kitchen Summary',
    description:
      'Overview of total stock, expiring Ingredient Items, low-stock staples, cookable recipes, active shopping list count, restaurants, and monthly dining spend.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://inventory/expiring',
    name: 'Expiring Ingredient Items (7 days)',
    description: 'Physical stock Ingredient Items expired or expiring within 7 days.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://inventory/low-stock',
    name: 'Low-Stock Staples',
    description: 'Staple Ingredients whose current unexpired stock is below their par level.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://recipes/cookable',
    name: 'Cookable Recipes',
    description: 'Recipes fully covered by current unexpired pantry stock.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://meal-plan/this-week',
    name: 'This Week Meal Plan',
    description:
      'Planned home-cooked meals and dining orders for the current Monday-Sunday UTC week.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://shopping-list/active',
    name: 'Active Shopping List',
    description: 'Unchecked items currently on the household shopping list.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://dining/summary',
    name: 'Dining Summary',
    description:
      'Monthly dining spend, order count, active restaurants, delivery providers, and expiring/expired subscription alerts.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://kitchen/digest',
    name: 'Kitchen Digest',
    description: "Compiled daily kitchen digest with expiring Ingredient Items and today's meals.",
    mimeType: 'application/json',
  },
];

interface McpPromptDefinition {
  name: string;
  description: string;
  arguments: Array<{
    name: string;
    description: string;
    required: boolean;
  }>;
  buildText: (args: Record<string, string>) => string;
}

const MCP_PROMPTS: McpPromptDefinition[] = [
  {
    name: 'plan-week-from-expiring-stock',
    description:
      'Plan this week’s meals prioritizing Ingredient Items expiring soon and cookable recipes.',
    arguments: [
      {
        name: 'days',
        description: 'Number of days to plan ahead (defaults to 7).',
        required: false,
      },
    ],
    buildText: (args) => {
      const days = args.days?.trim() || '7';
      return [
        `Help me plan the next ${days} day(s) of meals prioritizing Ingredient Items expiring soon and cookable recipes.`,
        `1. Check expiring Ingredient Items within ${days} day(s) using get_expiring_ingredient_items.`,
        '2. Check cookable recipes using list_recipes and review existing meal plans using list_meal_plans.',
        '3. Propose a practical day-by-day meal plan that uses expiring stock first before it spoils.',
        '4. Wait for my confirmation before calling create_meal_plan or sync_meal_plan_to_shopping_list.',
      ].join('\n');
    },
  },
  {
    name: 'what-can-i-cook-tonight',
    description:
      'Recommend recipes cookable right now from unexpired pantry stock, ranked by Use It Up priority.',
    arguments: [
      {
        name: 'servings',
        description: 'Target number of servings for tonight (optional).',
        required: false,
      },
    ],
    buildText: (args) => {
      const servingsClause = args.servings?.trim() ? ` for ${args.servings.trim()} serving(s)` : '';
      return [
        `Recommend recipes I can cook tonight${servingsClause} from my current unexpired pantry stock, ranked by Use It Up priority.`,
        '1. Check expiring Ingredient Items with get_expiring_ingredient_items.',
        '2. Check available/cookable recipes with list_recipes.',
        '3. Rank the top options by how many expiring Ingredient Items they consume and note any missing items.',
        '4. Offer to call preview_cook_recipe for whichever recipe I pick.',
      ].join('\n');
    },
  },
  {
    name: 'prep-grocery-run',
    description:
      'Review low-stock staples, meal-plan shopping diff, and current shopping list to prepare a grocery trip.',
    arguments: [
      {
        name: 'storeName',
        description: 'Optional store name to focus the shopping list on.',
        required: false,
      },
    ],
    buildText: (args) => {
      const storeClause = args.storeName?.trim() ? ` focusing on ${args.storeName.trim()}` : '';
      return [
        `Prepare a grocery run checklist${storeClause} by reviewing what we need across the kitchen.`,
        '1. Check low-stock staples with get_low_stock_ingredients.',
        '2. Check missing ingredients for upcoming planned meals with get_meal_plan_shopping_diff.',
        '3. Review the current unchecked items with list_shopping_list_items.',
        '4. Present a consolidated, deduplicated grocery list grouped by Ingredient Group or store aisle, and ask before adding or syncing items.',
      ].join('\n');
    },
  },
];

function getCurrentUtcWeekRange(now = new Date()): { startDate: string; endDate: string } {
  const dayOfWeek = now.getUTCDay();
  const diffToMonday = -((dayOfWeek + 6) % 7);
  const monday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + diffToMonday),
  );
  const sunday = new Date(
    Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 6),
  );
  return {
    startDate: monday.toISOString().slice(0, 10),
    endDate: sunday.toISOString().slice(0, 10),
  };
}

function getMonthlyDiningStats(
  kitchenId: string,
  month: string,
): { totalSpendCents: number; orderCount: number } {
  const row = getDB().prepare(`
    SELECT COALESCE(SUM(total_cents), 0) AS total_spend_cents,
           COUNT(*) AS order_count
    FROM dining_orders
    WHERE kitchen_id = ?
      AND substr(ordered_on, 1, 7) = ?
  `).get(kitchenId, month) as { total_spend_cents: number; order_count: number } | undefined;
  return {
    totalSpendCents: Number(row?.total_spend_cents ?? 0),
    orderCount: Number(row?.order_count ?? 0),
  };
}

function normalizePromptArgs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      result[key] = String(value);
    }
  }
  return result;
}

async function readResource(uri: string, ctx: ToolExecutionContext): Promise<unknown> {
  switch (uri) {
    case 'pantry://kitchen/summary': {
      const month = new Date().toISOString().slice(0, 7);
      const [allItems, expiring, cookable, shopping, lowStock, restaurants, deliveryProviders] =
        await Promise.all([
          ingredientItemService.getAllIngredientItems(ctx.kitchenId),
          ingredientItemService.findExpiringSoon(ctx.kitchenId, 7),
          recipeService.getAvailableRecipes(ctx.kitchenId),
          shoppingListBackendService.getAllItems(ctx.kitchenId),
          shelfLifeService.getLowStockIngredients(ctx.kitchenId),
          restaurantService.list(ctx.kitchenId),
          deliveryProviderService.list(ctx.kitchenId),
        ]);
      const uncheckedShopping = shopping.filter((i) => !i.checked);
      const diningStats = getMonthlyDiningStats(ctx.kitchenId, month);
      const expiringSubscriptionsCount = deliveryProviders.filter(
        (p) =>
          p.hasSubscription &&
          (p.subscriptionStatus === 'expiring' || p.subscriptionStatus === 'expired'),
      ).length;
      return {
        kitchenId: ctx.kitchenId,
        totalIngredientItems: allItems.length,
        inStockCount: allItems.filter((i) => i.quantity > 0).length,
        expiringWithin7DaysCount: expiring.length,
        cookableRecipesCount: cookable.length,
        activeShoppingListCount: uncheckedShopping.length,
        lowStockCount: lowStock.length,
        restaurantsCount: restaurants.length,
        monthlyDiningSpendCents: diningStats.totalSpendCents,
        monthlyDiningOrderCount: diningStats.orderCount,
        expiringSubscriptionsCount,
      };
    }
    case 'pantry://inventory/expiring': {
      const items = await ingredientItemService.findExpiringSoon(ctx.kitchenId, 7);
      return { days: 7, count: items.length, ingredientItems: items };
    }
    case 'pantry://inventory/low-stock': {
      const lowStockIngredients = await shelfLifeService.getLowStockIngredients(ctx.kitchenId);
      return { count: lowStockIngredients.length, lowStockIngredients };
    }
    case 'pantry://recipes/cookable': {
      const recipes = await recipeService.getAvailableRecipes(ctx.kitchenId);
      return { count: recipes.length, recipes };
    }
    case 'pantry://meal-plan/this-week': {
      const { startDate, endDate } = getCurrentUtcWeekRange();
      const mealPlans = await mealPlanService.getAllMealPlans(ctx.kitchenId, {
        startDate,
        endDate,
      });
      return { startDate, endDate, count: mealPlans.length, mealPlans };
    }
    case 'pantry://shopping-list/active': {
      const items = (await shoppingListBackendService.getAllItems(ctx.kitchenId)).filter(
        (i) => !i.checked,
      );
      return { count: items.length, shoppingListItems: items };
    }
    case 'pantry://dining/summary': {
      const month = new Date().toISOString().slice(0, 7);
      const [restaurants, deliveryProviders] = await Promise.all([
        restaurantService.list(ctx.kitchenId),
        deliveryProviderService.list(ctx.kitchenId),
      ]);
      const diningStats = getMonthlyDiningStats(ctx.kitchenId, month);
      const subscriptionAlerts = deliveryProviders.filter(
        (p) =>
          p.hasSubscription &&
          (p.subscriptionStatus === 'expiring' || p.subscriptionStatus === 'expired'),
      );
      return {
        month,
        monthlyDiningSpendCents: diningStats.totalSpendCents,
        monthlyDiningOrderCount: diningStats.orderCount,
        restaurantsCount: restaurants.length,
        restaurants,
        deliveryProviders,
        subscriptionAlerts,
      };
    }
    case 'pantry://kitchen/digest': {
      return digestService.buildDigestForUser(ctx.userId, ctx.kitchenId);
    }
    default:
      throw new AppError(404, `Unknown resource URI: ${uri}`);
  }
}

function makeError(
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}

/**
 * Handles a single MCP JSON-RPC 2.0 request.
 * Returns `null` for notifications (requests without an `id`).
 */
export async function handleMcpRequest(
  req: unknown,
  ctx: ToolExecutionContext,
): Promise<JsonRpcResponse | null> {
  if (!req || typeof req !== 'object') {
    return makeError(null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object.');
  }

  const rpc = req as Partial<JsonRpcRequest>;
  const id = rpc.id !== undefined ? rpc.id : null;
  const isNotification = rpc.id === undefined;

  if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
    return makeError(id, -32600, 'Invalid Request: missing jsonrpc "2.0" or method.');
  }

  const registry = ensureToolsRegistered();

  try {
    switch (rpc.method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'pantry-mcp',
              version: '1.0.0',
            },
          },
        };

      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null;

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: registry.toMcpTools(ctx),
          },
        };

      case 'tools/call': {
        const params = rpc.params ?? {};
        const toolName = typeof params.name === 'string' ? params.name : '';
        if (!toolName) {
          return makeError(id, -32602, 'Invalid params: tools/call requires "name".');
        }
        try {
          const output = await registry.execute(toolName, params.arguments ?? {}, ctx);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(output, null, 2),
                },
              ],
              isError: false,
            },
          };
        } catch (toolErr: unknown) {
          const message = toolErr instanceof AppError ? toolErr.message : 'Tool execution failed.';
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: message }],
              isError: true,
            },
          };
        }
      }

      case 'resources/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: MCP_RESOURCES,
          },
        };

      case 'resources/read': {
        const uri = typeof rpc.params?.uri === 'string' ? rpc.params.uri : '';
        if (!uri) {
          return makeError(id, -32602, 'Invalid params: resources/read requires "uri".');
        }
        const data = await readResource(uri, ctx);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(data, null, 2),
              },
            ],
          },
        };
      }

      case 'prompts/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            prompts: MCP_PROMPTS.map(({ name, description, arguments: promptArgs }) => ({
              name,
              description,
              arguments: promptArgs,
            })),
          },
        };

      case 'prompts/get': {
        const name = typeof rpc.params?.name === 'string' ? rpc.params.name : '';
        if (!name) {
          return makeError(id, -32602, 'Invalid params: prompts/get requires "name".');
        }
        const prompt = MCP_PROMPTS.find((p) => p.name === name);
        if (!prompt) {
          return makeError(id, -32602, `Invalid params: unknown prompt "${name}".`);
        }
        const promptArgs = normalizePromptArgs(rpc.params?.arguments);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: prompt.description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: prompt.buildText(promptArgs),
                },
              },
            ],
          },
        };
      }

      default:
        if (isNotification) return null;
        return makeError(id, -32601, `Method not found: ${rpc.method}`);
    }
  } catch (err: unknown) {
    if (isNotification) return null;
    if (err instanceof AppError) {
      return makeError(id, -32000, err.message);
    }
    console.error('Unexpected MCP server error:', err);
    return makeError(id, -32603, 'Internal MCP server error.');
  }
}
