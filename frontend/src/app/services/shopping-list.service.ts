import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { ApiResponse } from '@models/http.model';
import { AddShoppingItemDTO, ShoppingItem } from '@models/shopping-list.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { firstValueFrom, Observable, tap } from 'rxjs';
import { AuthService } from '../core/services/auth.service';
import { ShoppingListOfflineService } from './shopping-list-offline.service';
import { ToastService } from './toast.service';

@Injectable({
  providedIn: 'root',
})
export class ShoppingListService {
  private readonly http = inject(HttpClient);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService);
  private readonly offlineService = inject(ShoppingListOfflineService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly apiUrl = '/api/v1/shopping-list';

  private readonly itemsSignal = signal<ShoppingItem[]>([]);
  private readonly inFlightToggles = new Map<string, boolean>();
  readonly items = this.itemsSignal.asReadonly();
  readonly isLoading = signal(false);
  readonly hasLoaded = signal(false);

  constructor() {
    this.offlineService.registerReplayHandler(
      async (mutation, kitchenId) => {
        const headers = kitchenId ? { 'X-Kitchen-Id': kitchenId } : undefined;
        if (mutation.type === 'toggle_checked') {
          const updated = await firstValueFrom(
            this.http
              .put<
                ApiResponse<ShoppingItem>
              >(`${this.apiUrl}/${mutation.itemId}`, { checked: mutation.checked }, { headers })
              .pipe(mapResponseData<ShoppingItem>()),
          );
          if (this.authService.activeKitchen()?.id === kitchenId) {
            this.itemsSignal.update((curr) =>
              curr.map((item) => (item.id === mutation.itemId ? updated : item)),
            );
          }
          return;
        }

        if (mutation.type === 'quick_add') {
          const payload = {
            name: mutation.payload.name,
            ingredientId: mutation.payload.ingredientId,
            category: mutation.payload.category || 'General',
            quantity: mutation.payload.quantity || 1,
            unit: mutation.payload.unit || 'pcs',
            checked: false,
            estimatedPrice: mutation.payload.estimatedPrice || 0,
            storeName: mutation.payload.storeName || '',
            storeId: mutation.payload.storeId,
            source: mutation.payload.source || 'manual',
            recipeName: mutation.payload.recipeName,
            duplicateMode: mutation.payload.duplicateMode,
          };
          const created = await firstValueFrom(
            this.http
              .post<ApiResponse<ShoppingItem>>(this.apiUrl, payload, { headers })
              .pipe(mapResponseData<ShoppingItem>()),
          );
          if (mutation.tempId) {
            this.offlineService.remapTempItemId(kitchenId, mutation.tempId, created.id);
          }
          if (this.authService.activeKitchen()?.id === kitchenId) {
            this.itemsSignal.update((curr) => {
              if (mutation.tempId && curr.some((item) => item.id === mutation.tempId)) {
                return curr.map((item) => (item.id === mutation.tempId ? created : item));
              }
              if (curr.some((item) => item.id === created.id)) {
                return curr.map((item) => (item.id === created.id ? created : item));
              }
              return [created, ...curr];
            });
          }
        }
      },
      () => this.refreshItemsSilently(),
    );

    effect(() => {
      const activeKitchen = this.authService.activeKitchen();
      if (activeKitchen) {
        this.loadItemsFromBackend();
      } else {
        this.itemsSignal.set([]);
        this.hasLoaded.set(false);
        this.isLoading.set(false);
      }
    });
  }

  public loadItemsFromBackend(): void {
    this.isLoading.set(true);
    this.http
      .get<ApiResponse<ShoppingItem[]>>(this.apiUrl)
      .pipe(mapResponseData<ShoppingItem[]>())
      .subscribe({
        next: (data) => {
          this.itemsSignal.set(this.applyPendingMutations(data || []));
          this.isLoading.set(false);
          this.hasLoaded.set(true);
        },
        error: (err) => {
          console.error('Failed to load shopping list from backend:', err);
          this.isLoading.set(false);
          this.hasLoaded.set(true);
        },
      });
  }

  public refreshItemsSilently(): void {
    this.http
      .get<ApiResponse<ShoppingItem[]>>(this.apiUrl)
      .pipe(mapResponseData<ShoppingItem[]>())
      .subscribe({
        next: (data) => {
          this.itemsSignal.set(this.applyPendingMutations(data || []));
        },
        error: () => {
          // Silent background refresh should not disrupt active shopping session
        },
      });
  }

  connectStream(): () => void {
    let disposed = false;
    let currentAbort: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      disposed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentAbort) {
        currentAbort.abort();
        currentAbort = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null || !this.offlineService.isOnline()) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, 3000);
    };

    const connect = async () => {
      if (disposed || typeof fetch !== 'function') return;
      if (!this.authService.activeKitchen() || !this.offlineService.isOnline()) return;

      const abortController = new AbortController();
      currentAbort = abortController;

      try {
        let response = await this.performStreamFetch(abortController.signal);
        if (
          response.status === 401 &&
          !disposed &&
          typeof this.authService.refreshSessionShared === 'function'
        ) {
          await firstValueFrom(this.authService.refreshSessionShared());
          if (disposed) return;
          response = await this.performStreamFetch(abortController.signal);
        }

        if (!response.ok || !response.body) {
          if (
            !disposed &&
            response.status !== 401 &&
            response.status !== 403 &&
            response.status !== 501
          ) {
            scheduleReconnect();
          }
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        try {
          while (!disposed) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';

            for (const frame of frames) {
              this.handleSseFrame(frame);
            }
          }
        } finally {
          reader.releaseLock();
        }

        scheduleReconnect();
      } catch (err) {
        if (disposed || (err as Error)?.name === 'AbortError') return;
        scheduleReconnect();
      }
    };

    void connect();
    this.destroyRef.onDestroy(cleanup);
    return cleanup;
  }

  getItems(): ShoppingItem[] {
    return this.itemsSignal();
  }

  getItem(id: string): Observable<ShoppingItem> {
    return this.http
      .get<ApiResponse<ShoppingItem>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<ShoppingItem>());
  }

  addItem(dto: AddShoppingItemDTO): void {
    if (!this.offlineService.isOnline()) {
      this.queueOfflineQuickAdd(dto);
      return;
    }

    this.createItem(dto).subscribe({
      next: () => {
        // createItem() updates itemsSignal via tap()
        this.toastService.showSuccess(
          this.transloco.translate('shoppingList.toast.added', { name: dto.name }),
          this.transloco.translate('shoppingList.toast.title'),
        );
      },
      error: (err) => {
        if (this.isNetworkError(err)) {
          this.queueOfflineQuickAdd(dto);
          return;
        }
        console.error('Failed to add shopping list item:', err);
        this.toastService.showError(this.transloco.translate('shoppingList.toast.addFailed'));
      },
    });
  }

  createItem(dto: AddShoppingItemDTO): Observable<ShoppingItem> {
    const payload = {
      name: dto.name,
      ingredientId: dto.ingredientId,
      category: dto.category || 'General',
      quantity: dto.quantity || 1,
      unit: dto.unit || 'pcs',
      checked: false,
      estimatedPrice: dto.estimatedPrice || 0,
      storeName: dto.storeName || '',
      storeId: dto.storeId,
      source: dto.source || 'manual',
      recipeName: dto.recipeName,
      duplicateMode: dto.duplicateMode,
    };
    return this.http.post<ApiResponse<ShoppingItem>>(this.apiUrl, payload).pipe(
      mapResponseData<ShoppingItem>(),
      tap((created) => {
        this.itemsSignal.update((curr) => {
          if (curr.some((item) => item.id === created.id)) {
            return curr.map((item) => (item.id === created.id ? created : item));
          }
          return [created, ...curr];
        });
      }),
    );
  }

  addMultipleItems(items: AddShoppingItemDTO[]): void {
    const payload = items.map((dto) => ({
      name: dto.name,
      category: dto.category || 'General',
      quantity: dto.quantity || 1,
      unit: dto.unit || 'pcs',
      checked: false,
      estimatedPrice: dto.estimatedPrice || 0,
      storeName: dto.storeName || '',
      source: dto.source || 'recipe_plan',
      ingredientId: dto.ingredientId,
      recipeName: dto.recipeName,
    }));

    this.http
      .post<ApiResponse<ShoppingItem[]>>(`${this.apiUrl}/bulk`, payload)
      .pipe(mapResponseData<ShoppingItem[]>())
      .subscribe({
        next: (newItems) => {
          this.itemsSignal.update((curr) => [...newItems, ...curr]);
          this.toastService.showSuccess(
            this.transloco.translate('shoppingList.toast.addedMissing', { count: items.length }),
            this.transloco.translate('shoppingList.toast.title'),
          );
        },
        error: (err) => {
          console.error('Failed to add multiple shopping list items:', err);
          this.toastService.showError(this.transloco.translate('shoppingList.toast.addManyFailed'));
        },
      });
  }

  updateItemPrice(id: string, price: number): void {
    this.updateItem(id, { estimatedPrice: price }).subscribe({
      next: (updated) => {
        this.itemsSignal.update((curr) => curr.map((item) => (item.id === id ? updated : item)));
      },
      error: (err) => {
        console.error('Failed to update item price:', err);
        this.toastService.showError(
          this.transloco.translate('shoppingList.toast.updateFailed') || 'Failed to update item.',
        );
      },
    });
  }

  updateItemQuantity(id: string, qty: number): void {
    if (qty <= 0) return;
    this.updateItem(id, { quantity: qty }).subscribe({
      next: (updated) => {
        this.itemsSignal.update((curr) => curr.map((item) => (item.id === id ? updated : item)));
      },
      error: (err) => {
        console.error('Failed to update item quantity:', err);
        this.toastService.showError(
          this.transloco.translate('shoppingList.toast.updateFailed') || 'Failed to update item.',
        );
      },
    });
  }

  updateItem(id: string, patch: Partial<ShoppingItem>): Observable<ShoppingItem> {
    return this.http.put<ApiResponse<ShoppingItem>>(`${this.apiUrl}/${id}`, patch).pipe(
      mapResponseData<ShoppingItem>(),
      tap((updated) => {
        this.itemsSignal.update((curr) => curr.map((item) => (item.id === id ? updated : item)));
      }),
    );
  }

  markBought(ids: string[]): Observable<{ count: number }> {
    return this.http
      .put<ApiResponse<{ count: number }>>(`${this.apiUrl}/bulk`, { ids, checked: true })
      .pipe(mapResponseData<{ count: number }>());
  }

  deleteItems(ids: string[]): Observable<{ count: number }> {
    return this.http
      .delete<ApiResponse<{ count: number }>>(`${this.apiUrl}/bulk`, { body: { ids } })
      .pipe(mapResponseData<{ count: number }>());
  }

  toggleItem(id: string): void {
    const item = this.itemsSignal().find((i) => i.id === id);
    if (!item) return;

    const nextChecked = !item.checked;
    this.itemsSignal.update((curr) =>
      curr.map((i) => (i.id === id ? { ...i, checked: nextChecked } : i)),
    );

    if (!this.offlineService.isOnline()) {
      this.offlineService.enqueueToggleChecked(id, nextChecked);
      return;
    }

    this.inFlightToggles.set(id, nextChecked);
    this.http
      .put<ApiResponse<ShoppingItem>>(`${this.apiUrl}/${id}`, { checked: nextChecked })
      .pipe(mapResponseData<ShoppingItem>())
      .subscribe({
        next: (updated) => {
          this.inFlightToggles.delete(id);
          this.itemsSignal.update((curr) => curr.map((i) => (i.id === id ? updated : i)));
        },
        error: (err) => {
          this.inFlightToggles.delete(id);
          if (this.isNetworkError(err)) {
            this.offlineService.enqueueToggleChecked(id, nextChecked);
            return;
          }
          this.itemsSignal.update((curr) =>
            curr.map((i) => (i.id === id ? { ...i, checked: item.checked } : i)),
          );
          console.error('Failed to toggle item checked state:', err);
          this.toastService.showError(
            this.transloco.translate('shoppingList.toast.updateFailed') || 'Failed to update item.',
          );
        },
      });
  }

  removeItem(id: string): void {
    const item = this.itemsSignal().find((i) => i.id === id);
    this.http
      .delete<ApiResponse<unknown>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<unknown>())
      .subscribe({
        next: () => {
          this.itemsSignal.update((curr) => curr.filter((i) => i.id !== id));
          if (item) {
            this.toastService.showInfo(
              this.transloco.translate('shoppingList.toast.removed', { name: item.name }),
            );
          }
        },
        error: (err) => {
          console.error('Failed to remove shopping list item:', err);
          this.toastService.showError(
            this.transloco.translate('shoppingList.toast.deleteFailed') || 'Failed to remove item.',
          );
        },
      });
  }

  removeItem$(id: string): Observable<unknown> {
    const item = this.itemsSignal().find((i) => i.id === id);
    return this.http.delete<ApiResponse<unknown>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<unknown>(),
      tap(() => {
        this.itemsSignal.update((curr) => curr.filter((i) => i.id !== id));
        if (item) {
          this.toastService.showInfo(
            this.transloco.translate('shoppingList.toast.removed', { name: item.name }),
          );
        }
      }),
    );
  }

  clearChecked(): void {
    const count = this.itemsSignal().filter((i) => i.checked).length;
    if (count === 0) return;

    this.http
      .delete<ApiResponse<unknown>>(`${this.apiUrl}/checked`)
      .pipe(mapResponseData<unknown>())
      .subscribe({
        next: () => {
          this.itemsSignal.update((curr) => curr.filter((i) => !i.checked));
          this.toastService.showInfo(
            this.transloco.translate('shoppingList.toast.cleared', { count }),
          );
        },
        error: (err) => {
          console.error('Failed to clear checked shopping list items:', err);
          this.toastService.showError(
            this.transloco.translate('shoppingList.toast.deleteFailed') ||
              'Failed to clear checked items.',
          );
        },
      });
  }

  clearCartItems(ids: string[]): void {
    if (ids.length === 0) return;

    const idSet = new Set(ids);
    this.deleteItems(ids).subscribe({
      next: () => {
        this.itemsSignal.update((curr) => curr.filter((item) => !idSet.has(item.id)));
        this.toastService.showInfo(
          this.transloco.translate('shoppingList.toast.cleared', { count: ids.length }),
        );
      },
      error: (err) => {
        console.error('Failed to clear selected cart items:', err);
        this.toastService.showError(
          this.transloco.translate('shoppingList.toast.deleteFailed') ||
            'Failed to clear selected items.',
        );
      },
    });
  }

  restockCheckedItems(): void {
    const checkedItems = this.itemsSignal().filter((i) => i.checked);
    if (checkedItems.length === 0) {
      this.toastService.showWarning(
        this.transloco.translate('shoppingList.toast.nothingToRestock'),
      );
      return;
    }

    this.http
      .delete<ApiResponse<unknown>>(`${this.apiUrl}/checked`)
      .pipe(mapResponseData<unknown>())
      .subscribe({
        next: () => {
          this.itemsSignal.update((curr) => curr.filter((i) => !i.checked));
          this.toastService.showSuccess(
            this.transloco.translate('shoppingList.toast.restocked', {
              count: checkedItems.length,
            }),
            this.transloco.translate('shoppingList.toast.restockedTitle'),
          );
        },
        error: (err) => {
          console.error('Failed to restock checked items:', err);
          this.toastService.showError(
            this.transloco.translate('shoppingList.toast.restockFailed') ||
              'Failed to restock checked items.',
          );
        },
      });
  }

  private queueOfflineQuickAdd(dto: AddShoppingItemDTO): void {
    const tempId = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimisticItem: ShoppingItem = {
      id: tempId,
      ingredientId: dto.ingredientId,
      name: dto.name,
      category: dto.category || 'General',
      quantity: dto.quantity || 1,
      unit: dto.unit || 'pcs',
      checked: false,
      estimatedPrice: dto.estimatedPrice || 0,
      storeName: dto.storeName || '',
      storeId: dto.storeId,
      source: dto.source || 'manual',
      recipeName: dto.recipeName,
    };
    this.itemsSignal.update((curr) => [optimisticItem, ...curr]);
    this.offlineService.enqueueQuickAdd(dto, tempId);
  }

  private applyPendingMutations(items: ShoppingItem[]): ShoppingItem[] {
    let merged = [...items];
    if (this.inFlightToggles.size > 0) {
      merged = merged.map((item) =>
        this.inFlightToggles.has(item.id)
          ? { ...item, checked: this.inFlightToggles.get(item.id)! }
          : item,
      );
    }
    const queue = this.offlineService.getQueue();
    if (queue.length === 0) return merged;
    for (const mutation of queue) {
      if (mutation.type === 'toggle_checked') {
        merged = merged.map((item) =>
          item.id === mutation.itemId ? { ...item, checked: mutation.checked } : item,
        );
      } else if (mutation.type === 'quick_add') {
        const tempId = mutation.tempId ?? mutation.id;
        if (!merged.some((item) => item.id === tempId)) {
          merged = [
            {
              id: tempId,
              ingredientId: mutation.payload.ingredientId,
              name: mutation.payload.name,
              category: mutation.payload.category || 'General',
              quantity: mutation.payload.quantity || 1,
              unit: mutation.payload.unit || 'pcs',
              checked: false,
              estimatedPrice: mutation.payload.estimatedPrice || 0,
              storeName: mutation.payload.storeName || '',
              storeId: mutation.payload.storeId,
              source: mutation.payload.source || 'manual',
              recipeName: mutation.payload.recipeName,
            },
            ...merged,
          ];
        }
      }
    }
    return merged;
  }

  private isNetworkError(error: unknown): boolean {
    if (!this.offlineService.isOnline()) return true;
    if (error instanceof HttpErrorResponse) {
      return error.status === 0;
    }
    if (error && typeof error === 'object' && 'status' in error) {
      return (error as { status?: unknown }).status === 0;
    }
    return false;
  }

  private async performStreamFetch(signal: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    const token = this.authService.getAccessToken?.();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const kitchen = this.authService.activeKitchen() as { id?: string } | string | null | undefined;
    const kitchenId = typeof kitchen === 'string' ? kitchen : kitchen?.id;
    if (kitchenId) {
      headers['X-Kitchen-Id'] = kitchenId;
    }

    return await fetch(`${this.apiUrl}/stream`, {
      method: 'GET',
      headers,
      credentials: 'include',
      signal,
    });
  }

  private handleSseFrame(frame: string): void {
    for (const line of frame.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonText = trimmed.slice(5).trim();
      if (!jsonText) continue;
      try {
        const event = JSON.parse(jsonText) as { type?: string };
        if (
          event.type &&
          event.type !== 'connected' &&
          !this.offlineService.isSyncing() &&
          this.offlineService.pendingCount() === 0
        ) {
          this.refreshItemsSilently();
        }
      } catch {
        // Ignore malformed SSE payload
      }
    }
  }
}
