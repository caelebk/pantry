import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { UnitType } from '@models/unit.model';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { RecipeService } from '@services/recipe.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { HomeComponent } from './home.component';

describe('HomeComponent', () => {
  let component: HomeComponent;
  let mockItemService: {
    getItems: ReturnType<typeof vi.fn>;
    removeItem?: ReturnType<typeof vi.fn>;
  };
  const mockAuthService = {
    activeKitchen: signal<{ id: string; name: string } | null>({ id: 'k1', name: 'Chef Central' }),
  };

  beforeEach(() => {
    mockAuthService.activeKitchen.set({ id: 'k1', name: 'Chef Central' });
    mockItemService = { getItems: vi.fn().mockReturnValue(of([])) };
    const mockRecipeService = { getAvailableRecipes: vi.fn().mockReturnValue(of([])) };
    const mockLocationService = { getLocations: vi.fn().mockReturnValue(of([])) };
    const mockToastService = { showSuccess: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ItemService, useValue: mockItemService },
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: LocationService, useValue: mockLocationService },
        { provide: ToastService, useValue: mockToastService },
        { provide: AuthService, useValue: mockAuthService },
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation(
      {
        home: {
          myKitchen: 'My kitchen',
          overview: {
            expiredCallout: 'Expired stock: {{ count }}',
            expiredDescription: 'Review expired stock and update your inventory.',
            reviewExpired: 'Review expired items',
            soonCallout: 'Expiring soon: {{ count }}',
            soonDescription:
              'These ingredient items expire within seven days. Plan your next meal.',
          },
          recipe: {
            browseAll: 'Browse recipes',
          },
          removeConfirm: { title: 'Remove item', message: 'Remove "{{ name }}" from inventory?' },
        },
      },
      'en',
    );

    component = TestBed.runInInjectionContext(() => new HomeComponent());
  });

  it('should create home component and display active kitchen name', () => {
    expect(component).toBeTruthy();
    expect(component.totalItemsCount()).toBe(0);
    expect(component.kitchenName()).toBe('Chef Central');
  });

  it('should fallback to default kitchen name if active kitchen is null', () => {
    mockAuthService.activeKitchen.set(null);
    expect(component.kitchenName()).toBe('My kitchen');
  });

  it('distinguishes load failure from a first-use kitchen and supports retry', () => {
    mockItemService.getItems.mockReturnValue(throwError(() => new Error('offline')));
    component.fetchData();
    expect(component.loadFailed()).toBe(true);
    expect(component.isLoading()).toBe(false);
    mockItemService.getItems.mockReturnValue(of([]));
    component.fetchData();
    expect(component.loadFailed()).toBe(false);
    expect(component.totalItemsCount()).toBe(0);
  });

  it('removes an item only after the confirm dialog resolves true', async () => {
    const confirmDialog = TestBed.inject(ConfirmDialogService);
    const confirmSpy = vi.spyOn(confirmDialog, 'confirm');
    mockItemService.removeItem = vi.fn().mockReturnValue(of(undefined));
    const target = { id: 'a', name: 'Milk' } as Item;

    confirmSpy.mockResolvedValueOnce(false);
    await component.onRemoveItem(target);
    expect(mockItemService.removeItem).not.toHaveBeenCalled();

    confirmSpy.mockResolvedValueOnce(true);
    await component.onRemoveItem(target);
    expect(confirmSpy).toHaveBeenLastCalledWith(expect.objectContaining({ destructive: true }));
    expect(mockItemService.removeItem).toHaveBeenCalledWith(target);
  });

  it('uses the canonical stock routes', () => {
    const navigateSpy = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.onNavigateToAddItem();
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/items/new']);
    component.onNavigateToInventory();
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('limits the Home attention window to seven days', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
    mockItemService.getItems.mockReturnValue(
      of([
        { id: 'soon', expirationDate: new Date('2026-10-09T12:00:00Z') },
        { id: 'later', expirationDate: new Date('2026-10-13T12:00:00Z') },
      ] as Item[]),
    );
    component.fetchData();
    expect(component.soonToExpireItems().map((item) => item.id)).toEqual(['soon']);
    vi.useRealTimers();
  });

  it('renders expired alert without a Review expired items button', () => {
    const expiredItem: Item = {
      id: 'exp-1',
      name: 'Baby spinach',
      quantity: 1,
      unit: { id: 1, name: 'bunch', shortName: 'bunch', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 1, name: 'Fridge' },
      purchaseDate: new Date('2020-01-01'),
      expirationDate: new Date('2020-01-02'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([expiredItem]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const alert = element.querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('Expired stock: 1');
    const buttons = Array.from(alert?.querySelectorAll('button') ?? []);
    expect(buttons.some((btn) => btn.textContent?.includes('Review expired items'))).toBe(false);
    expect(buttons).toHaveLength(0);
  });

  it('keeps the Browse recipes button in the alert when only expiring soon items exist', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
    const soonItem: Item = {
      id: 'soon-1',
      name: 'Greek yogurt',
      quantity: 1,
      unit: { id: 1, name: 'cup', shortName: 'cup', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 1, name: 'Fridge' },
      purchaseDate: new Date('2026-10-01T12:00:00Z'),
      expirationDate: new Date('2026-10-05T12:00:00Z'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([soonItem]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const alert = (fixture.nativeElement as HTMLElement).querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('Expiring soon: 1');
    const buttons = Array.from(alert?.querySelectorAll('button') ?? []);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain('Browse recipes');
    vi.useRealTimers();
  });

  it('stretches the stock and recipes columns to equal height', () => {
    const expiredItem: Item = {
      id: 'exp-1',
      name: 'Baby spinach',
      quantity: 1,
      unit: { id: 1, name: 'bunch', shortName: 'bunch', type: UnitType.Count, toBaseFactor: 1 },
      location: { id: 1, name: 'Fridge' },
      purchaseDate: new Date('2020-01-01'),
      expirationDate: new Date('2020-01-02'),
      notes: '',
    };
    mockItemService.getItems.mockReturnValue(of([expiredItem]));

    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const grid = root.querySelector('.lg\\:grid-cols-2');
    expect(grid?.classList.contains('items-stretch')).toBe(true);
    expect(grid?.classList.contains('items-start')).toBe(false);
    const recipesContainer = root.querySelector('pantry-cookable-recipes-container');
    expect(recipesContainer?.classList.contains('h-full')).toBe(true);
  });
});
