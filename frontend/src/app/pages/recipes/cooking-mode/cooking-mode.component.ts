import { CommonModule, DOCUMENT, isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { Recipe, RecipeIngredientDTO, RecipeStepDTO } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { UnitService } from '@services/inventory/unit.service';
import { RecipeService } from '@services/recipe.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  CardSurfaceDirective,
  EmptyStateComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SpinnerComponent,
} from '@ui';
import { CheckboxModule } from 'primeng/checkbox';
import { catchError, forkJoin, of } from 'rxjs';
import { formatTimerClock, parseStepTimers, scaleIngredientQuantity } from './cooking-timer.util';
import { WakeLockService } from './wake-lock.service';

export type CookingTimerStatus = 'idle' | 'running' | 'paused' | 'finished';

export interface CookingTimerState {
  id: string;
  stepIndex: number;
  label: string;
  totalSeconds: number;
  remainingSeconds: number;
  status: CookingTimerStatus;
  targetEndMs: number | null;
}

export interface FinishedTimerAlert {
  id: string;
  label: string;
  stepNumber: number;
}

const MULTIPLIER_PRESETS = [0.5, 1, 1.5, 2] as const;
const MIN_MULTIPLIER = 0.5;
const MAX_MULTIPLIER = 10;

@Component({
  selector: 'pantry-cooking-mode',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    TranslocoModule,
    CheckboxModule,
    SpinnerComponent,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    CardSurfaceDirective,
    EmptyStateComponent,
    SegmentedControlComponent,
  ],
  templateUrl: './cooking-mode.component.html',
  styleUrl: './cooking-mode.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CookingModeComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly recipeService = inject(RecipeService);
  private readonly ingredientService = inject(IngredientService);
  private readonly unitService = inject(UnitService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly document = inject(DOCUMENT);
  readonly wakeLockService = inject(WakeLockService);

  readonly multiplierStep = 0.5;
  readonly minMultiplier = MIN_MULTIPLIER;
  readonly maxMultiplier = MAX_MULTIPLIER;

  readonly recipe = signal<Recipe | null>(null);
  readonly isLoading = signal<boolean>(true);
  readonly loadFailed = signal<boolean>(false);
  readonly notFound = signal<boolean>(false);

  readonly ingredientMap = signal<Map<string, Ingredient>>(new Map());
  readonly unitMap = signal<Map<number, Unit>>(new Map());

  readonly multiplier = signal<number>(1);
  readonly ingredientsExpanded = signal<boolean>(true);
  readonly checkedIngredients = signal<Set<string>>(new Set());
  readonly checkedSteps = signal<Set<number>>(new Set());

  readonly timers = signal<CookingTimerState[]>([]);
  readonly finishedAlerts = signal<FinishedTimerAlert[]>([]);
  readonly liveAnnouncement = signal<string>('');

  readonly presetOptions = computed<SegmentedOption<number>[]>(() =>
    MULTIPLIER_PRESETS.map((value) => ({
      value,
      label: this.transloco.translate('COOKING_MODE.MULTIPLIER_VALUE', { multiplier: value }),
    })),
  );

  readonly selectedPreset = computed<number | undefined>(() => {
    const current = this.multiplier();
    return MULTIPLIER_PRESETS.includes(current as (typeof MULTIPLIER_PRESETS)[number])
      ? current
      : undefined;
  });

  readonly ingredients = computed<RecipeIngredientDTO[]>(() => this.recipe()?.ingredients ?? []);
  readonly steps = computed<RecipeStepDTO[]>(() => this.recipe()?.steps ?? []);

  readonly scaledServings = computed<number | null>(() => {
    const base = this.recipe()?.servings;
    if (typeof base !== 'number' || !Number.isFinite(base) || base <= 0) {
      return null;
    }
    return Math.round((base * this.multiplier() + Number.EPSILON) * 100) / 100;
  });

  readonly checkedIngredientsCount = computed<number>(() => this.checkedIngredients().size);
  readonly completedStepsCount = computed<number>(() => this.checkedSteps().size);
  readonly progressPercent = computed<number>(() => {
    const total = this.steps().length;
    if (total === 0) return 0;
    return Math.round((this.completedStepsCount() / total) * 100);
  });

  readonly hasProgress = computed<boolean>(
    () => this.checkedIngredients().size > 0 || this.checkedSteps().size > 0,
  );

  readonly timersByStep = computed<Map<number, CookingTimerState[]>>(() => {
    const grouped = new Map<number, CookingTimerState[]>();
    for (const timer of this.timers()) {
      const list = grouped.get(timer.stepIndex) ?? [];
      list.push(timer);
      grouped.set(timer.stepIndex, list);
    }
    return grouped;
  });

  private tickIntervalId: ReturnType<typeof setInterval> | null = null;
  private audioCloseTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private readonly handleVisibilitySync = (): void => {
    if (this.document.visibilityState === 'visible') {
      this.syncRunningTimers();
    }
  };

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.document.addEventListener('visibilitychange', this.handleVisibilitySync);
    }

    this.destroyRef.onDestroy(() => {
      this.stopTicker();
      if (this.audioCloseTimeoutId !== null) {
        clearTimeout(this.audioCloseTimeoutId);
        this.audioCloseTimeoutId = null;
      }
      if (isPlatformBrowser(this.platformId)) {
        this.document.removeEventListener('visibilitychange', this.handleVisibilitySync);
      }
      void this.wakeLockService.release();
    });
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      void this.router.navigate(['/recipes']);
      return;
    }

    if (this.wakeLockService.isSupported()) {
      void this.wakeLockService.request();
    }

    this.loadRecipe(id);
  }

  retryLoad(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.loadRecipe(id);
    }
  }

  goBackToRecipes(): void {
    void this.router.navigate(['/recipes']);
  }

  async toggleWakeLock(): Promise<void> {
    if (!this.wakeLockService.isSupported()) return;
    if (this.wakeLockService.isActive()) {
      await this.wakeLockService.release();
    } else {
      await this.wakeLockService.request();
    }
  }

  onPresetSelected(value: number | undefined): void {
    if (typeof value === 'number' && Number.isFinite(value)) {
      this.setMultiplier(value);
    }
  }

  setMultiplier(value: number): void {
    const clamped = Math.min(MAX_MULTIPLIER, Math.max(MIN_MULTIPLIER, value));
    const rounded = Math.round((clamped + Number.EPSILON) * 100) / 100;
    this.multiplier.set(rounded);
  }

  adjustMultiplier(delta: number): void {
    this.setMultiplier(this.multiplier() + delta);
  }

  toggleIngredientsPanel(): void {
    this.ingredientsExpanded.update((open) => !open);
  }

  ingredientRowKey(ing: RecipeIngredientDTO, index: number): string {
    return `${ing.ingredientOrder ?? index}:${ing.ingredientId}`;
  }

  isIngredientChecked(key: string): boolean {
    return this.checkedIngredients().has(key);
  }

  toggleIngredient(key: string): void {
    this.checkedIngredients.update((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  getIngredientName(ing: RecipeIngredientDTO): string {
    return this.ingredientMap().get(ing.ingredientId)?.name || ing.ingredientId;
  }

  getScaledIngredientAmount(ing: RecipeIngredientDTO): string {
    const qty = scaleIngredientQuantity(ing.quantity, this.multiplier());
    const unit = ing.unitId ? this.unitMap().get(ing.unitId) : undefined;
    const unitLabel = unit?.shortName || unit?.name || '';
    return unitLabel ? `${qty} ${unitLabel}` : qty;
  }

  isStepChecked(stepIndex: number): boolean {
    return this.checkedSteps().has(stepIndex);
  }

  toggleStep(stepIndex: number): void {
    this.checkedSteps.update((prev) => {
      const next = new Set(prev);
      if (next.has(stepIndex)) {
        next.delete(stepIndex);
      } else {
        next.add(stepIndex);
      }
      return next;
    });
  }

  clearProgress(): void {
    this.checkedIngredients.set(new Set());
    this.checkedSteps.set(new Set());
  }

  formatClock(seconds: number): string {
    return formatTimerClock(seconds);
  }

  onTimerChipClick(timerId: string): void {
    const target = this.timers().find((t) => t.id === timerId);
    if (!target) return;

    if (target.status === 'running') {
      this.pauseTimer(timerId);
    } else if (target.status === 'finished') {
      this.resetTimer(timerId);
    } else {
      this.startTimer(timerId);
    }
  }

  startTimer(timerId: string): void {
    const now = Date.now();
    this.timers.update((list) =>
      list.map((timer) => {
        if (timer.id !== timerId) return timer;
        const remaining = timer.remainingSeconds > 0 ? timer.remainingSeconds : timer.totalSeconds;
        return {
          ...timer,
          remainingSeconds: remaining,
          status: 'running',
          targetEndMs: now + remaining * 1000,
        };
      }),
    );
    this.ensureTicker();
  }

  pauseTimer(timerId: string): void {
    const now = Date.now();
    this.timers.update((list) =>
      list.map((timer) => {
        if (timer.id !== timerId || timer.status !== 'running') return timer;
        const remaining =
          timer.targetEndMs !== null
            ? Math.max(0, Math.ceil((timer.targetEndMs - now) / 1000))
            : timer.remainingSeconds;
        return {
          ...timer,
          remainingSeconds: remaining,
          status: remaining === 0 ? 'finished' : 'paused',
          targetEndMs: null,
        };
      }),
    );
    this.stopTickerIfIdle();
  }

  resetTimer(timerId: string): void {
    this.timers.update((list) =>
      list.map((timer) =>
        timer.id === timerId
          ? {
              ...timer,
              remainingSeconds: timer.totalSeconds,
              status: 'idle',
              targetEndMs: null,
            }
          : timer,
      ),
    );
    this.dismissFinishedAlert(timerId);
    this.stopTickerIfIdle();
  }

  dismissFinishedAlert(timerId: string): void {
    this.finishedAlerts.update((alerts) => alerts.filter((alert) => alert.id !== timerId));
  }

  timerAriaLabel(timer: CookingTimerState): string {
    const time = this.formatClock(timer.remainingSeconds);
    switch (timer.status) {
      case 'running':
        return this.transloco.translate('COOKING_MODE.TIMER_PAUSE', {
          label: timer.label,
          time,
        });
      case 'paused':
        return this.transloco.translate('COOKING_MODE.TIMER_RESUME', {
          label: timer.label,
          time,
        });
      case 'finished':
        return this.transloco.translate('COOKING_MODE.TIMER_RESET', {
          label: timer.label,
        });
      default:
        return this.transloco.translate('COOKING_MODE.TIMER_START', {
          label: timer.label,
          time,
        });
    }
  }

  finishAndMarkCooked(): void {
    const current = this.recipe();
    if (!current) return;

    void this.wakeLockService.release();
    void this.router.navigate(['/recipes', current.id], {
      queryParams: {
        openCook: 'true',
        servings: this.multiplier(),
      },
    });
  }

  private loadRecipe(id: string): void {
    this.isLoading.set(true);
    this.loadFailed.set(false);
    this.notFound.set(false);
    this.recipe.set(null);
    this.checkedIngredients.set(new Set());
    this.checkedSteps.set(new Set());
    this.finishedAlerts.set([]);
    this.stopTicker();

    forkJoin({
      recipe: this.recipeService.getRecipeById(id),
      ingredients: this.ingredientService.getIngredients().pipe(catchError(() => of([]))),
      units: this.unitService.getUnits().pipe(catchError(() => of([]))),
    }).subscribe({
      next: ({ recipe, ingredients, units }) => {
        this.recipe.set(recipe);
        this.ingredientMap.set(new Map(ingredients.map((ing) => [ing.id, ing])));
        this.unitMap.set(new Map(units.map((u) => [u.id, u])));
        this.timers.set(this.buildTimersForRecipe(recipe));
        this.isLoading.set(false);
      },
      error: (err) => {
        console.error('Failed to load recipe for cooking mode', err);
        const isMissing =
          err instanceof HttpErrorResponse && (err.status === 404 || err.status === 400);
        this.notFound.set(isMissing);
        this.loadFailed.set(!isMissing);
        this.isLoading.set(false);
      },
    });
  }

  private buildTimersForRecipe(recipe: Recipe): CookingTimerState[] {
    const result: CookingTimerState[] = [];
    const steps = recipe.steps ?? [];

    steps.forEach((step, stepIndex) => {
      const parsed = parseStepTimers(step.instructionText ?? '');
      parsed.forEach((item, timerIdx) => {
        result.push({
          id: `step-${stepIndex}-timer-${timerIdx}`,
          stepIndex,
          label: item.label,
          totalSeconds: item.durationSeconds,
          remainingSeconds: item.durationSeconds,
          status: 'idle',
          targetEndMs: null,
        });
      });

      if (
        typeof step.timerSeconds === 'number' &&
        Number.isFinite(step.timerSeconds) &&
        step.timerSeconds > 0 &&
        !parsed.some((item) => item.durationSeconds === step.timerSeconds)
      ) {
        const seconds = Math.round(step.timerSeconds);
        result.push({
          id: `step-${stepIndex}-timer-explicit`,
          stepIndex,
          label: formatTimerClock(seconds),
          totalSeconds: seconds,
          remainingSeconds: seconds,
          status: 'idle',
          targetEndMs: null,
        });
      }
    });

    return result;
  }

  private ensureTicker(): void {
    if (this.tickIntervalId !== null) return;
    this.tickIntervalId = setInterval(() => {
      this.syncRunningTimers();
    }, 1000);
  }

  private stopTickerIfIdle(): void {
    const anyRunning = this.timers().some((t) => t.status === 'running');
    if (!anyRunning) {
      this.stopTicker();
    }
  }

  private stopTicker(): void {
    if (this.tickIntervalId !== null) {
      clearInterval(this.tickIntervalId);
      this.tickIntervalId = null;
    }
  }

  private syncRunningTimers(): void {
    const now = Date.now();
    const newlyFinished: CookingTimerState[] = [];
    let changed = false;

    this.timers.update((list) =>
      list.map((timer) => {
        if (timer.status !== 'running' || timer.targetEndMs === null) {
          return timer;
        }
        const remaining = Math.max(0, Math.ceil((timer.targetEndMs - now) / 1000));
        if (remaining === timer.remainingSeconds && remaining > 0) {
          return timer;
        }
        changed = true;
        if (remaining <= 0) {
          const finished: CookingTimerState = {
            ...timer,
            remainingSeconds: 0,
            status: 'finished',
            targetEndMs: null,
          };
          newlyFinished.push(finished);
          return finished;
        }
        return {
          ...timer,
          remainingSeconds: remaining,
        };
      }),
    );

    if (newlyFinished.length > 0) {
      this.onTimersFinished(newlyFinished);
    }
    if (changed) {
      this.stopTickerIfIdle();
    }
  }

  private onTimersFinished(finishedTimers: CookingTimerState[]): void {
    this.playTimerChime();

    for (const timer of finishedTimers) {
      const stepNumber = timer.stepIndex + 1;
      this.finishedAlerts.update((prev) => {
        const filtered = prev.filter((item) => item.id !== timer.id);
        return [...filtered, { id: timer.id, label: timer.label, stepNumber }];
      });

      const announcement = this.transloco.translate('COOKING_MODE.TIMER_FINISHED_MESSAGE', {
        label: timer.label,
        step: stepNumber,
      });
      this.liveAnnouncement.set(announcement);
    }
  }

  private playTimerChime(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const win = window as Window & {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = globalThis.AudioContext ?? win.AudioContext ?? win.webkitAudioContext;
    if (typeof AudioCtx !== 'function') return;

    try {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, index) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = now + index * 0.14;
        const stop = start + 0.28;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, stop);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(stop);
      });

      if (this.audioCloseTimeoutId !== null) {
        clearTimeout(this.audioCloseTimeoutId);
      }
      this.audioCloseTimeoutId = setTimeout(() => {
        this.audioCloseTimeoutId = null;
        if (typeof ctx.close === 'function') {
          void ctx.close().catch(() => undefined);
        }
      }, 1000);
    } catch {
      // Ignore audio errors when Web Audio is unavailable or blocked by autoplay policies.
    }
  }
}
