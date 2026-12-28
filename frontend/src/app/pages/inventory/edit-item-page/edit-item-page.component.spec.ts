import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { UnitType } from '@models/unit.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { MediaService } from '@services/media.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { EditItemPageComponent } from './edit-item-page.component';

describe('EditItemPageComponent', () => {
  let component: EditItemPageComponent;
  let fixture: ComponentFixture<EditItemPageComponent>;
  let mockItemService: jasmine.SpyObj<ItemService>;
  let mockIngredientService: jasmine.SpyObj<IngredientService>;
  let mockIngredientGroupService: jasmine.SpyObj<IngredientGroupService>;
  let mockLocationService: jasmine.SpyObj<LocationService>;
  let mockUnitService: jasmine.SpyObj<UnitService>;
  let mockToastService: jasmine.SpyObj<ToastService>;
  let mockRouter: jasmine.SpyObj<Router>;
  let mockConfirmDialog: { confirm: ReturnType<typeof vi.fn> };

  const mockUnit1 = { id: 1, name: 'Gram', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 };
  const mockUnit2 = {
    id: 2,
    name: 'Kilogram',
    shortName: 'kg',
    type: UnitType.Weight,
    toBaseFactor: 1000,
  };
  const mockIngredient1 = { id: 'ing-1', name: 'Flour', defaultUnit: mockUnit1 };
  const mockIngredient2 = { id: 'ing-2', name: 'Rice', defaultUnit: mockUnit2 };

  const mockItemDTO = {
    id: 'item-100',
    label: 'Whole Wheat Flour',
    ingredientId: 'ing-1',
    quantity: 500,
    unitId: 1,
    locationId: 1,
    purchaseDate: '2026-08-01',
    expirationDate: '2026-08-30',
  };

  let mockQueryParams: Record<string, string> = {};

  beforeEach(async () => {
    mockQueryParams = {};
    mockItemService = jasmine.createSpyObj('ItemService', [
      'getItemById',
      'updateItem',
      'removeIngredientItem',
    ]);
    mockConfirmDialog = { confirm: vi.fn().mockResolvedValue(true) };
    mockIngredientService = jasmine.createSpyObj('IngredientService', [
      'getIngredients',
      'createIngredient',
    ]);
    mockIngredientGroupService = jasmine.createSpyObj('IngredientGroupService', [
      'getIngredientGroups',
    ]);
    mockLocationService = jasmine.createSpyObj('LocationService', ['getLocations']);
    mockUnitService = jasmine.createSpyObj('UnitService', ['getUnits']);
    mockToastService = jasmine.createSpyObj('ToastService', ['showSuccess', 'showError']);
    mockRouter = jasmine.createSpyObj('Router', ['navigate']);

    mockItemService.getItemById.and.returnValue(
      of({
        id: 'item-100',
        name: 'Whole Wheat Flour',
        ingredientId: 'ing-1',
        quantity: 500,
        unit: mockUnit1,
        location: { id: 1, name: 'Pantry' },
        purchaseDate: new Date('2026-08-01'),
        expirationDate: new Date('2026-08-30'),
        openedDate: new Date('2026-08-02'),
        notes: 'Keep dry.',
        photoId: 'item-photo-1',
        photoUrl: '/api/v1/media/item-photo-1',
      } as Item),
    );
    mockIngredientService.getIngredients.and.returnValue(of([mockIngredient1, mockIngredient2]));
    mockIngredientGroupService.getIngredientGroups.and.returnValue(of([]));
    mockLocationService.getLocations.and.returnValue(of([{ id: 1, name: 'Pantry' }]));
    mockUnitService.getUnits.and.returnValue(of([mockUnit1, mockUnit2]));
    mockItemService.updateItem.and.returnValue(of(mockItemDTO as unknown as Item));
    mockItemService.removeIngredientItem.and.returnValue(of(undefined));

    await TestBed.configureTestingModule({
      imports: [
        EditItemPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [
        FormBuilder,
        provideNoopAnimations(),
        { provide: ItemService, useValue: mockItemService },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: IngredientGroupService, useValue: mockIngredientGroupService },
        { provide: LocationService, useValue: mockLocationService },
        { provide: UnitService, useValue: mockUnitService },
        { provide: ToastService, useValue: mockToastService },
        { provide: ConfirmDialogService, useValue: mockConfirmDialog },
        { provide: Router, useValue: mockRouter },
        {
          provide: MediaService,
          useValue: {
            getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)),
            uploadPhoto: vi.fn(),
            deletePhoto: vi.fn(() => of(undefined)),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: { get: () => 'item-100' },
              queryParams: mockQueryParams,
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EditItemPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should load existing item data and disable unit control', () => {
    expect(component).toBeTruthy();
    expect(mockItemService.getItemById).toHaveBeenCalledWith('item-100');
    expect(component.editItemForm.controls.unit.disabled).toBeTrue();
  });

  it('shows a retryable error state when the item fails to load', () => {
    mockItemService.getItemById.and.returnValue(throwError(() => new Error('boom')));
    component.retryLoad();
    fixture.detectChanges();
    expect(component.loadFailed()).toBeTrue();
    expect(component.isLoading()).toBeFalse();
    expect(mockRouter.navigate).not.toHaveBeenCalled();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('pantry-empty-state')).not.toBeNull();

    mockItemService.getItemById.and.returnValue(of({ ...mockItemDTO } as unknown as Item));
    component.retryLoad();
    expect(component.loadFailed()).toBeFalse();
    expect(component.isLoading()).toBeFalse();
  });

  it('allows fractional quantities above zero', () => {
    const control = component.editItemForm.controls.quantity;
    control.setValue(0.5);
    expect(control.valid).toBeTrue();
    control.setValue(0);
    expect(control.valid).toBeFalse();
  });

  it('should update unit when ingredient choice changes', () => {
    component.editItemForm.patchValue({ ingredient: mockIngredient2 });
    expect(component.editItemForm.controls.unit.value).toEqual(mockUnit2);
    expect(component.editItemForm.controls.unit.disabled).toBeTrue();
  });

  it('should submit updated item form', () => {
    component.editItemForm.patchValue({
      name: 'Whole Wheat Flour Updated',
      ingredient: mockIngredient1,
      location: { id: 1, name: 'Pantry' },
      quantity: 10,
      unit: mockUnit1,
      purchaseDate: new Date(),
      expirationDate: new Date(),
    });

    component.onSubmit();
    expect(mockItemService.updateItem).toHaveBeenCalled();
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('updates an automatic label on ingredient change and preserves a custom label', () => {
    component.editItemForm.patchValue({ name: '', ingredient: mockIngredient1 });
    const next = { ...mockIngredient1, id: 'next-ingredient', name: 'Tomatoes' };
    component.editItemForm.controls.ingredient.setValue(next);
    expect(component.editItemForm.controls.name.value).toBe('Tomatoes');
    component.editItemForm.controls.name.setValue('Market tomatoes');
    component.editItemForm.controls.ingredient.setValue(mockIngredient1);
    expect(component.editItemForm.controls.name.value).toBe('Market tomatoes');
  });

  it('enables unit selection when an ingredient has no default unit', () => {
    component.editItemForm.controls.ingredient.setValue(mockIngredient1);
    expect(component.editItemForm.controls.unit.disabled).toBeTrue();
    component.editItemForm.controls.ingredient.setValue({
      id: 'no-unit',
      name: 'Other ingredient',
    });
    expect(component.editItemForm.controls.unit.enabled).toBeTrue();
  });

  it('retains input after a failed save and prevents repeated pending submission', () => {
    component.editItemForm.patchValue({
      name: 'Market tomatoes',
      ingredient: mockIngredient1,
      location: { id: 1, name: 'Pantry' },
      unit: mockUnit1,
      expirationDate: new Date(),
      notes: 'Keep dry.',
    });
    const pending = new Subject<Item>();
    mockItemService.updateItem.and.returnValue(pending);
    component.onSubmit();
    component.onSubmit();
    expect(mockItemService.updateItem).toHaveBeenCalledTimes(1);
    pending.error(new Error('Try again'));
    expect(component.isSubmitting()).toBeFalse();
    expect(component.editItemForm.controls.notes.value).toBe('Keep dry.');
    expect(component.submitError()).toBe('Try again');
  });
  it('returns to ingredient detail after saving an item edit', () => {
    mockQueryParams['returnTo'] = '/inventory/ingredients/ing-1';
    component.onSubmit();
    expect(mockItemService.updateItem).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/ingredients/ing-1']);
  });

  it('returns to ingredient detail when cancelling an item edit', () => {
    mockQueryParams['returnTo'] = '/inventory/ingredients/ing-1';
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/ingredients/ing-1']);
  });

  it('falls back to the items catalog for a nested editor return destination', () => {
    mockQueryParams['returnTo'] = '/inventory/ingredients/ing-1/edit';
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('returns to item detail when saving an edit started from the item detail page', () => {
    mockQueryParams['returnTo'] = '/inventory/items/item-100';
    component.onSubmit();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items/item-100']);
  });

  it('returns to item detail when cancelling an edit started from the item detail page', () => {
    mockQueryParams['returnTo'] = '/inventory/items/item-100';
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items/item-100']);
  });

  it('navigates to the items catalog instead of a deleted item detail return destination', async () => {
    mockQueryParams['returnTo'] = '/inventory/items/item-100';
    await component.onDelete();
    expect(mockItemService.removeIngredientItem).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('patches existing photoId and submits photoId: null when photo is cleared', () => {
    expect(component.editItemForm.controls.photoId.value).toBe('item-photo-1');
    expect(component.editItemForm.controls.photoUrl.value).toBe('/api/v1/media/item-photo-1');

    component.editItemForm.patchValue({ photoId: null, photoUrl: null });
    component.onSubmit();

    expect(mockItemService.updateItem).toHaveBeenCalledWith(
      jasmine.objectContaining({ photoId: null }),
    );
  });

  it('deletes the item after confirmation, shows a success toast, and navigates back', async () => {
    const deleteBtn = (fixture.nativeElement as HTMLElement).querySelector(
      '.page-header button.btn-danger',
    ) as HTMLButtonElement | null;
    expect(deleteBtn).not.toBeNull();

    mockQueryParams['returnTo'] = '/inventory/ingredients/ing-1';
    deleteBtn!.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockConfirmDialog.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destructive: true }),
    );
    expect(mockItemService.removeIngredientItem).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-100', name: 'Whole Wheat Flour' }),
    );
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/ingredients/ing-1']);
  });

  it('does not delete the item when confirmation is cancelled', async () => {
    mockConfirmDialog.confirm.mockResolvedValueOnce(false);
    await component.onDelete();

    expect(mockItemService.removeIngredientItem).not.toHaveBeenCalled();
    expect(component.isDeleting()).toBeFalse();
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });

  it('shows an error and resets deleting state if item deletion fails', async () => {
    mockItemService.removeIngredientItem.and.returnValue(
      throwError(() => new Error('delete failed')),
    );
    await component.onDelete();

    expect(component.isDeleting()).toBeFalse();
    expect(component.submitError()).toBeTruthy();
    expect(mockToastService.showError).toHaveBeenCalled();
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });
});
