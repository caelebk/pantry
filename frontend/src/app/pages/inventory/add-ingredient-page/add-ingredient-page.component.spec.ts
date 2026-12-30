import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { ToastService } from '@services/toast.service';
import { of } from 'rxjs';
import translations from '../../../../../public/i18n/en.json';
import { AddIngredientPageComponent } from './add-ingredient-page.component';

describe('AddIngredientPageComponent', () => {
  let component: AddIngredientPageComponent;
  let fixture: ComponentFixture<AddIngredientPageComponent>;
  let mockIngredientService: jasmine.SpyObj<IngredientService>;
  let mockIngredientGroupService: jasmine.SpyObj<IngredientGroupService>;
  let mockLocationService: jasmine.SpyObj<LocationService>;
  let mockUnitService: jasmine.SpyObj<UnitService>;
  let mockToastService: jasmine.SpyObj<ToastService>;
  let mockRouter: jasmine.SpyObj<Router>;

  const mockLocations = [
    { id: 1, name: 'Pantry' },
    { id: 2, name: 'Fridge' },
    { id: 3, name: 'Freezer' },
  ];

  const mockUnit = {
    id: 1,
    name: 'Gram',
    shortName: 'g',
    type: 'weight' as 'weight' | 'volume' | 'count',
    toBaseFactor: 1,
  };

  beforeEach(async () => {
    mockIngredientService = jasmine.createSpyObj('IngredientService', ['createIngredient']);
    mockIngredientGroupService = jasmine.createSpyObj('IngredientGroupService', [
      'getIngredientGroups',
      'invalidateCache',
    ]);
    mockLocationService = jasmine.createSpyObj('LocationService', ['getLocations']);
    mockUnitService = jasmine.createSpyObj('UnitService', ['getUnits']);
    mockToastService = jasmine.createSpyObj('ToastService', ['showSuccess', 'showError']);
    mockRouter = jasmine.createSpyObj('Router', ['navigate']);

    mockIngredientService.createIngredient.and.returnValue(
      of({ id: 'ing-1', name: 'Flour', defaultUnitId: 1 }),
    );
    mockIngredientGroupService.getIngredientGroups.and.returnValue(of([]));
    mockLocationService.getLocations.and.returnValue(of(mockLocations));
    mockUnitService.getUnits.and.returnValue(of([mockUnit]));

    await TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
        AddIngredientPageComponent,
      ],
      providers: [
        FormBuilder,
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: IngredientGroupService, useValue: mockIngredientGroupService },
        { provide: LocationService, useValue: mockLocationService },
        { provide: UnitService, useValue: mockUnitService },
        { provide: ToastService, useValue: mockToastService },
        { provide: Router, useValue: mockRouter },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParams: {} } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AddIngredientPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create and require defaultUnit', () => {
    expect(component).toBeTruthy();
    expect(component.ingredientForm.valid).toBeFalse();

    component.ingredientForm.patchValue({
      name: 'Flour',
      defaultUnit: mockUnit,
    });
    expect(component.ingredientForm.valid).toBeTrue();
  });

  it('submits optional par level and per-location shelf lives when configured', () => {
    component.ingredientForm.patchValue({
      name: 'Milk',
      defaultUnit: mockUnit,
      parLevelQuantity: 2,
      parLevelUnit: mockUnit,
    });
    component.shelfLivesForm.patchValue({
      '2': 7,
      '3': 90,
    });

    component.onSubmit();

    expect(mockIngredientService.createIngredient).toHaveBeenCalledWith({
      name: 'Milk',
      ingredientGroupId: undefined,
      defaultUnitId: 1,
      parLevelQuantity: 2,
      parLevelUnitId: 1,
      shelfLives: [
        { locationId: 2, shelfLifeDays: 7 },
        { locationId: 3, shelfLifeDays: 90 },
      ],
    });
  });

  it('rejects non-positive par level quantity', () => {
    component.ingredientForm.patchValue({
      name: 'Milk',
      defaultUnit: mockUnit,
      parLevelQuantity: 0,
    });
    expect(component.ingredientForm.valid).toBeFalse();
  });

  it('preselects ingredient group from groupId query param, invalidates cache, and returns to group detail page', () => {
    const group = { id: 7, name: 'Juice' };
    mockIngredientGroupService.getIngredientGroups.and.returnValue(of([group]));
    const route = TestBed.inject(ActivatedRoute);
    route.snapshot.queryParams = { groupId: '7', returnTo: '/inventory/groups/7' };

    const scopedFixture = TestBed.createComponent(AddIngredientPageComponent);
    const scopedComponent = scopedFixture.componentInstance;
    scopedFixture.detectChanges();

    expect(scopedComponent.ingredientForm.get('ingredientGroup')?.value).toEqual(group);

    scopedComponent.ingredientForm.patchValue({ name: 'Apple Juice', defaultUnit: mockUnit });
    scopedComponent.onSubmit();

    expect(mockIngredientGroupService.invalidateCache).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/inventory/groups/7']);

    scopedComponent.onCancel();
    expect(mockRouter.navigate).toHaveBeenCalledTimes(2);
    expect(mockRouter.navigate).toHaveBeenLastCalledWith(['/inventory/groups/7']);
  });
});
