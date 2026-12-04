import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { MealPlannerService } from '@services/meal-planner.service';
import { RecipeService } from '@services/recipe.service';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { PlanMealPageComponent } from './plan-meal-page.component';

describe('PlanMealPageComponent', () => {
  const recipes = [
    { id: 'r1', name: 'Pasta', servings: 4 },
    { id: 'r2', name: 'Omelette', servings: 1 },
  ];
  let navigate: ReturnType<typeof vi.fn>;
  let addMealPlan: ReturnType<typeof vi.fn>;

  function create(getRecipes: () => unknown, queryParams: Record<string, string> = {}) {
    navigate = vi.fn();
    addMealPlan = vi.fn();
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: {} },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of(queryParams) } },
        { provide: Router, useValue: { navigate } },
        { provide: MealPlannerService, useValue: { addMealPlan } },
        { provide: RecipeService, useValue: { getRecipes } },
      ],
    });
    const fixture = TestBed.createComponent(PlanMealPageComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('does not preselect a recipe and ignores save until one is chosen', () => {
    const component = create(() => of(recipes));
    expect(component.selectedRecipe()).toBeNull();
    component.saveMealPlan();
    expect(addMealPlan).not.toHaveBeenCalled();
  });

  it('defaults servings from the selected recipe', () => {
    const component = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    expect(component.servings()).toBe(4);
    component.selectRecipe(recipes[1]);
    expect(component.servings()).toBe(1);
  });

  it('saves a cleared servings field as 1', () => {
    const component = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    component.servings.set(null);
    component.saveMealPlan();
    expect(addMealPlan.mock.calls[0][2].servings).toBe(1);
  });

  it('reads date, meal type, and recipeId query params and defaults alreadyCooked for past dates', () => {
    const component = create(() => of(recipes), {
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
    const component = create(() => throwError(() => new Error('offline')));
    expect(component.loadFailed()).toBe(true);
    expect(component.availableRecipes()).toEqual([]);
    expect(component.selectedRecipe()).toBeNull();
    component.saveMealPlan();
    expect(addMealPlan).not.toHaveBeenCalled();
  });

  it('retries loading recipes', () => {
    let fail = true;
    const component = create(() => (fail ? throwError(() => new Error('x')) : of(recipes)));
    fail = false;
    component.loadRecipes();
    expect(component.loadFailed()).toBe(false);
    expect(component.availableRecipes()).toEqual(recipes);
  });

  it('navigates only after a successful save', () => {
    const component = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    component.saveMealPlan();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.isSaving()).toBe(true);
    addMealPlan.mock.calls[0][3].onSuccess();
    expect(navigate).toHaveBeenCalledWith(['/meal-planner']);
  });

  it('stays on the page and keeps the selection when the save fails', () => {
    const component = create(() => of(recipes));
    component.selectRecipe(recipes[0]);
    component.saveMealPlan();
    addMealPlan.mock.calls[0][3].onError();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.saveFailed()).toBe(true);
    expect(component.isSaving()).toBe(false);
    expect(component.selectedRecipe()).toEqual(recipes[0]);
  });

  it('renders recipe cards with distinct light/dark surfaces, borders, and focus rings', () => {
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: {} },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: MealPlannerService, useValue: { addMealPlan: vi.fn() } },
        { provide: RecipeService, useValue: { getRecipes: () => of(recipes) } },
      ],
    });
    const fixture = TestBed.createComponent(PlanMealPageComponent);
    fixture.detectChanges();

    const radiogroups = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
      '[role="radiogroup"]',
    );
    const recipeGroup = radiogroups[radiogroups.length - 1];
    const cards = Array.from(recipeGroup.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(cards.length).toBe(2);

    // Unselected recipe cards use a borderless tonal fill at rest and reveal a border on hover/selection.
    const unselected = cards[0];
    expect(unselected.className).toContain('bg-surface-100');
    expect(unselected.className).toContain('border-transparent');
    expect(unselected.className).toContain('hover:border-surface-300');
    expect(unselected.className).toContain('dark:bg-surface-700/40');
    expect(unselected.className).toContain('dark:hover:border-white/25');
    expect(unselected.className).toContain('focus-visible:outline-primary-500');
    expect(unselected.className).not.toContain('dark:bg-surface-800/60');
    expect(unselected.className).not.toContain('dark:border-white/[0.12]');

    unselected.click();
    fixture.detectChanges();
    expect(unselected.getAttribute('aria-checked')).toBe('true');
    expect(unselected.className).toContain('bg-primary-500/10');
    expect(unselected.className).toContain('dark:bg-primary-500/20');

    // Step 3 servings stepper renders inside a compact form field container.
    const servingsInput = (fixture.nativeElement as HTMLElement).querySelector('p-inputnumber');
    expect(servingsInput).not.toBeNull();
    const formField = servingsInput?.closest('pantry-form-field');
    expect(formField).not.toBeNull();
    expect(formField?.parentElement?.classList.contains('w-44')).toBe(true);
  });
});
