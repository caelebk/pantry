/**
 * Media service - handles validated image uploads, kitchen-scoped retrieval, and deletion.
 */

import { dirname, isAbsolute, relative, resolve } from '@std/path';
import { config } from '../config/env.ts';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type {
  AllowedMediaMimeType,
  MediaAssetFile,
  MediaUploadResponseDTO,
} from '../models/data-models/media.model.ts';
import type { MediaAssetRow } from '../models/schema-models/media.model.ts';

const ALLOWED_MIME_TYPES = new Set<string>(['image/jpeg', 'image/png', 'image/webp']);
const SAFE_KITCHEN_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

interface DetectedImageType {
  mimeType: AllowedMediaMimeType;
  ext: 'jpg' | 'png' | 'webp';
}

function detectImageMagicBytes(bytes: Uint8Array): DetectedImageType | null {
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }

  // PNG: 89 50 4E 47
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }

  // WebP: RIFF....WEBP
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
    return { mimeType: 'image/webp', ext: 'webp' };
  }

  return null;
}

function extractImageDimensions(
  bytes: Uint8Array,
  mimeType: AllowedMediaMimeType,
): { width: number | null; height: number | null } {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    if (mimeType === 'image/png' && bytes.length >= 24) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'IHDR') {
        return {
          width: view.getUint32(16, false),
          height: view.getUint32(20, false),
        };
      }
    }

    if (mimeType === 'image/jpeg' && bytes.length >= 4) {
      let offset = 2;
      while (offset + 4 <= bytes.length) {
        if (bytes[offset] !== 0xff) break;
        const marker = bytes[offset + 1];
        // Skip padding bytes (0xFF)
        if (marker === 0xff) {
          offset += 1;
          continue;
        }
        // Standalone markers without length
        if (
          marker === 0xd8 || marker === 0xd9 || marker === 0x00 ||
          (marker >= 0xd0 && marker <= 0xd7)
        ) {
          offset += 2;
          continue;
        }
        if (offset + 4 > bytes.length) break;
        const segmentLength = view.getUint16(offset + 2, false);
        if (segmentLength < 2) break;
        const isSof = (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf);
        if (isSof && offset + 9 <= bytes.length) {
          return {
            height: view.getUint16(offset + 5, false),
            width: view.getUint16(offset + 7, false),
          };
        }
        offset += 2 + segmentLength;
      }
    }

    if (mimeType === 'image/webp' && bytes.length >= 30) {
      const fourCC = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (fourCC === 'VP8X') {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return { width, height };
      }
      if (fourCC === 'VP8L' && bytes.length >= 25) {
        const bits = view.getUint32(21, true);
        return {
          width: (bits & 0x3fff) + 1,
          height: ((bits >> 14) & 0x3fff) + 1,
        };
      }
      if (fourCC === 'VP8 ' && bytes.length >= 30) {
        return {
          width: view.getUint16(26, true) & 0x3fff,
          height: view.getUint16(28, true) & 0x3fff,
        };
      }
    }
  } catch {
    // Non-fatal: minimal synthetic test payloads may omit frame headers
  }
  return { width: null, height: null };
}

export class MediaService {
  private uploadsDirOverride: string | null = null;

  /** Overrides the uploads root directory (used by unit tests). */
  setUploadsDir(dir: string | null): void {
    this.uploadsDirOverride = dir;
  }

  private getUploadsDir(): string {
    return this.uploadsDirOverride ?? Deno.env.get('UPLOADS_DIR') ?? config.uploads.dir;
  }

  private validateKitchenId(kitchenId: string): void {
    if (!kitchenId || !SAFE_KITCHEN_ID_RE.test(kitchenId)) {
      throw new AppError(400, 'Invalid kitchen workspace ID.');
    }
  }

  private resolveSafePath(storageKey: string): string {
    const baseDir = resolve(this.getUploadsDir());
    const targetPath = resolve(baseDir, storageKey);
    const rel = relative(baseDir, targetPath);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new AppError(400, 'Invalid media storage path.');
    }
    return targetPath;
  }

  /**
   * Verifies that a referenced media asset exists inside the caller's active kitchen.
   */
  assertAssetExistsInKitchen(photoId: string, kitchenId: string): void {
    const db = getDB();
    const row = db.prepare('SELECT id FROM media_assets WHERE id = ? AND kitchen_id = ?').get(
      photoId,
      kitchenId,
    ) as { id: string } | undefined;
    if (!row) {
      throw new AppError(400, 'Referenced photo does not exist in this kitchen workspace.');
    }
  }

  /**
   * Validates, stores on disk, and persists metadata for an uploaded image file.
   */
  async uploadMedia(
    file: File,
    kitchenId: string,
    userId?: string,
  ): Promise<MediaUploadResponseDTO> {
    this.validateKitchenId(kitchenId);

    const declaredMime = (file.type || '').toLowerCase().trim();
    if (!ALLOWED_MIME_TYPES.has(declaredMime)) {
      throw new AppError(
        400,
        'Unsupported image type. Allowed types are JPEG, PNG, and WebP.',
      );
    }

    if (file.size > config.uploads.maxBytes) {
      throw new AppError(413, 'Uploaded file exceeds the 5 MB size limit.');
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new AppError(400, 'Uploaded file is empty.');
    }
    if (bytes.byteLength > config.uploads.maxBytes) {
      throw new AppError(413, 'Uploaded file exceeds the 5 MB size limit.');
    }

    const detected = detectImageMagicBytes(bytes);
    if (!detected) {
      throw new AppError(
        400,
        'Invalid image content. File signature does not match JPEG, PNG, or WebP.',
      );
    }
    if (detected.mimeType !== declaredMime) {
      throw new AppError(400, 'Image content does not match the declared MIME type.');
    }

    const id = crypto.randomUUID();
    const storageKey = `${kitchenId}/${id}.${detected.ext}`;
    const targetPath = this.resolveSafePath(storageKey);
    const { width, height } = extractImageDimensions(bytes, detected.mimeType);
    const createdAt = new Date().toISOString();

    await Deno.mkdir(dirname(targetPath), { recursive: true });
    await Deno.writeFile(targetPath, bytes);

    try {
      const db = getDB();
      db.prepare(`
        INSERT INTO media_assets (id, kitchen_id, storage_key, mime_type, byte_size, width, height, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        kitchenId,
        storageKey,
        detected.mimeType,
        bytes.byteLength,
        width,
        height,
        userId ?? null,
        createdAt,
      );
    } catch (error) {
      try {
        await Deno.remove(targetPath);
      } catch {
        // Best-effort cleanup if DB insert failed
      }
      throw error;
    }

    return {
      id,
      url: `/api/v1/media/${id}`,
      mimeType: detected.mimeType,
      byteSize: bytes.byteLength,
      width,
      height,
      createdAt,
    };
  }

  /**
   * Loads an image asset scoped to `kitchenId`. Returns null if missing or in another kitchen.
   */
  async getMediaFile(id: string, kitchenId: string): Promise<MediaAssetFile | null> {
    this.validateKitchenId(kitchenId);
    const db = getDB();
    const row = db.prepare(
      'SELECT * FROM media_assets WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as MediaAssetRow | undefined;

    if (!row) {
      return null;
    }

    const filePath = this.resolveSafePath(row.storage_key);
    try {
      const bytes = await Deno.readFile(filePath);
      return {
        id: row.id,
        mimeType: row.mime_type,
        byteSize: bytes.byteLength,
        bytes,
      };
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Deletes a media asset scoped to `kitchenId` from both DB and disk (best-effort on missing disk file).
   */
  async deleteMedia(id: string, kitchenId: string): Promise<boolean> {
    this.validateKitchenId(kitchenId);
    const db = getDB();
    const row = db.prepare(
      'SELECT * FROM media_assets WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as MediaAssetRow | undefined;

    if (!row) {
      return false;
    }

    const filePath = this.resolveSafePath(row.storage_key);
    db.prepare('DELETE FROM media_assets WHERE id = ? AND kitchen_id = ?').run(id, kitchenId);

    try {
      await Deno.remove(filePath);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) {
        console.warn(`Best-effort file cleanup failed for ${filePath}:`, error);
      }
    }

    return true;
  }

  /**
   * Deletes a media asset only if no recipe or ingredient item still references it.
   */
  async deleteUnreferencedMedia(
    id: string | null | undefined,
    kitchenId: string,
  ): Promise<boolean> {
    if (!id) return false;
    this.validateKitchenId(kitchenId);
    const db = getDB();
    const refRecipe = db.prepare(
      'SELECT COUNT(*) as cnt FROM recipes WHERE photo_id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { cnt: number } | undefined;
    if ((refRecipe?.cnt ?? 0) > 0) return false;

    const refItem = db.prepare(
      'SELECT COUNT(*) as cnt FROM ingredient_items WHERE photo_id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { cnt: number } | undefined;
    if ((refItem?.cnt ?? 0) > 0) return false;

    return await this.deleteMedia(id, kitchenId);
  }

  /**
   * Deletes orphan media assets older than `olderThanHours` not referenced by any recipe or item.
   */
  async cleanupOrphanedMedia(olderThanHours = 24): Promise<number> {
    const db = getDB();
    const cutoffIso = new Date(Date.now() - olderThanHours * 60 * 60 * 1000).toISOString();
    const orphans = db.prepare(`
      SELECT ma.id, ma.kitchen_id
      FROM media_assets ma
      WHERE ma.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM recipes r WHERE r.photo_id = ma.id)
        AND NOT EXISTS (SELECT 1 FROM ingredient_items ii WHERE ii.photo_id = ma.id)
    `).all(cutoffIso) as { id: string; kitchen_id: string }[];

    let deleted = 0;
    for (const orphan of orphans) {
      if (await this.deleteMedia(orphan.id, orphan.kitchen_id)) {
        deleted++;
      }
    }
    return deleted;
  }
}

export const mediaService = new MediaService();
