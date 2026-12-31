import { Context, Hono } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import { AuthContextVars, authMiddleware } from '../middleware/auth.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { rateLimitMiddleware } from '../middleware/rate-limit.ts';
import { digestService } from '../services/digest.service.ts';
import { errorResponse, HttpStatusCode, successResponse } from '../utils/response.ts';
import { validateUpdateNotificationPreferences } from '../validators/notification.validator.ts';

export const notificationRoutes = new Hono<{ Variables: AuthContextVars }>();

notificationRoutes.use('*', authMiddleware);

function toErrorResponse(c: Context, error: unknown, fallbackMessage: string): Response {
  if (error instanceof SyntaxError) {
    return c.json(errorResponse('Invalid JSON body.'), HttpStatusCode.BAD_REQUEST);
  }
  if (error instanceof AppError) {
    return c.json(errorResponse(error.message), error.statusCode as ContentfulStatusCode);
  }
  console.error('Unexpected error in notifications route:', error);
  return c.json(errorResponse(fallbackMessage), HttpStatusCode.INTERNAL_SERVER_ERROR);
}

// GET /api/v1/notifications/preferences
notificationRoutes.get('/preferences', (c) => {
  const user = c.get('user');
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const prefs = digestService.getPreferences(user.userId, kitchenId);
    return c.json(successResponse(prefs), HttpStatusCode.OK);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to load notification preferences.');
  }
});

// PUT /api/v1/notifications/preferences
notificationRoutes.put('/preferences', async (c) => {
  const user = c.get('user');
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const body = await c.req.json();
    const validation = validateUpdateNotificationPreferences(body);
    if (!validation.isValid) {
      return c.json(
        errorResponse('Validation failed', validation.errors),
        HttpStatusCode.BAD_REQUEST,
      );
    }

    const updated = digestService.updatePreferences(user.userId, kitchenId, body);
    return c.json(
      successResponse(updated, 'Notification preferences updated.'),
      HttpStatusCode.OK,
    );
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to update notification preferences.');
  }
});

// GET /api/v1/notifications/digest-preview
notificationRoutes.get('/digest-preview', (c) => {
  const user = c.get('user');
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const preview = digestService.buildDigestForUser(user.userId, kitchenId);
    return c.json(successResponse(preview), HttpStatusCode.OK);
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to compile digest preview.');
  }
});

// POST /api/v1/notifications/send-test-digest
notificationRoutes.post('/send-test-digest', rateLimitMiddleware(5, 15), async (c) => {
  const user = c.get('user');
  const kitchenId = c.get('activeKitchenId');
  if (!kitchenId) {
    return c.json(errorResponse('Active kitchen workspace required.'), HttpStatusCode.BAD_REQUEST);
  }

  try {
    const result = await digestService.sendTestDigest(user.userId, kitchenId, user.email);
    return c.json(
      successResponse(
        result,
        result.sent ? 'Test digest dispatched.' : 'Unable to dispatch test digest.',
      ),
      HttpStatusCode.OK,
    );
  } catch (error: unknown) {
    return toErrorResponse(c, error, 'Failed to send test digest.');
  }
});

export default notificationRoutes;
