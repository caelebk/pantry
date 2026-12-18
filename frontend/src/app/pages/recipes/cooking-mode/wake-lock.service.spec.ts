import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WakeLockService } from './wake-lock.service';

interface MockSentinel {
  released: boolean;
  release: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  triggerRelease: () => void;
}

function createMockSentinel(): MockSentinel {
  const listeners = new Map<string, Set<() => void>>();
  const sentinel: MockSentinel = {
    released: false,
    release: vi.fn(async () => {
      sentinel.released = true;
      sentinel.triggerRelease();
    }),
    addEventListener: vi.fn((event: string, cb: () => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(cb);
      listeners.set(event, set);
    }),
    removeEventListener: vi.fn((event: string, cb: () => void) => {
      listeners.get(event)?.delete(cb);
    }),
    triggerRelease: () => {
      for (const cb of listeners.get('release') ?? []) {
        cb();
      }
    },
  };
  return sentinel;
}

describe('WakeLockService', () => {
  let originalWakeLockDescriptor: PropertyDescriptor | undefined;
  let originalVisibilityDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWakeLockDescriptor = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
    originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  });

  afterEach(() => {
    if (originalWakeLockDescriptor) {
      Object.defineProperty(navigator, 'wakeLock', originalWakeLockDescriptor);
    } else {
      Reflect.deleteProperty(navigator, 'wakeLock');
    }
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
    } else {
      Reflect.deleteProperty(document, 'visibilityState');
    }
    TestBed.resetTestingModule();
  });

  it('reports unsupported and gracefully no-ops when navigator.wakeLock is unavailable', async () => {
    Reflect.deleteProperty(navigator, 'wakeLock');
    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);

    expect(service.isSupported()).toBe(false);
    expect(service.isActive()).toBe(false);
    await expect(service.request()).resolves.toBe(false);
    expect(service.isActive()).toBe(false);
    await expect(service.release()).resolves.toBeUndefined();
    await expect(service.toggle()).resolves.toBe(false);
  });

  it('acquires and releases a screen wake lock when supported', async () => {
    const sentinel = createMockSentinel();
    const requestMock = vi.fn().mockResolvedValue(sentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);

    expect(service.isSupported()).toBe(true);
    expect(service.isActive()).toBe(false);

    const acquired = await service.request();
    expect(acquired).toBe(true);
    expect(requestMock).toHaveBeenCalledWith('screen');
    expect(service.isActive()).toBe(true);

    // Second request while active does not double-acquire
    await service.request();
    expect(requestMock).toHaveBeenCalledTimes(1);

    await service.release();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(service.isActive()).toBe(false);
  });

  it('toggles wake lock state cleanly', async () => {
    const sentinel = createMockSentinel();
    const requestMock = vi.fn().mockResolvedValue(sentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);

    expect(await service.toggle()).toBe(true);
    expect(service.isActive()).toBe(true);

    expect(await service.toggle()).toBe(false);
    expect(service.isActive()).toBe(false);
  });

  it('re-acquires wake lock automatically when document becomes visible again', async () => {
    const firstSentinel = createMockSentinel();
    const secondSentinel = createMockSentinel();
    const requestMock = vi
      .fn()
      .mockResolvedValueOnce(firstSentinel)
      .mockResolvedValueOnce(secondSentinel);

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);

    await service.request();
    expect(service.isActive()).toBe(true);

    // Browser releases wake lock when tab hides
    visibility = 'hidden';
    firstSentinel.triggerRelease();
    expect(service.isActive()).toBe(false);

    // Returning to visible tab triggers automatic re-acquisition
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => {
      expect(requestMock).toHaveBeenCalledTimes(2);
      expect(service.isActive()).toBe(true);
    });

    // After explicit release, visibilitychange must NOT re-acquire
    await service.release();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('handles wakeLock.request rejection without throwing', async () => {
    const requestMock = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);

    await expect(service.request()).resolves.toBe(false);
    expect(service.isActive()).toBe(false);
  });

  it('releases a newly resolved sentinel if release() is called while request() is in flight', async () => {
    const sentinel = createMockSentinel();
    let resolveRequest!: (value: MockSentinel) => void;
    const requestMock = vi.fn(
      () =>
        new Promise<MockSentinel>((resolve) => {
          resolveRequest = resolve;
        }),
    );

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);

    const pendingRequest = service.request();
    await service.release();
    resolveRequest(sentinel);

    await expect(pendingRequest).resolves.toBe(false);
    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(service.isActive()).toBe(false);
  });

  it('releases active sentinel when service is destroyed', async () => {
    const sentinel = createMockSentinel();
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: vi.fn().mockResolvedValue(sentinel) },
    });

    TestBed.configureTestingModule({});
    const service = TestBed.inject(WakeLockService);
    await service.request();
    expect(service.isActive()).toBe(true);

    TestBed.resetTestingModule();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });
});
