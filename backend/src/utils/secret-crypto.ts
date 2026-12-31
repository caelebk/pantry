/**
 * AES-256-GCM encryption utilities for sensitive AI provider API keys stored in SQLite.
 * Uses an independent AI_ENCRYPTION_KEY (never coupled to JWT_SECRET in production).
 */

import { config } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';

const VERSION_PREFIX = 'v1';
const HKDF_INFO = new TextEncoder().encode('pantry-ai-provider-secret-v1');
const HKDF_SALT = new TextEncoder().encode('pantry-ai-salt-v1');

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(rawKeyMaterial: string): Promise<CryptoKey> {
  if (!rawKeyMaterial || rawKeyMaterial.trim().length < 16) {
    throw new AppError(
      500,
      'AI_ENCRYPTION_KEY is not configured on the server. Set AI_ENCRYPTION_KEY (16+ chars) to store provider API keys.',
    );
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(rawKeyMaterial),
    'HKDF',
    false,
    ['deriveKey'],
  );

  return await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: HKDF_SALT,
      info: HKDF_INFO,
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypts a plaintext API key using AES-256-GCM with a fresh 96-bit random IV.
 * Output format: `v1:<base64(iv)>:<base64(ciphertext+tag)>`
 */
export async function encryptSecret(
  plaintext: string,
  keyMaterial: string = config.ai.encryptionKey,
): Promise<string> {
  const key = await deriveAesKey(keyMaterial);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);

  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded,
  );

  return `${VERSION_PREFIX}:${toBase64(iv)}:${toBase64(new Uint8Array(encryptedBuffer))}`;
}

/**
 * Decrypts a ciphertext string produced by `encryptSecret`.
 */
export async function decryptSecret(
  ciphertext: string,
  keyMaterial: string = config.ai.encryptionKey,
): Promise<string> {
  const parts = ciphertext.split(':');
  if (parts.length !== 3 || parts[0] !== VERSION_PREFIX) {
    throw new AppError(500, 'Stored provider credential format is invalid.');
  }

  const key = await deriveAesKey(keyMaterial);

  try {
    const iv = fromBase64(parts[1]);
    const encryptedBytes = fromBase64(parts[2]);
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      encryptedBytes,
    );
    return new TextDecoder().decode(decryptedBuffer);
  } catch {
    throw new AppError(
      500,
      'Failed to decrypt stored provider API key. Verify AI_ENCRYPTION_KEY has not changed.',
    );
  }
}

/**
 * Returns a non-sensitive display suffix for UI rendering (never the full key).
 */
export function formatApiKeyHint(apiKey?: string | null): string | undefined {
  if (!apiKey) return undefined;
  const trimmed = apiKey.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 6) return '****';
  return `...${trimmed.slice(-4)}`;
}
