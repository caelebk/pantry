/**
 * Scoped Kitchen API Token routes (/api/v1/tokens).
 * Only interactive JWT user sessions may manage tokens (PATs cannot mint or revoke PATs).
 */

import { Context, Hono } from 'hono';
import { AuthContextVars, authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { apiTokenService } from '../services/api-token.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { validateCreateApiTokenRequest } from '../validators/api-token.validator.ts';

export const apiTokenRoutes = new Hono<{ Variables: AuthContextVars }>();

apiTokenRoutes.use('*', authMiddleware);

function ensureJwtSession(c: Context<{ Variables: AuthContextVars }>): Response | null {
  if (c.get('authType') === 'pat') {
    return c.json(
      errorResponse(
        'API tokens cannot be managed using another API token. Sign in with a user session.',
      ),
      HttpStatusCode.FORBIDDEN,
    );
  }
  return null;
}

apiTokenRoutes.get('/', (c) => {
  const denied = ensureJwtSession(c);
  if (denied) return denied;

  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  const user = c.get('user');
  const tokens = apiTokenService.listTokens(user.userId, kitchenId);
  return c.json(successResponse(tokens), HttpStatusCode.OK);
});

apiTokenRoutes.post('/', async (c) => {
  const denied = ensureJwtSession(c);
  if (denied) return denied;

  const kitchenId = c.get('activeKitchenId');
  const kitchenRole = c.get('kitchenRole');
  if (!kitchenId || !kitchenRole) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const body = await c.req.json();
    const validation = validateCreateApiTokenRequest(body);
    if (!validation.isValid) {
      return c.json(
        errorResponse('Validation failed', validation.errors),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const user = c.get('user');
    const created = await apiTokenService.createToken(user.userId, kitchenId, kitchenRole, body);
    return c.json(
      successResponse(created, 'API token created. Copy it now — it will not be shown again.'),
      HttpStatusCode.CREATED,
    );
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as 400 | 403 | 404 | 500);
    }
    console.error('Error creating API token:', error);
    return c.json(
      errorResponse('Failed to create API token.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});

apiTokenRoutes.delete('/:id', (c) => {
  const denied = ensureJwtSession(c);
  if (denied) return denied;

  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const id = c.req.param('id')!;
    const user = c.get('user');
    apiTokenService.revokeToken(id, user.userId, kitchenId);
    return c.json(successResponse({ revoked: true }, 'API token revoked.'), HttpStatusCode.OK);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return c.json(errorResponse(error.message), error.statusCode as 400 | 403 | 404 | 500);
    }
    console.error('Error revoking API token:', error);
    return c.json(
      errorResponse('Failed to revoke API token.'),
      HttpStatusCode.INTERNAL_SERVER_ERROR,
    );
  }
});
