import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import { UnitType } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { MediaService } from '@services/media.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { ItemDetailPageComponent } from './item-detail-page.component';

describe('ItemDetailPageComponent', () => {
  let fixture: ComponentFixture<ItemDetailPageComponent>;
  let component: ItemDetailPageComponent;
  let paramMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let activeKitchen: ReturnType<typeof signal<{ id: string; name: string } | null>>;
  let mockItemService: {
    getIngredientItemById: ReturnType<typeof vi.fn>;
    removeIngredientItem: ReturnType<typeof vi.fn>;
  };
  let mockIngredientService: { getIngredientById: ReturnType<typeof vi.fn> };
  let mockShoppingListService: {
    createItem: ReturnType<typeof vi.fn>;
    loadItemsFromBackend: ReturnType<typeof vi.fn>;
  };
  let mockStoreService: {
    getStores: ReturnType<typeof vi.fn>;
  };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showInfo: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };
  let mockConfirmDialog: { confirm: ReturnType<typeof vi.fn> };
  let router: Router;

  const baseUnit = {
    id: 1,
    name: 'Gram',
    shortName: 'g',
    type: UnitType.Weight,
    toBaseFactor: 1,
  };

  const baseItem: IngredientItem = {
    id: 'item-1',
    ingredientId: 'ing-1',
    name: 'Organic Baby Spinach',
    quantity: 200,
    unit: baseUnit,
    location: { id: 3, name: 'Fridge' },
    purchaseDate: new Date('2026-12-20T12:00:00Z'),
    openedDate: new Date('2026-12-22T12:00:00Z'),
    expirationDate: new Date('2026-12-30T12:00:00Z'),
    notes: 'Keep sealed in crisper drawer.',
    photoId: 'photo-1',
    photoUrl: '/api/v1/media/photo-1',
    createdBy: { id: 'u1', username: 'alice' },
    updatedAt: new Date('2026-12-23T12:00:00Z'),
  };

  const baseIngredient: Ingredient = {
    id: 'ing-1',
    name: 'Baby Spinach',
    defaultUnit: baseUnit,
    ingredientGroup: { id: 5, name: 'Vegetables' },
  };

  beforeEach(async () => {
    paramMap$ = new BehaviorSubject(convertToParamMap({ id: 'item-1' }));
    activeKitchen = signal({ id: 'k1', name: 'Home Kitchen' });
    mockItemService = {
      getIngredientItemById: vi.fn().mockReturnValue(of(baseItem)),
      removeIngredientItem: vi.fn().mockReturnValue(of(undefined)),
    };
    mockIngredientService = {
      getIngredientById: vi.fn().mockReturnValue(of(baseIngredient)),
    };
    mockShoppingListService = {
      createItem: vi.fn().mockReturnValue(of({ id: 'shop-1' })),
      loadItemsFromBackend: vi.fn(),
    };
    mockStoreService = {
      getStores: vi.fn().mockReturnValue(
        of([
          { id: 's1', name: 'Costco', archived: false },
          { id: 's2', name: 'Old Store', archived: true },
        ]),
      ),
    };
    mockToastService = {
      showSuccess: vi.fn(),
      showInfo: vi.fn(),
      showError: vi.fn(),
    };
    mockConfirmDialog = {
      confirm: vi.fn().mockResolvedValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [
        ItemDetailPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: paramMap$.value },
          },
        },
        { provide: AuthService, useValue: { activeKitchen } },
        { provide: ItemService, useValue: mockItemService },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: ShoppingListService, useValue: mockShoppingListService },
        { provide: StoreService, useValue: mockStoreService },
        { provide: ToastService, useValue: mockToastService },
        { provide: ConfirmDialogService, useValue: mockConfirmDialog },
        {
          provide: MediaService,
          useValue: { getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)) },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(ItemDetailPageComponent);
    component = fixture.componentInstance;
  });

  it('shows a loading skeleton before data resolves', () => {
    const pending = new Subject<IngredientItem>();
    mockItemService.getIngredientItemById.mockReturnValue(pending);
    fixture.detectChanges();

    expect(component.state()).toBe('loading');
    expect((fixture.nativeElement as HTMLElement).querySelector('pantry-skeleton')).not.toBeNull();
  });

  it('renders item summary, freshness, shelf-life progress, dates, links, and notes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'));
    try {
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;

      expect(component.state()).toBe('ready');
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('Organic Baby Spinach');
      expect(root.textContent).toContain('200');
      expect(root.textContent).toContain('g');
      expect(root.textContent).toContain('Fridge');
      expect(root.textContent).toContain('Baby Spinach');
      expect(root.textContent).toContain('Vegetables');
      expect(root.textContent).toContain('Keep sealed in crisper drawer.');
      expect(root.textContent).toContain('alice');
      expect(root.querySelector('[role="progressbar"]')).not.toBeNull();

      const editLink = root.querySelector(
        'header a[aria-label="Edit ingredient item"]',
      ) as HTMLAnchorElement | null;
      expect(editLink?.getAttribute('href')).toBe(
        '/inventory/items/item-1/edit?returnTo=%2Finventory%2Fitems%2Fitem-1',
      );
      expect(editLink?.textContent?.trim()).toBe('');
      expect(editLink?.className).toContain('btn-icon');
      expect(editLink?.className).toContain('!border-transparent');

      const headerDeleteBtn = root.querySelector(
        'header button[aria-label="Delete"]',
      ) as HTMLButtonElement | null;
      expect(headerDeleteBtn?.textContent?.trim()).toBe('');
      expect(headerDeleteBtn?.className).toContain('btn-icon');
      expect(headerDeleteBtn?.className).toContain('!border-transparent');
      expect(root.querySelector('a[href="/inventory/ingredients/ing-1"]')).not.toBeNull();
      expect(root.querySelector('a[href="/inventory/items?locationId=3"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the image lightbox when clicking the photo and omits the photo card when absent', () => {
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const photoBtn = root.querySelector('button.cursor-zoom-in') as HTMLButtonElement | null;
    expect(photoBtn).not.toBeNull();

    photoBtn!.click();
    fixture.detectChanges();
    expect(component.lightboxVisible()).toBe(true);
    expect(component.lightboxSrc()).toBe('/api/v1/media/photo-1');
    expect(component.lightboxTitle()).toBe('Organic Baby Spinach');

    mockItemService.getIngredientItemById.mockReturnValue(
      of({ ...baseItem, photoId: null, photoUrl: null }),
    );
    component.retry();
    fixture.detectChanges();
    expect(root.querySelector('button.cursor-zoom-in')).toBeNull();
  });

  it('handles 404 not-found, retryable errors, and no-kitchen states', () => {
    mockItemService.getIngredientItemById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    fixture.detectChanges();
    expect(component.state()).toBe('not-found');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Ingredient item not found',
    );

    mockItemService.getIngredientItemById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    component.retry();
    fixture.detectChanges();
    expect(component.state()).toBe('error');

    mockItemService.getIngredientItemById.mockReturnValue(of(baseItem));
    component.retry();
    fixture.detectChanges();
    expect(component.state()).toBe('ready');

    activeKitchen.set(null);
    fixture.detectChanges();
    expect(component.state()).toBe('no-kitchen');
  });

  it('opens a pre-filled shopping list dialog instead of adding directly and submits edited details', () => {
    fixture.detectChanges();
    const headerAddBtn = (fixture.nativeElement as HTMLElement).querySelector(
      '.page-header button[aria-label="Add to shopping list"]',
    ) as HTMLButtonElement | null;
    expect(headerAddBtn).not.toBeNull();
    expect(headerAddBtn?.textContent?.trim()).toBe('');
    expect(headerAddBtn?.className).toContain('btn-icon');
    expect(headerAddBtn?.className).toContain('!border-transparent');

    headerAddBtn!.click();
    fixture.detectChanges();

    expect(mockShoppingListService.createItem).not.toHaveBeenCalled();
    expect(component.displayShoppingDialog()).toBe(true);
    expect(component.shoppingName()).toBe('Organic Baby Spinach');
    expect(component.shoppingQuantity()).toBe(200);
    expect(component.shoppingUnit()).toBe('g');
    expect(component.stores()).toEqual([{ id: 's1', name: 'Costco', archived: false }]);

    component.shoppingName.set('Baby Spinach Bag');
    component.shoppingQuantity.set(2);
    component.shoppingUnit.set('bags');
    component.shoppingEstimatedPrice.set(4.99);
    component.selectedStore.set({ id: 's1', name: 'Costco', archived: false });
    component.addToShoppingList();

    expect(mockShoppingListService.createItem).toHaveBeenCalledWith({
      ingredientId: 'ing-1',
      name: 'Baby Spinach Bag',
      category: 'Vegetables',
      quantity: 2,
      unit: 'bags',
      estimatedPrice: 4.99,
      storeId: 's1',
      storeName: 'Costco',
      source: 'manual',
    });
    expect(mockShoppingListService.loadItemsFromBackend).toHaveBeenCalled();
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(component.addedToShoppingList()).toBe(true);
    expect(component.displayShoppingDialog()).toBe(false);
  });

  it('handles 409 duplicates by closing the dialog and keeps it open on other errors', () => {
    fixture.detectChanges();
    component.openShoppingListDialog();

    mockShoppingListService.createItem.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 409 })),
    );
    component.addToShoppingList();
    expect(mockToastService.showInfo).toHaveBeenCalled();
    expect(component.addedToShoppingList()).toBe(true);
    expect(component.displayShoppingDialog()).toBe(false);

    component.addedToShoppingList.set(false);
    component.openShoppingListDialog();
    mockShoppingListService.createItem.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    component.addToShoppingList();
    expect(mockToastService.showError).toHaveBeenCalled();
    expect(component.displayShoppingDialog()).toBe(true);
    expect(component.shoppingDialogError()).toBeTruthy();
  });

  it('deletes the item after confirmation and navigates back to ingredient items', async () => {
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture.detectChanges();

    mockConfirmDialog.confirm.mockResolvedValueOnce(false);
    await component.deleteItem();
    expect(mockItemService.removeIngredientItem).not.toHaveBeenCalled();

    mockConfirmDialog.confirm.mockResolvedValueOnce(true);
    await component.deleteItem();
    expect(mockConfirmDialog.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ destructive: true }),
    );
    expect(mockItemService.removeIngredientItem).toHaveBeenCalledWith(baseItem);
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(navSpy).toHaveBeenCalledWith(['/inventory/items']);
  });
});
