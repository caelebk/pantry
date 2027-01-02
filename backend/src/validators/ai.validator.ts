/**
 * Input validators and SSRF URL safety checks for AI Assistant endpoints.
 */

import { AiProviderType, VisionSupport } from '../models/data-models/ai.model.ts';
import { isValidUUID } from '../utils/validators.ts';

const VALID_PROVIDER_TYPES: readonly AiProviderType[] = ['openai_compatible', 'anthropic'];
const VALID_VISION_SUPPORT: readonly VisionSupport[] = ['yes', 'no', 'unknown'];
export const MAX_CHAT_ATTACHMENTS = 4;

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

/**
 * Validates that a provider baseUrl is http:// or https:// and blocks cloud metadata / link-local IPs.
 * Localhost and private LAN hosts (e.g. Ollama, LM Studio, host.docker.internal) are intentionally allowed
 * because Pantry is a self-hosted household tool.
 */
export function validateProviderBaseUrl(
  rawUrl: unknown,
): { valid: boolean; normalized?: string; error?: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'Base URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      valid: false,
      error: 'Base URL must be a valid URL (e.g. http://localhost:11434/v1).',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Base URL must use http:// or https://.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Base URL must not contain embedded credentials.' };
  }

  if (parsed.search || parsed.hash) {
    return { valid: false, error: 'Base URL must not include query parameters or hash fragments.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

  // Block AWS/GCP/Azure/Alibaba link-local and cloud metadata addresses (IPv4, IPv6, IPv6-mapped IPv4)
  if (
    hostname.startsWith('169.254.') ||
    hostname.startsWith('::ffff:169.254.') ||
    hostname.startsWith('::ffff:a9fe:') ||
    /^fe[89ab][0-9a-f]:/.test(hostname) ||
    hostname === 'fd00:ec2::254' ||
    hostname === '100.100.100.200' ||
    hostname === '::ffff:6464:64c8' ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata' ||
    hostname === '0.0.0.0' ||
    hostname === '::' ||
    hostname === '::ffff:0:0'
  ) {
    return {
      valid: false,
      error: 'Base URL cannot target link-local or cloud metadata addresses.',
    };
  }

  // Strip trailing slashes for consistent path joining
  const normalized = parsed.toString().replace(/\/+$/, '');
  return { valid: true, normalized };
}

export function validateCreateProviderRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }
  const rec = body as Record<string, unknown>;

  if (typeof rec.name !== 'string' || rec.name.trim().length < 2 || rec.name.trim().length > 80) {
    errors.push('Provider name must be between 2 and 80 characters.');
  }

  if (
    typeof rec.providerType !== 'string' ||
    !VALID_PROVIDER_TYPES.includes(rec.providerType as AiProviderType)
  ) {
    errors.push(`providerType must be one of: ${VALID_PROVIDER_TYPES.join(', ')}.`);
  }

  const urlCheck = validateProviderBaseUrl(rec.baseUrl);
  if (!urlCheck.valid) {
    errors.push(urlCheck.error!);
  }

  if (
    typeof rec.modelId !== 'string' || rec.modelId.trim().length < 1 ||
    rec.modelId.trim().length > 160
  ) {
    errors.push('modelId is required (1-160 characters).');
  }

  if (rec.apiKey !== undefined && rec.apiKey !== null && typeof rec.apiKey !== 'string') {
    errors.push('apiKey must be a string.');
  }

  if (rec.isDefault !== undefined && typeof rec.isDefault !== 'boolean') {
    errors.push('isDefault must be a boolean.');
  }

  if (rec.temperature !== undefined && rec.temperature !== null) {
    if (typeof rec.temperature !== 'number' || rec.temperature < 0 || rec.temperature > 2) {
      errors.push('temperature must be a number between 0 and 2.');
    }
  }

  if (rec.maxTokens !== undefined && rec.maxTokens !== null) {
    if (
      typeof rec.maxTokens !== 'number' || !Number.isInteger(rec.maxTokens) || rec.maxTokens < 64
    ) {
      errors.push('maxTokens must be an integer >= 64.');
    }
  }

  if (rec.visionSupport !== undefined && rec.visionSupport !== null) {
    if (
      typeof rec.visionSupport !== 'string' ||
      !VALID_VISION_SUPPORT.includes(rec.visionSupport as VisionSupport)
    ) {
      errors.push(`visionSupport must be one of: ${VALID_VISION_SUPPORT.join(', ')}.`);
    }
  }

  return { isValid: errors.length === 0, errors };
}

export function validateUpdateProviderRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }
  const rec = body as Record<string, unknown>;

  if (rec.name !== undefined) {
    if (typeof rec.name !== 'string' || rec.name.trim().length < 2 || rec.name.trim().length > 80) {
      errors.push('Provider name must be between 2 and 80 characters.');
    }
  }

  if (rec.providerType !== undefined) {
    if (
      typeof rec.providerType !== 'string' ||
      !VALID_PROVIDER_TYPES.includes(rec.providerType as AiProviderType)
    ) {
      errors.push(`providerType must be one of: ${VALID_PROVIDER_TYPES.join(', ')}.`);
    }
  }

  if (rec.baseUrl !== undefined) {
    const urlCheck = validateProviderBaseUrl(rec.baseUrl);
    if (!urlCheck.valid) errors.push(urlCheck.error!);
  }

  if (rec.modelId !== undefined) {
    if (
      typeof rec.modelId !== 'string' || rec.modelId.trim().length < 1 ||
      rec.modelId.trim().length > 160
    ) {
      errors.push('modelId must be 1-160 characters.');
    }
  }

  if (rec.apiKey !== undefined && rec.apiKey !== null && typeof rec.apiKey !== 'string') {
    errors.push('apiKey must be a string.');
  }

  if (rec.isDefault !== undefined && typeof rec.isDefault !== 'boolean') {
    errors.push('isDefault must be a boolean.');
  }

  if (rec.temperature !== undefined && rec.temperature !== null) {
    if (typeof rec.temperature !== 'number' || rec.temperature < 0 || rec.temperature > 2) {
      errors.push('temperature must be a number between 0 and 2.');
    }
  }

  if (rec.maxTokens !== undefined && rec.maxTokens !== null) {
    if (
      typeof rec.maxTokens !== 'number' || !Number.isInteger(rec.maxTokens) || rec.maxTokens < 64
    ) {
      errors.push('maxTokens must be an integer >= 64.');
    }
  }

  if (rec.visionSupport !== undefined && rec.visionSupport !== null) {
    if (
      typeof rec.visionSupport !== 'string' ||
      !VALID_VISION_SUPPORT.includes(rec.visionSupport as VisionSupport)
    ) {
      errors.push(`visionSupport must be one of: ${VALID_VISION_SUPPORT.join(', ')}.`);
    }
  }

  return { isValid: errors.length === 0, errors };
}

export function validateDiscoverModelsRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }
  const rec = body as Record<string, unknown>;
  if (
    typeof rec.providerType !== 'string' ||
    !VALID_PROVIDER_TYPES.includes(rec.providerType as AiProviderType)
  ) {
    errors.push(`providerType must be one of: ${VALID_PROVIDER_TYPES.join(', ')}.`);
  }
  const urlCheck = validateProviderBaseUrl(rec.baseUrl);
  if (!urlCheck.valid) errors.push(urlCheck.error!);
  return { isValid: errors.length === 0, errors };
}

export function validateChatRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }
  const rec = body as Record<string, unknown>;

  let message = '';
  if (rec.message !== undefined) {
    if (typeof rec.message !== 'string') {
      errors.push('message must be a string.');
    } else {
      message = rec.message;
      if (message.length > 20_000) {
        errors.push('message exceeds 20,000 character limit.');
      }
    }
  }

  let validMediaCount = 0;
  if (rec.mediaIds !== undefined) {
    if (!Array.isArray(rec.mediaIds)) {
      errors.push('mediaIds must be an array of UUID strings.');
    } else if (rec.mediaIds.length > MAX_CHAT_ATTACHMENTS) {
      errors.push(`A maximum of ${MAX_CHAT_ATTACHMENTS} images can be attached per message.`);
    } else {
      const seen = new Set<string>();
      for (const item of rec.mediaIds) {
        if (typeof item !== 'string' || !item.trim() || !isValidUUID(item.trim())) {
          errors.push('Each mediaId must be a valid UUID string.');
          break;
        }
        const normalized = item.trim().toLowerCase();
        if (seen.has(normalized)) {
          errors.push('mediaIds must not contain duplicate IDs.');
          break;
        }
        seen.add(normalized);
      }
      validMediaCount = seen.size;
    }
  }

  if (message.trim().length === 0 && validMediaCount === 0 && errors.length === 0) {
    errors.push('message or at least one image attachment is required.');
  }

  if (rec.providerConfigId !== undefined && typeof rec.providerConfigId !== 'string') {
    errors.push('providerConfigId must be a string.');
  }

  if (rec.conversationId !== undefined && typeof rec.conversationId !== 'string') {
    errors.push('conversationId must be a string.');
  }

  return { isValid: errors.length === 0, errors };
}

export function validateToolDecisionRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }
  const rec = body as Record<string, unknown>;
  if (rec.decision !== 'approve' && rec.decision !== 'deny') {
    errors.push('decision must be "approve" or "deny".');
  }
  return { isValid: errors.length === 0, errors };
}

export function validateAnalyzeItemPhotoRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Request body must be a plain object.'] };
  }
  const rec = body as Record<string, unknown>;

  if (typeof rec.mediaId !== 'string' || !rec.mediaId.trim() || !isValidUUID(rec.mediaId.trim())) {
    errors.push('mediaId must be a valid UUID.');
  }

  if (rec.providerId !== undefined && typeof rec.providerId !== 'string') {
    errors.push('providerId must be a string.');
  }

  return { isValid: errors.length === 0, errors };
}
