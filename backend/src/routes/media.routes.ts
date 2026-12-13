/**
 * Media upload and retrieval routes (/api/v1/media).
 */

import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { AuthContextVars, authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { requireEditorForMutations } from '../middleware/rbac.ts';
import { mediaService } from '../services/media.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { isValidUUID } from '../utils/validators.ts';

const media = new Hono<{ Variables: AuthContextVars }>();
media.use('*', authMiddleware);
media.use('*', requireEditorForMutations);

function getActiveKitchenOr400(c: Context): { kitchenId: string } | { response: Response } {
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return {
      response: c.json(
        errorResponse('Active kitchen workspace required.'),
        HttpStatusCode.BAD_REQUEST,
      ),
    };
  }
  return { kitchenId };
}

function toErrorResponse(c: Context, error: unknown, fallback: string): Response {
  if (error instanceof AppError) {
    return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
  }
  console.error('Unexpected media route error:', error);
  return c.json(errorResponse(fallback), HttpStatusCode.INTERNAL_SERVER_ERROR);
}

// POST /api/v1/media - Upload an image photo (multipart/form-data, field `file`)
media.post('/', async (c: Context) => {
  const kitchen = getActiveKitchenOr400(c);
  if ('response' in kitchen) return kitchen.response;

  try {
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return c.json(
        errorResponse('Invalid multipart/form-data upload payload.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const file = formData.get('file');
    if (!file || typeof file === 'string' || typeof (file as File).arrayBuffer !== 'function') {
      return c.json(
        errorResponse('An image file is required in the "file" field.'),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const userId = c.get('user')?.userId;
    const created = await mediaService.uploadMedia(file as File, kitchen.kitchenId, userId);
    return c.json(successResponse(created), HttpStatusCode.CREATED);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to upload media asset.');
  }
});

// GET /api/v1/media/:id - Stream an image scoped to activeKitchenId
media.get('/:id', async (c: Context) => {
  const id = c.req.param('id')!;
  if (!isValidUUID(id)) {
    return c.json(errorResponse('Invalid media ID format.'), HttpStatusCode.BAD_REQUEST);
  }

  const kitchen = getActiveKitchenOr400(c);
  if ('response' in kitchen) return kitchen.response;

  try {
    const asset = await mediaService.getMediaFile(id, kitchen.kitchenId);
    if (!asset) {
      return c.json(errorResponse('Media asset not found.'), HttpStatusCode.NOT_FOUND);
    }

    return new Response(asset.bytes as BodyInit, {
      status: HttpStatusCode.OK,
      headers: {
        'Content-Type': asset.mimeType,
        'Content-Length': String(asset.byteSize),
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to retrieve media asset.');
  }
});

// DELETE /api/v1/media/:id - Delete a media asset (editor/owner only)
media.delete('/:id', async (c: Context) => {
  const id = c.req.param('id')!;
  if (!isValidUUID(id)) {
    return c.json(errorResponse('Invalid media ID format.'), HttpStatusCode.BAD_REQUEST);
  }

  const kitchen = getActiveKitchenOr400(c);
  if ('response' in kitchen) return kitchen.response;

  try {
    const deleted = await mediaService.deleteMedia(id, kitchen.kitchenId);
    if (!deleted) {
      return c.json(errorResponse('Media asset not found.'), HttpStatusCode.NOT_FOUND);
    }
    return c.json(successResponse({ deleted: true }), HttpStatusCode.OK);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to delete media asset.');
  }
});

export default media;
