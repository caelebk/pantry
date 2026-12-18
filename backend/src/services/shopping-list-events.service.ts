export type ShoppingListMutationType =
  | 'created'
  | 'bulk_created'
  | 'updated'
  | 'bulk_updated'
  | 'deleted'
  | 'deleted_checked'
  | 'bulk_deleted';

export interface ShoppingListEvent {
  type: ShoppingListMutationType;
  updatedAt: string;
}

export type ShoppingListEventListener = (event: ShoppingListEvent) => void;

/**
 * Lightweight per-kitchen in-memory pub/sub for live shopping list synchronization.
 */
export class ShoppingListEventsService {
  private readonly listenersByKitchen = new Map<string, Set<ShoppingListEventListener>>();

  subscribe(kitchenId: string, listener: ShoppingListEventListener): () => void {
    if (!kitchenId) {
      return () => {};
    }
    let listeners = this.listenersByKitchen.get(kitchenId);
    if (!listeners) {
      listeners = new Set<ShoppingListEventListener>();
      this.listenersByKitchen.set(kitchenId, listeners);
    }
    listeners.add(listener);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const current = this.listenersByKitchen.get(kitchenId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listenersByKitchen.delete(kitchenId);
      }
    };
  }

  publish(kitchenId: string, event: ShoppingListEvent): void {
    if (!kitchenId) return;
    const listeners = this.listenersByKitchen.get(kitchenId);
    if (!listeners || listeners.size === 0) return;

    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // Ignore failures in individual SSE subscribers
      }
    }
  }

  listenerCount(kitchenId?: string): number {
    if (kitchenId) {
      return this.listenersByKitchen.get(kitchenId)?.size ?? 0;
    }
    let total = 0;
    for (const listeners of this.listenersByKitchen.values()) {
      total += listeners.size;
    }
    return total;
  }
}

export const shoppingListEvents = new ShoppingListEventsService();
