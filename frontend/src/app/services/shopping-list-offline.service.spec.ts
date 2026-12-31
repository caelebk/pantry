import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Kitchen } from '../core/models/auth.model';
import { AuthService } from '../core/services/auth.service';
import {
  OfflineShoppingMutation,
  ShoppingListOfflineService,
} from './shopping-list-offline.service';

const makeKitchen = (id: string): Kitchen => ({
  id,
  name: `Kitchen ${id}`,
  role: 'owner',
  memberCount: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('ShoppingListOfflineService', () => {
  let activeKitchen: WritableSignal<Kitchen | null>;
  let service: ShoppingListOfflineService;
  let originalOnLineDescriptor: PropertyDescriptor | undefined;

  const setNavigatorOnline = (online: boolean) => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => online,
    });
  };

  beforeEach(() => {
    localStorage.clear();
    originalOnLineDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    setNavigatorOnline(true);
    activeKitchen = signal<Kitchen | null>(makeKitchen('kitchen-1'));

    TestBed.configureTestingModule({
      providers: [
        ShoppingListOfflineService,
        { provide: AuthService, useValue: { activeKitchen } },
      ],
    });
    service = TestBed.inject(ShoppingListOfflineService);
    TestBed.flushEffects();
  });

  afterEach(() => {
    localStorage.clear();
    if (originalOnLineDescriptor) {
      Object.defineProperty(navigator, 'onLine', originalOnLineDescriptor);
    }
    vi.restoreAllMocks();
  });

  it('persists queued toggle_checked and quick_add mutations in localStorage scoped by kitchenId', () => {
    service.enqueueToggleChecked('item-1', true);
    service.enqueueQuickAdd(
      {
        name: 'Apples',
        category: 'Produce',
        quantity: 3,
        unit: 'pcs',
      },
      'offline-tmp-1',
    );

    expect(service.pendingCount()).toBe(2);
    expect(service.getQueue('kitchen-1').map((m) => m.type)).toEqual([
      'toggle_checked',
      'quick_add',
    ]);

    // Switch to another kitchen — separate queue & count
    activeKitchen.set(makeKitchen('kitchen-2'));
    TestBed.flushEffects();
    expect(service.pendingCount()).toBe(0);

    service.enqueueToggleChecked('item-9', false);
    expect(service.pendingCount()).toBe(1);

    // Switching back restores kitchen-1 persisted count
    activeKitchen.set(makeKitchen('kitchen-1'));
    TestBed.flushEffects();
    expect(service.pendingCount()).toBe(2);
  });

  it('coalesces repeated toggle_checked mutations for the same itemId', () => {
    service.enqueueToggleChecked('item-1', true);
    service.enqueueToggleChecked('item-1', false);

    expect(service.pendingCount()).toBe(1);
    const queue = service.getQueue('kitchen-1');
    expect(queue[0].type).toBe('toggle_checked');
    if (queue[0].type === 'toggle_checked') {
      expect(queue[0].checked).toBe(false);
    }
  });

  it('tracks window offline/online events and replays queued mutations on reconnect', async () => {
    const replayed: { mutation: OfflineShoppingMutation; kitchenId: string }[] = [];
    service.registerReplayHandler(async (mutation, kitchenId) => {
      replayed.push({ mutation, kitchenId });
    });

    setNavigatorOnline(false);
    window.dispatchEvent(new Event('offline'));
    expect(service.isOnline()).toBe(false);

    service.enqueueToggleChecked('item-1', true);
    service.enqueueQuickAdd({ name: 'Bread', category: 'Bakery', quantity: 1, unit: 'loaf' });
    expect(service.pendingCount()).toBe(2);

    // Reconnect
    setNavigatorOnline(true);
    window.dispatchEvent(new Event('online'));
    expect(service.isOnline()).toBe(true);

    // Wait for async replay loop to complete
    await vi.waitFor(() => expect(service.pendingCount()).toBe(0));
    expect(service.isSyncing()).toBe(false);
    expect(replayed.length).toBe(2);
    expect(replayed[0].kitchenId).toBe('kitchen-1');
    expect(replayed[0].mutation.type).toBe('toggle_checked');
    expect(replayed[1].mutation.type).toBe('quick_add');
  });

  it('retains remaining queue items if replay fails with a network error', async () => {
    let attempts = 0;
    service.registerReplayHandler(async () => {
      attempts++;
      if (attempts === 2) {
        throw { status: 0, message: 'Network unavailable' };
      }
    });

    service.enqueueToggleChecked('item-1', true);
    service.enqueueToggleChecked('item-2', true);

    await service.replayQueue('kitchen-1');

    expect(service.isSyncing()).toBe(false);
    expect(service.pendingCount()).toBe(1);
    const remaining = service.getQueue('kitchen-1');
    expect(remaining.length).toBe(1);
    if (remaining[0].type === 'toggle_checked') {
      expect(remaining[0].itemId).toBe('item-2');
    }
  });

  it('remaps queued toggle_checked tempId to real backend id', () => {
    service.enqueueToggleChecked('offline-temp-1', true, 'kitchen-1');
    service.remapTempItemId('kitchen-1', 'offline-temp-1', 'real-uuid-123');

    const queue = service.getQueue('kitchen-1');
    expect(queue.length).toBe(1);
    expect(queue[0].type).toBe('toggle_checked');
    if (queue[0].type === 'toggle_checked') {
      expect(queue[0].itemId).toBe('real-uuid-123');
      expect(queue[0].checked).toBe(true);
    }
  });
});
