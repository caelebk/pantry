import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { OrderType } from '@models/dining.model';
import {
  DayOfWeek,
  MealHistoryFilter,
  MealPlannerViewMode,
  MealType,
  PlannedMeal,
} from '@models/meal-planner.model';
import { MealPlannerService } from '@services/meal-planner.service';
import {
  CardComponent,
  EmptyStateComponent,
  SearchInputComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SkeletonComponent,
  TooltipComponent,
} from '@ui';
import { formatCents, ORDER_TYPE_ICON } from '@utility/dining';
import {
  addDays,
  formatFullDate,
  formatWeekRange,
  getMondayOfWeek,
} from '@utility/meal-planner-dates';
import { switchMap } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { CookRecipeDialogComponent } from '../recipes/recipe-components/cook-recipe-dialog/cook-recipe-dialog.component';
import { MealPlanSyncDialogComponent } from './meal-plan-sync-dialog/meal-plan-sync-dialog.component';
import { WeeklyViewComponent } from './weekly-view/weekly-view.component';

@Component({
  selector: 'pantry-meal-planner',
  standalone: true,
  imports: [
    RouterLink,
    TranslocoModule,
    WeeklyViewComponent,
    CookRecipeDialogComponent,
    MealPlanSyncDialogComponent,
    CardComponent,
    SearchInputComponent,
    SegmentedControlComponent,
    SkeletonComponent,
    EmptyStateComponent,
    TooltipComponent,
  ],
  templateUrl: './meal-planner.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MealPlannerComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService, { optional: true });
  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );
  readonly mealPlannerService = inject(MealPlannerService);

  private readonly translationsReady = toSignal(
    this.transloco.langChanges$.pipe(switchMap((lang) => this.transloco.load(lang))),
  );

  readonly viewMode = signal<MealPlannerViewMode>('week');
  readonly selectedWeekStart = signal<string>(getMondayOfWeek(this.mealPlannerService.todayDate()));
  readonly historyFilter = signal<MealHistoryFilter>('all');
  readonly historySearch = signal<string>('');
  readonly cookDialogVisible = signal<boolean>(false);
  readonly cookingMeal = signal<PlannedMeal | null>(null);
  readonly syncDialogVisible = signal<boolean>(false);

  readonly viewModeOptions = computed<SegmentedOption<MealPlannerViewMode>[]>(() => {
    this.translationsReady();
    return [
      { value: 'week', label: this.transloco.translate('mealPlanner.viewMode.week') },
      { value: 'history', label: this.transloco.translate('mealPlanner.viewMode.history') },
    ];
  });

  readonly historyFilterOptions = computed<SegmentedOption<MealHistoryFilter>[]>(() => {
    this.translationsReady();
    return [
      { value: 'all', label: this.transloco.translate('mealPlanner.history.filters.all') },
      { value: 'cooked', label: this.transloco.translate('mealPlanner.history.filters.cooked') },
      {
        value: 'uncooked',
        label: this.transloco.translate('mealPlanner.history.filters.uncooked'),
      },
    ];
  });

  readonly plannedMeals = computed(() => {
    const start = this.selectedWeekStart();
    const end = addDays(start, 6);
    return this.mealPlannerService
      .meals()
      .filter((meal) => meal.plannedDate >= start && meal.plannedDate <= end);
  });

  readonly totalPlannedCount = computed(() => this.plannedMeals().length);
  readonly selectedWeekEnd = computed(() => addDays(this.selectedWeekStart(), 6));
  readonly weekRangeLabel = computed(() => formatWeekRange(this.selectedWeekStart()));
  readonly isCurrentWeek = computed(
    () => this.selectedWeekStart() === getMondayOfWeek(this.mealPlannerService.todayDate()),
  );
  readonly weekIncludesUpcoming = computed(
    () => addDays(this.selectedWeekStart(), 6) >= this.mealPlannerService.todayDate(),
  );

  readonly missingItemsCount = computed(() => {
    const today = this.mealPlannerService.todayDate();
    const unique = new Set<string>();
    for (const meal of this.plannedMeals()) {
      if (meal.cooked || meal.plannedDate < today || meal.diningOrder != null) continue;
      for (const name of this.mealPlannerService.missingFor(meal) ?? []) {
        unique.add(name.trim().toLowerCase());
      }
    }
    return unique.size;
  });
  readonly activeCookServingsMultiplier = computed(() => {
    const meal = this.cookingMeal();
    if (!meal) return 1;
    const recipe = this.mealPlannerService.getRecipeById(meal.recipeId);
    const baseServings = recipe?.servings || 1;
    const plannedServings = meal.servings || baseServings;
    return Math.max(0.25, Math.round((plannedServings / baseServings) * 100) / 100);
  });
  readonly stockKnown = computed(() => this.mealPlannerService.missingByMealId() !== null);
  readonly missingMealsCount = computed(() => {
    const today = this.mealPlannerService.todayDate();
    return this.plannedMeals().filter(
      (meal) =>
        !meal.cooked &&
        meal.diningOrder == null &&
        meal.plannedDate >= today &&
        (this.mealPlannerService.missingFor(meal)?.length ?? 0) > 0,
    ).length;
  });

  readonly pastMeals = computed(() => this.mealPlannerService.pastMeals());

  readonly filteredPastMeals = computed(() => {
    const filter = this.historyFilter();
    const query = this.historySearch().trim().toLowerCase();
    return this.pastMeals().filter((meal) => {
      if (filter === 'cooked' && !meal.cooked) return false;
      if (filter === 'uncooked' && meal.cooked) return false;
      if (query) {
        const displayName = (meal.diningOrder?.restaurantName || meal.recipeName).toLowerCase();
        if (!displayName.includes(query)) return false;
      }
      return true;
    });
  });

  ngOnInit(): void {
    // Stock changes outside this page, so refresh it on every visit.
    this.mealPlannerService.loadStock();
  }

  setViewMode(mode: MealPlannerViewMode | undefined): void {
    if (mode) this.viewMode.set(mode);
  }

  setHistoryFilter(filter: MealHistoryFilter | undefined): void {
    if (filter) this.historyFilter.set(filter);
  }

  previousWeek(): void {
    this.selectedWeekStart.update((start) => addDays(start, -7));
  }

  nextWeek(): void {
    this.selectedWeekStart.update((start) => addDays(start, 7));
  }

  goToToday(): void {
    this.selectedWeekStart.set(getMondayOfWeek(this.mealPlannerService.todayDate()));
  }

  clearHistoryFilters(): void {
    this.historyFilter.set('all');
    this.historySearch.set('');
  }

  formatMealDate(dateStr: string): string {
    return formatFullDate(dateStr);
  }

  openAddModal(eventPayload?: { date?: string; day?: DayOfWeek; mealType?: MealType }): void {
    if (eventPayload) {
      const queryParams: Record<string, string> = {};
      if (eventPayload.date) queryParams['date'] = eventPayload.date;
      else if (eventPayload.day) queryParams['day'] = eventPayload.day;
      if (eventPayload.mealType) queryParams['type'] = eventPayload.mealType;
      this.router.navigate(['/meal-planner/new'], { queryParams });
    } else {
      this.router.navigate(['/meal-planner/new']);
    }
  }

  planAgain(meal: PlannedMeal): void {
    const queryParams: Record<string, string> = { type: meal.mealType };
    if (meal.recipeId) queryParams['recipeId'] = meal.recipeId;
    this.router.navigate(['/meal-planner/new'], { queryParams });
  }

  toggleCooked(id: string): void {
    this.mealPlannerService.toggleCooked(id);
  }

  onCookButtonClick(meal: PlannedMeal): void {
    if (meal.diningOrder == null && !meal.cooked && meal.recipeId) {
      this.openCookDialog(meal);
      return;
    }
    this.mealPlannerService.toggleCooked(meal.id);
  }

  openCookDialog(meal: PlannedMeal): void {
    if (meal.diningOrder != null || !meal.recipeId) {
      this.mealPlannerService.toggleCooked(meal.id);
      return;
    }
    this.cookingMeal.set(meal);
    this.cookDialogVisible.set(true);
  }

  isDiningMeal(meal: PlannedMeal): boolean {
    return meal.diningOrder != null;
  }

  orderTypeIcon(orderType: OrderType): string {
    return ORDER_TYPE_ICON[orderType];
  }

  formatDiningTotal(meal: PlannedMeal): string {
    const order = meal.diningOrder;
    if (!order) return '';
    return formatCents(order.totalCents, order.currency);
  }

  mealDisplayName(meal: PlannedMeal): string {
    return meal.diningOrder ? meal.diningOrder.restaurantName : meal.recipeName;
  }

  onCookDialogVisibleChange(visible: boolean): void {
    this.cookDialogVisible.set(visible);
    if (!visible) {
      this.cookingMeal.set(null);
    }
  }

  onMealCooked(): void {
    this.mealPlannerService.loadMealsFromBackend();
    this.mealPlannerService.loadStock();
  }

  removeMeal(id: string): void {
    this.mealPlannerService.removeMealPlan(id);
  }

  retryLoadStock(): void {
    this.mealPlannerService.loadStock();
  }

  syncAllMissingToShoppingList(): void {
    this.mealPlannerService.addAllMissingToShoppingList();
  }

  openSyncDialog(): void {
    this.syncDialogVisible.set(true);
  }

  onSyncDialogVisibleChange(visible: boolean): void {
    this.syncDialogVisible.set(visible);
  }

  onShoppingListSynced(): void {
    this.mealPlannerService.loadStock();
  }
}
