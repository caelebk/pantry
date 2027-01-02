import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DiningOrderInput } from '@models/dining.model';
import { PlannedMeal } from '@models/meal-planner.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { DiningReceiptService } from '@services/dining-receipt.service';
import { MealPlannerService } from '@services/meal-planner.service';
import { MediaService } from '@services/media.service';
import { RecipeService } from '@services/recipe.service';
import { RestaurantService } from '@services/restaurant.service';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { PlanMealPageComponent } from './plan-meal-page.component';

describe('PlanMealPageComponent', () => {
  const recipes = [
    { id: 'r1', name: 'Pasta', servings: 4 },
    { id: 'r2', name: 'Omelette', servings: 1 },
  ];
  let navigate: ReturnType<typeof vi.fn>;
  let addMealPlan: ReturnType<typeof vi.fn>;
  let addDiningMealPlan: ReturnType<typeof vi.fn>;
  let getMealPlan: ReturnType<typeof vi.fn>;
  let updateMealPlan: ReturnType<typeof vi.fn>;

  function create(
    getRecipes: () => unknown,
    queryParams: Record<string, string> = {},
    options: { isEditorOrOwner?: boolean; visionAvailable?: boolean } = {},
  ) {
    navigate = vi.fn();
    addMealPlan = vi.fn();
    addDiningMealPlan = vi.fn().mockReturnValue(of({ id: 'm-new' }));
    getMealPlan = vi.fn().mockReturnValue(of(null));
    updateMealPlan = vi.fn().mockReturnValue(of({ id: 'm-edit' }));

    TestBed.configureTestingModule({
      imports: [
        PlanMealPageComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              mealPlanner: {
                planMeal: 'Plan meal',
                plan: {
                  save: 'Save',
                  cancel: 'Cancel',
                },
              },
              dining: {
                common: {
                  eatOut: 'Eat out',
                  orderTypes: {
                    restaurant: 'Restaurant',
                    takeout: 'Takeout',
                    delivery: 'Delivery',
                  },
                  chargeKinds: {
                    tax: 'Tax',
                    tip: 'Tip',
                    delivery_fee: 'Delivery fee',
                    service_fee: 'Service fee',
                    small_order_fee: 'Small order fee',
                    bag_fee: 'Bag fee',
                    utensil_fee: 'Utensil fee',
                    discount: 'Discount',
                    adjustment: 'Adjustment',
                    other: 'Other',
                  },
                },
                form: {
                  editMealTitle: 'Edit meal',
                  sourceCook: 'Cook a recipe',
                },
                scan: {
                  button: 'Scan receipt',
                  usesLocal: 'Uses {{name}} on this device',
                  usesCloud: 'Sends the photo to {{name}}',
                },
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { queryParams: of(queryParams) } },
        { provide: Router, useValue: { navigate } },
        {
          provide: MealPlannerService,
          useValue: { addMealPlan, addDiningMealPlan, getMealPlan, updateMealPlan },
        },
        { provide: RecipeService, useValue: { getRecipes } },
        {
          provide: RestaurantService,
          useValue: { list: () => of([]), listDishes: () => of([]) },
        },
        {
          provide: DeliveryProviderService,
          useValue: { list: () => of([]) },
        },
        {
          provide: DiningReceiptService,
          useValue: {
            getCapabilities: () =>
              of({
                vision: {
                  available: options.visionAvailable ?? true,
                  providerId: 'p1',
                  providerName: 'Ollama',
                  modelId: 'llama3.2-vision',
                  isLocal: true,
                },
              }),
            parse: () => of(),
          },
        },
        {
          provide: MediaService,
          useValue: {
            uploadPhoto: () => of(),
          },
        },
        {
          provide: AuthService,
          useValue: {
            isEditorOrOwner: () => options.isEditorOrOwner ?? true,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(PlanMealPageComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance };
  }

  it('does not preselect a recipe and ignores save until one is chosen', () => {
    const { component } = create(() => of(recipes));
    expect(component.selectedRecipe()).toBeNull();
    component.saveMealPlan();
    expect(addMealPlan).not.toHaveBeenCalled();
  });

  it('defaults servings from the selected recipe', () => {
    const { component } = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    expect(component.servings()).toBe(4);
    component.selectRecipe(recipes[1]);
    expect(component.servings()).toBe(1);
  });

  it('saves a cleared servings field as 1', () => {
    const { component } = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    component.servings.set(null);
    component.saveMealPlan();
    expect(addMealPlan.mock.calls[0][2].servings).toBe(1);
  });

  it('reads date, meal type, and recipeId query params and defaults alreadyCooked for past dates', () => {
    const { component } = create(() => of(recipes), {
      date: '2020-01-15',
      type: 'Lunch',
      recipeId: 'r2',
    });
    expect(component.selectedDateStr()).toBe('2020-01-15');
    expect(component.selectedMealType()).toBe('Lunch');
    expect(component.selectedRecipe()?.id).toBe('r2');
    expect(component.servings()).toBe(1);
    expect(component.alreadyCooked()).toBe(true);

    component.saveMealPlan();
    expect(addMealPlan).toHaveBeenCalledWith(
      '2020-01-15',
      'Lunch',
      { id: 'r2', name: 'Omelette', servings: 1 },
      expect.objectContaining({ cooked: true }),
    );
  });

  it('shows an error state without mock recipes when loading fails and blocks saving', () => {
    const { component } = create(() => throwError(() => new Error('offline')));
    expect(component.loadFailed()).toBe(true);
    expect(component.availableRecipes()).toEqual([]);
    expect(component.selectedRecipe()).toBeNull();
    component.saveMealPlan();
    expect(addMealPlan).not.toHaveBeenCalled();
  });

  it('retries loading recipes', () => {
    let fail = true;
    const { component } = create(() => (fail ? throwError(() => new Error('x')) : of(recipes)));
    fail = false;
    component.loadRecipes();
    expect(component.loadFailed()).toBe(false);
    expect(component.availableRecipes()).toEqual(recipes);
  });

  it('navigates only after a successful save', () => {
    const { component } = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    component.saveMealPlan();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.isSaving()).toBe(true);
    addMealPlan.mock.calls[0][3].onSuccess();
    expect(navigate).toHaveBeenCalledWith(['/meal-planner']);
  });

  it('stays on the page and keeps the selection when the save fails', () => {
    const { component } = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    component.saveMealPlan();
    addMealPlan.mock.calls[0][3].onError();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.saveFailed()).toBe(true);
    expect(component.isSaving()).toBe(false);
    expect(component.selectedRecipe()).toEqual(recipes[0]);
  });

  it('renders recipe cards with distinct light/dark surfaces, borders, and focus rings', () => {
    const { fixture } = create(() => of(recipes));

    const radiogroups = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
      '[role="radiogroup"]',
    );
    const recipeGroup = radiogroups[radiogroups.length - 1];
    const cards = Array.from(recipeGroup.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(cards.length).toBe(2);

    const unselected = cards[0];
    expect(unselected.className).toContain('bg-surface-100');
    expect(unselected.className).toContain('border-transparent');
    expect(unselected.className).toContain('hover:border-surface-300');
    expect(unselected.className).toContain('dark:bg-surface-700/40');
    expect(unselected.className).toContain('dark:hover:border-white/25');
    expect(unselected.className).toContain('focus-visible:outline-primary-500');

    unselected.click();
    fixture.detectChanges();
    expect(unselected.getAttribute('aria-checked')).toBe('true');
    expect(unselected.className).toContain('bg-primary-500/10');
    expect(unselected.className).toContain('dark:bg-primary-500/20');

    const servingsInput = (fixture.nativeElement as HTMLElement).querySelector('p-inputnumber');
    expect(servingsInput).not.toBeNull();
    const formField = servingsInput?.closest('pantry-form-field');
    expect(formField).not.toBeNull();
    expect(formField?.parentElement?.classList.contains('w-44')).toBe(true);
  });

  it('mounts dining-order-form in Eat out mode and saves exact DiningOrderInput payload', () => {
    const { component, fixture } = create(() => of(recipes));
    component.selectSourceMode('dining');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('pantry-dining-order-form')).not.toBeNull();
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(el.querySelector('h2')?.textContent?.trim()).toMatch(/^1\b/);
    expect(el.querySelector('[data-testid="dining-step-badge"]')?.textContent?.trim()).toBe('2');

    // Source toggle lives in Card 2 header; Scan receipt sits on the Order type row
    const orderCard = el.querySelector('pantry-dining-order-form')!;
    expect(orderCard.querySelector('pantry-segmented-control[orderHeaderActions]')).not.toBeNull();
    expect(orderCard.querySelector('pantry-dining-receipt-scan[orderTypeActions]')).not.toBeNull();

    const orderPayload: DiningOrderInput = {
      restaurantId: 'r1',
      restaurantName: 'Thai Basil',
      orderType: 'delivery',
      items: [{ dishId: 'd1', name: 'Pad Thai', unitPriceCents: 1450, quantity: 2 }],
      charges: [
        { kind: 'delivery_fee', label: null, amountCents: 399, ratePercent: null },
        { kind: 'tax', label: 'GST', amountCents: 165, ratePercent: null },
        { kind: 'tip', label: null, amountCents: 435, ratePercent: 15 },
      ],
      receiptPhotoId: null,
      source: 'manual',
      notes: 'No peanuts',
    };
    component.diningOrderInitial.set(orderPayload);
    fixture.detectChanges();

    expect(component.canSave()).toBe(true);
    component.saveMealPlan();

    expect(addDiningMealPlan).toHaveBeenCalledWith(
      component.selectedDateStr(),
      component.selectedMealType(),
      { ...orderPayload, deliveryProviderId: null, isDirectDelivery: false },
      { cooked: false },
    );
    expect(navigate).toHaveBeenCalledWith(['/meal-planner']);
  });

  it('loads existing dining meal in edit mode via ?mealId= and saves via updateMealPlan', () => {
    const existingMeal: PlannedMeal = {
      id: 'm42',
      day: 'Friday',
      plannedDate: '2026-12-04',
      mealType: 'Dinner',
      recipeId: '',
      recipeName: 'Pai Northern Thai',
      cooked: true,
      missingIngredients: [],
      diningOrder: {
        id: 'o42',
        restaurantId: 'r1',
        restaurantName: 'Pai Northern Thai',
        orderType: 'takeout',
        orderedOn: '2026-12-04',
        items: [{ id: 'i1', dishId: 'd1', name: 'Khao soi', unitPriceCents: 1800, quantity: 1 }],
        charges: [{ id: 'c1', kind: 'tax', label: 'HST', amountCents: 234, ratePercent: null }],
        subtotalCents: 1800,
        chargesCents: 234,
        totalCents: 2034,
        isTotalManual: false,
        currency: 'USD',
        receiptPhotoId: null,
        source: 'manual',
        notes: null,
      },
    };

    const { component, fixture } = create(() => of(recipes), { mealId: 'm42' });
    getMealPlan.mockReturnValue(of(existingMeal));
    component.loadExistingMeal('m42');
    fixture.detectChanges();

    expect(component.isEditMode()).toBe(true);
    expect(component.sourceMode()).toBe('dining');
    expect(component.selectedDateStr()).toBe('2026-12-04');
    expect(component.selectedMealType()).toBe('Dinner');
    expect(component.alreadyCooked()).toBe(true);

    component.saveMealPlan();
    expect(updateMealPlan).toHaveBeenCalledWith(
      'm42',
      expect.objectContaining({
        plannedDate: '2026-12-04',
        mealType: 'Dinner',
        cooked: true,
        diningOrder: expect.objectContaining({
          restaurantName: 'Pai Northern Thai',
          orderType: 'takeout',
        }),
      }),
    );
    expect(navigate).toHaveBeenCalledWith(['/meal-planner']);
  });

  it('hides Save and passes readonly to dining-order-form for viewer role', () => {
    const { component, fixture } = create(() => of(recipes), {}, { isEditorOrOwner: false });
    component.selectSourceMode('dining');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(component.canEdit()).toBe(false);
    expect(el.querySelector('[data-testid="plan-save-btn"]')).toBeNull();
    expect(el.querySelector('pantry-dining-receipt-scan button')).toBeNull();
  });

  it('mounts receipt scan trigger in Eat out mode when vision is available', () => {
    const { component, fixture } = create(() => of(recipes), {}, { visionAvailable: true });
    component.selectSourceMode('dining');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const scanEl = el.querySelector('pantry-dining-receipt-scan');
    const alertsEl = el.querySelector('pantry-dining-order-form pantry-dining-receipt-scan-alerts');
    expect(scanEl).not.toBeNull();
    expect(alertsEl).not.toBeNull();
    expect(scanEl?.textContent).toContain('Scan receipt');
    expect(scanEl?.querySelector('#dining-scan-provider-disclosure')).toBeNull();
  });
});
