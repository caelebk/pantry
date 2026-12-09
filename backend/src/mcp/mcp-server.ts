/**
 * Native MCP (Model Context Protocol) JSON-RPC 2.0 server handler (protocol 2025-03-26).
 * Shares Pantry's Tool Registry with the in-app AI Assistant and enforces per-tool RBAC & PAT scopes.
 */

import { ensureToolsRegistered, ToolExecutionContext } from '../ai/tools/index.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { ingredientItemService } from '../services/ingredient-item.service.ts';
import { recipeService } from '../services/recipe.service.ts';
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
      'Overview of total stock, expiring Ingredient Items, cookable recipes, and active shopping list count.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://inventory/expiring',
    name: 'Expiring Ingredient Items (7 days)',
    description: 'Physical stock Ingredient Items expired or expiring within 7 days.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://recipes/cookable',
    name: 'Cookable Recipes',
    description: 'Recipes fully covered by current unexpired pantry stock.',
    mimeType: 'application/json',
  },
  {
    uri: 'pantry://shopping-list/active',
    name: 'Active Shopping List',
    description: 'Unchecked items currently on the household shopping list.',
    mimeType: 'application/json',
  },
];

async function readResource(uri: string, ctx: ToolExecutionContext): Promise<unknown> {
  switch (uri) {
    case 'pantry://kitchen/summary': {
      const [allItems, expiring, cookable, shopping] = await Promise.all([
        ingredientItemService.getAllIngredientItems(ctx.kitchenId),
        ingredientItemService.findExpiringSoon(ctx.kitchenId, 7),
        recipeService.getAvailableRecipes(ctx.kitchenId),
        shoppingListBackendService.getAllItems(ctx.kitchenId),
      ]);
      const uncheckedShopping = shopping.filter((i) => !i.checked);
      return {
        kitchenId: ctx.kitchenId,
        totalIngredientItems: allItems.length,
        inStockCount: allItems.filter((i) => i.quantity > 0).length,
        expiringWithin7DaysCount: expiring.length,
        cookableRecipesCount: cookable.length,
        activeShoppingListCount: uncheckedShopping.length,
      };
    }
    case 'pantry://inventory/expiring': {
      const items = await ingredientItemService.findExpiringSoon(ctx.kitchenId, 7);
      return { days: 7, count: items.length, ingredientItems: items };
    }
    case 'pantry://recipes/cookable': {
      const recipes = await recipeService.getAvailableRecipes(ctx.kitchenId);
      return { count: recipes.length, recipes };
    }
    case 'pantry://shopping-list/active': {
      const items = (await shoppingListBackendService.getAllItems(ctx.kitchenId)).filter(
        (i) => !i.checked,
      );
      return { count: items.length, shoppingListItems: items };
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
