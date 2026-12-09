/**
 * Kitchen Personal Access Token (PAT) service for external MCP agents (e.g., Hermes Agent).
 */

import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  ApiTokenDTO,
  ApiTokenScope,
  CreateApiTokenDTO,
  CreatedApiTokenDTO,
} from '../models/data-models/ai.model.ts';
import { hashToken } from '../utils/crypto.ts';

export const PAT_PREFIX = 'pnt_';

interface ApiTokenRow {
  id: string;
  user_id: string;
  kitchen_id: string;
  name: string;
  token_prefix: string;
  scope: ApiTokenScope;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface VerifiedApiTokenIdentity {
  tokenId: string;
  userId: string;
  email: string;
  globalRole: string;
  kitchenId: string;
  kitchenRole: 'owner' | 'editor' | 'viewer';
  scope: ApiTokenScope;
}

function generateRawPat(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${PAT_PREFIX}${hex}`;
}

function mapRowToDTO(row: ApiTokenRow): ApiTokenDTO {
  return {
    id: row.id,
    userId: row.user_id,
    kitchenId: row.kitchen_id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    scope: row.scope,
    lastUsedAt: row.last_used_at ?? undefined,
    expiresAt: row.expires_at ?? undefined,
    revokedAt: row.revoked_at ?? undefined,
    createdAt: row.created_at,
  };
}

export class ApiTokenService {
  listTokens(userId: string, kitchenId: string): ApiTokenDTO[] {
    const db = getDB();
    const rows = db.prepare(`
      SELECT id, user_id, kitchen_id, name, token_prefix, scope, last_used_at, expires_at, revoked_at, created_at
      FROM api_tokens
      WHERE user_id = ? AND kitchen_id = ? AND revoked_at IS NULL
      ORDER BY created_at DESC
    `).all(userId, kitchenId) as ApiTokenRow[];

    return rows.map(mapRowToDTO);
  }

  async createToken(
    userId: string,
    kitchenId: string,
    callerRole: 'owner' | 'editor' | 'viewer',
    dto: CreateApiTokenDTO,
  ): Promise<CreatedApiTokenDTO> {
    if (callerRole === 'viewer' && dto.scope !== 'read') {
      throw new AppError(
        403,
        'Viewers can only create read-only API tokens for this kitchen.',
      );
    }

    const db = getDB();
    const id = crypto.randomUUID();
    const rawToken = generateRawPat();
    const tokenPrefix = rawToken.slice(0, 12);
    const tokenHash = await hashToken(rawToken);
    const expiresAt = dto.expiresInDays
      ? new Date(Date.now() + dto.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;

    db.prepare(`
      INSERT INTO api_tokens (id, user_id, kitchen_id, name, token_prefix, token_hash, scope, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      userId,
      kitchenId,
      dto.name.trim(),
      tokenPrefix,
      tokenHash,
      dto.scope,
      expiresAt,
    );

    const row = db.prepare(`
      SELECT id, user_id, kitchen_id, name, token_prefix, scope, last_used_at, expires_at, revoked_at, created_at
      FROM api_tokens
      WHERE id = ?
    `).get(id) as ApiTokenRow;

    return {
      token: mapRowToDTO(row),
      rawToken,
    };
  }

  revokeToken(tokenId: string, userId: string, kitchenId: string): boolean {
    const db = getDB();
    const existing = db.prepare(`
      SELECT id FROM api_tokens
      WHERE id = ? AND user_id = ? AND kitchen_id = ? AND revoked_at IS NULL
    `).get(tokenId, userId, kitchenId) as { id: string } | undefined;

    if (!existing) {
      throw new AppError(404, 'API token not found.');
    }

    db.prepare(`
      UPDATE api_tokens
      SET revoked_at = datetime('now')
      WHERE id = ? AND user_id = ? AND kitchen_id = ?
    `).run(tokenId, userId, kitchenId);

    return true;
  }

  async verifyToken(rawToken: string): Promise<VerifiedApiTokenIdentity | null> {
    if (!rawToken.startsWith(PAT_PREFIX)) {
      return null;
    }

    const tokenHash = await hashToken(rawToken);
    const db = getDB();
    const row = db.prepare(`
      SELECT
        t.id AS token_id,
        t.user_id,
        t.kitchen_id,
        t.scope,
        t.expires_at,
        t.revoked_at,
        u.email,
        u.global_role,
        u.status AS user_status,
        km.role AS membership_role,
        km.status AS membership_status
      FROM api_tokens t
      JOIN users u ON u.id = t.user_id
      LEFT JOIN kitchen_memberships km ON km.user_id = t.user_id AND km.kitchen_id = t.kitchen_id
      WHERE t.token_hash = ?
      LIMIT 1
    `).get(tokenHash) as
      | {
        token_id: string;
        user_id: string;
        kitchen_id: string;
        scope: ApiTokenScope;
        expires_at: string | null;
        revoked_at: string | null;
        email: string;
        global_role: string;
        user_status: string;
        membership_role: 'owner' | 'editor' | 'viewer' | null;
        membership_status: string | null;
      }
      | undefined;

    if (!row) return null;
    if (row.revoked_at) return null;
    if (row.user_status !== 'active') return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      return null;
    }

    let effectiveRole: 'owner' | 'editor' | 'viewer';
    if (row.global_role === 'admin') {
      effectiveRole = 'owner';
    } else if (row.membership_status === 'active' && row.membership_role) {
      effectiveRole = row.membership_role;
    } else {
      return null;
    }

    // Cap effective kitchenRole if token scope is read-only
    if (row.scope === 'read') {
      effectiveRole = 'viewer';
    }

    // Record last_used_at
    db.prepare(`UPDATE api_tokens SET last_used_at = datetime('now') WHERE id = ?`).run(
      row.token_id,
    );

    return {
      tokenId: row.token_id,
      userId: row.user_id,
      email: row.email,
      globalRole: row.global_role,
      kitchenId: row.kitchen_id,
      kitchenRole: effectiveRole,
      scope: row.scope,
    };
  }
}

export const apiTokenService = new ApiTokenService();
