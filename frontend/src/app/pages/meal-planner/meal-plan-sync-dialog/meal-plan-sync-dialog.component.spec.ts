import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import {
  MealPlanShoppingDiffResponse,
  MealPlanSyncShoppingListResponse,
} from '@models/meal-plan-sync.model';
import { Store } from '@models/store.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { MealPlanSyncDialogComponent } from './meal-plan-sync-dialog.component';

describe('MealPlanSyncDialogComponent', () => {
  let fixture: ComponentFixture<MealPlanSyncDialogComponent>;
  let component: MealPlanSyncDialogComponent;

  let mockMealPlannerService: {
    todayDate: ReturnType<typeof signal<string>>;
    getShoppingDiff: ReturnType<typeof vi.fn>;
    syncToShoppingList: ReturnType<typeof vi.fn>;
  };
  let mockStoreService: { getStores: ReturnType<typeof vi.fn> };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
    showInfo: ReturnType<typeof vi.fn>;
  };

  const sampleStores: Store[] = [
    { id: 'store-2', name: 'Costco', archived: false },
    { id: 'store-1', name: "Trader Joe's", archived: false },
    { id: 'store-old', name: 'Archived Mart', archived: true },
  ];

  const sampleDiff: MealPlanShoppingDiffResponse = {
    startDate: '2026-12-07',
    endDate: '2026-12-13',
    mealPlanCount: 3,
    items: [
      {
        ingredientId: 'ing-1',
        ingredientName: 'Flour',
        ingredientGroupId: 1,
        ingredientGroupName: 'Baking',
        unitId: 1,
        unitName: 'gram',
        unitShortName: 'g',
        requiredQuantity: 1000,
        onHandQuantity: 200,
        alreadyOnListQuantity: 300,
        missingQuantity: 500,
        suggestedStoreId: 'store-1',
      },
      {
        ingredientId: 'ing-2',
        ingredientName: 'Eggs',
        ingredientGroupId: 2,
        ingredientGroupName: 'Dairy',
        unitId: 3,
        unitName: 'piece',
        unitShortName: 'pc',
        requiredQuantity: 6,
        onHandQuantity: 0,
        alreadyOnListQuantity: 0,
        missingQuantity: 6,
        suggestedStoreId: null,
      },
    ],
  };

  beforeEach(() => {
    mockMealPlannerService = {
      todayDate: signal('2026-12-09'),
      getShoppingDiff: vi.fn(() => of(sampleDiff)),
      syncToShoppingList: vi.fn(),
    };
    mockStoreService = {
      getStores: vi.fn(() => of(sampleStores)),
    };
    mockToastService = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
      showInfo: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        MealPlanSyncDialogComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: MealPlannerService, useValue: mockMealPlannerService },
        { provide: StoreService, useValue: mockStoreService },
        { provide: ToastService, useValue: mockToastService },
      ],
    });

    fixture = TestBed.createComponent(MealPlanSyncDialogComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.componentRef.setInput('visible', false);
    fixture.detectChanges();
    fixture.destroy();
  });

  const openDialog = (start = '2026-12-07', end = '2026-12-13') => {
    fixture.componentRef.setInput('initialStartDate', start);
    fixture.componentRef.setInput('initialEndDate', end);
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
  };

  it('loads net diff and active stores when opened for the displayed week', () => {
    openDialog();

    expect(mockMealPlannerService.getShoppingDiff).toHaveBeenCalledWith(
      '2026-12-07',
      '2026-12-13',
      false,
    );
    expect(mockStoreService.getStores).toHaveBeenCalledTimes(1);
    expect(component.stores().map((s) => s.id)).toEqual(['store-2', 'store-1']);
    expect(component.rows().length).toBe(2);
    expect(component.rows()[0].storeId).toBe('store-1');
    expect(document.body.textContent).toContain('Sync meal plan to shopping list');
    expect(document.body.textContent).toContain('Flour');
    expect(document.body.textContent).toContain('Eggs');
    expect(document.body.textContent).toContain('Need 1,000 g · On hand 200 · On list 300');
  });

  it('renders empty state when everything is already covered', () => {
    mockMealPlannerService.getShoppingDiff.mockReturnValue(
      of({
        startDate: '2026-12-07',
        endDate: '2026-12-13',
        mealPlanCount: 2,
        items: [],
      }),
    );

    openDialog();

    expect(component.rows().length).toBe(0);
    expect(document.body.textContent).toContain('Everything is covered');
    expect(document.body.textContent).toContain(
      'Your current stock and shopping list already cover all ingredients planned for these dates.',
    );
  });

  it('validates date range and reloads diff when dates or includeCooked change', () => {
    openDialog();
    mockMealPlannerService.getShoppingDiff.mockClear();

    // Invalid range: end before start -> shows error and does not call API
    component.onEndDateChange(new Date(2026, 11, 5));
    fixture.detectChanges();
    expect(component.dateRangeError()).toBe('End date must be on or after start date.');
    expect(mockMealPlannerService.getShoppingDiff).not.toHaveBeenCalled();

    // Fix range -> reloads diff
    component.onEndDateChange(new Date(2026, 11, 14));
    fixture.detectChanges();
    expect(component.dateRangeError()).toBe('');
    expect(mockMealPlannerService.getShoppingDiff).toHaveBeenCalledWith(
      '2026-12-07',
      '2026-12-14',
      false,
    );

    // Toggle includeCooked -> reloads diff
    component.onIncludeCookedChange(true);
    expect(mockMealPlannerService.getShoppingDiff).toHaveBeenCalledWith(
      '2026-12-07',
      '2026-12-14',
      true,
    );
  });

  it('submits only checked items with edited quantities and store selections, then closes', () => {
    const syncResponse: MealPlanSyncShoppingListResponse = {
      addedCount: 1,
      mergedCount: 0,
      items: [],
    };
    mockMealPlannerService.syncToShoppingList.mockReturnValue(of(syncResponse));

    const syncedSpy = vi.fn();
    const visibleSpy = vi.fn();
    component.synced.subscribe(syncedSpy);
    component.visibleChange.subscribe(visibleSpy);

    openDialog();

    // Deselect Flour, edit Eggs quantity and assign store
    component.toggleRow('ing-1', false);
    component.updateRowQuantity('ing-2', 12);
    component.updateRowStore('ing-2', 'store-2');
    fixture.detectChanges();

    expect(component.selectedCount()).toBe(1);
    component.confirmSync();
    fixture.detectChanges();

    expect(mockMealPlannerService.syncToShoppingList).toHaveBeenCalledWith([
      {
        name: 'Eggs',
        quantity: 12,
        ingredientId: 'ing-2',
        unitId: 3,
        unitName: 'pc',
        category: 'Dairy',
        storeId: 'store-2',
      },
    ]);
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(syncedSpy).toHaveBeenCalledWith(syncResponse);
    expect(visibleSpy).toHaveBeenCalledWith(false);
  });

  it('retains edits and renders inline danger alert when sync fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockMealPlannerService.syncToShoppingList.mockReturnValue(
      throwError(() => new Error('network error')),
    );

    const visibleSpy = vi.fn();
    component.visibleChange.subscribe(visibleSpy);
    openDialog();

    component.updateRowQuantity('ing-1', 750);
    component.confirmSync();
    fixture.detectChanges();

    expect(component.rows()[0].quantityToBuy).toBe(750);
    expect(component.submitError()).toContain("Couldn't add items to your shopping list");
    expect(document.body.textContent).toContain("Couldn't add items to your shopping list");
    expect(visibleSpy).not.toHaveBeenCalledWith(false);
  });
});
