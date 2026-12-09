import { Context, Next } from 'hono';
import { JWTPayload, verifyAccessToken } from '../utils/crypto.ts';
import { errorResponse } from '../utils/response.ts';
import { config } from '../config/env.ts';
import { getDB } from '../db/client.ts';
import { ApiTokenScope } from '../models/data-models/ai.model.ts';
import { apiTokenService, PAT_PREFIX } from '../services/api-token.service.ts';
import { applyTestAuthIdentity, isAuthExemptPath, TEST_AUTH_ENABLED } from './test-auth.ts';

export type AuthContextVars = {
  user: JWTPayload;
  activeKitchenId?: string;
  kitchenRole?: 'owner' | 'editor' | 'viewer';
  authType?: 'jwt' | 'pat';
  tokenScope?: ApiTokenScope;
};

export async function authMiddleware(c: Context<{ Variables: AuthContextVars }>, next: Next) {
  const authHeader = c.req.header('Authorization');

  // Test-only bypass — double-gated in test-auth.ts, never active outside `deno task test`
  if (
    !authHeader && TEST_AUTH_ENABLED && !isAuthExemptPath(c.req.path)
  ) {
    applyTestAuthIdentity(c);
    await next();
    return;
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json(errorResponse('Authentication required. Missing Bearer token.'), 401);
  }

  const token = authHeader.substring(7).trim();

  // Scoped Kitchen Personal Access Token (PAT) path — restricted strictly to /api/v1/mcp
  if (token.startsWith(PAT_PREFIX)) {
    const isMcpPath = c.req.path === '/api/v1/mcp' || c.req.path.startsWith('/api/v1/mcp/');
    if (!isMcpPath) {
      return c.json(
        errorResponse('Access Denied: Personal Access Tokens are only valid on /api/v1/mcp.'),
        403,
      );
    }

    const identity = await apiTokenService.verifyToken(token);
    if (!identity) {
      return c.json(errorResponse('Invalid, expired, or revoked API token.'), 401);
    }

    const requestedKitchenHeader = c.req.header('X-Kitchen-Id');
    if (requestedKitchenHeader && requestedKitchenHeader !== identity.kitchenId) {
      return c.json(
        errorResponse('Access Denied: This API token is pinned to a different kitchen workspace.'),
        403,
      );
    }

    c.set('user', {
      userId: identity.userId,
      email: identity.email,
      // Never elevate a PAT via globalRole='admin'; kitchenRole + tokenScope govern access
      globalRole: 'user',
      primaryKitchenId: identity.kitchenId,
    });
    c.set('activeKitchenId', identity.kitchenId);
    c.set('kitchenRole', identity.kitchenRole);
    c.set('authType', 'pat');
    c.set('tokenScope', identity.scope);

    await next();
    return;
  }

  try {
    const payload = await verifyAccessToken(token, config.jwt.secret);
    c.set('user', payload);
    c.set('authType', 'jwt');

    // Extract requested active kitchen header or fallback to user's primary kitchen
    const requestedKitchenId = c.req.header('X-Kitchen-Id') || payload.primaryKitchenId;

    if (requestedKitchenId) {
      // Global admins bypass tenant isolation restrictions
      if (payload.globalRole === 'admin') {
        c.set('activeKitchenId', requestedKitchenId);
        c.set('kitchenRole', 'owner');
      } else {
        const db = getDB();
        const membershipQuery = `
          SELECT role 
          FROM kitchen_memberships 
          WHERE user_id = ? AND kitchen_id = ? AND status = 'active';
        `;
        const stmt = db.prepare(membershipQuery);
        const rows = stmt.values(payload.userId, requestedKitchenId);
        stmt.finalize();

        if (rows.length === 0) {
          // If specific header was requested and user is not a member, reject with 403
          if (c.req.header('X-Kitchen-Id')) {
            return c.json(
              errorResponse(
                'Access Denied: You do not have active membership permissions in the requested kitchen.',
              ),
              403,
            );
          }

          // If primaryKitchenId was stale, attempt fallback to user's first active kitchen
          const fallbackQuery = `
            SELECT kitchen_id, role 
            FROM kitchen_memberships 
            WHERE user_id = ? AND status = 'active' 
            ORDER BY joined_at ASC LIMIT 1;
          `;
          const fStmt = db.prepare(fallbackQuery);
          const fRows = fStmt.values(payload.userId);
          fStmt.finalize();

          if (fRows.length > 0) {
            c.set('activeKitchenId', fRows[0][0] as string);
            c.set('kitchenRole', fRows[0][1] as 'owner' | 'editor' | 'viewer');
          }
        } else {
          c.set('activeKitchenId', requestedKitchenId);
          c.set('kitchenRole', rows[0][0] as 'owner' | 'editor' | 'viewer');
        }
      }
    }

    await next();
  } catch (_error) {
    return c.json(errorResponse('Invalid or expired access token.'), 401);
  }
}
