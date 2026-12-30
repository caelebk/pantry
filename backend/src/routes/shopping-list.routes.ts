import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { AppError } from '../middleware/errorHandler.ts';
import {
  CreateShoppingListItemDTO,
  UpdateShoppingListItemDTO,
} from '../models/data-models/shopping-list.model.ts';
import {
  shoppingListBackendService,
  ShoppingListDuplicateError,
} from '../services/shopping-list.service.ts';
import { shoppingListEvents } from '../services/shopping-list-events.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';

import { authMiddleware } from '../middleware/auth.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';

const shoppingList = new Hono();
shoppingList.use('*', authMiddleware);
shoppingList.use('*', requireEditorForMutations);

const SSE_HEARTBEAT_MS = 25_000;

// GET /api/v1/shopping-list/stream - Per-kitchen SSE stream (must be registered before /:id)
shoppingList.get('/stream', (c: Context) => {
  const activeKitchenId = c.get('activeKitchenId') || '';
  if (!activeKitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    c.req.raw.signal?.removeEventListener('abort', cleanup);
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const safeEnqueue = (frame: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          cleanup();
        }
      };

      const connectedPayload = {
        type: 'connected',
        kitchenId: activeKitchenId,
        updatedAt: new Date().toISOString(),
      };
      safeEnqueue(`event: connected\ndata: ${JSON.stringify(connectedPayload)}\n\n`);

      unsubscribe = shoppingListEvents.subscribe(activeKitchenId, (event) => {
        safeEnqueue(`event: shopping_list_updated\ndata: ${JSON.stringify(event)}\n\n`);
      });

      heartbeatTimer = setInterval(() => {
        safeEnqueue(': keepalive\n\n');
      }, SSE_HEARTBEAT_MS);

      c.req.raw.signal?.addEventListener('abort', cleanup, { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});

// GET /api/shopping-list - Get all shopping list items
shoppingList.get('/', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const data = await shoppingListBackendService.getAllItems(activeKitchenId);
    return c.json(successResponse(data), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof ShoppingListDuplicateError) {
      return c.json(errorResponse(error.message), HttpStatusCode.CONFLICT);
    }
    console.error('Error fetching shopping list items:', error);
    return c.json(
      errorResponse('Failed to fetch shopping list items'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/shopping-list - Add a new item
shoppingList.post('/', async (c: Context) => {
  try {
    const body: CreateShoppingListItemDTO = await c.req.json();
    if (!body || !body.name || typeof body.name !== 'string' || body.name.trim() === '') {
      return c.json(errorResponse('Item name is required'), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const created = await shoppingListBackendService.createItem(body, activeKitchenId, userId);
    shoppingListEvents.publish(activeKitchenId, {
      type: 'created',
      updatedAt: new Date().toISOString(),
    });
    return c.json(successResponse(created), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    if (error instanceof ShoppingListDuplicateError) {
      return c.json(errorResponse(error.message), HttpStatusCode.CONFLICT);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    console.error('Error creating shopping list item:', error);
    return c.json(
      errorResponse('Failed to create shopping list item'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST /api/shopping-list/bulk - Add multiple items
shoppingList.post('/bulk', async (c: Context) => {
  try {
    const body: CreateShoppingListItemDTO[] = await c.req.json();
    if (!Array.isArray(body)) {
      return c.json(errorResponse('Array of items required'), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const created = await shoppingListBackendService.createMultipleItems(
      body,
      activeKitchenId,
      userId,
    );
    shoppingListEvents.publish(activeKitchenId, {
      type: 'bulk_created',
      updatedAt: new Date().toISOString(),
    });
    return c.json(successResponse(created), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    if (error instanceof ShoppingListDuplicateError) {
      return c.json(errorResponse(error.message), HttpStatusCode.CONFLICT);
    }
    console.error('Error creating multiple shopping list items:', error);
    return c.json(
      errorResponse('Failed to create shopping list items'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

shoppingList.get('/:id', async (c: Context) => {
  try {
    const item = await shoppingListBackendService.getItemById(
      c.req.param('id')!,
      c.get('activeKitchenId') || '',
    );
    return item
      ? c.json(successResponse(item), HttpStatusCode.OK)
      : c.json(errorResponse('Shopping list item not found'), HttpStatusCode.NOT_FOUND);
  } catch (error: unknown) {
    console.error('Error fetching shopping list item:', error);
    return c.json(
      errorResponse('Failed to fetch shopping list item'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

shoppingList.put('/bulk', async (c: Context) => {
  try {
    const body = await c.req.json<{ ids?: string[]; checked?: boolean }>();
    if (!Array.isArray(body.ids) || body.ids.length === 0) {
      return c.json(errorResponse('ids are required'), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const checked = body.checked !== false;
    const count = await shoppingListBackendService.markChecked(
      body.ids,
      checked,
      activeKitchenId,
      c.get('user').userId,
    );
    shoppingListEvents.publish(activeKitchenId, {
      type: 'bulk_updated',
      updatedAt: new Date().toISOString(),
    });
    return c.json(successResponse({ count }), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }
    console.error('Error bulk updating shopping list items:', error);
    return c.json(
      errorResponse('Failed to update shopping list items'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

shoppingList.delete('/bulk', async (c: Context) => {
  try {
    const body = await c.req.json<{ ids?: string[] }>();
    if (!Array.isArray(body.ids) || body.ids.length === 0) {
      return c.json(errorResponse('ids are required'), HttpStatusCode.BAD_REQUEST);
    }
    const activeKitchenId = c.get('activeKitchenId') || '';
    const count = await shoppingListBackendService.deleteItems(
      body.ids,
      activeKitchenId,
    );
    shoppingListEvents.publish(activeKitchenId, {
      type: 'bulk_deleted',
      updatedAt: new Date().toISOString(),
    });
    return c.json(successResponse({ count }), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return c.json(errorResponse('Invalid JSON payload'), HttpStatusCode.BAD_REQUEST);
    }
    console.error('Error bulk deleting shopping list items:', error);
    return c.json(
      errorResponse('Failed to delete shopping list items'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// PUT /api/shopping-list/:id - Update item
shoppingList.put('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    const body: UpdateShoppingListItemDTO = await c.req.json();
    const activeKitchenId = c.get('activeKitchenId') || '';
    const userId = c.get('user').userId;
    const updated = await shoppingListBackendService.updateItem(id, activeKitchenId, body, userId);
    if (updated) {
      shoppingListEvents.publish(activeKitchenId, {
        type: 'updated',
        updatedAt: new Date().toISOString(),
      });
      return c.json(successResponse(updated), HttpStatusCode.OK);
    }
    return c.json(errorResponse('Shopping list item not found'), HttpStatusCode.NOT_FOUND);
  } catch (error: unknown) {
    if (error instanceof ShoppingListDuplicateError) {
      return c.json(errorResponse(error.message), HttpStatusCode.CONFLICT);
    }
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
    }
    if (
      error instanceof Error &&
      error.message.includes('UNIQUE constraint failed')
    ) {
      return c.json(
        errorResponse('This ingredient is already on your shopping list'),
        HttpStatusCode.CONFLICT,
      );
    }
    console.error('Error updating shopping list item:', error);
    return c.json(
      errorResponse('Failed to update shopping list item'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// DELETE /api/shopping-list/checked - Delete all checked items
shoppingList.delete('/checked', async (c: Context) => {
  try {
    const activeKitchenId = c.get('activeKitchenId') || '';
    const count = await shoppingListBackendService.deleteCheckedItems(activeKitchenId);
    shoppingListEvents.publish(activeKitchenId, {
      type: 'deleted_checked',
      updatedAt: new Date().toISOString(),
    });
    return c.json(
      successResponse({ count, message: `Deleted ${count} checked items` }),
      HttpStatusCode.OK,
    );
  } catch (error: unknown) {
    console.error('Error clearing checked shopping list items:', error);
    return c.json(
      errorResponse('Failed to clear checked items'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

// DELETE /api/shopping-list/:id - Delete single item
shoppingList.delete('/:id', async (c: Context) => {
  try {
    const id = c.req.param('id')!;
    const activeKitchenId = c.get('activeKitchenId') || '';
    await shoppingListBackendService.deleteItem(id, activeKitchenId);
    shoppingListEvents.publish(activeKitchenId, {
      type: 'deleted',
      updatedAt: new Date().toISOString(),
    });
    return c.json(successResponse({ message: 'Item deleted successfully' }), HttpStatusCode.OK);
  } catch (error: unknown) {
    console.error('Error deleting shopping list item:', error);
    return c.json(errorResponse('Failed to delete item'), HttpStatusCode.INTERNAL_SERVER_ERROR);
  }
});

export default shoppingList;
