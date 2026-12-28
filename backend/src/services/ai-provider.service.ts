/**
 * Per-kitchen AI Model Endpoint configuration service (local & cloud).
 * Stores API keys encrypted at rest with AES-256-GCM and never returns plaintext keys.
 */

import { AnthropicAdapter } from '../ai/providers/anthropic.adapter.ts';
import { OpenAiCompatibleAdapter } from '../ai/providers/openai-compatible.adapter.ts';
import { LlmProviderAdapter } from '../ai/providers/provider.types.ts';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  AiProviderConfigDTO,
  AiProviderType,
  CreateAiProviderConfigDTO,
  UpdateAiProviderConfigDTO,
} from '../models/data-models/ai.model.ts';
import { decryptSecret, encryptSecret, formatApiKeyHint } from '../utils/secret-crypto.ts';
import { validateProviderBaseUrl } from '../validators/ai.validator.ts';

interface ProviderRow {
  id: string;
  kitchen_id: string;
  name: string;
  provider_type: AiProviderType;
  base_url: string;
  model_id: string;
  api_key_encrypted: string | null;
  api_key_hint: string | null;
  is_default: number;
  temperature: number | null;
  max_tokens: number | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedProviderConfig {
  dto: AiProviderConfigDTO;
  apiKey?: string;
  adapter: LlmProviderAdapter;
}

const openAiAdapter = new OpenAiCompatibleAdapter();
const anthropicAdapter = new AnthropicAdapter();

export function getProviderAdapter(providerType: AiProviderType): LlmProviderAdapter {
  switch (providerType) {
    case 'openai_compatible':
      return openAiAdapter;
    case 'anthropic':
      return anthropicAdapter;
    default:
      throw new AppError(400, `Unsupported providerType: ${providerType}`);
  }
}

function mapRowToDTO(row: ProviderRow): AiProviderConfigDTO {
  return {
    id: row.id,
    kitchenId: row.kitchen_id,
    name: row.name,
    providerType: row.provider_type,
    baseUrl: row.base_url,
    modelId: row.model_id,
    hasApiKey: Boolean(row.api_key_encrypted),
    apiKeyHint: row.api_key_hint ?? undefined,
    isDefault: Boolean(row.is_default),
    temperature: row.temperature ?? 0.3,
    maxTokens: row.max_tokens ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class AiProviderService {
  listProviders(kitchenId: string): AiProviderConfigDTO[] {
    const db = getDB();
    const rows = db.prepare(`
      SELECT id, kitchen_id, name, provider_type, base_url, model_id,
             api_key_encrypted, api_key_hint, is_default, temperature, max_tokens,
             created_at, updated_at
      FROM ai_provider_configs
      WHERE kitchen_id = ?
      ORDER BY is_default DESC, created_at ASC
    `).all(kitchenId) as ProviderRow[];

    return rows.map(mapRowToDTO);
  }

  getProviderById(id: string, kitchenId: string): AiProviderConfigDTO | null {
    const db = getDB();
    const row = db.prepare(`
      SELECT id, kitchen_id, name, provider_type, base_url, model_id,
             api_key_encrypted, api_key_hint, is_default, temperature, max_tokens,
             created_at, updated_at
      FROM ai_provider_configs
      WHERE id = ? AND kitchen_id = ?
    `).get(id, kitchenId) as ProviderRow | undefined;

    return row ? mapRowToDTO(row) : null;
  }

  async resolveForExecution(
    kitchenId: string,
    providerConfigId?: string,
  ): Promise<ResolvedProviderConfig> {
    const db = getDB();
    const row = providerConfigId
      ? (db.prepare(`
          SELECT * FROM ai_provider_configs WHERE id = ? AND kitchen_id = ?
        `).get(providerConfigId, kitchenId) as ProviderRow | undefined)
      : (db.prepare(`
          SELECT * FROM ai_provider_configs
          WHERE kitchen_id = ?
          ORDER BY is_default DESC, created_at ASC
          LIMIT 1
        `).get(kitchenId) as ProviderRow | undefined);

    if (!row) {
      throw new AppError(
        404,
        providerConfigId
          ? 'Selected AI model endpoint was not found in this kitchen.'
          : 'No AI model endpoint is configured for this kitchen yet. Open Model Endpoints to add one.',
      );
    }

    const apiKey = row.api_key_encrypted ? await decryptSecret(row.api_key_encrypted) : undefined;
    return {
      dto: mapRowToDTO(row),
      apiKey,
      adapter: getProviderAdapter(row.provider_type),
    };
  }

  async createProvider(
    kitchenId: string,
    userId: string,
    dto: CreateAiProviderConfigDTO,
  ): Promise<AiProviderConfigDTO> {
    const urlCheck = validateProviderBaseUrl(dto.baseUrl);
    if (!urlCheck.valid || !urlCheck.normalized) {
      throw new AppError(400, urlCheck.error || 'Invalid baseUrl.');
    }

    const trimmedKey = dto.apiKey?.trim();
    const encryptedKey = trimmedKey ? await encryptSecret(trimmedKey) : null;
    const keyHint = formatApiKeyHint(trimmedKey) ?? null;

    const db = getDB();
    const id = crypto.randomUUID();
    const existingCount = (db.prepare(
      'SELECT COUNT(*) AS count FROM ai_provider_configs WHERE kitchen_id = ?',
    ).get(kitchenId) as { count: number }).count;

    const makeDefault = dto.isDefault === true || existingCount === 0;

    db.exec('BEGIN');
    try {
      if (makeDefault) {
        db.prepare('UPDATE ai_provider_configs SET is_default = 0 WHERE kitchen_id = ?').run(
          kitchenId,
        );
      }

      db.prepare(`
        INSERT INTO ai_provider_configs (
          id, kitchen_id, name, provider_type, base_url, model_id,
          api_key_encrypted, api_key_hint, is_default, temperature, max_tokens,
          created_by, updated_by
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        kitchenId,
        dto.name.trim(),
        dto.providerType,
        urlCheck.normalized,
        dto.modelId.trim(),
        encryptedKey,
        keyHint,
        makeDefault ? 1 : 0,
        dto.temperature ?? 0.3,
        dto.maxTokens ?? null,
        userId,
        userId,
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return this.getProviderById(id, kitchenId)!;
  }

  async updateProvider(
    id: string,
    kitchenId: string,
    userId: string,
    dto: UpdateAiProviderConfigDTO,
  ): Promise<AiProviderConfigDTO> {
    const db = getDB();
    const existing = db.prepare(
      'SELECT * FROM ai_provider_configs WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as ProviderRow | undefined;

    if (!existing) {
      throw new AppError(404, 'AI model endpoint not found.');
    }

    let normalizedUrl = existing.base_url;
    if (dto.baseUrl !== undefined) {
      const urlCheck = validateProviderBaseUrl(dto.baseUrl);
      if (!urlCheck.valid || !urlCheck.normalized) {
        throw new AppError(400, urlCheck.error || 'Invalid baseUrl.');
      }
      normalizedUrl = urlCheck.normalized;
    }

    let encryptedKey = existing.api_key_encrypted;
    let keyHint = existing.api_key_hint;
    if (dto.apiKey !== undefined) {
      const trimmed = typeof dto.apiKey === 'string' ? dto.apiKey.trim() : '';
      if (trimmed === '') {
        encryptedKey = null;
        keyHint = null;
      } else {
        encryptedKey = await encryptSecret(trimmed);
        keyHint = formatApiKeyHint(trimmed) ?? null;
      }
    }

    db.exec('BEGIN');
    try {
      if (dto.isDefault === true) {
        db.prepare('UPDATE ai_provider_configs SET is_default = 0 WHERE kitchen_id = ?').run(
          kitchenId,
        );
      }

      db.prepare(`
        UPDATE ai_provider_configs
        SET name = ?,
            provider_type = ?,
            base_url = ?,
            model_id = ?,
            api_key_encrypted = ?,
            api_key_hint = ?,
            is_default = ?,
            temperature = ?,
            max_tokens = ?,
            updated_by = ?
        WHERE id = ? AND kitchen_id = ?
      `).run(
        dto.name !== undefined ? dto.name.trim() : existing.name,
        dto.providerType ?? existing.provider_type,
        normalizedUrl,
        dto.modelId !== undefined ? dto.modelId.trim() : existing.model_id,
        encryptedKey,
        keyHint,
        dto.isDefault !== undefined ? (dto.isDefault ? 1 : 0) : existing.is_default,
        dto.temperature !== undefined ? dto.temperature : existing.temperature,
        dto.maxTokens !== undefined ? dto.maxTokens : existing.max_tokens,
        userId,
        id,
        kitchenId,
      );

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return this.getProviderById(id, kitchenId)!;
  }

  deleteProvider(id: string, kitchenId: string): boolean {
    const db = getDB();
    const existing = db.prepare(
      'SELECT id, is_default FROM ai_provider_configs WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string; is_default: number } | undefined;

    if (!existing) {
      throw new AppError(404, 'AI model endpoint not found.');
    }

    db.prepare('DELETE FROM ai_provider_configs WHERE id = ? AND kitchen_id = ?').run(
      id,
      kitchenId,
    );

    if (existing.is_default) {
      const next = db.prepare(
        'SELECT id FROM ai_provider_configs WHERE kitchen_id = ? ORDER BY created_at ASC LIMIT 1',
      ).get(kitchenId) as { id: string } | undefined;
      if (next) {
        db.prepare('UPDATE ai_provider_configs SET is_default = 1 WHERE id = ?').run(next.id);
      }
    }

    return true;
  }

  async discoverModels(
    providerType: AiProviderType,
    baseUrl: string,
    apiKey?: string,
  ): Promise<{ reachable: boolean; models: string[]; error?: string }> {
    const urlCheck = validateProviderBaseUrl(baseUrl);
    if (!urlCheck.valid || !urlCheck.normalized) {
      throw new AppError(400, urlCheck.error || 'Invalid baseUrl.');
    }

    const adapter = getProviderAdapter(providerType);
    try {
      const models = await adapter.discoverModels(urlCheck.normalized, apiKey?.trim() || undefined);
      return { reachable: true, models };
    } catch (err: unknown) {
      return {
        reachable: false,
        models: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async testSavedProvider(
    id: string,
    kitchenId: string,
  ): Promise<{ reachable: boolean; models: string[]; error?: string }> {
    const resolved = await this.resolveForExecution(kitchenId, id);
    return await this.discoverModels(
      resolved.dto.providerType,
      resolved.dto.baseUrl,
      resolved.apiKey,
    );
  }
}

export const aiProviderService = new AiProviderService();
