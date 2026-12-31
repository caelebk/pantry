import { HttpClient } from '@angular/common/http';
import { effect, inject, Injectable, OnDestroy } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import { MediaUploadResult } from '@models/media.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { from, Observable, of, throwError } from 'rxjs';
import { finalize, map, shareReplay, switchMap, tap } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';

const MAX_IMAGE_DIMENSION = 1600;
const COMPRESSION_QUALITY = 0.85;

@Injectable({
  providedIn: 'root',
})
export class MediaService implements OnDestroy {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly authService = inject(AuthService, { optional: true });
  private readonly apiUrl = '/api/v1/media';

  private readonly objectUrlCache = new Map<string, string>();
  private readonly inFlightRequests = new Map<string, Observable<string>>();
  private lastKitchenId: string | null = null;

  constructor() {
    if (this.authService) {
      effect(() => {
        const kitchenId = this.authService?.activeKitchen()?.id ?? null;
        if (this.lastKitchenId !== null && this.lastKitchenId !== kitchenId) {
          this.clearCache();
        }
        this.lastKitchenId = kitchenId;
      });
    }
  }

  uploadPhoto(file: File): Observable<MediaUploadResult> {
    if (!this.http) {
      return throwError(() => new Error('HttpClient is not available.'));
    }
    const http = this.http;

    return from(this.prepareImageForUpload(file)).pipe(
      switchMap((preparedFile) => {
        const formData = new FormData();
        formData.append('file', preparedFile, preparedFile.name);
        return http
          .post<ApiResponse<MediaUploadResult>>(this.apiUrl, formData)
          .pipe(mapResponseData<MediaUploadResult>());
      }),
    );
  }

  deletePhoto(id: string): Observable<void> {
    if (!this.http) {
      return throwError(() => new Error('HttpClient is not available.'));
    }
    return this.http.delete<ApiResponse<unknown>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<unknown>(),
      tap(() => this.revokeUrl(`${this.apiUrl}/${id}`)),
      map(() => undefined),
    );
  }

  getObjectUrl(url: string): Observable<string> {
    if (!url) {
      return throwError(() => new Error('Media URL is required.'));
    }

    if (url.startsWith('blob:') || url.startsWith('data:')) {
      return of(url);
    }

    if (!this.http) {
      return throwError(() => new Error('HttpClient is not available.'));
    }

    const cacheKey = this.buildCacheKey(url);
    const cached = this.objectUrlCache.get(cacheKey);
    if (cached) {
      return of(cached);
    }

    const existingInFlight = this.inFlightRequests.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const request$ = this.http.get(url, { responseType: 'blob' }).pipe(
      map((blob) => URL.createObjectURL(blob)),
      tap((objectUrl) => {
        this.objectUrlCache.set(cacheKey, objectUrl);
      }),
      finalize(() => {
        this.inFlightRequests.delete(cacheKey);
      }),
      shareReplay(1),
    );

    this.inFlightRequests.set(cacheKey, request$);
    return request$;
  }

  revokeUrl(url: string): void {
    const suffix = `::${url}`;
    for (const [key, objectUrl] of this.objectUrlCache.entries()) {
      if (key === url || key.endsWith(suffix)) {
        this.safeRevokeObjectUrl(objectUrl);
        this.objectUrlCache.delete(key);
      }
    }
  }

  clearCache(): void {
    for (const objectUrl of this.objectUrlCache.values()) {
      this.safeRevokeObjectUrl(objectUrl);
    }
    this.objectUrlCache.clear();
    this.inFlightRequests.clear();
  }

  ngOnDestroy(): void {
    this.clearCache();
  }

  private buildCacheKey(url: string): string {
    const kitchenId = this.authService?.activeKitchen()?.id ?? 'default';
    return `${kitchenId}::${url}`;
  }

  private safeRevokeObjectUrl(objectUrl: string): void {
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      // Ignore cleanup failures in test environments
    }
  }

  /**
   * Resizes oversized images to max 1600px and re-encodes as WebP (or JPEG fallback)
   * when canvas 2D rendering is available; falls back cleanly to the original file in jsdom/SSR.
   */
  private async prepareImageForUpload(file: File): Promise<File> {
    if (typeof document === 'undefined') {
      return file;
    }

    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext?.('2d');
      if (!ctx || typeof canvas.toBlob !== 'function') {
        return file;
      }

      const decoded = await this.decodeImage(file);
      if (!decoded) {
        return file;
      }

      try {
        const { width, height, source } = decoded;
        if (width <= 0 || height <= 0) {
          return file;
        }

        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        canvas.width = targetWidth;
        canvas.height = targetHeight;
        ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

        let blob = await this.canvasToBlob(canvas, 'image/webp', COMPRESSION_QUALITY);
        if (!blob || blob.type !== 'image/webp') {
          blob = await this.canvasToBlob(canvas, 'image/jpeg', COMPRESSION_QUALITY);
        }
        if (!blob) {
          return file;
        }

        // If no resize was needed and compression didn't shrink the file, preserve original bytes.
        if (scale === 1 && blob.size >= file.size) {
          return file;
        }

        const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
        return new File([blob], `${baseName}.${ext}`, { type: blob.type });
      } finally {
        decoded.cleanup();
      }
    } catch {
      return file;
    }
  }

  private async decodeImage(file: File): Promise<{
    width: number;
    height: number;
    source: CanvasImageSource;
    cleanup: () => void;
  } | null> {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        source: bitmap,
        cleanup: () => bitmap.close?.(),
      };
    }

    if (typeof Image === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      return null;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });
      return {
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        source: img,
        cleanup: () => this.safeRevokeObjectUrl(objectUrl),
      };
    } catch {
      this.safeRevokeObjectUrl(objectUrl);
      return null;
    }
  }

  private canvasToBlob(
    canvas: HTMLCanvasElement,
    mimeType: string,
    quality: number,
  ): Promise<Blob | null> {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    });
  }
}
