import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Recipe } from '@models/recipe.model';
import { UnitType } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { UnitService } from '@services/inventory/unit.service';
import { RecipeService } from '@services/recipe.service';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { CookingModeComponent } from './cooking-mode.component';
import { WakeLockService } from './wake-lock.service';

const COOKING_MODE_TRANSLATIONS = {
  COOKING_MODE: {
    BACK_TO_RECIPE: 'Back to recipe',
    BACK_TO_RECIPES: 'Back to recipes',
    TITLE_BADGE: 'Cooking mode',
    LOADING: 'Loading cooking mode...',
    LOAD_ERROR_TITLE: 'Unable to load recipe',
    LOAD_ERROR_DESCRIPTION:
      'Something went wrong while loading this recipe. Check your connection and try again.',
    RETRY: 'Try again',
    NOT_FOUND_TITLE: 'Recipe not found',
    NOT_FOUND_DESCRIPTION: 'The requested recipe could not be found.',
    WAKE_LOCK_ON: 'Screen awake: On',
    WAKE_LOCK_OFF: 'Keep screen on',
    WAKE_LOCK_UNSUPPORTED: 'Screen lock unavailable',
    WAKE_LOCK_ARIA: 'Toggle screen wake lock',
    SERVINGS_LABEL: 'Serving scale',
    SCALER_PRESETS_ARIA: 'Serving multiplier presets',
    DECREASE_SERVINGS: 'Decrease serving scale',
    INCREASE_SERVINGS: 'Increase serving scale',
    MULTIPLIER_VALUE: '{{multiplier}}x',
    SCALED_SERVINGS_ONE: '1 serving',
    SCALED_SERVINGS: '{{count}} servings',
    INGREDIENTS_TITLE: 'Ingredients',
    INGREDIENTS_TOGGLE_ARIA: 'Toggle ingredients list',
    INGREDIENTS_COUNT_ONE: '1 ingredient',
    INGREDIENTS_COUNT: '{{count}} ingredients',
    INGREDIENTS_CHECKED_SUMMARY: '{{checked}} of {{total}} prepped',
    NO_INGREDIENTS: 'No ingredients listed for this recipe.',
    MARK_INGREDIENT_PREPPED: 'Mark {{name}} as prepped',
    MARK_INGREDIENT_UNPREPPED: 'Mark {{name}} as not prepped',
    STEPS_TITLE: 'Steps',
    STEPS_PROGRESS: '{{completed}} of {{total}} steps done',
    STEPS_PROGRESS_ARIA: 'Cooking progress',
    CLEAR_PROGRESS: 'Clear checks',
    NO_STEPS_TITLE: 'No steps yet',
    NO_STEPS_DESCRIPTION: 'Add cooking steps to this recipe to follow along step by step.',
    STEP_NUMBER: 'Step {{number}}',
    STEP_DONE: 'Done',
    MARK_STEP_COMPLETE: 'Mark step {{number}} complete',
    MARK_STEP_INCOMPLETE: 'Mark step {{number}} incomplete',
    TIMER_START: 'Start {{label}} timer ({{time}})',
    TIMER_PAUSE: 'Pause {{label}} timer ({{time}} remaining)',
    TIMER_RESUME: 'Resume {{label}} timer ({{time}} remaining)',
    TIMER_RESET: 'Reset {{label}} timer',
    TIMER_FINISHED_TITLE: 'Timer finished',
    TIMER_FINISHED_MESSAGE: '{{label}} timer for step {{step}} is done.',
    TIMER_DISMISS: 'Dismiss timer alert',
    FINISH_AND_COOK: 'Finish & mark as cooked',
  },
};

const sampleRecipe: Recipe = {
  id: 'r1',
  name: 'Garlic Butter Salmon',
  servings: 4,
  prepTime: 10,
  cookTime: 15,
  ingredients: [
    { ingredientId: 'ing-1', quantity: 200, unitId: 1, ingredientOrder: 1 },
    { ingredientId: 'ing-2', quantity: 2, unitId: 2, ingredientOrder: 2 },
  ],
  steps: [
    { stepNumber: 1, instructionText: 'Pat salmon dry and season with salt.' },
    { stepNumber: 2, instructionText: 'Sear skin-side down for 4 min, then baste 30 sec.' },
    { stepNumber: 3, instructionText: 'Rest before serving.', timerSeconds: 60 },
  ],
};

describe('CookingModeComponent', () => {
  let fixture: ComponentFixture<CookingModeComponent>;
  let component: CookingModeComponent;
  let router: Router;
  let getRecipeById: ReturnType<typeof vi.fn>;
  let wakeLockSupported: ReturnType<typeof signal<boolean>>;
  let wakeLockActive: ReturnType<typeof signal<boolean>>;
  let wakeLockRequest: ReturnType<typeof vi.fn>;
  let wakeLockRelease: ReturnType<typeof vi.fn>;

  function configure(recipeObs = of(sampleRecipe)) {
    getRecipeById = vi.fn(() => recipeObs);
    wakeLockSupported = signal(true);
    wakeLockActive = signal(false);
    wakeLockRequest = vi.fn(async () => {
      wakeLockActive.set(true);
      return true;
    });
    wakeLockRelease = vi.fn(async () => {
      wakeLockActive.set(false);
    });

    TestBed.configureTestingModule({
      imports: [
        CookingModeComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: { ...translations, ...COOKING_MODE_TRANSLATIONS } },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: 'r1' }) } },
        },
        { provide: RecipeService, useValue: { getRecipeById } },
        {
          provide: IngredientService,
          useValue: {
            getIngredients: vi.fn(() =>
              of([
                { id: 'ing-1', name: 'Salmon fillet' },
                { id: 'ing-2', name: 'Butter' },
              ]),
            ),
          },
        },
        {
          provide: UnitService,
          useValue: {
            getUnits: vi.fn(() =>
              of([
                { id: 1, name: 'Grams', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 },
                {
                  id: 2,
                  name: 'Tablespoons',
                  shortName: 'tbsp',
                  type: UnitType.Volume,
                  toBaseFactor: 15,
                },
              ]),
            ),
          },
        },
        {
          provide: WakeLockService,
          useValue: {
            isSupported: wakeLockSupported.asReadonly(),
            isActive: wakeLockActive.asReadonly(),
            request: wakeLockRequest,
            release: wakeLockRelease,
          },
        },
      ],
    });

    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(CookingModeComponent);
    component = fixture.componentInstance;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('shows a loading spinner while fetching the recipe and renders recipe details when loaded', () => {
    const subject = new Subject<Recipe>();
    configure(subject.asObservable());
    fixture.detectChanges();

    expect(getRecipeById).toHaveBeenCalledWith('r1');
    expect(fixture.nativeElement.querySelector('pantry-spinner')).not.toBeNull();

    subject.next(sampleRecipe);
    subject.complete();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent || '';
    expect(text).toContain('Garlic Butter Salmon');
    expect(text).toContain('Salmon fillet');
    expect(text).toContain('200 g');
    expect(text).toContain('Pat salmon dry and season with salt.');
  });

  it('renders an error alert with retry when loading fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    configure(throwError(() => new HttpErrorResponse({ status: 500, statusText: 'Server Error' })));
    fixture.detectChanges();

    const alert = fixture.nativeElement.querySelector('pantry-alert');
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain('Unable to load recipe');

    getRecipeById.mockReturnValue(of(sampleRecipe));
    const retryBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((btn) => btn.textContent?.includes('Try again'));
    retryBtn?.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Garlic Butter Salmon');
  });

  it('toggles screen wake lock and reflects active/off state with icon and label', async () => {
    configure();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const wakeBtn = fixture.nativeElement.querySelector(
      '[data-testid="wake-lock-toggle"]',
    ) as HTMLButtonElement;
    expect(wakeBtn).not.toBeNull();
    expect(wakeBtn.getAttribute('aria-pressed')).toBe('true');
    expect(wakeBtn.textContent).toContain('Screen awake: On');

    wakeBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(wakeLockRelease).toHaveBeenCalled();
    expect(wakeBtn.getAttribute('aria-pressed')).toBe('false');
    expect(wakeBtn.textContent).toContain('Keep screen on');

    wakeBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(wakeLockRequest).toHaveBeenCalled();
    expect(wakeBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('scales ingredient quantities via segmented presets and -/+ steppers', () => {
    configure();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('200 g');
    expect(el.textContent).toContain('4 servings');

    // Select 1.5x preset via segmented control
    const radios = Array.from(el.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
    const preset15 = radios.find((r) => r.textContent?.trim() === '1.5x');
    expect(preset15).toBeTruthy();
    preset15?.click();
    fixture.detectChanges();

    expect(component.multiplier()).toBe(1.5);
    expect(el.textContent).toContain('300 g');
    expect(el.textContent).toContain('3 tbsp');
    expect(el.textContent).toContain('6 servings');

    // Step up with + button to 2x and 2.5x
    const plusBtn = el.querySelector('[data-testid="scaler-increase"]') as HTMLButtonElement;
    plusBtn.click();
    plusBtn.click();
    fixture.detectChanges();
    expect(component.multiplier()).toBe(2.5);
    expect(el.textContent).toContain('500 g');
    expect(el.textContent).toContain('10 servings');

    // Step down with - button back to 2x
    const minusBtn = el.querySelector('[data-testid="scaler-decrease"]') as HTMLButtonElement;
    minusBtn.click();
    fixture.detectChanges();
    expect(component.multiplier()).toBe(2);
    expect(el.textContent).toContain('400 g');
  });

  it('collapses and expands the ingredients panel and tracks ingredient checkoffs', () => {
    configure();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const toggleBtn = el.querySelector('[data-testid="ingredients-toggle"]') as HTMLButtonElement;
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-testid="ingredients-panel"]')).not.toBeNull();

    // Check off first ingredient
    component.toggleIngredient('0:ing-1');
    fixture.detectChanges();
    expect(el.textContent).toContain('1 of 2 prepped');

    // Collapse panel
    toggleBtn.click();
    fixture.detectChanges();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[data-testid="ingredients-panel"]')).toBeNull();
  });

  it('tracks step completion progress and renders thumb-friendly >= 48px touch targets', () => {
    configure();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const stepCards = el.querySelectorAll('[data-testid="step-card"]');
    expect(stepCards.length).toBe(3);

    const firstStepToggle = stepCards[0].querySelector(
      '[data-testid="step-checkbox-label"]',
    ) as HTMLElement;
    expect(firstStepToggle.className).toContain('min-h-[48px]');

    expect(el.textContent).toContain('0 of 3 steps done');

    component.toggleStep(0);
    component.toggleStep(1);
    fixture.detectChanges();

    expect(el.textContent).toContain('2 of 3 steps done');
    const progressBar = el.querySelector('[role="progressbar"]') as HTMLElement;
    expect(progressBar.getAttribute('aria-valuenow')).toBe('2');
    expect(progressBar.getAttribute('aria-valuemax')).toBe('3');
  });

  it('parses step timers and supports start, pause, reset, audio chime, and live alert on finish', () => {
    vi.useFakeTimers();

    const oscMock = {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    const gainMock = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    };
    const audioCtxMock = {
      currentTime: 0,
      destination: {},
      state: 'running',
      createOscillator: vi.fn(() => oscMock),
      createGain: vi.fn(() => gainMock),
      close: vi.fn(() => Promise.resolve()),
    };
    vi.stubGlobal(
      'AudioContext',
      vi.fn(function () {
        return audioCtxMock;
      }),
    );

    configure();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    // Step 2 has "4 min" (240s) and "30 sec" (30s); Step 3 has timerSeconds: 60 (1 min)
    const timerButtons = Array.from(
      el.querySelectorAll('[data-testid="step-timer-btn"]'),
    ) as HTMLButtonElement[];
    expect(timerButtons.length).toBe(3);
    expect(timerButtons[0].className).toContain('min-h-[48px]');
    expect(timerButtons[0].textContent).toContain('04:00');
    expect(timerButtons[1].textContent).toContain('00:30');
    expect(timerButtons[2].textContent).toContain('01:00');

    // Start 30 sec timer (index 1)
    timerButtons[1].click();
    fixture.detectChanges();
    vi.advanceTimersByTime(5000);
    fixture.detectChanges();
    expect(timerButtons[1].textContent).toContain('00:25');

    // Pause timer
    timerButtons[1].click();
    fixture.detectChanges();
    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(timerButtons[1].textContent).toContain('00:25');

    // Reset timer
    const resetBtn = el.querySelector('[data-testid="step-timer-reset"]') as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();
    resetBtn.click();
    fixture.detectChanges();
    expect(timerButtons[1].textContent).toContain('00:30');

    // Start again and let it finish completely
    timerButtons[1].click();
    fixture.detectChanges();
    vi.advanceTimersByTime(30000);
    fixture.detectChanges();

    expect(oscMock.start).toHaveBeenCalled();
    const alert = el.querySelector('[data-testid="timer-finished-alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('30 sec');

    const liveRegion = el.querySelector('[data-testid="timer-live-region"]');
    expect(liveRegion?.textContent).toContain('30 sec');

    vi.unstubAllGlobals();
  });

  it('navigates to recipe detail with openCook=true and servings=multiplier when finishing', () => {
    configure();
    fixture.detectChanges();

    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    // Scale to 1.5x
    component.setMultiplier(1.5);
    fixture.detectChanges();

    const finishBtn = fixture.nativeElement.querySelector(
      '[data-testid="finish-cooking-btn"]',
    ) as HTMLButtonElement;
    expect(finishBtn).not.toBeNull();
    expect(finishBtn.textContent).toContain('Finish & mark as cooked');

    finishBtn.click();

    expect(wakeLockRelease).toHaveBeenCalled();
    expect(navigateSpy).toHaveBeenCalledWith(['/recipes', 'r1'], {
      queryParams: { openCook: 'true', servings: 1.5 },
    });
  });

  it('shows not-found empty state on 404 and navigates back to /recipes on action click', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    configure(throwError(() => new HttpErrorResponse({ status: 404, statusText: 'Not Found' })));
    fixture.detectChanges();

    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const emptyState = fixture.nativeElement.querySelector('pantry-empty-state');
    expect(emptyState).not.toBeNull();
    expect(emptyState.textContent).toContain('Recipe not found');

    const backBtn = emptyState.querySelector('button') as HTMLButtonElement;
    backBtn.click();
    expect(navigateSpy).toHaveBeenCalledWith(['/recipes']);
  });

  it('disables wake lock toggle when unsupported and allows dismissing timer alerts without AudioContext', () => {
    vi.useFakeTimers();
    configure();
    wakeLockSupported.set(false);
    fixture.detectChanges();

    const wakeBtn = fixture.nativeElement.querySelector(
      '[data-testid="wake-lock-toggle"]',
    ) as HTMLButtonElement;
    expect(wakeBtn.disabled).toBe(true);
    expect(wakeBtn.textContent).toContain('Screen lock unavailable');

    // Run 30 sec timer without AudioContext defined
    const timerButtons = Array.from(
      fixture.nativeElement.querySelectorAll('[data-testid="step-timer-btn"]'),
    ) as HTMLButtonElement[];
    timerButtons[1].click();
    fixture.detectChanges();
    vi.advanceTimersByTime(30000);
    fixture.detectChanges();

    const alert = fixture.nativeElement.querySelector(
      '[data-testid="timer-finished-alert"]',
    ) as HTMLElement;
    expect(alert).not.toBeNull();

    const dismissBtn = alert.querySelector('button') as HTMLButtonElement;
    dismissBtn.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="timer-finished-alert"]')).toBeNull();
  });

  it('clears ingredient and step checkoffs when Clear checks is clicked', () => {
    configure();
    fixture.detectChanges();

    component.toggleIngredient('0:ing-1');
    component.toggleStep(0);
    fixture.detectChanges();
    expect(component.hasProgress()).toBe(true);

    const clearBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((btn) => btn.textContent?.includes('Clear checks'));
    expect(clearBtn).toBeTruthy();
    clearBtn?.click();
    fixture.detectChanges();

    expect(component.hasProgress()).toBe(false);
    expect(component.completedStepsCount()).toBe(0);
    expect(component.checkedIngredientsCount()).toBe(0);
  });
});
