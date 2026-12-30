import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { AiCapabilitiesDTO } from '@models/ai.model';
import { ItemPhotoSuggestionDTO } from '@models/item-photo-suggestion.model';
import { Item } from '@models/items.model';
import { UnitType } from '@models/unit.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { ItemPhotoAssistService } from '@services/item-photo-assist.service';
import { MediaService } from '@services/media.service';
import { ToastService } from '@services/toast.service';
import { of, Subject, throwError } from 'rxjs';
import translations from '../../../../../public/i18n/en.json';
import { Kitchen } from '../../../core/models/auth.model';
import { AuthService } from '../../../core/services/auth.service';
import { ItemEditorComponent } from '../inventory-components/item-editor/item-editor.component';
import { AddItemPageComponent } from './add-item-page.component';

describe('AddItemPageComponent', () => {
  let component: AddItemPageComponent;
  let fixture: ComponentFixture<AddItemPageComponent>;
  let mockItemService: jasmine.SpyObj<ItemService>;
  let mockIngredientService: jasmine.SpyObj<IngredientService>;
  let mockIngredientGroupService: jasmine.SpyObj<IngredientGroupService>;
  let mockLocationService: jasmine.SpyObj<LocationService>;
  let mockUnitService: jasmine.SpyObj<UnitService>;
  let mockToastService: jasmine.SpyObj<ToastService>;
  let mockRouter: jasmine.SpyObj<Router>;
  let mockItemPhotoAssistService: jasmine.SpyObj<ItemPhotoAssistService>;
  let mockMediaService: jasmine.SpyObj<MediaService>;
  let activeKitchenSignal: WritableSignal<Kitchen | null>;

  const mockUnit = {
    id: 2,
    name: 'Kilogram',
    shortName: 'kg',
    type: UnitType.Weight,
    toBaseFactor: 1000,
  };
  const mockIngredient = {
    id: 'ing-1',
    name: 'Basmati Rice',
    defaultUnit: mockUnit,
  };

  let mockQueryParams: Record<string, string> = {};

  beforeEach(async () => {
    mockQueryParams = {};
    mockItemService = jasmine.createSpyObj('ItemService', ['addItem']);
    mockIngredientService = jasmine.createSpyObj('IngredientService', [
      'getIngredients',
      'createIngredient',
      'getSuggestedExpiry',
      'lookupBarcode',
      'saveBarcodeMapping',
    ]);
    mockIngredientGroupService = jasmine.createSpyObj('IngredientGroupService', [
      'getIngredientGroups',
    ]);
    mockLocationService = jasmine.createSpyObj('LocationService', ['getLocations']);
    mockUnitService = jasmine.createSpyObj('UnitService', ['getUnits']);
    mockToastService = jasmine.createSpyObj('ToastService', ['showSuccess', 'showError']);
    mockRouter = jasmine.createSpyObj('Router', ['navigate']);
    mockItemPhotoAssistService = jasmine.createSpyObj('ItemPhotoAssistService', [
      'getCapabilities',
      'invalidateCapabilities',
      'analyzePhoto',
    ]);
    mockMediaService = jasmine.createSpyObj('MediaService', ['uploadPhoto', 'getObjectUrl']);
    mockMediaService.getObjectUrl.and.returnValue(of('blob:mock-url'));
    activeKitchenSignal = signal<Kitchen | null>({
      id: 'k-1',
      name: 'Home Kitchen',
      role: 'editor',
    } as Kitchen);

    mockItemPhotoAssistService.getCapabilities.and.returnValue(
      of({
        vision: {
          available: false,
          providerId: null,
          providerName: null,
          modelId: null,
          isLocal: null,
        },
      } as AiCapabilitiesDTO),
    );

    mockIngredientService.getIngredients.and.returnValue(of([mockIngredient]));
    mockIngredientService.getSuggestedExpiry.and.returnValue(of(null));
    mockIngredientService.lookupBarcode.and.returnValue(
      of({ matched: false, source: 'none', barcode: '0000' }),
    );
    mockIngredientService.saveBarcodeMapping.and.returnValue(
      of({
        id: 'bc-1',
        barcode: '0000',
        ingredientId: 'ing-1',
        ingredientName: 'Basmati Rice',
        defaultQuantity: 1,
        defaultUnitId: 2,
        productName: 'Basmati Rice',
        createdAt: '2026-12-12T00:00:00.000Z',
      }),
    );
    mockIngredientGroupService.getIngredientGroups.and.returnValue(of([]));
    mockLocationService.getLocations.and.returnValue(of([{ id: 1, name: 'Pantry' }]));
    mockUnitService.getUnits.and.returnValue(of([mockUnit]));
    mockItemService.addItem.and.returnValue(
      of({ id: 'item-1', label: 'Basmati Rice' } as unknown as Item),
    );

    await TestBed.configureTestingModule({
      imports: [
        AddItemPageComponent,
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
        { provide: Router, useValue: mockRouter },
        { provide: ItemPhotoAssistService, useValue: mockItemPhotoAssistService },
        { provide: MediaService, useValue: mockMediaService },
        { provide: AuthService, useValue: { activeKitchen: activeKitchenSignal } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParams: mockQueryParams } },
        },
      ],
    }).compileComponents();
  });

  function createComponent(): void {
    fixture = TestBed.createComponent(AddItemPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  it('should initialize and load ingredients and units', () => {
    createComponent();
    expect(component).toBeTruthy();
    expect(component.ingredients().length).toBe(1);
    expect(component.units().length).toBe(1);
  });

  it('should auto-populate and disable unit control when ingredient is selected', () => {
    createComponent();
    component.addItemForm.patchValue({ ingredient: mockIngredient });
    expect(component.addItemForm.controls.unit.value).toEqual(mockUnit);
    expect(component.addItemForm.controls.unit.disabled).toBeTrue();
  });

  it('should submit item creation form cleanly', () => {
    createComponent();
    component.addItemForm.patchValue({
      name: 'Basmati Rice 5kg',
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      quantity: 5,
      unit: mockUnit,
      purchaseDate: new Date(),
      expirationDate: new Date(),
    });

    component.onSubmit();
    expect(mockItemService.addItem).toHaveBeenCalled();
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('should auto-select ingredient from queryParams on initialization and fill item name & unit', () => {
    mockQueryParams['ingredientId'] = 'ing-1';
    createComponent();

    expect(component.addItemForm.controls.ingredient.value).toEqual(mockIngredient);
    expect(component.addItemForm.controls.name.value).toBe('Basmati Rice');
    expect(component.addItemForm.controls.unit.value).toEqual(mockUnit);
    expect(component.addItemForm.controls.unit.disabled).toBeTrue();
  });

  it('updates an automatic label on ingredient change and preserves a custom label', () => {
    createComponent();
    component.addItemForm.patchValue({ name: '', ingredient: mockIngredient });
    const next = { ...mockIngredient, id: 'next-ingredient', name: 'Tomatoes' };
    component.addItemForm.controls.ingredient.setValue(next);
    expect(component.addItemForm.controls.name.value).toBe('Tomatoes');
    component.addItemForm.controls.name.setValue('Market tomatoes');
    component.addItemForm.controls.ingredient.setValue(mockIngredient);
    expect(component.addItemForm.controls.name.value).toBe('Market tomatoes');
  });

  it('enables unit selection when an ingredient has no default unit', () => {
    createComponent();
    component.addItemForm.controls.ingredient.setValue(mockIngredient);
    expect(component.addItemForm.controls.unit.disabled).toBeTrue();
    component.addItemForm.controls.ingredient.setValue({ id: 'no-unit', name: 'Other ingredient' });
    expect(component.addItemForm.controls.unit.enabled).toBeTrue();
  });

  it('retains input after a failed save and prevents repeated pending submission', () => {
    createComponent();
    component.addItemForm.patchValue({
      name: 'Market tomatoes',
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      unit: mockUnit,
      expirationDate: new Date(),
      notes: 'Keep dry.',
    });
    const pending = new Subject<Item>();
    mockItemService.addItem.and.returnValue(pending);
    component.onSubmit();
    component.onSubmit();
    expect(mockItemService.addItem).toHaveBeenCalledTimes(1);
    pending.error(new Error('Try again'));
    expect(component.isSubmitting()).toBeFalse();
    expect(component.addItemForm.controls.notes.value).toBe('Keep dry.');
    expect(component.submitError()).toBe('Try again');
  });

  it('keeps required details visible and focuses a missing purchase date error', async () => {
    createComponent();
    component.addItemForm.patchValue({
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      expirationDate: new Date(),
      purchaseDate: null,
    });
    fixture.detectChanges();
    const editor = fixture.debugElement.query(By.directive(ItemEditorComponent))
      .componentInstance as ItemEditorComponent;
    expect(editor.detailsOpen()).toBeFalse();
    document.body.appendChild(fixture.nativeElement);
    try {
      editor.onSubmit();
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
      expect(editor.detailsOpen()).toBeFalse();
      const purchase = fixture.nativeElement.querySelector('#purchaseDate');
      expect(purchase.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(purchase);
      expect(fixture.nativeElement.textContent).toContain('Choose a purchase date.');
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('shows an inherited unit while preserving it in the saved payload', () => {
    createComponent();
    component.addItemForm.patchValue({
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      expirationDate: new Date(),
    });
    fixture.detectChanges();
    const unit = fixture.nativeElement.querySelector('#unit') as HTMLInputElement;
    expect(unit.readOnly).toBeTrue();
    expect(unit.value).toBe('Kilogram (kg)');
    component.onSubmit();
    expect(mockItemService.addItem).toHaveBeenCalledWith(
      jasmine.objectContaining({ unit: mockUnit, name: 'Basmati Rice' }),
    );
  });
  it('returns to the ingredient detail after adding a preselected item', () => {
    mockQueryParams['ingredientId'] = 'ing-1';
    mockQueryParams['returnTo'] = '/inventory/ingredients/ing-1';
    createComponent();
    component.addItemForm.patchValue({ expirationDate: new Date() });
    component.onSubmit();
    expect(mockItemService.addItem).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/ingredients/ing-1']);
  });

  it('returns to ingredient detail when cancelling an item addition', () => {
    mockQueryParams['returnTo'] = '/inventory/ingredients/ing-1';
    createComponent();
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/ingredients/ing-1']);
  });

  it('ignores an external return destination', () => {
    mockQueryParams['returnTo'] = 'https://example.com/inventory/ingredients/ing-1';
    createComponent();
    component.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('includes photoId and photoUrl when submitting an item with an uploaded photo', () => {
    createComponent();
    component.addItemForm.patchValue({
      name: 'Basmati Rice 5kg',
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      quantity: 5,
      unit: mockUnit,
      purchaseDate: new Date(),
      expirationDate: new Date(),
      photoId: 'photo-item-1',
      photoUrl: '/api/v1/media/photo-item-1',
    });

    component.onSubmit();
    expect(mockItemService.addItem).toHaveBeenCalledWith(
      jasmine.objectContaining({
        photoId: 'photo-item-1',
        photoUrl: '/api/v1/media/photo-item-1',
      }),
    );
  });

  it('auto-selects ingredient, quantity, unit, name, and triggers suggested expiry on kitchen barcode match', () => {
    mockIngredientService.lookupBarcode.and.returnValue(
      of({
        matched: true,
        source: 'kitchen',
        barcode: '012345678905',
        ingredientId: 'ing-1',
        ingredientName: 'Basmati Rice',
        defaultQuantity: 3,
        defaultUnitId: 2,
        productName: 'Royal Basmati 3kg',
      }),
    );
    mockIngredientService.getSuggestedExpiry.and.returnValue(
      of({ shelfLifeDays: 180, suggestedExpirationDate: '2027-06-10' }),
    );

    createComponent();
    component.onBarcodeDetected('012345678905');
    fixture.detectChanges();

    expect(mockIngredientService.lookupBarcode).toHaveBeenCalledWith('012345678905');
    expect(component.addItemForm.controls.ingredient.value).toEqual(mockIngredient);
    expect(component.addItemForm.controls.quantity.value).toBe(3);
    expect(component.addItemForm.controls.unit.value).toEqual(mockUnit);
    expect(component.addItemForm.controls.name.value).toBe('Royal Basmati 3kg');
    expect(mockIngredientService.getSuggestedExpiry).toHaveBeenCalled();
    expect(component.barcodeMatchState()).toBe('matched');
  });

  it('prefills product name from OpenFoodFacts and saves barcode mapping after item creation when remember is checked', () => {
    mockIngredientService.lookupBarcode.and.returnValue(
      of({
        matched: false,
        source: 'openfoodfacts',
        barcode: '3017620422003',
        suggestedProductName: 'Nutella 750g',
      }),
    );

    createComponent();
    component.onBarcodeDetected('3017620422003');
    fixture.detectChanges();

    expect(component.barcodeMatchState()).toBe('unmatched');
    expect(component.addItemForm.controls.name.value).toBe('Nutella 750g');
    expect(component.rememberBarcode()).toBe(true);

    component.addItemForm.patchValue({
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      quantity: 2,
      expirationDate: new Date(),
    });
    component.onSubmit();

    expect(mockItemService.addItem).toHaveBeenCalled();
    expect(mockIngredientService.saveBarcodeMapping).toHaveBeenCalledWith('ing-1', {
      barcode: '3017620422003',
      defaultQuantity: 2,
      defaultUnitId: 2,
      productName: 'Nutella 750g',
    });
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/items']);
  });

  it('skips saving barcode mapping when remember checkbox is unchecked', () => {
    mockIngredientService.lookupBarcode.and.returnValue(
      of({
        matched: false,
        source: 'none',
        barcode: '999988887777',
      }),
    );

    createComponent();
    component.onBarcodeDetected('999988887777');
    component.rememberBarcode.set(false);
    fixture.detectChanges();

    component.addItemForm.patchValue({
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      quantity: 1,
      expirationDate: new Date(),
    });
    component.onSubmit();

    expect(mockItemService.addItem).toHaveBeenCalled();
    expect(mockIngredientService.saveBarcodeMapping).not.toHaveBeenCalled();
  });

  it('opens barcode scanner when Scan barcode button is clicked and renders remember checkbox on unmatched lookup', () => {
    mockIngredientService.lookupBarcode.and.returnValue(
      of({
        matched: false,
        source: 'openfoodfacts',
        barcode: '049000006346',
        suggestedProductName: 'Sparkling Water',
      }),
    );

    createComponent();
    const scanButton = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((btn) => btn.textContent?.includes('Scan barcode'));

    expect(scanButton).toBeTruthy();
    scanButton!.click();
    fixture.detectChanges();

    expect(component.displayBarcodeScanner()).toBe(true);

    component.onBarcodeDetected('049000006346');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'Remember barcode (049000006346) for this ingredient',
    );
  });

  it('allows submitting without an expirationDate for non-perishable staples and shows neutral optional badges', () => {
    createComponent();
    component.addItemForm.patchValue({
      name: 'Sea Salt',
      ingredient: mockIngredient,
      location: { id: 1, name: 'Pantry' },
      quantity: 1,
      unit: mockUnit,
      purchaseDate: new Date(),
      expirationDate: null,
    });
    fixture.detectChanges();

    expect(component.addItemForm.valid).toBeTrue();
    const expiryLabel = fixture.nativeElement.querySelector('#expirationDate-label');
    expect(expiryLabel?.textContent).not.toContain('*');

    const optionalBadges = Array.from(
      fixture.nativeElement.querySelectorAll(
        'pantry-form-field pantry-badge span',
      ) as NodeListOf<HTMLElement>,
    );
    expect(optionalBadges.length).toBeGreaterThanOrEqual(2);
    for (const badge of optionalBadges) {
      expect(badge.className).not.toContain('bg-primary-500/10');
      expect(badge.className).toContain('bg-surface-100');
    }

    component.onSubmit();
    expect(mockItemService.addItem).toHaveBeenCalledWith(
      jasmine.objectContaining({
        name: 'Sea Salt',
        expirationDate: undefined,
      }),
    );
  });

  describe('Photo assist', () => {
    const localCaps: AiCapabilitiesDTO = {
      vision: {
        available: true,
        providerId: 'prov-local',
        providerName: 'Ollama Vision',
        modelId: 'llava',
        isLocal: true,
      },
    };

    const cloudCaps: AiCapabilitiesDTO = {
      vision: {
        available: true,
        providerId: 'prov-cloud',
        providerName: 'Anthropic Claude',
        modelId: 'claude-3-5-sonnet',
        isLocal: false,
      },
    };

    it('hides Fill from photo button when vision is unavailable', () => {
      createComponent();
      const text = fixture.nativeElement.textContent as string;
      expect(text).not.toContain('Fill from photo');
      expect(fixture.nativeElement.querySelector('#photo-assist-provider-disclosure')).toBeNull();
    });

    it('hides Fill from photo button when active kitchen role is viewer', () => {
      activeKitchenSignal.set({ id: 'k-1', name: 'Home Kitchen', role: 'viewer' } as Kitchen);
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));

      createComponent();
      expect(mockItemPhotoAssistService.getCapabilities).not.toHaveBeenCalled();
      expect(component.photoAssistAvailable()).toBe(false);
      expect(fixture.nativeElement.textContent).not.toContain('Fill from photo');
    });

    it('shows local disclosure text when using a local vision provider', () => {
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));
      createComponent();

      const disclosure = fixture.nativeElement.querySelector(
        '#photo-assist-provider-disclosure',
      ) as HTMLElement;
      expect(disclosure).toBeTruthy();
      expect(disclosure.textContent).toContain('Uses Ollama Vision');
      expect(disclosure.querySelector('.pi-cloud')).toBeNull();
    });

    it('shows cloud disclosure text with cloud icon when using a cloud vision provider', () => {
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(cloudCaps));
      createComponent();

      const disclosure = fixture.nativeElement.querySelector(
        '#photo-assist-provider-disclosure',
      ) as HTMLElement;
      expect(disclosure).toBeTruthy();
      expect(disclosure.textContent).toContain('Sends the photo to Anthropic Claude');
      expect(disclosure.querySelector('.pi-cloud')).toBeTruthy();
    });

    it('uploads file, attaches photo, analyzes it, shows filled alert, and Undo restores exact snapshot', () => {
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));
      mockMediaService.uploadPhoto.and.returnValue(
        of({
          id: 'media-42',
          url: '/api/v1/media/media-42',
          mimeType: 'image/jpeg',
          sizeBytes: 1234,
        }),
      );
      const suggestion: ItemPhotoSuggestionDTO = {
        productName: 'Organic Basmati Rice',
        quantity: 2,
        unitId: 2,
        locationId: 1,
        ingredient: {
          id: 'ing-1',
          name: 'Basmati Rice',
          ingredientGroupName: 'Grains',
          confidence: 0.9,
        },
        alternatives: [],
        newIngredient: null,
        printedExpirationDate: '2028-01-15',
        estimatedExpirationDate: null,
        provider: { id: 'prov-local', name: 'Ollama Vision', modelId: 'llava', isLocal: true },
      };
      mockItemPhotoAssistService.analyzePhoto.and.returnValue(of(suggestion));

      createComponent();
      component.addItemForm.controls.name.setValue('Initial label');
      component.addItemForm.controls.quantity.setValue(1);
      const originalName = component.addItemForm.controls.name.value;
      const originalQuantity = component.addItemForm.controls.quantity.value;

      const file = new File(['abc'], 'rice.jpg', { type: 'image/jpeg' });
      const fakeInput = { files: [file], value: 'rice.jpg' } as unknown as HTMLInputElement;
      component.onPhotoAssistFileSelected({ target: fakeInput } as unknown as Event);
      fixture.detectChanges();

      expect(mockMediaService.uploadPhoto).toHaveBeenCalledWith(file);
      expect(mockItemPhotoAssistService.analyzePhoto).toHaveBeenCalledWith('media-42');
      expect(component.addItemForm.controls.photoId.value).toBe('media-42');
      expect(component.addItemForm.controls.photoUrl.value).toBe('/api/v1/media/media-42');
      expect(component.addItemForm.controls.name.value).toBe('Organic Basmati Rice');
      expect(component.addItemForm.controls.quantity.value).toBe(2);
      expect(component.photoAssistState()).toBe('filled');
      expect(component.usedPrintedExpiryFromPhoto()).toBe(true);
      expect(fixture.nativeElement.textContent).toContain('Check them before saving.');

      const undoBtn = Array.from(
        fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === 'Undo');
      expect(undoBtn).toBeTruthy();
      undoBtn!.click();
      fixture.detectChanges();

      expect(component.photoAssistState()).toBe('idle');
      expect(component.addItemForm.controls.name.value).toBe(originalName);
      expect(component.addItemForm.controls.quantity.value).toBe(originalQuantity);
      expect(component.usedPrintedExpiryFromPhoto()).toBe(false);
    });

    it('shows reading alert and Cancel aborts in-flight analysis returning to idle', () => {
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));
      const pendingAnalyze$ = new Subject<ItemPhotoSuggestionDTO>();
      mockItemPhotoAssistService.analyzePhoto.and.returnValue(pendingAnalyze$);

      createComponent();
      component.addItemForm.patchValue({
        photoId: 'media-99',
        photoUrl: '/api/v1/media/media-99',
      });
      fixture.detectChanges();

      component.fillFromAttachedPhoto();
      fixture.detectChanges();

      expect(component.photoAssistState()).toBe('reading');
      expect(fixture.nativeElement.textContent).toContain('Reading the photo with Ollama Vision.');

      const cancelBtn = Array.from(
        fixture.nativeElement.querySelectorAll(
          'pantry-alert button',
        ) as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === 'Cancel');
      expect(cancelBtn).toBeTruthy();
      cancelBtn!.click();
      fixture.detectChanges();

      expect(component.photoAssistState()).toBe('idle');
      expect(pendingAnalyze$.observed).toBe(false);
    });

    it('shows noMatch alert with pre-filled Create ingredient button and alternatives', () => {
      const group = { id: 'grp-1', name: 'Dairy' };
      mockIngredientGroupService.getIngredientGroups.and.returnValue(of([group]));
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));
      mockItemPhotoAssistService.analyzePhoto.and.returnValue(
        of({
          productName: 'Skyr Yogurt',
          quantity: 1,
          unitId: 2,
          locationId: 1,
          ingredient: null,
          alternatives: [
            { id: 'ing-1', name: 'Basmati Rice', ingredientGroupName: 'Grains', confidence: 0.45 },
          ],
          newIngredient: {
            name: 'Skyr Yogurt',
            suggestedIngredientGroupId: 'grp-1',
          },
          printedExpirationDate: null,
          estimatedExpirationDate: null,
          provider: { id: 'prov-local', name: 'Ollama Vision', modelId: 'llava', isLocal: true },
        }),
      );

      createComponent();
      component.addItemForm.patchValue({ photoId: 'media-7', photoUrl: '/api/v1/media/media-7' });
      component.fillFromAttachedPhoto();
      fixture.detectChanges();

      expect(component.photoAssistState()).toBe('noMatch');
      expect(fixture.nativeElement.textContent).toContain('No Ingredient matches "Skyr Yogurt".');
      expect(fixture.nativeElement.textContent).toContain('Or pick a close match:');

      const createBtn = Array.from(
        fixture.nativeElement.querySelectorAll(
          'pantry-alert button',
        ) as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === 'Create ingredient');
      expect(createBtn).toBeTruthy();
      createBtn!.click();
      fixture.detectChanges();

      expect(component.displayQuickCreateDialog()).toBe(true);
      expect(component.newIngredientName()).toBe('Skyr Yogurt');
      expect(component.newIngredientGroup()).toEqual(group);
    });

    it('keeps photo attached and shows warning alert on analysis error', () => {
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));
      mockItemPhotoAssistService.analyzePhoto.and.returnValue(throwError(() => ({ status: 500 })));

      createComponent();
      component.addItemForm.patchValue({
        photoId: 'media-err',
        photoUrl: '/api/v1/media/media-err',
      });
      component.fillFromAttachedPhoto();
      fixture.detectChanges();

      expect(component.photoAssistState()).toBe('error');
      expect(component.addItemForm.controls.photoId.value).toBe('media-err');
      expect(fixture.nativeElement.textContent).toContain(
        "Couldn't read this photo. You can fill the form manually or try again.",
      );
      expect(fixture.nativeElement.textContent).toContain('Try again');
    });

    it('shows unsupported warning alert and invalidates capabilities on HTTP 422', () => {
      mockItemPhotoAssistService.getCapabilities.and.returnValue(of(localCaps));
      mockItemPhotoAssistService.analyzePhoto.and.returnValue(throwError(() => ({ status: 422 })));

      createComponent();
      component.addItemForm.patchValue({
        photoId: 'media-422',
        photoUrl: '/api/v1/media/media-422',
      });
      component.fillFromAttachedPhoto();
      fixture.detectChanges();

      expect(component.photoAssistState()).toBe('unsupported');
      expect(component.addItemForm.controls.photoId.value).toBe('media-422');
      expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain(
        "Ollama Vision can't read images. An owner can choose a vision model in Assistant settings.",
      );
    });
  });
});
