import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Kitchen } from '../core/models/auth.model';
import { AuthService } from '../core/services/auth.service';
import { MediaService } from './media.service';

describe('MediaService', () => {
  let service: MediaService;
  let httpMock: HttpTestingController;
  let createObjectUrlSpy: ReturnType<typeof vi.fn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    let counter = 0;
    createObjectUrlSpy = vi.fn(() => `blob:http://localhost/mock-${++counter}`);
    revokeObjectUrlSpy = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: revokeObjectUrlSpy,
    });

    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), MediaService],
    });

    service = TestBed.inject(MediaService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uploads photo with graceful fallback when canvas 2D context is unavailable in jsdom', async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'dish.jpg', {
      type: 'image/jpeg',
    });

    const promise = firstValueFrom(service.uploadPhoto(file));
    await Promise.resolve();

    const req = httpMock.expectOne('/api/v1/media');
    expect(req.request.method).toBe('POST');
    expect(req.request.body instanceof FormData).toBe(true);
    const uploaded = (req.request.body as FormData).get('file') as File;
    expect(uploaded.name).toBe('dish.jpg');

    req.flush({
      status: 'success',
      data: {
        id: 'media-1',
        url: '/api/v1/media/media-1',
        mimeType: 'image/jpeg',
        byteSize: 4,
        createdAt: '2026-12-12T00:00:00.000Z',
      },
    });

    const result = await promise;
    expect(result.id).toBe('media-1');
    expect(result.url).toBe('/api/v1/media/media-1');
  });

  it('resizes oversized images to max 1600px when canvas 2D context is supported', async () => {
    const drawImage = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toBlob: vi.fn((cb: BlobCallback, mimeType?: string) => {
        cb(new Blob([new Uint8Array([1, 2, 3])], { type: mimeType || 'image/webp' }));
      }),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return fakeCanvas as unknown as HTMLElement;
      }
      return origCreateElement(tagName);
    });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({
        width: 3200,
        height: 2400,
        close: vi.fn(),
      })),
    );

    const largeBytes = new Uint8Array(5000);
    const file = new File([largeBytes], 'camera.jpg', { type: 'image/jpeg' });
    const promise = firstValueFrom(service.uploadPhoto(file));

    // Allow async image decode + canvas.toBlob microtasks to settle
    await new Promise((r) => setTimeout(r, 10));

    expect(fakeCanvas.width).toBe(1600);
    expect(fakeCanvas.height).toBe(1200);
    expect(drawImage).toHaveBeenCalled();

    const req = httpMock.expectOne('/api/v1/media');
    const uploaded = (req.request.body as FormData).get('file') as File;
    expect(uploaded.type).toBe('image/webp');
    expect(uploaded.name).toBe('camera.webp');

    req.flush({
      status: 'success',
      data: {
        id: 'media-2',
        url: '/api/v1/media/media-2',
        mimeType: 'image/webp',
        byteSize: 3,
        createdAt: '2026-12-12T00:00:00.000Z',
      },
    });

    const result = await promise;
    expect(result.id).toBe('media-2');
  });

  it('fetches authenticated media blobs once, deduplicates in-flight requests, and scopes cache by kitchen', async () => {
    const authService = TestBed.inject(AuthService);
    authService.activeKitchen.set({ id: 'kitchen-1' } as Kitchen);

    // Concurrent calls share one HTTP request
    const p1 = firstValueFrom(service.getObjectUrl('/api/v1/media/photo-1'));
    const p2 = firstValueFrom(service.getObjectUrl('/api/v1/media/photo-1'));

    const req1 = httpMock.expectOne('/api/v1/media/photo-1');
    expect(req1.request.responseType).toBe('blob');
    req1.flush(new Blob(['img-data'], { type: 'image/jpeg' }));

    const [url1, url2] = await Promise.all([p1, p2]);
    expect(url1).toBe('blob:http://localhost/mock-1');
    expect(url2).toBe('blob:http://localhost/mock-1');

    // Subsequent call uses cache
    const url3 = await firstValueFrom(service.getObjectUrl('/api/v1/media/photo-1'));
    expect(url3).toBe('blob:http://localhost/mock-1');
    httpMock.expectNone('/api/v1/media/photo-1');

    // Switching kitchen fetches again rather than serving stale kitchen cache
    authService.activeKitchen.set({ id: 'kitchen-2' } as Kitchen);
    const p4 = firstValueFrom(service.getObjectUrl('/api/v1/media/photo-1'));
    const req2 = httpMock.expectOne('/api/v1/media/photo-1');
    req2.flush(new Blob(['img-data-2'], { type: 'image/jpeg' }));
    const url4 = await p4;
    expect(url4).toBe('blob:http://localhost/mock-2');
  });

  it('returns blob: and data: URLs directly without HTTP requests', async () => {
    expect(await firstValueFrom(service.getObjectUrl('blob:local-preview'))).toBe(
      'blob:local-preview',
    );
    expect(await firstValueFrom(service.getObjectUrl('data:image/png;base64,AAA'))).toBe(
      'data:image/png;base64,AAA',
    );
    httpMock.expectNone(() => true);
  });

  it('deletes photo and revokes cached object URL', async () => {
    const p = firstValueFrom(service.getObjectUrl('/api/v1/media/photo-9'));
    httpMock.expectOne('/api/v1/media/photo-9').flush(new Blob(['abc'], { type: 'image/png' }));
    const cachedUrl = await p;

    const delPromise = firstValueFrom(service.deletePhoto('photo-9'));
    const delReq = httpMock.expectOne('/api/v1/media/photo-9');
    expect(delReq.request.method).toBe('DELETE');
    delReq.flush({ status: 'success', data: { deleted: true } });

    await delPromise;
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith(cachedUrl);
  });
});
