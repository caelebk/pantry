import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { MediaService } from '@services/media.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { ConfirmationService } from 'primeng/api';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { InventoryComponent } from './inventory.component';

import { UnitType } from '@models/unit.model';

describe('InventoryComponent', () => {
  let component: InventoryComponent;
  let fixture: ComponentFixture<InventoryComponent>;
  let mockItemService: jasmine.SpyObj<ItemService>;
  let mockShoppingListService: jasmine.SpyObj<ShoppingListService>;
  let ingredients$: Subject<Ingredient[]>;
  let confirmSpy: jasmine.Spy;

  const daysFromToday = (days: number): Date => new Date(Date.now() + days * 86_400_000);

  const mockItem1: Item = {
    id: '123e4567-e89b-12d3-a456-426614174001',
    name: 'Milk',
    quantity: 2,
    unit: { id: 1, name: 'Liters', shortName: 'L', type: UnitType.Volume, toBaseFactor: 1 },
    purchaseDate: daysFromToday(-30),
    expirationDate: daysFromToday(60),
    location: { id: 1, name: 'Fridge' },
    notes: '',
  };

  const mockItem2: Item = {
    id: '123e4567-e89b-12d3-a456-426614174002',
    name: 'Expired Cheese',
    quantity: 1,
    unit: { id: 2, name: 'Pounds', shortName: 'lbs', type: UnitType.Weight, toBaseFactor: 1 },
    purchaseDate: daysFromToday(-60),
    expirationDate: daysFromToday(-30),
    location: { id: 1, name: 'Fridge' },
    notes: '',
  };

  const mockItemEmpty: Item = {
    id: '123e4567-e89b-12d3-a456-426614174003',
    name: 'Empty Eggs',
    quantity: 0,
    unit: { id: 3, name: 'Pieces', shortName: 'pcs', type: UnitType.Count, toBaseFactor: 1 },
    purchaseDate: daysFromToday(-45),
    expirationDate: daysFromToday(-15),
    location: { id: 1, name: 'Fridge' },
    notes: '',
  };

  beforeEach(async () => {
    ingredients$ = new Subject<Ingredient[]>();
    confirmSpy = jasmine.createSpy('confirm').and.returnValue(Promise.resolve(true));
    mockItemService = jasmine.createSpyObj('ItemService', [
      'getItems',
      'addItem',
      'updateItem',
      'removeItem',
      'bulkClearStock',
      'bulkDeleteItems',
    ]);
    mockShoppingListService = jasmine.createSpyObj('ShoppingListService', [
      'addItem',
      'addMultipleItems',
    ]);

    mockItemService.getItems.and.returnValue(of([mockItem1, mockItem2, mockItemEmpty]));
    mockItemService.bulkClearStock.and.returnValue(of({ clearedCount: 1 }));
    mockItemService.bulkDeleteItems.and.returnValue(of({ deletedCount: 1 }));

    await TestBed.configureTestingModule({
      imports: [
        InventoryComponent,
        NoopAnimationsModule,
        TranslocoTestingModule.forRoot({
          langs: { en: {} },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ItemService, useValue: mockItemService },
        { provide: ShoppingListService, useValue: mockShoppingListService },
        {
          provide: ConfirmDialogService,
          useValue: { confirm: confirmSpy, confirmationService: new ConfirmationService() },
        },
        { provide: IngredientService, useValue: { getIngredients: () => ingredients$ } },
        { provide: IngredientGroupService, useValue: { getIngredientGroups: () => of([]) } },
        { provide: IngredientCategoryService, useValue: { getIngredientCategories: () => of([]) } },
        { provide: LocationService, useValue: { getLocations: () => of([]) } },
        { provide: UnitService, useValue: { getUnits: () => of([]) } },
        {
          provide: ToastService,
          useValue: { showSuccess: () => undefined, showError: () => undefined },
        },

        provideRouter([]),
        {
          provide: AuthService,
          useValue: { activeKitchen: jasmine.createSpy().and.returnValue('kitchen-1') },
        },
        {
          provide: MediaService,
          useValue: { getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)) },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(InventoryComponent);
    component = fixture.componentInstance;
    TestBed.flushEffects();
    fixture.detectChanges();
  });

  it('should create and load inventory items with status counts', () => {
    expect(component).toBeTruthy();
    expect(component.totalItemsCount).toBe(3);
    expect(component.outOfStockItemsCount).toBe(1);
    expect(component.expiredItemsCount).toBe(1);
  });

  it('marks the view for check when ingredients arrive after the items', () => {
    const markForCheck = vi.spyOn(component['cdr'], 'markForCheck');
    ingredients$.next([{ id: 'ing-1', name: 'Milk' } as Ingredient]);
    expect(markForCheck).toHaveBeenCalled();
    expect(component.getIngredientName('ing-1')).toBe('Milk');
  });

  it('should toggle item row selection correctly', () => {
    expect(component.isItemSelected(mockItem1.id)).toBeFalse();
    component.toggleSelectItem(mockItem1.id);
    expect(component.isItemSelected(mockItem1.id)).toBeTrue();

    component.clearSelection();
    expect(component.selectedItemIds().size).toBe(0);
  });

  it('should toggle select all visible items', () => {
    component.toggleSelectAllVisible();
    expect(component.isAllVisibleSelected()).toBeTrue();
    expect(component.selectedItemIds().size).toBe(3);

    component.toggleSelectAllVisible();
    expect(component.selectedItemIds().size).toBe(0);
  });

  it('should filter items by out_of_stock status filter', () => {
    component.setStatusFilter('out_of_stock');
    expect(component.filteredItems.length).toBe(1);
    expect(component.filteredItems[0].name).toBe('Empty Eggs');
  });

  it('should filter items by selectedIngredientId and reset cleanly', () => {
    const milkA = { ...mockItem1, id: 'item-a', name: 'Whole Milk', ingredientId: 'ing-milk' };
    const milkB = { ...mockItem1, id: 'item-b', name: 'Skim Milk', ingredientId: 'ing-milk' };
    const cheese = { ...mockItem2, id: 'item-c', name: 'Cheddar', ingredientId: 'ing-cheese' };
    component.items = [milkA, milkB, cheese];
    ingredients$.next([
      { id: 'ing-milk', name: 'Milk' } as Ingredient,
      { id: 'ing-cheese', name: 'Cheese' } as Ingredient,
    ]);
    fixture.detectChanges();

    expect(component.ingredientSelectOptions().map((o) => o.name)).toEqual([
      'inventoryTable.allIngredients',
      'Cheese',
      'Milk',
    ]);

    component.selectedIngredientId = 'ing-milk';
    expect(component.filteredItems.map((i) => i.id)).toEqual(['item-a', 'item-b']);

    component.resetFilters();
    expect(component.selectedIngredientId).toBeNull();
    expect(component.filteredItems.length).toBe(3);
  });

  it('renders a searchable ingredient filter select alongside the location filter', () => {
    const root = fixture.nativeElement as HTMLElement;
    const ingredientSelect = root.querySelector('[data-ingredient-filter]');
    expect(ingredientSelect).not.toBeNull();
    expect(ingredientSelect?.getAttribute('data-select-variant')).toBe('filter');
    expect(ingredientSelect?.classList.contains('min-w-0')).toBe(true);
    expect(ingredientSelect?.classList.contains('max-w-full')).toBe(true);
  });

  it('should correctly identify out of stock items', () => {
    expect(component.isOutOfStockItem(mockItemEmpty)).toBeTrue();
    expect(component.isOutOfStockItem(mockItem1)).toBeFalse();
  });

  it('should naturally sort out of stock items to the bottom of the table', () => {
    component.setStatusFilter('all');
    component.toggleSort('name');
    const items = component.filteredItems;

    expect(items.length).toBe(3);
    const lastItem = items[items.length - 1];
    expect(lastItem.id).toBe(mockItemEmpty.id);
    expect(lastItem.quantity).toBe(0);
  });

  it('should open restock dialog on quick restock and update quantity and purchaseDate on confirm', () => {
    mockItemService.updateItem.and.returnValue(of({} as IngredientItemDTO));
    component.toggleSelectItem(mockItemEmpty.id);
    component.onBulkRestock();

    expect(component.displayRestockModal()).toBeTrue();
    expect(component.restockItem()).toEqual(mockItemEmpty);
    expect(component.restockAmount()).toBe(1);

    component.onConfirmRestock();

    expect(mockItemService.updateItem).toHaveBeenCalledWith(
      jasmine.objectContaining({
        id: mockItemEmpty.id,
        quantity: 1,
        purchaseDate: jasmine.any(Date),
      }),
    );
    expect(component.displayRestockModal()).toBeFalse();
  });

  it('should open restock dialog on multi-item bulk restock and update all selected items', () => {
    mockItemService.updateItem.and.returnValue(of({} as IngredientItemDTO));
    component.toggleSelectItem(mockItem1.id);
    component.toggleSelectItem(mockItem2.id);
    component.onBulkRestock();

    expect(component.displayRestockModal()).toBeTrue();
    expect(component.restockItem()).toBeNull();
    expect(component.restockItems().length).toBe(2);

    component.onConfirmRestock();

    expect(mockItemService.updateItem).toHaveBeenCalledWith(
      jasmine.objectContaining({
        id: mockItem1.id,
        purchaseDate: jasmine.any(Date),
      }),
    );
    expect(mockItemService.updateItem).toHaveBeenCalledWith(
      jasmine.objectContaining({
        id: mockItem2.id,
        purchaseDate: jasmine.any(Date),
      }),
    );
    expect(component.displayRestockModal()).toBeFalse();
  });

  it('should support quick expiry presets in restock dialog', () => {
    component.setRestockExpiryDays(7);
    expect(component.restockExpirationDate()).toBeTruthy();

    component.clearRestockExpiry();
    expect(component.restockExpirationDate()).toBeNull();
  });

  it('computes expiry presets from the local date near midnight', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 5, 30, 23, 30));
      component.setRestockExpiryDays(3);
      expect(component.restockExpirationDate()).toEqual(new Date(2026, 6, 3));
    } finally {
      vi.useRealTimers();
    }
  });

  it('parses date-only strings as local calendar days and full timestamps via local getters', () => {
    const toLocalDate = (value: string) =>
      (component as unknown as { toLocalDate(v: string): Date }).toLocalDate(value);
    expect(toLocalDate('2026-07-03')).toEqual(new Date(2026, 6, 3));
    const timestamp = '2026-07-03T23:30:00.000Z';
    const local = new Date(timestamp);
    expect(toLocalDate(timestamp)).toEqual(
      new Date(local.getFullYear(), local.getMonth(), local.getDate()),
    );
  });

  it('should add single item to shopping list', () => {
    component.onAddToShoppingList(mockItem1);
    expect(mockShoppingListService.addItem).toHaveBeenCalledWith({
      name: 'Milk',
      category: 'Pantry Restock',
      quantity: 1,
      unit: 'L',
      source: 'low_stock',
    });
  });

  it('should execute bulk add to shopping list for selected items', () => {
    component.toggleSelectItem(mockItem1.id);
    component.toggleSelectItem(mockItem2.id);

    component.onBulkAddToShoppingList();

    expect(mockShoppingListService.addMultipleItems).toHaveBeenCalledWith(
      jasmine.arrayContaining([
        jasmine.objectContaining({ name: 'Milk' }),
        jasmine.objectContaining({ name: 'Expired Cheese' }),
      ]),
    );
    expect(component.selectedItemIds().size).toBe(0);
  });

  it('should toggle showScrollTopButton based on scroll threshold (300px)', () => {
    expect(component.showScrollTopButton).toBeFalse();

    Object.defineProperty(window, 'scrollY', { value: 350, writable: true });
    window.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(component.showScrollTopButton).toBeTrue();

    Object.defineProperty(window, 'scrollY', { value: 100, writable: true });
    window.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(component.showScrollTopButton).toBeFalse();
  });

  it('should show inventory items in the table without a view toggle', () => {
    expect(fixture.nativeElement.querySelector('table')).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(3);
    expect(fixture.nativeElement.querySelector('pantry-item-card')).toBeNull();
    expect(fixture.nativeElement.querySelector('[title="Grid Cards View"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[title="Table View"]')).toBeNull();
  });

  it('keeps header buttons single-line and uses consistent row padding', () => {
    const root = fixture.nativeElement as HTMLElement;
    const headers = Array.from(root.querySelectorAll('thead th'));
    for (const th of headers) {
      expect(th.getAttribute('scope')).toBe('col');
      const sortBtn = th.querySelector('button');
      if (sortBtn) {
        expect(th.classList.contains('py-1')).toBe(true);
        expect(sortBtn.classList.contains('whitespace-nowrap')).toBe(true);
      }
    }

    const row = root.querySelector('tbody tr') as HTMLElement;
    const cells = Array.from(row.querySelectorAll('td'));
    for (const cell of cells.slice(1)) {
      expect(cell.classList.contains('py-3')).toBe(true);
    }
  });

  it('aligns filter bar select sizing and overlay styling with the ingredients catalog', () => {
    const root = fixture.nativeElement as HTMLElement;
    const select = root.querySelector('p-select[data-select-variant="filter"]');
    expect(select?.classList.contains('min-w-0')).toBe(true);
    expect(select?.classList.contains('max-w-full')).toBe(true);
    expect(select?.parentElement?.classList.contains('min-w-0')).toBe(true);
  });

  it('should confirm destructively before bulk deleting selected items', async () => {
    component.toggleSelectItem(mockItem1.id);
    await component.onBulkDelete();

    expect(confirmSpy).toHaveBeenCalledWith(jasmine.objectContaining({ destructive: true }));
    expect(mockItemService.bulkDeleteItems).toHaveBeenCalledWith([mockItem1.id]);
  });

  it('should not bulk delete when the confirmation is declined', async () => {
    confirmSpy.and.returnValue(Promise.resolve(false));
    component.toggleSelectItem(mockItem1.id);
    await component.onBulkDelete();

    expect(mockItemService.bulkDeleteItems).not.toHaveBeenCalled();
    expect(component.selectedItemIds().size).toBe(1);
  });

  it('should show an error state with retry when items fail to load', () => {
    mockItemService.getItems.and.returnValue(throwError(() => new Error('offline')));
    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeTrue();
    expect(fixture.nativeElement.querySelector('pantry-empty-state')).toBeTruthy();

    mockItemService.getItems.and.returnValue(of([mockItem1]));
    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeFalse();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('should keep the exact Date emitted by the datepicker as the bound model', () => {
    const picked = new Date(2026, 8, 5);
    component.onRestockExpirationChange(picked);
    expect(component.restockExpirationDate()).toBe(picked);
    expect(component.restockExpirationDate()).toBe(component.restockExpirationDate());
    component.onRestockExpirationChange(null);
    expect(component.restockExpirationDate()).toBeNull();
  });

  it('should send the local date of the picked expiry on confirm', () => {
    mockItemService.updateItem.and.returnValue(of({} as IngredientItemDTO));
    component.openRestockDialog(mockItem1);
    component.onRestockExpirationChange(new Date(2026, 8, 5, 23, 30));
    component.onConfirmRestock();
    expect(mockItemService.updateItem).toHaveBeenCalledWith(
      jasmine.objectContaining({ expirationDate: new Date(2026, 8, 5) }),
    );
  });

  it('renders a trailing pi-image icon button instead of row thumbnails when an item has a photo', () => {
    mockItemService.getItems.and.returnValue(
      of([
        {
          ...mockItem1,
          photoId: 'item-photo-7',
          photoUrl: '/api/v1/media/item-photo-7',
        },
        mockItem2,
      ]),
    );
    component.retryLoad();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('tbody tr pantry-auth-image')).toBeNull();
    const buttons = fixture.nativeElement.querySelectorAll(
      'tbody tr button.btn-icon-sm',
    ) as NodeListOf<HTMLButtonElement>;
    expect(buttons.length).toBe(1);
    expect(buttons[0].querySelector('i.pi-image')).not.toBeNull();
  });

  it('opens the image lightbox when clicking the trailing photo icon without triggering row navigation', () => {
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate');
    mockItemService.getItems.and.returnValue(
      of([
        {
          ...mockItem1,
          photoId: 'item-photo-7',
          photoUrl: '/api/v1/media/item-photo-7',
        },
      ]),
    );
    component.retryLoad();
    fixture.detectChanges();

    const tablePhotoBtn = fixture.nativeElement.querySelector(
      'tbody tr button.btn-icon-sm',
    ) as HTMLButtonElement;
    const mobilePhotoBtn = fixture.nativeElement.querySelector(
      'ul.md\\:hidden li button.btn-icon-sm',
    ) as HTMLButtonElement;

    expect(tablePhotoBtn).not.toBeNull();
    expect(mobilePhotoBtn).not.toBeNull();

    tablePhotoBtn.click();
    fixture.detectChanges();

    expect(component.lightboxVisible()).toBeTrue();
    expect(component.lightboxSrc()).toBe('/api/v1/media/item-photo-7');
    expect(component.lightboxTitle()).toBe('Milk');
    expect(component.lightboxCaption()).toBe('Fridge · 2 L');
    expect(navSpy).not.toHaveBeenCalled();

    component.lightboxVisible.set(false);
    mobilePhotoBtn.click();
    fixture.detectChanges();

    expect(component.lightboxVisible()).toBeTrue();
    expect(navSpy).not.toHaveBeenCalled();
  });

  it('renders mobile stacked cards with 42px touch targets and removes dead add-item dialog', () => {
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('pantry-add-item-form')).toBeNull();

    const tableWrapper = root.querySelector('table')?.parentElement;
    expect(tableWrapper?.classList.contains('hidden')).toBe(true);
    expect(tableWrapper?.classList.contains('md:block')).toBe(true);

    const mobileCards = root.querySelectorAll('ul.md\\:hidden > li');
    expect(mobileCards.length).toBe(3);

    const firstCard = mobileCards[0] as HTMLElement;
    const editLink = firstCard.querySelector('a.btn-icon') as HTMLAnchorElement;
    const deleteBtn = firstCard.querySelector('button.btn-icon') as HTMLButtonElement;
    expect(editLink).not.toBeNull();
    expect(editLink.getAttribute('href')).toBe(
      `/inventory/items/${component.displayedItems[0].id}/edit`,
    );
    expect(deleteBtn).not.toBeNull();
  });

  it('applies locationId query param to selectedLocationId filter', async () => {
    await TestBed.inject(Router).navigate([], { queryParams: { locationId: '1' } });
    fixture.detectChanges();
    expect(component.selectedLocationId).toBe(1);
  });

  it('opens the item overview page when clicking an item row or name link', () => {
    const navSpy = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const root = fixture.nativeElement as HTMLElement;
    const item = component.displayedItems[0];

    const nameLink = root.querySelector(`table tbody tr a[href="/inventory/items/${item.id}"]`);
    expect(nameLink).not.toBeNull();

    const row = root.querySelector('table tbody tr') as HTMLTableRowElement;
    row.click();
    expect(navSpy).toHaveBeenCalledWith(['/inventory/items', item.id]);
  });

  it('omits Added by metadata from rows and renders connected ingredient as a clickable primary badge link', () => {
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const navByUrlSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    component.ingredients = [{ id: 'ing-1', name: 'Milk' }];
    component.items = component.items.map((entry, idx) =>
      idx === 0
        ? {
            ...entry,
            ingredientId: 'ing-1',
            createdBy: { id: 'u1', username: 'alice' },
          }
        : entry,
    );
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const tbodyText = root.querySelector('table tbody')?.textContent ?? '';
    expect(tbodyText).not.toContain('Added by');

    const ingLink = root.querySelector(
      'table tbody tr a[href="/inventory/ingredients/ing-1"]',
    ) as HTMLAnchorElement | null;
    expect(ingLink).not.toBeNull();
    expect(ingLink?.querySelector('pantry-badge')?.getAttribute('variant')).toBe('primary');

    ingLink!.click();
    expect(navSpy).not.toHaveBeenCalled();
    expect(navByUrlSpy).toHaveBeenCalled();
  });
});
