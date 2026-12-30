import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { AddShoppingItemDTO } from '@models/shopping-list.model';
import { AuthService } from '../core/services/auth.service';

const STORAGE_KEY_PREFIX = 'pantry.shoppingList.offlineQueue.';

export type OfflineShoppingMutation =
  | {
      id: string;
      type: 'toggle_checked';
      itemId: string;
      checked: boolean;
      createdAt: string;
    }
  | {
      id: string;
      type: 'quick_add';
      payload: AddShoppingItemDTO;
      tempId?: string;
      createdAt: string;
    };

export type OfflineMutationReplayHandler = (
  mutation: OfflineShoppingMutation,
  kitchenId: string,
) => Promise<void>;

@Injectable({ providedIn: 'root' })
export class ShoppingListOfflineService {
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly isOnlineSignal = signal<boolean>(this.readNavigatorOnline());
  private readonly pendingCountSignal = signal<number>(0);
  private readonly isSyncingSignal = signal<boolean>(false);

  readonly isOnline = this.isOnlineSignal.asReadonly();
  readonly pendingCount = this.pendingCountSignal.asReadonly();
  readonly isSyncing = this.isSyncingSignal.asReadonly();

  private replayHandler: OfflineMutationReplayHandler | null = null;
  private onReplayCompleteHandler: (() => void) | null = null;
  private activeReplayPromise: Promise<void> | null = null;
  private activeReplayKitchenId: string | null = null;
  private pendingReplayKitchenId: string | null = null;

  constructor() {
    effect(() => {
      const kitchenId = this.currentKitchenId();
      const user = this.authService.currentUser?.() ?? null;
      this.pendingCountSignal.set(kitchenId ? this.readQueue(kitchenId).length : 0);
      if (!user && !kitchenId) {
        return;
      }
      if (kitchenId && this.isOnlineSignal() && this.readQueue(kitchenId).length > 0) {
        void this.replayQueue(kitchenId);
      }
    });

    if (typeof window !== 'undefined') {
      const handleOnline = () => {
        this.isOnlineSignal.set(true);
        void this.replayQueue();
      };
      const handleOffline = () => {
        this.isOnlineSignal.set(false);
      };

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      });
    }
  }

  registerReplayHandler(handler: OfflineMutationReplayHandler, onComplete?: () => void): void {
    this.replayHandler = handler;
    this.onReplayCompleteHandler = onComplete ?? null;
    if (this.isOnlineSignal() && this.pendingCountSignal() > 0) {
      void this.replayQueue();
    }
  }

  getQueue(kitchenId?: string): OfflineShoppingMutation[] {
    const targetKitchenId = kitchenId ?? this.currentKitchenId();
    if (!targetKitchenId) return [];
    return this.readQueue(targetKitchenId);
  }

  enqueueToggleChecked(itemId: string, checked: boolean, kitchenId?: string): void {
    const targetKitchenId = kitchenId ?? this.currentKitchenId();
    if (!targetKitchenId) return;

    const queue = this.readQueue(targetKitchenId);
    const existingIndex = queue.findIndex(
      (entry) => entry.type === 'toggle_checked' && entry.itemId === itemId,
    );
    const nextMutation: OfflineShoppingMutation = {
      id: this.createId(),
      type: 'toggle_checked',
      itemId,
      checked,
      createdAt: new Date().toISOString(),
    };

    if (existingIndex >= 0) {
      queue[existingIndex] = nextMutation;
    } else {
      queue.push(nextMutation);
    }

    this.writeQueue(targetKitchenId, queue);
  }

  enqueueQuickAdd(payload: AddShoppingItemDTO, tempId?: string, kitchenId?: string): void {
    const targetKitchenId = kitchenId ?? this.currentKitchenId();
    if (!targetKitchenId) return;

    const queue = this.readQueue(targetKitchenId);
    queue.push({
      id: this.createId(),
      type: 'quick_add',
      payload,
      tempId,
      createdAt: new Date().toISOString(),
    });
    this.writeQueue(targetKitchenId, queue);
  }

  clearQueue(kitchenId?: string): void {
    const targetKitchenId = kitchenId ?? this.currentKitchenId();
    if (!targetKitchenId) return;
    this.writeQueue(targetKitchenId, []);
  }

  clearAllQueues(): void {
    if (typeof localStorage === 'undefined') return;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_KEY_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
    this.pendingCountSignal.set(0);
  }

  remapTempItemId(kitchenId: string, tempId: string, realId: string): void {
    const queue = this.readQueue(kitchenId);
    let changed = false;
    const next = queue.map((entry) => {
      if (entry.type === 'toggle_checked' && entry.itemId === tempId) {
        changed = true;
        return { ...entry, itemId: realId };
      }
      return entry;
    });
    if (changed) {
      this.writeQueue(kitchenId, next);
    }
  }

  async replayQueue(kitchenId?: string): Promise<void> {
    const targetKitchenId = kitchenId ?? this.currentKitchenId();
    if (this.activeReplayPromise) {
      if (targetKitchenId && targetKitchenId !== this.activeReplayKitchenId) {
        this.pendingReplayKitchenId = targetKitchenId;
      }
      return await this.activeReplayPromise;
    }

    if (!targetKitchenId || !this.replayHandler || !this.isOnlineSignal()) {
      return;
    }

    const initialQueue = this.readQueue(targetKitchenId);
    if (initialQueue.length === 0) {
      this.syncPendingCountForActiveKitchen(targetKitchenId, 0);
      return;
    }

    this.activeReplayKitchenId = targetKitchenId;
    this.activeReplayPromise = (async () => {
      this.isSyncingSignal.set(true);
      let needsRefresh = false;
      try {
        while (this.isOnlineSignal()) {
          const currentQueue = this.readQueue(targetKitchenId);
          if (currentQueue.length === 0) break;

          const next = currentQueue[0];
          try {
            await this.replayHandler!(next, targetKitchenId);
            needsRefresh = true;
            this.removeMutationById(targetKitchenId, next.id);
          } catch (error) {
            if (this.isPermanentClientRejection(error)) {
              // Item was deleted or conflicted remotely; drop stale queued mutation and refresh UI
              needsRefresh = true;
              this.removeMutationById(targetKitchenId, next.id);
              continue;
            }
            // Network or transient server failure: keep queued mutations for next reconnect
            break;
          }
        }
      } finally {
        const queuedNextKitchen = this.pendingReplayKitchenId;
        this.pendingReplayKitchenId = null;
        this.activeReplayKitchenId = null;
        this.isSyncingSignal.set(false);
        this.activeReplayPromise = null;
        if (needsRefresh && this.readQueue(targetKitchenId).length === 0) {
          this.onReplayCompleteHandler?.();
        }
        if (queuedNextKitchen && queuedNextKitchen !== targetKitchenId && this.isOnlineSignal()) {
          void this.replayQueue(queuedNextKitchen);
        }
      }
    })();

    return await this.activeReplayPromise;
  }

  private currentKitchenId(): string | null {
    const active = this.authService.activeKitchen() as { id?: string } | string | null | undefined;
    if (!active) return null;
    return typeof active === 'string' ? active : (active.id ?? null);
  }

  private readNavigatorOnline(): boolean {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return navigator.onLine;
    }
    return true;
  }

  private storageKey(kitchenId: string): string {
    return `${STORAGE_KEY_PREFIX}${kitchenId}`;
  }

  private readQueue(kitchenId: string): OfflineShoppingMutation[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.storageKey(kitchenId));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as OfflineShoppingMutation[]) : [];
    } catch {
      return [];
    }
  }

  private writeQueue(kitchenId: string, queue: OfflineShoppingMutation[]): void {
    if (typeof localStorage !== 'undefined') {
      try {
        if (queue.length === 0) {
          localStorage.removeItem(this.storageKey(kitchenId));
        } else {
          localStorage.setItem(this.storageKey(kitchenId), JSON.stringify(queue));
        }
      } catch {
        // Ignore storage quota/availability errors
      }
    }
    this.syncPendingCountForActiveKitchen(kitchenId, queue.length);
  }

  private removeMutationById(kitchenId: string, mutationId: string): void {
    const remaining = this.readQueue(kitchenId).filter((m) => m.id !== mutationId);
    this.writeQueue(kitchenId, remaining);
  }

  private syncPendingCountForActiveKitchen(kitchenId: string, count: number): void {
    if (kitchenId === this.currentKitchenId()) {
      this.pendingCountSignal.set(count);
    }
  }

  private isPermanentClientRejection(error: unknown): boolean {
    if (error instanceof HttpErrorResponse) {
      return (
        error.status === 400 ||
        error.status === 403 ||
        error.status === 404 ||
        error.status === 409 ||
        error.status === 422
      );
    }
    if (error && typeof error === 'object' && 'status' in error) {
      const status = (error as { status?: unknown }).status;
      return status === 400 || status === 403 || status === 404 || status === 409 || status === 422;
    }
    return false;
  }

  private createId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
