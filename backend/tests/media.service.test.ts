import { assert, assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { existsSync } from 'node:fs';
import { join } from '@std/path';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { mediaService } from '../src/services/media.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE kitchens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE media_assets (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_media_assets_kitchen_id ON media_assets(kitchen_id);
  `);
  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-a', 'Kitchen A');
  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-b', 'Kitchen B');
  return db;
}

function makeJpegBytes(extraLength = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(3 + extraLength));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  return bytes;
}

function makePngBytes(extraLength = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(8 + extraLength));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return bytes;
}

function makeWebpBytes(extraLength = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(12 + extraLength));
  // RIFF....WEBP
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  return bytes;
}

Deno.test('MediaService - uploadMedia stores JPEG, PNG, and WebP safely under kitchen directory', async () => {
  const db = createTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_media_svc_' });
  mediaService.setUploadsDir(tempDir);

  try {
    const jpegFile = new File([makeJpegBytes()], 'photo.jpg', { type: 'image/jpeg' });
    const pngFile = new File([makePngBytes()], 'photo.png', { type: 'image/png' });
    const webpFile = new File([makeWebpBytes()], 'photo.webp', { type: 'image/webp' });

    const jpegAsset = await mediaService.uploadMedia(jpegFile, 'kitchen-a', 'user-1');
    const pngAsset = await mediaService.uploadMedia(pngFile, 'kitchen-a', 'user-1');
    const webpAsset = await mediaService.uploadMedia(webpFile, 'kitchen-a', 'user-1');

    assertEquals(jpegAsset.url, `/api/v1/media/${jpegAsset.id}`);
    assertEquals(jpegAsset.mimeType, 'image/jpeg');
    assertEquals(jpegAsset.byteSize, 19);
    assert(existsSync(join(tempDir, 'kitchen-a', `${jpegAsset.id}.jpg`)));

    assertEquals(pngAsset.mimeType, 'image/png');
    assert(existsSync(join(tempDir, 'kitchen-a', `${pngAsset.id}.png`)));

    assertEquals(webpAsset.mimeType, 'image/webp');
    assert(existsSync(join(tempDir, 'kitchen-a', `${webpAsset.id}.webp`)));
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});

Deno.test('MediaService - rejects invalid MIME type, spoofed magic bytes, and oversized files', async () => {
  const db = createTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_media_svc_' });
  mediaService.setUploadsDir(tempDir);

  try {
    // Disallowed MIME
    const svgFile = new File(['<svg></svg>'], 'evil.svg', { type: 'image/svg+xml' });
    await assertRejects(
      () => mediaService.uploadMedia(svgFile, 'kitchen-a', 'user-1'),
      AppError,
    );

    // Spoofed MIME (claims PNG, contains plain text)
    const fakePng = new File([new TextEncoder().encode('not-a-png')], 'fake.png', {
      type: 'image/png',
    });
    await assertRejects(
      () => mediaService.uploadMedia(fakePng, 'kitchen-a', 'user-1'),
      AppError,
    );

    // Mismatched MIME (claims JPEG, contains PNG magic bytes)
    const mismatched = new File([makePngBytes()], 'mismatch.jpg', { type: 'image/jpeg' });
    await assertRejects(
      () => mediaService.uploadMedia(mismatched, 'kitchen-a', 'user-1'),
      AppError,
    );

    // Oversized (> 5MB)
    const oversized = new Uint8Array(new ArrayBuffer(5 * 1024 * 1024 + 1));
    oversized.set([0xff, 0xd8, 0xff], 0);
    const largeFile = new File([oversized], 'huge.jpg', { type: 'image/jpeg' });
    await assertRejects(
      () => mediaService.uploadMedia(largeFile, 'kitchen-a', 'user-1'),
      AppError,
    );

    // Path traversal kitchenId rejected
    const validFile = new File([makeJpegBytes()], '../../etc/passwd.jpg', { type: 'image/jpeg' });
    await assertRejects(
      () => mediaService.uploadMedia(validFile, '../escape', 'user-1'),
      AppError,
    );
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});

Deno.test('MediaService - tenant isolation and path traversal prevention on get and delete', async () => {
  const db = createTestDB();
  setDB(db);
  const tempDir = await Deno.makeTempDir({ prefix: 'pantry_media_svc_' });
  mediaService.setUploadsDir(tempDir);

  try {
    const file = new File([makeJpegBytes()], 'sample.jpg', { type: 'image/jpeg' });
    const asset = await mediaService.uploadMedia(file, 'kitchen-a', 'user-1');

    // Kitchen A can read
    const foundA = await mediaService.getMediaFile(asset.id, 'kitchen-a');
    assert(foundA !== null);
    assertEquals(foundA.mimeType, 'image/jpeg');
    assertEquals(foundA.bytes.byteLength, 19);

    // Kitchen B cannot read or delete
    const foundB = await mediaService.getMediaFile(asset.id, 'kitchen-b');
    assertEquals(foundB, null);
    const deletedB = await mediaService.deleteMedia(asset.id, 'kitchen-b');
    assertEquals(deletedB, false);

    // Tampered storage_key in DB attempting path traversal is blocked
    const evilId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO media_assets (id, kitchen_id, storage_key, mime_type, byte_size) VALUES (?, ?, ?, ?, ?)`,
    ).run(evilId, 'kitchen-a', '../../etc/passwd', 'image/jpeg', 100);
    await assertRejects(
      () => mediaService.getMediaFile(evilId, 'kitchen-a'),
      AppError,
    );

    // Delete succeeds even if underlying file is already missing on disk
    await Deno.remove(join(tempDir, 'kitchen-a', `${asset.id}.jpg`));
    const deletedA = await mediaService.deleteMedia(asset.id, 'kitchen-a');
    assertEquals(deletedA, true);
    assertEquals(await mediaService.getMediaFile(asset.id, 'kitchen-a'), null);
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(tempDir, { recursive: true });
    db.close();
  }
});
