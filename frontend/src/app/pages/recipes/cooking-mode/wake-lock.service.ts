import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { DestroyRef, Injectable, PLATFORM_ID, inject, signal } from '@angular/core';

interface WakeLockSentinelLike {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
  removeEventListener(type: 'release', listener: () => void): void;
}

interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

@Injectable({
  providedIn: 'root',
})
export class WakeLockService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private readonly supportedSignal = signal<boolean>(this.detectSupport());
  readonly isSupported = this.supportedSignal.asReadonly();

  private readonly activeSignal = signal<boolean>(false);
  readonly isActive = this.activeSignal.asReadonly();

  private sentinel: WakeLockSentinelLike | null = null;
  private wantActive = false;
  private requestGeneration = 0;
  private destroyed = false;
  private listeningVisibility = false;

  private readonly handleSentinelRelease = (): void => {
    this.detachSentinelListeners();
    this.sentinel = null;
    this.activeSignal.set(false);
  };

  private readonly handleVisibilityChange = (): void => {
    if (
      !this.destroyed &&
      this.wantActive &&
      this.document.visibilityState === 'visible' &&
      !this.sentinel
    ) {
      void this.acquire();
    }
  };

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      void this.release();
    });
  }

  async request(): Promise<boolean> {
    const supported = this.detectSupport();
    this.supportedSignal.set(supported);
    if (!supported || this.destroyed) {
      return false;
    }

    this.wantActive = true;
    this.ensureVisibilityListener();

    if (this.sentinel && !this.sentinel.released) {
      this.activeSignal.set(true);
      return true;
    }

    return this.acquire();
  }

  async release(): Promise<void> {
    this.wantActive = false;
    this.requestGeneration += 1;
    this.removeVisibilityListener();

    const current = this.sentinel;
    this.detachSentinelListeners();
    this.sentinel = null;
    this.activeSignal.set(false);

    if (current) {
      try {
        await current.release();
      } catch {
        // Ignore release errors when browser already released the sentinel.
      }
    }
  }

  async toggle(): Promise<boolean> {
    if (this.isActive() || this.wantActive) {
      await this.release();
      return false;
    }
    return this.request();
  }

  private async acquire(): Promise<boolean> {
    const wakeLock = this.getWakeLockApi();
    if (!wakeLock || this.destroyed) {
      this.activeSignal.set(false);
      return false;
    }

    const generation = ++this.requestGeneration;
    try {
      const acquired = await wakeLock.request('screen');
      if (this.destroyed || !this.wantActive || generation !== this.requestGeneration) {
        try {
          await acquired.release();
        } catch {
          // Ignore cleanup errors on superseded sentinel.
        }
        this.activeSignal.set(false);
        return false;
      }

      this.detachSentinelListeners();
      this.sentinel = acquired;
      acquired.addEventListener('release', this.handleSentinelRelease);
      this.activeSignal.set(true);
      return true;
    } catch {
      if (generation === this.requestGeneration) {
        this.wantActive = false;
        this.removeVisibilityListener();
        this.activeSignal.set(false);
      }
      return false;
    }
  }

  private detectSupport(): boolean {
    return isPlatformBrowser(this.platformId) && this.getWakeLockApi() !== null;
  }

  private getWakeLockApi(): WakeLockApi | null {
    if (typeof navigator === 'undefined') {
      return null;
    }
    const navWithWakeLock = navigator as Navigator & { wakeLock?: Partial<WakeLockApi> };
    const api = navWithWakeLock.wakeLock;
    if (!api || typeof api.request !== 'function') {
      return null;
    }
    return api as WakeLockApi;
  }

  private detachSentinelListeners(): void {
    if (this.sentinel) {
      this.sentinel.removeEventListener('release', this.handleSentinelRelease);
    }
  }

  private ensureVisibilityListener(): void {
    if (!this.listeningVisibility && isPlatformBrowser(this.platformId)) {
      this.document.addEventListener('visibilitychange', this.handleVisibilityChange);
      this.listeningVisibility = true;
    }
  }

  private removeVisibilityListener(): void {
    if (this.listeningVisibility && isPlatformBrowser(this.platformId)) {
      this.document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.listeningVisibility = false;
    }
  }
}
