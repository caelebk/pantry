/**
 * AI Assistant API routes (/api/v1/ai/*).
 * - Provider config CRUD & discovery: restricted to kitchen `owner`s (SSRF-hardened).
 * - Chat & tool approval SSE streams: available to all kitchen members; per-tool RBAC enforced inside tool registry.
 */

import { Context, Hono } from 'hono';
import { ToolExecutionContext } from '../ai/tools/index.ts';
import { AuthContextVars, authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { rateLimitMiddleware } from '../middleware/rate-limit.ts';
import { requireKitchenRole } from '../middleware/rbac.ts';
import { aiChatService, ChatSseEvent } from '../services/ai-chat.service.ts';
import { aiProviderService } from '../services/ai-provider.service.ts';
import { AnalyzeItemPhotoRequestDTO } from '../models/data-models/item-photo.model.ts';
import { ParseDiningReceiptRequestDTO } from '../models/data-models/dining-receipt.model.ts';
import { ParseReceiptRequestDTO } from '../models/data-models/receipt-import.model.ts';
import {
  aiDiningReceiptService,
  validateParseDiningReceiptRequest,
} from '../services/ai-dining-receipt.service.ts';
import { aiItemPhotoService } from '../services/ai-item-photo.service.ts';
import {
  aiReceiptImportService,
  validateParseReceiptRequest,
} from '../services/ai-receipt-import.service.ts';
import { ImportRecipeRequestDTO } from '../models/data-models/recipe-import.model.ts';
import {
  recipeImportService,
  validateImportRecipeRequest,
} from '../services/recipe-import.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import {
  validateAnalyzeItemPhotoRequest,
  validateChatRequest,
  validateCreateProviderRequest,
  validateDiscoverModelsRequest,
  validateToolDecisionRequest,
  validateUpdateProviderRequest,
} from '../validators/ai.validator.ts';

export const aiRoutes = new Hono<{ Variables: AuthContextVars }>();

aiRoutes.use('*', authMiddleware);

function toErrorResponse(c: Context, error: unknown, fallback: string): Response {
  if (error instanceof SyntaxError) {
    return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
  }
  if (error instanceof AppError) {
    return c.json(
      errorResponse(error.message),
      error.statusCode as 400 | 401 | 403 | 404 | 409 | 410 | 422 | 500 | 502,
    );
  }
  console.error('Unexpected AI route error:', error);
  return c.json(errorResponse(fallback), HttpStatusCode.INTERNAL_SERVER_ERROR);
}

function createSseResponse(
  generatorFactory: () => AsyncGenerator<ChatSseEvent, void, unknown>,
): Response {
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const safeEnqueue = (frame: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          closed = true;
        }
      };

      try {
        for await (const event of generatorFactory()) {
          if (closed) break;
          safeEnqueue(`data: ${JSON.stringify(event)}\n\n`);
        }
      } catch (err: unknown) {
        if (!closed && (err as Error)?.name !== 'AbortError') {
          const message = err instanceof AppError
            ? err.message
            : 'Unexpected error while streaming assistant response.';
          safeEnqueue(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
        }
      } finally {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed by client disconnect
          }
        }
      }
    },
    cancel() {
      closed = true;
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
}

// --- Capabilities & Provider Config Endpoints (Per-Kitchen) ---

aiRoutes.get('/capabilities', (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  const capabilities = aiProviderService.getCapabilities(kitchenId);
  return c.json(successResponse(capabilities), HttpStatusCode.OK);
});

aiRoutes.get('/providers', (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  const providers = aiProviderService.listProviders(kitchenId);
  return c.json(successResponse(providers), HttpStatusCode.OK);
});

aiRoutes.post('/providers', requireKitchenRole(['owner']), async (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  try {
    const body = await c.req.json();
    const validation = validateCreateProviderRequest(body);
    if (!validation.isValid) {
      return c.json(
        errorResponse('Validation failed', validation.errors),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const created = await aiProviderService.createProvider(kitchenId, c.get('user').userId, body);
    return c.json(successResponse(created, 'AI model endpoint saved.'), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to save AI model endpoint.');
  }
});

aiRoutes.post(
  '/providers/discover-models',
  requireKitchenRole(['owner']),
  rateLimitMiddleware(30, 15),
  async (c) => {
    try {
      const body = await c.req.json();
      const validation = validateDiscoverModelsRequest(body);
      if (!validation.isValid) {
        return c.json(
          errorResponse('Validation failed', validation.errors),
          HttpStatusCode.BAD_REQUEST,
        );
      }
      const result = await aiProviderService.discoverModels(
        body.providerType,
        body.baseUrl,
        typeof body.apiKey === 'string' ? body.apiKey : undefined,
      );
      return c.json(successResponse(result), HttpStatusCode.OK);
    } catch (error: unknown) {
      return toErrorResponse(c, error, 'Failed to discover models from endpoint.');
    }
  },
);

aiRoutes.put('/providers/:id', requireKitchenRole(['owner']), async (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  try {
    const id = c.req.param('id')!;
    const body = await c.req.json();
    const validation = validateUpdateProviderRequest(body);
    if (!validation.isValid) {
      return c.json(
        errorResponse('Validation failed', validation.errors),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    const updated = await aiProviderService.updateProvider(
      id,
      kitchenId,
      c.get('user').userId,
      body,
    );
    return c.json(successResponse(updated, 'AI model endpoint updated.'), HttpStatusCode.OK);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to update AI model endpoint.');
  }
});

aiRoutes.delete('/providers/:id', requireKitchenRole(['owner']), (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  try {
    const id = c.req.param('id')!;
    aiProviderService.deleteProvider(id, kitchenId);
    return c.json(
      successResponse({ deleted: true }, 'AI model endpoint deleted.'),
      HttpStatusCode.OK,
    );
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to delete AI model endpoint.');
  }
});

aiRoutes.post(
  '/providers/:id/test',
  requireKitchenRole(['owner']),
  rateLimitMiddleware(30, 15),
  async (c) => {
    const kitchenId = c.get('activeKitchenId');
    if (!kitchenId) {
      return c.json(
        errorResponse('Active kitchen workspace required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    try {
      const id = c.req.param('id')!;
      const result = await aiProviderService.testSavedProvider(id, kitchenId);
      return c.json(successResponse(result), HttpStatusCode.OK);
    } catch (error: unknown) {
      return toErrorResponse(c, error, 'Failed to test AI model endpoint.');
    }
  },
);

// --- Conversations & Streaming Chat ---

aiRoutes.get('/conversations', (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  const list = aiChatService.listConversations(kitchenId, c.get('user').userId);
  return c.json(successResponse(list), HttpStatusCode.OK);
});

aiRoutes.get('/conversations/:id', (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  try {
    const detail = aiChatService.getConversationDetail(
      c.req.param('id')!,
      kitchenId,
      c.get('user').userId,
    );
    return c.json(successResponse(detail), HttpStatusCode.OK);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to load conversation.');
  }
});

aiRoutes.delete('/conversations/:id', (c) => {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }
  try {
    aiChatService.deleteConversation(c.req.param('id')!, kitchenId, c.get('user').userId);
    return c.json(successResponse({ deleted: true }), HttpStatusCode.OK);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to delete conversation.');
  }
});

aiRoutes.post('/chat', rateLimitMiddleware(60, 15), async (c) => {
  const kitchenId = c.get('activeKitchenId');
  const kitchenRole = c.get('kitchenRole');
  const user = c.get('user');
  if (!kitchenId || !kitchenRole || !user) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  let body: {
    message?: string;
    mediaIds?: string[];
    conversationId?: string;
    providerConfigId?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
  }

  const validation = validateChatRequest(body);
  if (!validation.isValid) {
    return c.json(
      errorResponse('Validation failed', validation.errors),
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

  return createSseResponse(() =>
    aiChatService.streamChat({
      message: body.message ?? '',
      mediaIds: body.mediaIds,
      conversationId: body.conversationId,
      providerConfigId: body.providerConfigId,
      ctx,
      signal: c.req.raw.signal,
    })
  );
});

aiRoutes.post('/tool-calls/:id/decision', rateLimitMiddleware(60, 15), async (c) => {
  const kitchenId = c.get('activeKitchenId');
  const kitchenRole = c.get('kitchenRole');
  const user = c.get('user');
  if (!kitchenId || !kitchenRole || !user) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  let body: { decision: 'approve' | 'deny' };
  try {
    body = await c.req.json();
  } catch {
    return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
  }

  const validation = validateToolDecisionRequest(body);
  if (!validation.isValid) {
    return c.json(
      errorResponse('Validation failed', validation.errors),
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

  const pendingId = c.req.param('id')!;
  return createSseResponse(() =>
    aiChatService.resolvePendingToolCall({
      pendingId,
      decision: body.decision,
      ctx,
      signal: c.req.raw.signal,
    })
  );
});

// --- AI Importers (Receipt / Grocery Haul & Recipe URL / Photo) ---

aiRoutes.post(
  '/analyze-item-photo',
  requireKitchenRole(['owner', 'editor']),
  rateLimitMiddleware(30, 15),
  async (c) => {
    const kitchenId = c.get('activeKitchenId');
    if (!kitchenId) {
      return c.json(
        errorResponse('Active kitchen workspace required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    try {
      const body = await c.req.json();
      const validation = validateAnalyzeItemPhotoRequest(body);
      if (!validation.isValid) {
        return c.json(
          errorResponse('Validation failed', validation.errors),
          HttpStatusCode.BAD_REQUEST,
        );
      }
      const result = await aiItemPhotoService.analyzeItemPhoto(
        kitchenId,
        body as AnalyzeItemPhotoRequestDTO,
        { signal: c.req.raw.signal },
      );
      return c.json(successResponse(result), HttpStatusCode.OK);
    } catch (error: unknown) {
      return toErrorResponse(c, error, 'Failed to analyze item photo.');
    }
  },
);

aiRoutes.post(
  '/parse-receipt',
  requireKitchenRole(['owner', 'editor']),
  rateLimitMiddleware(30, 15),
  async (c) => {
    const kitchenId = c.get('activeKitchenId');
    if (!kitchenId) {
      return c.json(
        errorResponse('Active kitchen workspace required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    try {
      const body = await c.req.json();
      const validation = validateParseReceiptRequest(body);
      if (!validation.isValid) {
        return c.json(
          errorResponse('Validation failed', validation.errors),
          HttpStatusCode.BAD_REQUEST,
        );
      }
      const result = await aiReceiptImportService.parseReceiptPhoto(
        kitchenId,
        body as ParseReceiptRequestDTO,
        { signal: c.req.raw.signal },
      );
      return c.json(successResponse(result), HttpStatusCode.OK);
    } catch (error: unknown) {
      return toErrorResponse(c, error, 'Failed to parse receipt photo.');
    }
  },
);

aiRoutes.post(
  '/parse-dining-receipt',
  requireKitchenRole(['owner', 'editor']),
  rateLimitMiddleware(30, 15),
  async (c) => {
    const kitchenId = c.get('activeKitchenId');
    if (!kitchenId) {
      return c.json(
        errorResponse('Active kitchen workspace required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    try {
      const body = await c.req.json();
      const validation = validateParseDiningReceiptRequest(body);
      if (!validation.isValid) {
        return c.json(
          errorResponse('Validation failed', validation.errors),
          HttpStatusCode.BAD_REQUEST,
        );
      }
      const result = await aiDiningReceiptService.parseDiningReceipt(
        kitchenId,
        body as ParseDiningReceiptRequestDTO,
        { signal: c.req.raw.signal },
      );
      return c.json(successResponse(result), HttpStatusCode.OK);
    } catch (error: unknown) {
      return toErrorResponse(c, error, 'Failed to parse dining receipt.');
    }
  },
);

aiRoutes.post(
  '/import-recipe',
  requireKitchenRole(['owner', 'editor']),
  rateLimitMiddleware(30, 15),
  async (c) => {
    const kitchenId = c.get('activeKitchenId');
    if (!kitchenId) {
      return c.json(
        errorResponse('Active kitchen workspace required.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }
    try {
      const body = await c.req.json();
      const validation = validateImportRecipeRequest(body);
      if (!validation.isValid) {
        return c.json(
          errorResponse('Validation failed', validation.errors),
          HttpStatusCode.BAD_REQUEST,
        );
      }
      const draft = await recipeImportService.importRecipe(
        body as ImportRecipeRequestDTO,
        kitchenId,
      );
      return c.json(successResponse(draft), HttpStatusCode.OK);
    } catch (error: unknown) {
      return toErrorResponse(c, error, 'Failed to import recipe.');
    }
  },
);
