import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { ShoppingItem } from '@models/shopping-list.model';
import { ReadableStream } from 'node:stream/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../public/i18n/en.json';
import { AuthService } from '../core/services/auth.service';
import { ShoppingListOfflineService } from './shopping-list-offline.service';
import { ShoppingListService } from './shopping-list.service';
import { ToastService } from './toast.service';

describe('ShoppingListService', () => {
  let service: ShoppingListService;
  let offlineService: ShoppingListOfflineService;
  let httpMock: HttpTestingController;
  let mockToastService: jasmine.SpyObj<ToastService>;
  let mockAuthService: jasmine.SpyObj<AuthService>;
  let originalOnLineDescriptor: PropertyDescriptor | undefined;

  const setNavigatorOnline = (online: boolean) => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => online,
    });
  };

  const mockShoppingItem: ShoppingItem = {
    id: 'sl-1',
    name: 'Milk',
    category: 'Dairy',
    quantity: 1,
    unit: 'gal',
    checked: false,
    estimatedPrice: 4.5,
    storeName: 'Costco',
    source: 'manual',
  };

  beforeEach(() => {
    localStorage.clear();
    originalOnLineDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    setNavigatorOnline(true);

    mockToastService = jasmine.createSpyObj('ToastService', [
      'showSuccess',
      'showError',
      'showInfo',
      'showWarning',
    ]);

    mockAuthService = jasmine.createSpyObj('AuthService', [
      'activeKitchen',
      'getAccessToken',
      'refreshSession',
    ]);
    mockAuthService.activeKitchen.and.returnValue('kitchen-1');
    mockAuthService.getAccessToken.and.returnValue('test-jwt');

    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ShoppingListOfflineService,
        ShoppingListService,
        { provide: ToastService, useValue: mockToastService },
        { provide: AuthService, useValue: mockAuthService },
      ],
    });

    offlineService = TestBed.inject(ShoppingListOfflineService);
    service = TestBed.inject(ShoppingListService);
    httpMock = TestBed.inject(HttpTestingController);

    // Constructor HTTP load (since effect will run)
    TestBed.flushEffects();
    const initReq = httpMock.expectOne('/api/v1/shopping-list');
    initReq.flush({ status: 'success', data: [mockShoppingItem] });
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    if (originalOnLineDescriptor) {
      Object.defineProperty(navigator, 'onLine', originalOnLineDescriptor);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should be created and load initial items', () => {
    expect(service).toBeTruthy();
    expect(service.items().length).toBe(1);
    expect(service.items()[0].name).toBe('Milk');
  });

  it('should add item', () => {
    service.addItem({ name: 'Eggs', category: 'Dairy', quantity: 12 });

    const req = httpMock.expectOne('/api/v1/shopping-list');
    expect(req.request.method).toBe('POST');
    req.flush({ status: 'success', data: { ...mockShoppingItem, id: 'sl-2', name: 'Eggs' } });

    expect(service.items().length).toBe(2);
    expect(mockToastService.showSuccess).toHaveBeenCalledWith(
      'Added "Eggs" to shopping list',
      translations.shoppingList.toast.title,
    );
  });

  it('should toggle item checked state', () => {
    service.toggleItem('sl-1');

    const req = httpMock.expectOne('/api/v1/shopping-list/sl-1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ checked: true });
    req.flush({ status: 'success', data: { ...mockShoppingItem, checked: true } });

    expect(service.items()[0].checked).toBeTrue();
  });

  it('should clear checked items', () => {
    // First set item to checked in signal
    service.toggleItem('sl-1');
    const req1 = httpMock.expectOne('/api/v1/shopping-list/sl-1');
    req1.flush({ status: 'success', data: { ...mockShoppingItem, checked: true } });

    service.clearChecked();
    const req2 = httpMock.expectOne('/api/v1/shopping-list/checked');
    expect(req2.request.method).toBe('DELETE');
    req2.flush({ status: 'success', data: { count: 1 } });

    expect(service.items().length).toBe(0);
    expect(mockToastService.showInfo).toHaveBeenCalled();
  });

  it('should clear specific cart items by id without removing other checked items', () => {
    const otherStoreChecked: ShoppingItem = {
      ...mockShoppingItem,
      id: 'sl-2',
      name: 'Eggs',
      storeName: 'Trader Joes',
      checked: true,
    };
    const firstChecked: ShoppingItem = {
      ...mockShoppingItem,
      checked: true,
    };
    service['itemsSignal'].set([firstChecked, otherStoreChecked]);

    service.clearCartItems(['sl-1']);
    const req = httpMock.expectOne('/api/v1/shopping-list/bulk');
    expect(req.request.method).toBe('DELETE');
    expect(req.request.body).toEqual({ ids: ['sl-1'] });
    req.flush({ status: 'success', data: { count: 1 } });

    expect(service.items().map((i) => i.id)).toEqual(['sl-2']);
    expect(mockToastService.showInfo).toHaveBeenCalled();
  });

  it('optimistically toggles offline and replays checkoff on reconnect', async () => {
    setNavigatorOnline(false);
    window.dispatchEvent(new Event('offline'));
    expect(offlineService.isOnline()).toBe(false);

    service.toggleItem('sl-1');
    httpMock.expectNone('/api/v1/shopping-list/sl-1');
    expect(service.items()[0].checked).toBe(true);
    expect(offlineService.pendingCount()).toBe(1);

    setNavigatorOnline(true);
    window.dispatchEvent(new Event('online'));

    await vi.waitFor(() => {
      const req = httpMock.expectOne('/api/v1/shopping-list/sl-1');
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual({ checked: true });
      req.flush({ status: 'success', data: { ...mockShoppingItem, checked: true } });
    });

    await vi.waitFor(() => expect(offlineService.pendingCount()).toBe(0));
    // Silent refresh after replay completes
    const refreshReq = httpMock.match('/api/v1/shopping-list');
    refreshReq.forEach((req) =>
      req.flush({ status: 'success', data: [{ ...mockShoppingItem, checked: true }] }),
    );
  });

  it('queues checkoff mutation when PUT fails with network error status 0', () => {
    service.toggleItem('sl-1');

    const req = httpMock.expectOne('/api/v1/shopping-list/sl-1');
    req.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    expect(service.items()[0].checked).toBe(true);
    expect(offlineService.pendingCount()).toBe(1);
  });

  it('queues quick_add when offline and replays on reconnect', async () => {
    setNavigatorOnline(false);
    window.dispatchEvent(new Event('offline'));

    service.addItem({ name: 'Baguette', category: 'Bakery', quantity: 1, unit: 'loaf' });
    httpMock.expectNone('/api/v1/shopping-list');
    expect(service.items().some((i) => i.name === 'Baguette' && i.id.startsWith('offline-'))).toBe(
      true,
    );
    expect(offlineService.pendingCount()).toBe(1);

    setNavigatorOnline(true);
    window.dispatchEvent(new Event('online'));

    await vi.waitFor(() => {
      const req = httpMock.expectOne('/api/v1/shopping-list');
      expect(req.request.method).toBe('POST');
      req.flush({
        status: 'success',
        data: { ...mockShoppingItem, id: 'sl-server-2', name: 'Baguette', category: 'Bakery' },
      });
    });

    await vi.waitFor(() => expect(offlineService.pendingCount()).toBe(0));
    const refreshReq = httpMock.match('/api/v1/shopping-list');
    refreshReq.forEach((req) =>
      req.flush({
        status: 'success',
        data: [
          mockShoppingItem,
          { ...mockShoppingItem, id: 'sl-server-2', name: 'Baguette', category: 'Bakery' },
        ],
      }),
    );
    expect(service.items().some((i) => i.id === 'sl-server-2')).toBe(true);
  });

  it('connects to SSE stream with auth headers, refreshes on remote event, and aborts on disconnect', async () => {
    const encoder = new TextEncoder();
    let streamController!: { enqueue: (chunk: Uint8Array) => void; close: () => void };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
    });
    let capturedSignal: AbortSignal | undefined;

    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return Promise.resolve({
        ok: true,
        status: 200,
        body,
      } as unknown as Response);
    });
    vi.stubGlobal('fetch', fetchMock);

    const disconnect = service.connectStream();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/shopping-list/stream');
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer test-jwt');
    expect(headers['X-Kitchen-Id']).toBe('kitchen-1');

    // Initial connected event should NOT trigger refetch
    streamController.enqueue(encoder.encode('event: connected\ndata: {"type":"connected"}\n\n'));
    await Promise.resolve();
    httpMock.expectNone('/api/v1/shopping-list');

    // Remote mutation event SHOULD trigger silent refetch
    streamController.enqueue(
      encoder.encode(
        'event: shopping_list_updated\ndata: {"type":"created","updatedAt":"2026-12-12T10:00:00Z"}\n\n',
      ),
    );

    await vi.waitFor(() => {
      const refetchReq = httpMock.expectOne('/api/v1/shopping-list');
      refetchReq.flush({
        status: 'success',
        data: [mockShoppingItem, { ...mockShoppingItem, id: 'sl-9', name: 'Apples' }],
      });
    });

    expect(service.items().length).toBe(2);

    disconnect();
    streamController.close();
    expect(capturedSignal?.aborted).toBe(true);
  });
});
