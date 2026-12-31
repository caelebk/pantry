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
  AiCapabilitiesDTO,
  AiProviderConfigDTO,
  AiProviderType,
  CreateAiProviderConfigDTO,
  UpdateAiProviderConfigDTO,
  VisionSupport,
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
  vision_support: VisionSupport;
  created_at: string;
  updated_at: string;
}

const VISION_PROBE_TIMEOUT_MS = 3000;

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

/**
 * Returns true if the URL targets a loopback, RFC-1918 private LAN, mDNS (.local),
 * or Docker host address. Safely returns false for invalid URLs.
 */
export function isLocalBaseUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) return false;

  if (
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === 'host.docker.internal' ||
    hostname.endsWith('.local')
  ) {
    return true;
  }

  const octets = parseIpv4Octets(hostname);
  if (!octets) return false;
  const [a, b] = octets;

  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
  timeoutMs = VISION_PROBE_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes whether the configured provider/model supports vision inputs.
 * Never throws on network or parse errors; falls back to 'unknown'.
 */
export async function detectVisionSupport(
  providerType: AiProviderType,
  baseUrl: string,
  modelId: string,
  apiKey?: string,
  fetchFn: typeof fetch = fetch,
): Promise<VisionSupport> {
  if (providerType === 'anthropic') {
    return 'yes';
  }

  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return 'unknown';
  }

  const authHeaders: Record<string, string> = {};
  if (apiKey?.trim()) {
    authHeaders['Authorization'] = `Bearer ${apiKey.trim()}`;
  }

  // Ollama probe: POST {origin}/api/show
  try {
    const res = await fetchWithTimeout(
      `${origin}/api/show`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ model: modelId }),
      },
      fetchFn,
    );
    if (res.ok) {
      const data = await res.json() as { capabilities?: unknown };
      if (Array.isArray(data?.capabilities)) {
        return data.capabilities.includes('vision') ? 'yes' : 'no';
      }
    }
  } catch {
    // Ignore probe errors and try LM Studio
  }

  // LM Studio probe: GET {origin}/api/v0/models
  try {
    const res = await fetchWithTimeout(
      `${origin}/api/v0/models`,
      {
        method: 'GET',
        headers: authHeaders,
      },
      fetchFn,
    );
    if (res.ok) {
      const data = await res.json() as { data?: unknown };
      if (Array.isArray(data?.data)) {
        const entry = data.data.find(
          (m: unknown) =>
            m !== null &&
            typeof m === 'object' &&
            (m as Record<string, unknown>).id === modelId,
        ) as Record<string, unknown> | undefined;
        if (entry && typeof entry.type === 'string') {
          return entry.type === 'vlm' ? 'yes' : 'no';
        }
      }
    }
  } catch {
    // Ignore probe errors
  }

  return 'unknown';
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
    visionSupport: row.vision_support ?? 'unknown',
    isLocal: isLocalBaseUrl(row.base_url),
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
             vision_support, created_at, updated_at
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
             vision_support, created_at, updated_at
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
    const trimmedModelId = dto.modelId.trim();

    const visionSupport: VisionSupport = dto.visionSupport === 'yes' || dto.visionSupport === 'no'
      ? dto.visionSupport
      : await detectVisionSupport(
        dto.providerType,
        urlCheck.normalized,
        trimmedModelId,
        trimmedKey || undefined,
      );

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
          vision_support, created_by, updated_by
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        kitchenId,
        dto.name.trim(),
        dto.providerType,
        urlCheck.normalized,
        trimmedModelId,
        encryptedKey,
        keyHint,
        makeDefault ? 1 : 0,
        dto.temperature ?? 0.3,
        dto.maxTokens ?? null,
        visionSupport,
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

    const nextProviderType = dto.providerType ?? existing.provider_type;
    const nextModelId = dto.modelId !== undefined ? dto.modelId.trim() : existing.model_id;
    const endpointChanged = nextProviderType !== existing.provider_type ||
      normalizedUrl !== existing.base_url ||
      nextModelId !== existing.model_id;

    let visionSupport: VisionSupport = existing.vision_support ?? 'unknown';
    if (dto.visionSupport === 'yes' || dto.visionSupport === 'no') {
      visionSupport = dto.visionSupport;
    } else if (endpointChanged) {
      const effectiveApiKey = encryptedKey ? await decryptSecret(encryptedKey) : undefined;
      visionSupport = await detectVisionSupport(
        nextProviderType,
        normalizedUrl,
        nextModelId,
        effectiveApiKey,
      );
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
            vision_support = ?,
            updated_by = ?
        WHERE id = ? AND kitchen_id = ?
      `).run(
        dto.name !== undefined ? dto.name.trim() : existing.name,
        nextProviderType,
        normalizedUrl,
        nextModelId,
        encryptedKey,
        keyHint,
        dto.isDefault !== undefined ? (dto.isDefault ? 1 : 0) : existing.is_default,
        dto.temperature !== undefined ? dto.temperature : existing.temperature,
        dto.maxTokens !== undefined ? dto.maxTokens : existing.max_tokens,
        visionSupport,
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

  async resolveVisionProvider(
    kitchenId: string,
    providerId?: string,
  ): Promise<ResolvedProviderConfig | null> {
    if (providerId) {
      return await this.resolveForExecution(kitchenId, providerId);
    }

    const db = getDB();
    const row = db.prepare(`
      SELECT * FROM ai_provider_configs
      WHERE kitchen_id = ? AND vision_support = 'yes'
      ORDER BY is_default DESC, created_at ASC
      LIMIT 1
    `).get(kitchenId) as ProviderRow | undefined;

    if (!row) {
      return null;
    }

    const apiKey = row.api_key_encrypted ? await decryptSecret(row.api_key_encrypted) : undefined;
    return {
      dto: mapRowToDTO(row),
      apiKey,
      adapter: getProviderAdapter(row.provider_type),
    };
  }

  getCapabilities(kitchenId: string): AiCapabilitiesDTO {
    const db = getDB();
    const row = db.prepare(`
      SELECT id, name, model_id, base_url
      FROM ai_provider_configs
      WHERE kitchen_id = ? AND vision_support = 'yes'
      ORDER BY is_default DESC, created_at ASC
      LIMIT 1
    `).get(kitchenId) as
      | { id: string; name: string; model_id: string; base_url: string }
      | undefined;

    if (!row) {
      return {
        vision: {
          available: false,
          providerId: null,
          providerName: null,
          modelId: null,
          isLocal: null,
        },
      };
    }

    return {
      vision: {
        available: true,
        providerId: row.id,
        providerName: row.name,
        modelId: row.model_id,
        isLocal: isLocalBaseUrl(row.base_url),
      },
    };
  }

  markVisionUnsupported(providerId: string, kitchenId: string): void {
    const db = getDB();
    db.prepare(
      `UPDATE ai_provider_configs SET vision_support = 'no' WHERE id = ? AND kitchen_id = ?`,
    ).run(providerId, kitchenId);
  }

  async testSavedProvider(
    id: string,
    kitchenId: string,
  ): Promise<{ reachable: boolean; models: string[]; error?: string }> {
    const resolved = await this.resolveForExecution(kitchenId, id);
    const result = await this.discoverModels(
      resolved.dto.providerType,
      resolved.dto.baseUrl,
      resolved.apiKey,
    );

    if (resolved.dto.visionSupport === 'unknown') {
      const detected = await detectVisionSupport(
        resolved.dto.providerType,
        resolved.dto.baseUrl,
        resolved.dto.modelId,
        resolved.apiKey,
      );
      if (detected === 'yes' || detected === 'no') {
        const db = getDB();
        db.prepare(
          `UPDATE ai_provider_configs SET vision_support = ? WHERE id = ? AND kitchen_id = ?`,
        ).run(detected, id, kitchenId);
      }
    }

    return result;
  }
}

export const aiProviderService = new AiProviderService();
