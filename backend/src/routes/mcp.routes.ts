/**
 * Streamable HTTP MCP endpoint (/api/v1/mcp).
 * Compatible with Hermes Agent and standard MCP HTTP clients using `Authorization: Bearer pnt_...`.
 * NOTE: Does NOT mount `requireEditorForMutations` because MCP uses POST for both reads and writes;
 * per-tool RBAC and PAT scope enforcement happens inside `pantryToolRegistry`.
 */

import { Hono } from 'hono';
import { ToolExecutionContext } from '../ai/tools/index.ts';
import { handleMcpRequest, JsonRpcResponse } from '../mcp/mcp-server.ts';
import { AuthContextVars, authMiddleware } from '../middleware/auth.ts';
import { errorResponse, HttpStatusCode } from '../utils/response.ts';

export const mcpRoutes = new Hono<{ Variables: AuthContextVars }>();

const MAX_BATCH_SIZE = 20;

mcpRoutes.use('*', authMiddleware);

mcpRoutes.post('/', async (c) => {
  const kitchenId = c.get('activeKitchenId');
  const kitchenRole = c.get('kitchenRole');
  const user = c.get('user');

  if (!kitchenId || !kitchenRole || !user) {
    return c.json(
      errorResponse('Active kitchen workspace context required for MCP.'),
      HttpStatusCode.BAD_REQUEST,
    );
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON body.' },
      },
      HttpStatusCode.BAD_REQUEST,
    );
  }

  const ctx: ToolExecutionContext = {
    kitchenId,
    userId: user.userId,
    kitchenRole,
    authType: c.get('authType') ?? 'jwt',
    tokenScope: c.get('tokenScope'),
  };

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid Request: empty JSON-RPC batch.' },
        },
        HttpStatusCode.BAD_REQUEST,
      );
    }
    if (body.length > MAX_BATCH_SIZE) {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: `Invalid Request: batch exceeds maximum of ${MAX_BATCH_SIZE} requests.`,
          },
        },
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const responses: JsonRpcResponse[] = [];
    for (const item of body) {
      const res = await handleMcpRequest(item, ctx);
      if (res) responses.push(res);
    }

    if (responses.length === 0) {
      return c.body(null, 202);
    }
    return c.json(responses, HttpStatusCode.OK);
  }

  const response = await handleMcpRequest(body, ctx);
  if (!response) {
    return c.body(null, 202);
  }

  return c.json(response, HttpStatusCode.OK);
});

mcpRoutes.get('/', (c) => {
  return c.json(
    errorResponse(
      'Server-initiated SSE streams are not enabled; send JSON-RPC requests via POST /api/v1/mcp.',
    ),
    405,
  );
});

mcpRoutes.delete('/', (c) => {
  return c.body(null, 204);
});
