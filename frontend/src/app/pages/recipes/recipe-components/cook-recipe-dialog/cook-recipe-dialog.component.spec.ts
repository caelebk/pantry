import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { CookPreviewResponseDTO, CookRecipeResponseDTO } from '@models/cooking.model';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { UnitType } from '@models/unit.model';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { RecipeService } from '@services/recipe.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../../public/i18n/en.json';
import { CookRecipeDialogComponent } from './cook-recipe-dialog.component';

describe('CookRecipeDialogComponent', () => {
  let fixture: ComponentFixture<CookRecipeDialogComponent>;
  let component: CookRecipeDialogComponent;

  let mockRecipeService: {
    previewCook: ReturnType<typeof vi.fn>;
    cookRecipe: ReturnType<typeof vi.fn>;
  };
  let mockItemService: { invalidateCache: ReturnType<typeof vi.fn> };
  let mockLocationService: { getLocations: ReturnType<typeof vi.fn> };
  let mockUnitService: { getUnits: ReturnType<typeof vi.fn> };
  let mockShoppingListService: {
    createItem: ReturnType<typeof vi.fn>;
    loadItemsFromBackend: ReturnType<typeof vi.fn>;
  };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
    showInfo: ReturnType<typeof vi.fn>;
  };

  const samplePreview: CookPreviewResponseDTO = {
    recipeId: 'rec-1',
    recipeName: 'Garlic Pasta',
    baseServings: 2,
    servingsMultiplier: 1,
    deductions: [
      {
        ingredientId: 'ing-1',
        ingredientName: 'Spaghetti',
        requiredQuantity: 300,
        requiredUnitId: 1,
        requiredUnitName: 'gram',
        requiredUnitShortName: 'g',
        itemId: 'item-1',
        itemLabel: 'Spaghetti Box 1',
        locationId: 1,
        locationName: 'Pantry',
        expirationDate: new Date(Date.now() + 2 * 86400_000).toISOString(),
        availableQuantity: 200,
        deductQuantity: 200,
        itemUnitId: 1,
        itemUnitName: 'gram',
        itemUnitShortName: 'g',
        selected: true,
      },
      {
        ingredientId: 'ing-1',
        ingredientName: 'Spaghetti',
        requiredQuantity: 300,
        requiredUnitId: 1,
        requiredUnitName: 'gram',
        requiredUnitShortName: 'g',
        itemId: 'item-2',
        itemLabel: 'Spaghetti Box 2',
        locationId: 1,
        locationName: 'Pantry',
        expirationDate: null,
        availableQuantity: 400,
        deductQuantity: 100,
        itemUnitId: 1,
        itemUnitName: 'gram',
        itemUnitShortName: 'g',
        selected: true,
      },
    ],
    missingIngredients: [
      {
        ingredientId: 'ing-2',
        ingredientName: 'Parmesan',
        requiredQuantity: 50,
        coveredQuantity: 0,
        shortfallQuantity: 50,
        unitId: 1,
        unitName: 'gram',
        unitShortName: 'g',
        reason: 'missing',
      },
    ],
  };

  beforeEach(() => {
    mockRecipeService = {
      previewCook: vi.fn(() => of(samplePreview)),
      cookRecipe: vi.fn(),
    };
    mockItemService = { invalidateCache: vi.fn() };
    mockLocationService = {
      getLocations: vi.fn(() =>
        of([
          { id: 1, name: 'Pantry' },
          { id: 2, name: 'Fridge' },
        ]),
      ),
    };
    mockUnitService = {
      getUnits: vi.fn(() =>
        of([
          { id: 1, name: 'gram', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 },
          { id: 2, name: 'piece', shortName: 'pc', type: UnitType.Count, toBaseFactor: 1 },
        ]),
      ),
    };
    mockShoppingListService = {
      createItem: vi.fn(() => of({ id: 'sl-1' })),
      loadItemsFromBackend: vi.fn(),
    };
    mockToastService = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
      showInfo: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        CookRecipeDialogComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: ItemService, useValue: mockItemService },
        { provide: LocationService, useValue: mockLocationService },
        { provide: UnitService, useValue: mockUnitService },
        { provide: ShoppingListService, useValue: mockShoppingListService },
        { provide: ToastService, useValue: mockToastService },
      ],
    });

    fixture = TestBed.createComponent(CookRecipeDialogComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.componentRef.setInput('visible', false);
    fixture.detectChanges();
    fixture.destroy();
  });

  const openDialog = (mealPlanId: string | null = null) => {
    fixture.componentRef.setInput('recipeId', 'rec-1');
    fixture.componentRef.setInput('recipeName', 'Garlic Pasta');
    fixture.componentRef.setInput('mealPlanId', mealPlanId);
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
  };

  it('loads FIFO deduction preview and missing warnings when opened', () => {
    openDialog();
    expect(mockRecipeService.previewCook).toHaveBeenCalledWith('rec-1', 1);
    expect(component.deductionRows().length).toBe(2);
    expect(document.body.textContent).toContain('Cook Garlic Pasta');
    expect(document.body.textContent).toContain('Spaghetti Box 1');
    expect(document.body.textContent).toContain('Spaghetti Box 2');
    expect(document.body.textContent).toContain('Parmesan: none in stock (need 50 g)');
  });

  it('submits edited deductions, mealPlanId, and leftover payload, then closes when no low stock', () => {
    const cookRes: CookRecipeResponseDTO = {
      logId: 'log-1',
      recipeId: 'rec-1',
      mealPlanId: 'mp-9',
      servingsMultiplier: 1,
      cookedAt: '2026-12-12T12:00:00.000Z',
      deductions: [
        {
          itemId: 'item-2',
          ingredientId: 'ing-1',
          label: 'Spaghetti Box 2',
          deductedQuantity: 150,
          remainingQuantity: 250,
          deleted: false,
          unitId: 1,
        },
      ],
      leftoverItem: {
        id: 'left-1',
        label: 'Leftover Pasta',
        quantity: 2,
        unitId: 2,
        locationId: 2,
        purchaseDate: '2026-12-12T12:00:00.000Z',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      lowStockIngredients: [],
    };
    mockRecipeService.cookRecipe.mockReturnValue(of(cookRes));

    const cookedSpy = vi.fn();
    const visibleSpy = vi.fn();
    component.cooked.subscribe(cookedSpy);
    component.visibleChange.subscribe(visibleSpy);

    openDialog('mp-9');

    // Uncheck first batch, edit second batch quantity to 150, enable leftovers
    component.toggleDeductionRow('item-1', false);
    component.updateDeductionQuantity('item-2', 150);
    component.saveLeftovers.set(true);
    component.leftoverLabel.set('Leftover Pasta');
    component.leftoverQuantity.set(2);
    fixture.detectChanges();

    component.confirmCook();
    fixture.detectChanges();

    expect(mockRecipeService.cookRecipe).toHaveBeenCalledWith(
      'rec-1',
      expect.objectContaining({
        servingsMultiplier: 1,
        mealPlanId: 'mp-9',
        deductions: [{ itemId: 'item-2', quantity: 150 }],
        leftover: expect.objectContaining({
          enabled: true,
          label: 'Leftover Pasta',
          quantity: 2,
          unitId: 2, // piece default
          locationId: 2, // Fridge default
        }),
      }),
    );
    expect(mockItemService.invalidateCache).toHaveBeenCalledTimes(1);
    expect(cookedSpy).toHaveBeenCalledWith(cookRes);
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(visibleSpy).toHaveBeenCalledWith(false);
  });

  it('shows post-cook low-stock banner with one-tap Add to shopping list', () => {
    const lowStock: LowStockIngredientDTO = {
      ingredientId: 'ing-1',
      ingredientName: 'Spaghetti',
      parLevelQuantity: 500,
      parLevelUnitId: 1,
      parLevelUnitName: 'gram',
      parLevelUnitShortName: 'g',
      ingredientGroupName: 'Pasta',
      currentQuantity: 200,
      deficitQuantity: 300,
      alreadyOnShoppingList: false,
    };
    const cookRes: CookRecipeResponseDTO = {
      logId: 'log-2',
      recipeId: 'rec-1',
      mealPlanId: null,
      servingsMultiplier: 1,
      cookedAt: '2026-12-12T12:00:00.000Z',
      deductions: [
        {
          itemId: 'item-1',
          ingredientId: 'ing-1',
          label: 'Spaghetti Box 1',
          deductedQuantity: 200,
          remainingQuantity: 0,
          deleted: true,
          unitId: 1,
        },
      ],
      leftoverItem: null,
      lowStockIngredients: [lowStock],
    };
    mockRecipeService.cookRecipe.mockReturnValue(of(cookRes));

    const visibleSpy = vi.fn();
    component.visibleChange.subscribe(visibleSpy);
    openDialog();

    component.confirmCook();
    fixture.detectChanges();

    expect(component.step()).toBe('result');
    expect(visibleSpy).not.toHaveBeenCalledWith(false);
    expect(document.body.textContent).toContain('Staples now running low');
    expect(document.body.textContent).toContain('200 / 500 g on hand');

    const addBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add to shopping list'),
    );
    expect(addBtn).toBeTruthy();
    addBtn!.click();
    fixture.detectChanges();

    expect(mockShoppingListService.createItem).toHaveBeenCalledWith({
      ingredientId: 'ing-1',
      name: 'Spaghetti',
      category: 'Pasta',
      quantity: 300,
      unit: 'g',
      source: 'low_stock',
    });
    expect(mockShoppingListService.loadItemsFromBackend).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('On shopping list');
  });

  it('retains state and renders inline danger alert when cook submission fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRecipeService.cookRecipe.mockReturnValue(throwError(() => new Error('server error')));

    openDialog();
    component.confirmCook();
    fixture.detectChanges();

    expect(component.step()).toBe('preview');
    expect(component.submitError()).toContain("Couldn't log this cook");
    expect(document.body.textContent).toContain("Couldn't log this cook");
  });
});
