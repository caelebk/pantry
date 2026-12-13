import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { IngredientDTO } from '@models/ingredient.model';
import { UnitType } from '@models/unit.model';
import { firstValueFrom, of } from 'rxjs';
import { Kitchen } from '../../core/models/auth.model';
import { AuthService } from '../../core/services/auth.service';
import { IngredientGroupService } from './ingredient-group.service';
import { IngredientService } from './ingredient.service';
import { UnitService } from './unit.service';

describe('IngredientService', () => {
  let service: IngredientService;
  let httpMock: HttpTestingController;
  let mockGroupService: jasmine.SpyObj<IngredientGroupService>;
  let mockUnitService: jasmine.SpyObj<UnitService>;

  const mockIngredientDTO: IngredientDTO = {
    id: 'ing-1',
    name: 'Chicken Breast',
    ingredientGroupId: 1,
    defaultUnitId: 2,
  };

  beforeEach(() => {
    mockGroupService = jasmine.createSpyObj('IngredientGroupService', ['getIngredientGroups']);
    mockUnitService = jasmine.createSpyObj('UnitService', ['getUnits']);

    mockGroupService.getIngredientGroups.and.returnValue(
      of([{ id: 1, name: 'Poultry', ingredientCategoryId: 1 }]),
    );
    mockUnitService.getUnits.and.returnValue(
      of([{ id: 2, name: 'lbs', shortName: 'lbs', type: UnitType.Mass, toBaseFactor: 453.592 }]),
    );

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        IngredientService,
        { provide: IngredientGroupService, useValue: mockGroupService },
        { provide: UnitService, useValue: mockUnitService },
      ],
    });

    service = TestBed.inject(IngredientService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('shares the ingredients request across subscribers', async () => {
    const first = firstValueFrom(service.getIngredients());
    const second = firstValueFrom(service.getIngredients());

    const req = httpMock.expectOne('/api/v1/ingredients');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: [] });

    expect(await first).toEqual([]);
    expect(await second).toEqual([]);
  });

  it('should fetch ingredients and map group & unit references', async () => {
    const promise = firstValueFrom(service.getIngredients());

    const req = httpMock.expectOne('/api/v1/ingredients');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: [mockIngredientDTO] });

    const ingredients = await promise;
    expect(ingredients.length).toBe(1);
    expect(ingredients[0].name).toBe('Chicken Breast');
    expect(ingredients[0].ingredientGroup?.name).toBe('Poultry');
    expect(ingredients[0].defaultUnit?.shortName).toBe('lbs');
  });

  it('should refetch ingredients when the active kitchen changes', async () => {
    const authService = TestBed.inject(AuthService);
    authService.activeKitchen.set({ id: 'kitchen-1' } as Kitchen);

    const first = firstValueFrom(service.getIngredients());
    httpMock
      .expectOne('/api/v1/ingredients')
      .flush({ status: 'success', data: [mockIngredientDTO] });
    expect((await first).length).toBe(1);

    authService.activeKitchen.set({ id: 'kitchen-2' } as Kitchen);
    const second = firstValueFrom(service.getIngredients());
    httpMock
      .expectOne('/api/v1/ingredients')
      .flush({ status: 'success', data: [{ ...mockIngredientDTO, id: 'ing-2', name: 'Salt' }] });

    const ingredients = await second;
    expect(ingredients.length).toBe(1);
    expect(ingredients[0].name).toBe('Salt');
  });

  it('should create new ingredient', async () => {
    const promise = firstValueFrom(service.createIngredient({ name: 'Salt', defaultUnitId: 1 }));

    const req = httpMock.expectOne('/api/v1/ingredients');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ name: 'Salt', defaultUnitId: 1 });
    req.flush({ status: 'success', data: { ...mockIngredientDTO, name: 'Salt' } });

    const created = await promise;
    expect(created.name).toBe('Salt');
  });

  it('should reconcile ingredient unit', async () => {
    const items = [{ id: 'item-1', quantity: 2 }];
    const promise = firstValueFrom(service.reconcileIngredientUnit('ing-1', 2, items));

    const req = httpMock.expectOne('/api/v1/ingredients/ing-1/reconcile-units');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ newDefaultUnitId: 2, items });
    req.flush({ status: 'success', data: mockIngredientDTO });

    const result = await promise;
    expect(result.id).toBe('ing-1');
  });

  it('should map parLevelQuantity, parLevelUnit, and shelfLives on getIngredientById', async () => {
    const promise = firstValueFrom(service.getIngredientById('ing-1'));

    const req = httpMock.expectOne('/api/v1/ingredients/ing-1');
    expect(req.request.method).toBe('GET');
    req.flush({
      status: 'success',
      data: {
        ...mockIngredientDTO,
        parLevelQuantity: 3,
        parLevelUnitId: 2,
        shelfLives: [{ id: 'sl-1', locationId: 1, locationName: 'Fridge', shelfLifeDays: 7 }],
      },
    });

    const ing = await promise;
    expect(ing.parLevelQuantity).toBe(3);
    expect(ing.parLevelUnit?.shortName).toBe('lbs');
    expect(ing.shelfLives?.length).toBe(1);
    expect(ing.shelfLives?.[0].shelfLifeDays).toBe(7);
  });

  it('should fetch low-stock ingredients', async () => {
    const mockLowStock = [
      {
        ingredientId: 'ing-1',
        ingredientName: 'Chicken Breast',
        parLevelQuantity: 2,
        parLevelUnitId: 2,
        parLevelUnitName: 'lbs',
        currentQuantity: 0.5,
        deficitQuantity: 1.5,
        alreadyOnShoppingList: false,
      },
    ];
    const promise = firstValueFrom(service.getLowStockIngredients());

    const req = httpMock.expectOne('/api/v1/ingredients/low-stock');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: mockLowStock });

    expect(await promise).toEqual(mockLowStock);
  });

  it('should fetch suggested expiry date for an ingredient and location', async () => {
    const promise = firstValueFrom(service.getSuggestedExpiry('ing-1', 2));

    const req = httpMock.expectOne('/api/v1/ingredients/ing-1/suggested-expiry?locationId=2');
    expect(req.request.method).toBe('GET');
    req.flush({
      status: 'success',
      data: { shelfLifeDays: 7, suggestedExpirationDate: '2026-12-19' },
    });

    expect(await promise).toEqual({
      shelfLifeDays: 7,
      suggestedExpirationDate: '2026-12-19',
    });
  });

  it('should return null when no shelf-life rule exists for suggested expiry', async () => {
    const promise = firstValueFrom(service.getSuggestedExpiry('ing-1', 3));

    const req = httpMock.expectOne('/api/v1/ingredients/ing-1/suggested-expiry?locationId=3');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: null });

    expect(await promise).toBeNull();
  });

  it('should look up a barcode via GET /api/v1/ingredients/by-barcode/:code', async () => {
    const mockLookup = {
      matched: true,
      source: 'kitchen' as const,
      barcode: '012345678905',
      ingredientId: 'ing-1',
      ingredientName: 'Chicken Breast',
      defaultQuantity: 2,
      defaultUnitId: 2,
      productName: 'Organic Chicken Breast',
    };
    const promise = firstValueFrom(service.lookupBarcode(' 012345678905 '));

    const req = httpMock.expectOne('/api/v1/ingredients/by-barcode/012345678905');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: mockLookup });

    expect(await promise).toEqual(mockLookup);
  });

  it('should save a barcode mapping via POST /api/v1/ingredients/:id/barcodes', async () => {
    const dto = {
      barcode: '012345678905',
      defaultQuantity: 2,
      defaultUnitId: 2,
      productName: 'Organic Chicken Breast',
    };
    const mockSaved = {
      id: 'bc-1',
      ...dto,
      ingredientId: 'ing-1',
      ingredientName: 'Chicken Breast',
      createdAt: '2026-12-12T00:00:00.000Z',
    };
    const promise = firstValueFrom(service.saveBarcodeMapping('ing-1', dto));

    const req = httpMock.expectOne('/api/v1/ingredients/ing-1/barcodes');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(dto);
    req.flush({ status: 'success', data: mockSaved });

    expect(await promise).toEqual(mockSaved);
  });
});
