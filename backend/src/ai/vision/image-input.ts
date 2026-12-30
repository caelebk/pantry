/**
 * Shared image input validation and loading helpers for AI vision services.
 */

import { config } from '../../config/env.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { AllowedMediaMimeType } from '../../models/data-models/media.model.ts';
import { mediaService } from '../../services/media.service.ts';

export const ALLOWED_MIME_TYPES = new Set<AllowedMediaMimeType>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function detectImageMagicMime(bytes: Uint8Array): AllowedMediaMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function decodeAndValidateBase64Image(
  rawInput: string,
  declaredMime?: string,
): { imageBase64: string; mimeType: AllowedMediaMimeType } {
  let payload = rawInput.trim();
  let effectiveMime = declaredMime?.trim().toLowerCase();

  const dataUriMatch = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(payload);
  if (dataUriMatch) {
    const uriMime = dataUriMatch[1].trim().toLowerCase();
    if (effectiveMime && effectiveMime !== uriMime) {
      throw new AppError(400, 'Image data URI MIME type does not match declared mimeType.');
    }
    effectiveMime = uriMime;
    payload = dataUriMatch[2].trim();
  }

  if (!effectiveMime || !ALLOWED_MIME_TYPES.has(effectiveMime as AllowedMediaMimeType)) {
    throw new AppError(
      400,
      'Unsupported image type. Allowed types are image/jpeg, image/png, and image/webp.',
    );
  }

  const normalizedB64 = payload.replace(/\s+/g, '');
  if (!normalizedB64) {
    throw new AppError(400, 'Image payload is empty.');
  }

  // Quick size guard before decoding: base64 expands bytes by ~4/3.
  const estimatedBytes = Math.floor((normalizedB64.length * 3) / 4);
  if (estimatedBytes > config.uploads.maxBytes + 64) {
    throw new AppError(400, 'Receipt image exceeds the 5 MB size limit.');
  }

  let binary: string;
  try {
    binary = atob(normalizedB64);
  } catch {
    throw new AppError(400, 'Invalid base64 image payload.');
  }

  if (binary.length === 0) {
    throw new AppError(400, 'Image payload is empty.');
  }
  if (binary.length > config.uploads.maxBytes) {
    throw new AppError(400, 'Receipt image exceeds the 5 MB size limit.');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const detectedMime = detectImageMagicMime(bytes);
  if (!detectedMime || detectedMime !== effectiveMime) {
    throw new AppError(
      400,
      'Invalid image content. Image bytes do not match declared JPEG, PNG, or WebP format.',
    );
  }

  return {
    imageBase64: normalizedB64,
    mimeType: detectedMime,
  };
}

export async function loadKitchenMediaImage(
  kitchenId: string,
  mediaId: string,
  notFoundMessage = 'Image was not found in this kitchen workspace.',
): Promise<{ imageBase64: string; mimeType: AllowedMediaMimeType }> {
  const asset = await mediaService.getMediaFile(mediaId, kitchenId);
  if (!asset) {
    throw new AppError(404, notFoundMessage);
  }

  const normalizedMime = asset.mimeType.trim().toLowerCase() as AllowedMediaMimeType;
  if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw new AppError(
      400,
      'Unsupported image type. Allowed types are image/jpeg, image/png, and image/webp.',
    );
  }
  if (asset.bytes.byteLength === 0 || asset.bytes.byteLength > config.uploads.maxBytes) {
    throw new AppError(400, 'Receipt image size is invalid or exceeds the 5 MB limit.');
  }

  return {
    imageBase64: uint8ArrayToBase64(asset.bytes),
    mimeType: normalizedMime,
  };
}
