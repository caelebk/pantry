import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Recipe } from '@models/recipe.model';
import { UnitType } from '@models/unit.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { UnitService } from '@services/inventory/unit.service';
import { ImportedRecipeDraftDTO } from '@services/recipe-import.service';
import { RecipeService } from '@services/recipe.service';
import { ToastService } from '@services/toast.service';
import { of, Subject, throwError } from 'rxjs';
import translations from '../../../../../../public/i18n/en.json';
import { AddRecipeFormComponent } from './add-recipe-form.component';

describe('AddRecipeFormComponent', () => {
  let component: AddRecipeFormComponent;
  let fixture: ComponentFixture<AddRecipeFormComponent>;
  let mockRecipeService: jasmine.SpyObj<RecipeService>;
  let mockIngredientService: jasmine.SpyObj<IngredientService>;
  let mockIngredientGroupService: jasmine.SpyObj<IngredientGroupService>;
  let mockUnitService: jasmine.SpyObj<UnitService>;
  let mockToastService: jasmine.SpyObj<ToastService>;
  let mockRouter: jasmine.SpyObj<Router>;
  let routeId: string | null = null;

  const mockUnitGrams = {
    id: 1,
    name: 'Grams',
    shortName: 'g',
    type: UnitType.Weight,
    toBaseFactor: 1,
  };

  const mockUnitTbsp = {
    id: 2,
    name: 'Tablespoons',
    shortName: 'tbsp',
    type: UnitType.Volume,
    toBaseFactor: 15,
  };

  const mockIngredient = {
    id: 'ing-1',
    name: 'Olive Oil',
    defaultUnit: mockUnitTbsp,
  };

  beforeEach(async () => {
    routeId = null;
    mockRecipeService = jasmine.createSpyObj('RecipeService', [
      'getRecipeById',
      'createRecipe',
      'updateRecipe',
    ]);
    mockIngredientService = jasmine.createSpyObj('IngredientService', [
      'getIngredients',
      'createIngredient',
    ]);
    mockIngredientGroupService = jasmine.createSpyObj('IngredientGroupService', [
      'getIngredientGroups',
    ]);
    mockUnitService = jasmine.createSpyObj('UnitService', ['getUnits']);
    mockToastService = jasmine.createSpyObj('ToastService', ['showSuccess', 'showError']);
    mockRouter = jasmine.createSpyObj('Router', ['navigate']);

    mockRecipeService.createRecipe.and.returnValue(
      of({
        id: 'recipe-1',
        name: 'Test Recipe',
      }),
    );
    mockIngredientService.getIngredients.and.returnValue(of([mockIngredient]));
    mockIngredientService.createIngredient.and.returnValue(
      of({
        id: 'ing-2',
        name: 'Garlic',
        defaultUnitId: 1,
      }),
    );
    mockIngredientGroupService.getIngredientGroups.and.returnValue(of([]));
    mockUnitService.getUnits.and.returnValue(of([mockUnitGrams, mockUnitTbsp]));

    await TestBed.configureTestingModule({
      imports: [
        AddRecipeFormComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              ...translations,
              RECIPE_IMPORT: {
                UNMATCHED_ALERT_TITLE: 'Unmatched ingredients from import',
                UNMATCHED_ALERT_HINT:
                  'These ingredients are not in your catalog yet. Quick-create them or pick an existing ingredient below.',
                QUICK_CREATE_ACTION: 'Quick create',
                DISMISS_SUGGESTION: 'Dismiss {{name}}',
                DISMISS_ALL_SUGGESTIONS: 'Dismiss unmatched ingredients notice',
                IMPORTED_BANNER_TITLE: 'Imported recipe draft',
                IMPORTED_BANNER_URL: 'Review the extracted details from {{source}} before saving.',
                IMPORTED_BANNER_PHOTO:
                  'Review the details extracted from your recipe photo before saving.',
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: IngredientGroupService, useValue: mockIngredientGroupService },
        { provide: UnitService, useValue: mockUnitService },
        { provide: ToastService, useValue: mockToastService },
        { provide: Router, useValue: mockRouter },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: {
                get: () => routeId,
              },
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AddRecipeFormComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders actionable validation errors and focuses their corresponding fields', async () => {
    component.submitForm();
    fixture.detectChanges();
    await fixture.whenStable();
    const summary = fixture.nativeElement.querySelector('[data-validation-summary]');
    expect(summary).toBeTruthy();
    expect(document.activeElement).toBe(summary);
    const buttons = summary.querySelectorAll('button');
    expect(buttons.length).toBe(3);
    buttons.forEach((button: HTMLButtonElement, index: number) => {
      button.click();
      expect(document.activeElement?.id).toBe(component.validationTargets[index]);
      expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
      const description = document.activeElement?.getAttribute('aria-describedby');
      expect(fixture.nativeElement.querySelector(`[id="${description}"]`)?.textContent).toContain(
        component.validationErrors[index],
      );
    });
    expect(fixture.nativeElement.querySelector('#recipe-name').getAttribute('aria-invalid')).toBe(
      'true',
    );
  });

  it('should initialize available ingredients, groups, and units', () => {
    expect(component).toBeTruthy();
    expect(component.availableIngredients.length).toBe(1);
    expect(component.availableUnits.length).toBe(2);
  });

  it('should lock unit to the default unit of the selected ingredient and auto-append next empty row', () => {
    component.recipeIngredients = [];
    component.addIngredientRow();
    const row = component.recipeIngredients[0];

    component.onIngredientChange(row, mockIngredient.id);
    expect(row.ingredientId).toBe('ing-1');
    expect(row.unitId).toBe(mockUnitTbsp.id);
    expect(component.recipeIngredients.length).toBe(2);
  });

  it('should resolve ingredient display names from the master ingredient map', () => {
    component.recipeIngredients = [];
    component.addIngredientRow();
    const row = component.recipeIngredients[0];

    expect(component.getIngredientName(row.ingredientId)).toBe('');

    row.ingredientId = mockIngredient.id;
    expect(component.getIngredientName(row.ingredientId)).toBe('Olive Oil');
  });

  it('should reorder ingredients up and down correctly', () => {
    component.recipeIngredients = [
      { id: 'row-1', ingredientId: 'ing-1', quantity: 1, unitId: 1 },
      { id: 'row-2', ingredientId: 'ing-2', quantity: 2, unitId: 2 },
    ];

    component.moveIngredientDown(0);
    expect(component.recipeIngredients[0].ingredientId).toBe('ing-2');
    expect(component.recipeIngredients[1].ingredientId).toBe('ing-1');

    component.moveIngredientUp(1);
    expect(component.recipeIngredients[0].ingredientId).toBe('ing-1');
    expect(component.recipeIngredients[1].ingredientId).toBe('ing-2');
  });

  it('should support drag and drop reordering for ingredients and steps', () => {
    component.recipeIngredients = [
      { id: '1', ingredientId: 'ing-1', quantity: 1, unitId: 1 },
      { id: '2', ingredientId: 'ing-2', quantity: 2, unitId: 2 },
    ];

    const mockDragEvent = {
      preventDefault: () => {
        /* mock */
      },
      dataTransfer: {
        setData: () => {
          /* mock */
        },
        effectAllowed: '',
        dropEffect: '',
      },
    } as unknown as DragEvent;

    component.onIngredientDragStart(mockDragEvent, 0);
    expect(component.draggedIngredientIndex).toBe(0);

    component.onIngredientDragOver(mockDragEvent, 1);
    component.onIngredientDrop(mockDragEvent, 1);
    expect(component.recipeIngredients[0].ingredientId).toBe('ing-2');
    expect(component.recipeIngredients[1].ingredientId).toBe('ing-1');
    expect(component.draggedIngredientIndex).toBeNull();

    component.recipeSteps = [
      { id: 'step-1', instructionText: 'Step 1: Chop onions', timerSeconds: null },
      { id: 'step-2', instructionText: 'Step 2: Saute in oil', timerSeconds: 300 },
    ];

    component.onStepDragStart(mockDragEvent, 0);
    expect(component.draggedStepIndex).toBe(0);

    component.onStepDragOver(mockDragEvent, 1);
    component.onStepDrop(mockDragEvent, 1);
    expect(component.recipeSteps[0].instructionText).toBe('Step 2: Saute in oil');
    expect(component.recipeSteps[1].instructionText).toBe('Step 1: Chop onions');
    expect(component.draggedStepIndex).toBeNull();
  });

  it('should open quick create ingredient dialog and create a new ingredient with customizable default unit', () => {
    component.recipeIngredients = [];
    component.addIngredientRow();
    component.recipeIngredients[0].ingredientId = mockIngredient.id;

    component.openQuickCreateIngredient(0);
    expect(component.displayQuickCreateDialog()).toBeTrue();
    expect(component.newIngredientName()).toBe('Olive Oil');

    component.newIngredientDefaultUnit.set(mockUnitGrams);
    component.submitQuickCreateIngredient();

    expect(mockIngredientService.createIngredient).toHaveBeenCalledWith({
      name: 'Olive Oil',
      ingredientGroupId: undefined,
      defaultUnitId: mockUnitGrams.id,
    });
    expect(mockToastService.showSuccess).toHaveBeenCalled();
    expect(component.displayQuickCreateDialog()).toBeFalse();
  });

  it('should validate and save recipe with custom ingredient units', () => {
    component.name = 'Tuscan Chicken';
    component.servings = 4;
    component.prepTime = 10;
    component.cookTime = 20;
    component.recipeIngredients = [
      {
        id: 'row-1',
        ingredientId: 'ing-1',
        quantity: 2,
        unitId: mockUnitTbsp.id,
      },
    ];
    component.recipeSteps = [{ instructionText: 'Cook chicken in oil', timerSeconds: null }];

    component.submitForm();
    expect(mockRecipeService.createRecipe).toHaveBeenCalledWith({
      name: 'Tuscan Chicken',
      description: undefined,
      servings: 4,
      prepTime: 10,
      cookTime: 20,
      difficultyId: 1,
      ingredients: [
        {
          ingredientId: 'ing-1',
          quantity: 2,
          unitId: mockUnitTbsp.id,
          ingredientOrder: 1,
        },
      ],
      steps: [
        {
          stepNumber: 1,
          instructionText: 'Cook chicken in oil',
          timerSeconds: undefined,
        },
      ],
    });
  });

  describe('keyboard reorder buttons', () => {
    const button = (id: string): HTMLButtonElement =>
      fixture.nativeElement.querySelector(`[id="${id}"]`);

    beforeEach(() => {
      component.recipeIngredients = [
        { id: 'r1', ingredientId: 'ing-1', quantity: 1, unitId: 2 },
        { id: 'r2', ingredientId: '', quantity: 1, unitId: null },
        { id: 'r3', ingredientId: '', quantity: 1, unitId: null },
      ];
      component.recipeSteps = [
        { id: 's1', instructionText: 'First', timerSeconds: null },
        { id: 's2', instructionText: 'Second', timerSeconds: null },
      ];
      fixture.detectChanges();
    });

    it('labels ingredient buttons with the ingredient name or row position', () => {
      expect(button('ing-move-up-r1').getAttribute('aria-label')).toBe('Move Olive Oil up');
      expect(button('ing-move-down-r2').getAttribute('aria-label')).toBe('Move ingredient 2 down');
    });

    it('labels step buttons with the step position', () => {
      expect(button('step-move-up-s2').getAttribute('aria-label')).toBe('Move step 2 up');
      expect(button('step-move-down-s1').getAttribute('aria-label')).toBe('Move step 1 down');
    });

    it('disables up on the first row and down on the last row', () => {
      expect(button('ing-move-up-r1').disabled).toBe(true);
      expect(button('ing-move-down-r1').disabled).toBe(false);
      expect(button('ing-move-down-r3').disabled).toBe(true);
      expect(button('ing-move-up-r3').disabled).toBe(false);
      expect(button('step-move-up-s1').disabled).toBe(true);
      expect(button('step-move-down-s2').disabled).toBe(true);
    });

    it('moves an ingredient row down when its button is clicked', () => {
      const original = component.recipeIngredients;
      button('ing-move-down-r1').click();
      fixture.detectChanges();
      expect(component.recipeIngredients.map((row) => row.id)).toEqual(['r2', 'r1', 'r3']);
      expect(component.recipeIngredients).not.toBe(original);
    });

    it('moves a step row up when its button is clicked', () => {
      button('step-move-up-s2').click();
      fixture.detectChanges();
      expect(component.recipeSteps.map((step) => step.id)).toEqual(['s2', 's1']);
    });

    it('ignores moves past either end', () => {
      component.moveIngredientUp(0);
      component.moveIngredientDown(2);
      component.moveStepUp(0);
      component.moveStepDown(1);
      expect(component.recipeIngredients.map((row) => row.id)).toEqual(['r1', 'r2', 'r3']);
      expect(component.recipeSteps.map((step) => step.id)).toEqual(['s1', 's2']);
    });

    it('keeps focus on the moved row button', async () => {
      button('step-move-down-s1').focus();
      button('step-move-down-s1').click();
      fixture.detectChanges();
      await fixture.whenStable();
      // s1 is now last, so its down button is disabled and focus falls back to its up button.
      expect(document.activeElement).toBe(button('step-move-up-s1'));
    });
  });

  it('does not render the tags input because the backend has no recipe tags', () => {
    expect(fixture.nativeElement.querySelector('#recipe-tags')).toBeNull();
  });

  it('uses a centered stacked-card flow without nested sub-cards and provides bottom save actions', () => {
    const el: HTMLElement = fixture.nativeElement;
    const form = el.querySelector('form');
    expect(form).toBeTruthy();
    expect(form?.classList.contains('flex')).toBeTrue();
    expect(form?.classList.contains('flex-col')).toBeTrue();
    expect(form?.classList.contains('gap-6')).toBeTrue();
    expect(form?.classList.contains('md:w-[50vw]')).toBeTrue();
    expect(form?.classList.contains('mx-auto')).toBeTrue();
    expect(form?.querySelector('.lg\\:grid-cols-12')).toBeFalsy();
    expect(form?.querySelectorAll('pantry-card[variant="sub"]').length).toBe(0);
    expect(form?.querySelectorAll('.sub-card').length).toBe(0);
    form?.querySelectorAll('pantry-card').forEach((card) => {
      expect(card.classList.contains('block')).toBeTrue();
      expect(card.classList.contains('w-full')).toBeTrue();
      expect(card.classList.contains('min-w-0')).toBeTrue();
    });

    const footerSubmit = form?.querySelector('button[type="submit"]');
    expect(footerSubmit).toBeTruthy();
  });

  describe('edit mode', () => {
    const recipe$ = new Subject<Recipe>();

    function createEditFixture(): void {
      routeId = 'recipe-9';
      mockRecipeService.getRecipeById.and.returnValue(recipe$);
      fixture = TestBed.createComponent(AddRecipeFormComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    }

    it('leaves the skeleton and returns to recipes when ingredients fail to load', () => {
      mockIngredientService.getIngredients.and.returnValue(throwError(() => new Error('down')));
      createEditFixture();
      expect(component.isLoadingRecipe()).toBeFalse();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/recipes']);
      expect(mockRecipeService.getRecipeById).not.toHaveBeenCalled();
    });

    it('shows a skeleton instead of create defaults until the recipe loads', () => {
      createEditFixture();
      expect(component.isLoadingRecipe()).toBeTrue();
      expect(fixture.nativeElement.querySelector('pantry-skeleton')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('#recipe-name')).toBeNull();

      recipe$.next({
        id: 'recipe-9',
        name: 'Loaded Soup',
        servings: 2,
        prepTime: 5,
        cookTime: 15,
        difficultyId: 2,
      } as Recipe);
      fixture.detectChanges();

      expect(component.isLoadingRecipe()).toBeFalse();
      expect(fixture.nativeElement.querySelector('pantry-skeleton')).toBeNull();
      expect(fixture.nativeElement.querySelector('#recipe-name')).toBeTruthy();
      expect(component.name).toBe('Loaded Soup');
      expect(component.totalTime).toBe(20);
    });

    it('loads existing photoId/photoUrl in edit mode and submits photoId: null when removed', () => {
      mockRecipeService.updateRecipe.and.returnValue(of({ id: 'recipe-9', name: 'Loaded Soup' }));
      createEditFixture();

      recipe$.next({
        id: 'recipe-9',
        name: 'Loaded Soup',
        servings: 2,
        prepTime: 5,
        cookTime: 15,
        difficultyId: 2,
        photoId: 'photo-99',
        photoUrl: '/api/v1/media/photo-99',
        ingredients: [{ ingredientId: 'ing-1', quantity: 1, unitId: 2 }],
        steps: [{ stepNumber: 1, instructionText: 'Simmer.' }],
      } as Recipe);
      fixture.detectChanges();

      expect(component.photoId).toBe('photo-99');
      expect(component.photoUrl).toBe('/api/v1/media/photo-99');

      component.photoId = null;
      component.photoUrl = null;
      component.submitForm();

      expect(mockRecipeService.updateRecipe).toHaveBeenCalledWith(
        'recipe-9',
        jasmine.objectContaining({ photoId: null }),
      );
    });
  });

  it('includes photoId in createRecipe payload when a photo is attached', () => {
    component.name = 'Photo Dish';
    component.photoId = 'photo-123';
    component.photoUrl = '/api/v1/media/photo-123';
    component.recipeIngredients = [{ id: 'row-1', ingredientId: 'ing-1', quantity: 1, unitId: 2 }];
    component.recipeSteps = [{ id: 's1', instructionText: 'Serve.' }];

    component.submitForm();

    expect(mockRecipeService.createRecipe).toHaveBeenCalledWith(
      jasmine.objectContaining({ photoId: 'photo-123' }),
    );
  });

  describe('importedDraft pre-fill from history.state', () => {
    afterEach(() => {
      history.replaceState(null, '');
    });

    it('pre-fills recipe fields, matched ingredients, steps, and unmatched ingredient alert', () => {
      const draft: ImportedRecipeDraftDTO = {
        name: 'Imported Lemon Pasta',
        description: 'Bright weeknight pasta',
        servings: 3,
        prepTimeMinutes: 12,
        cookTimeMinutes: 18,
        difficulty: 'Medium',
        sourceUrl: 'https://recipes.example.com/lemon-pasta',
        ingredients: [
          {
            rawText: '2 tbsp olive oil',
            quantity: 2,
            unitId: 2,
            unitName: 'tbsp',
            ingredientId: 'ing-1',
            ingredientName: 'Olive Oil',
            matchConfidence: 1,
            suggestedNewIngredientName: null,
          },
          {
            rawText: '150 g smoked garlic',
            quantity: 150,
            unitId: 1,
            unitName: 'g',
            ingredientId: null,
            ingredientName: null,
            matchConfidence: 0.4,
            suggestedNewIngredientName: 'smoked garlic',
          },
        ],
        steps: ['Boil pasta.', 'Toss with olive oil and smoked garlic.'],
        extractionMethod: 'json_ld',
      };

      history.replaceState({ importedDraft: draft }, '');
      const draftFixture = TestBed.createComponent(AddRecipeFormComponent);
      const draftComponent = draftFixture.componentInstance;
      draftFixture.detectChanges();

      expect(draftComponent.name).toBe('Imported Lemon Pasta');
      expect(draftComponent.description).toBe('Bright weeknight pasta');
      expect(draftComponent.servings).toBe(3);
      expect(draftComponent.prepTime).toBe(12);
      expect(draftComponent.cookTime).toBe(18);
      expect(draftComponent.difficultyId).toBe(2);
      expect(draftComponent.recipeSteps.map((s) => s.instructionText)).toEqual([
        'Boil pasta.',
        'Toss with olive oil and smoked garlic.',
      ]);
      expect(draftComponent.recipeIngredients.length).toBe(1);
      expect(draftComponent.recipeIngredients[0].ingredientId).toBe('ing-1');
      expect(draftComponent.recipeIngredients[0].quantity).toBe(2);
      expect(draftComponent.recipeIngredients[0].unitId).toBe(2);

      const el = draftFixture.nativeElement as HTMLElement;
      expect(el.textContent).toContain('Unmatched ingredients from import');
      expect(el.textContent).toContain('smoked garlic');

      // Quick-creating the unmatched ingredient fills the dialog and appends the row
      mockIngredientService.getIngredients.and.returnValue(
        of([mockIngredient, { id: 'ing-2', name: 'Garlic', defaultUnit: mockUnitGrams }]),
      );
      const quickCreateBtn = Array.from(el.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Quick create'),
      );
      expect(quickCreateBtn).toBeTruthy();
      quickCreateBtn!.click();
      draftFixture.detectChanges();

      expect(draftComponent.displayQuickCreateDialog()).toBeTrue();
      expect(draftComponent.newIngredientName()).toBe('smoked garlic');
      expect(draftComponent.newIngredientDefaultUnit()?.id).toBe(1);

      draftComponent.submitQuickCreateIngredient();
      draftFixture.detectChanges();

      expect(draftComponent.unmatchedImportedIngredients().length).toBe(0);
      expect(draftComponent.recipeIngredients.length).toBe(2);
      expect(draftComponent.recipeIngredients[1].ingredientId).toBe('ing-2');
      expect(draftComponent.recipeIngredients[1].quantity).toBe(150);

      draftFixture.destroy();
    });

    it('adds a fallback empty ingredient row when imported draft has only unmatched ingredients', () => {
      const draft: ImportedRecipeDraftDTO = {
        name: 'All New Dish',
        description: '',
        servings: null,
        prepTimeMinutes: null,
        cookTimeMinutes: null,
        difficulty: null,
        photoId: 'photo-9',
        ingredients: [
          {
            rawText: '1 tbsp miso paste',
            quantity: 1,
            unitId: 2,
            unitName: 'tbsp',
            ingredientId: null,
            ingredientName: null,
            matchConfidence: 0.2,
            suggestedNewIngredientName: 'miso paste',
          },
        ],
        steps: ['Whisk miso in warm broth.'],
        extractionMethod: 'ai_photo',
      };

      history.replaceState({ importedDraft: draft }, '');
      const draftFixture = TestBed.createComponent(AddRecipeFormComponent);
      const draftComponent = draftFixture.componentInstance;
      draftFixture.detectChanges();

      expect(draftComponent.name).toBe('All New Dish');
      expect(draftComponent.photoId).toBe('photo-9');
      expect(draftComponent.photoUrl).toBe('/api/v1/media/photo-9');
      expect(draftComponent.recipeIngredients.length).toBe(1);
      expect(draftComponent.recipeIngredients[0].ingredientId).toBe('');
      expect(draftComponent.unmatchedImportedIngredients().length).toBe(1);

      draftFixture.destroy();
    });
  });

  it('uses a centered stacked-card layout with aligned header actions and neutral optional badges', () => {
    const root = fixture.nativeElement.querySelector('.page-layout') as HTMLElement | null;
    expect(root).toBeTruthy();
    expect(root?.classList.contains('page-layout--form')).toBeFalse();
    expect(root?.className).not.toContain('max-w-');
    expect(root?.className).not.toContain('mx-auto');

    const form = root?.querySelector('form') as HTMLFormElement | null;
    expect(form).toBeTruthy();
    expect(form?.className).toContain('md:w-[50vw]');
    expect(form?.className).toContain('mx-auto');

    expect(root?.querySelector('.lg\\:grid-cols-12')).toBeFalsy();
    expect(root?.querySelector('.lg\\:col-span-5')).toBeFalsy();
    expect(root?.querySelector('.lg\\:col-span-7')).toBeFalsy();

    const cards = Array.from(form?.querySelectorAll('pantry-card') ?? []) as HTMLElement[];
    expect(cards.length).toBe(3);
    for (const card of cards) {
      expect(card.className).toContain('w-full');
      expect(card.className).toContain('min-w-0');
    }

    const headerActions = root?.querySelector('.page-header .page-header__actions');
    expect(headerActions).toBeFalsy();

    const footerCancel = form?.querySelector('button.btn-secondary[type="button"]');
    const footerSubmit = form?.querySelector('button.btn-primary[type="submit"]');
    expect(footerCancel).toBeTruthy();
    expect(footerSubmit).toBeTruthy();

    const optionalBadge = root?.querySelector('pantry-form-field pantry-badge');
    expect(optionalBadge).toBeTruthy();
    expect(optionalBadge?.textContent?.trim()).toBe('Optional');
    expect(optionalBadge?.innerHTML).not.toContain('bg-primary-500/10');
  });
});
