import { CommonModule } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DiningOrderInput } from '@models/dining.model';
import { DayOfWeek, MealType, PlannedMeal } from '@models/meal-planner.model';
import { Recipe } from '@models/recipe.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { RecipeService } from '@services/recipe.service';
import {
  AlertComponent,
  CardComponent,
  EmptyStateComponent,
  FormFieldComponent,
  SearchInputComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SkeletonComponent,
} from '@ui';
import { formatCents } from '@utility/dining';
import {
  getDateForDayInWeek,
  getMondayOfWeek,
  isValidDateString,
  parseLocalDate,
  toDateString,
} from '@utility/meal-planner-dates';
import { CheckboxModule } from 'primeng/checkbox';
import { DatePickerModule } from 'primeng/datepicker';
import { InputNumberModule } from 'primeng/inputnumber';
import { switchMap } from 'rxjs';
import { APP_CURRENCY } from '../../../core/config/currency';
import { AuthService } from '../../../core/services/auth.service';
import { DiningOrderFormComponent } from './dining-order-form/dining-order-form.component';
import { DiningReceiptScanAlertsComponent } from './receipt-scan/dining-receipt-scan-alerts.component';
import { DiningReceiptScanComponent } from './receipt-scan/dining-receipt-scan.component';

@Component({
  selector: 'pantry-plan-meal-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    CheckboxModule,
    DatePickerModule,
    InputNumberModule,
    AlertComponent,
    CardComponent,
    DiningOrderFormComponent,
    DiningReceiptScanAlertsComponent,
    DiningReceiptScanComponent,
    EmptyStateComponent,
    FormFieldComponent,
    SearchInputComponent,
    SegmentedControlComponent,
    SkeletonComponent,
  ],
  templateUrl: './plan-meal-page.component.html',
  styleUrl: './plan-meal-page.component.scss',
})
export class PlanMealPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly mealPlannerService = inject(MealPlannerService);
  private readonly recipeService = inject(RecipeService);
  private readonly authService = inject(AuthService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);

  readonly diningOrderForm = viewChild(DiningOrderFormComponent);

  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  readonly days: DayOfWeek[] = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ];
  readonly mealTypes: MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
  private readonly todayDate = toDateString(new Date());

  private readonly translationsReady = toSignal(
    this.transloco.langChanges$.pipe(switchMap((lang) => this.transloco.load(lang))),
  );

  readonly mealTypeOptions = computed<SegmentedOption<MealType>[]>(() => {
    this.translationsReady();
    return this.mealTypes.map((t) => ({
      value: t,
      label: this.transloco.translate(`mealPlanner.mealTypes.${t.toLowerCase()}`),
    }));
  });

  readonly sourceModeOptions = computed<SegmentedOption<'recipe' | 'dining'>[]>(() => {
    this.translationsReady();
    return [
      { value: 'recipe', label: this.transloco.translate('dining.form.sourceCook') },
      { value: 'dining', label: this.transloco.translate('dining.common.eatOut') },
    ];
  });

  readonly editMealId = signal<string | null>(null);
  readonly isEditMode = computed(() => Boolean(this.editMealId()));
  readonly isLoadingMeal = signal<boolean>(false);
  readonly editLoadFailed = signal<boolean>(false);

  selectedDate = signal<Date>(parseLocalDate(this.todayDate));
  readonly selectedDateStr = computed(() => toDateString(this.selectedDate()));
  selectedMealType = signal<MealType>('Dinner');
  alreadyCooked = signal<boolean>(false);
  private readonly cookedTouched = signal<boolean>(false);
  private pendingRecipeId: string | null = null;

  selectedRecipe = signal<Recipe | null>(null);
  sourceMode = signal<'recipe' | 'dining'>('recipe');
  searchQuery = signal<string>('');
  servings = signal<number | null>(2);

  // Dining form bindings
  readonly diningOrderInitial = signal<DiningOrderInput | null>(null);
  readonly diningOrderDraft = signal<DiningOrderInput | null>(null);
  readonly diningTotalCents = signal<number>(0);
  readonly diningValid = signal<boolean>(false);
  readonly diningLowConfidenceFields = signal<string[]>([]);
  readonly diningReceiptPhotoUrl = signal<string | null>(null);
  readonly saveAttempted = signal<boolean>(false);

  readonly formattedDiningTotal = computed(() =>
    formatCents(this.diningTotalCents(), APP_CURRENCY),
  );

  readonly canSave = computed(() => {
    if (!this.canEdit() || this.isSaving() || this.isLoadingMeal()) return false;
    if (this.sourceMode() === 'dining') {
      return this.diningValid();
    }
    return Boolean(this.selectedRecipe()) && !this.loadFailed();
  });

  availableRecipes = signal<Recipe[]>([]);
  isLoading = signal<boolean>(false);
  loadFailed = signal<boolean>(false);
  isSaving = signal<boolean>(false);
  saveFailed = signal<boolean>(false);

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      if (params['mealId']) {
        const mealId = String(params['mealId']);
        this.editMealId.set(mealId);
        this.loadExistingMeal(mealId);
      } else {
        if (params['date'] && isValidDateString(params['date'])) {
          this.setDateFromString(params['date']);
        } else if (params['day'] && this.days.includes(params['day'])) {
          this.setDateFromString(
            getDateForDayInWeek(params['day'] as DayOfWeek, getMondayOfWeek(this.todayDate)),
          );
        }
        if (params['type'] && this.mealTypes.includes(params['type'])) {
          this.selectedMealType.set(params['type']);
        }
        if (params['recipeId']) {
          this.pendingRecipeId = params['recipeId'];
          this.applyPendingRecipeSelection();
        }
      }
    });

    this.loadRecipes();
  }

  loadExistingMeal(mealId: string): void {
    if (typeof this.mealPlannerService?.getMealPlan !== 'function') return;
    this.isLoadingMeal.set(true);
    this.editLoadFailed.set(false);
    this.mealPlannerService.getMealPlan(mealId).subscribe({
      next: (meal) => {
        if (meal) {
          this.hydrateFromMeal(meal);
        } else {
          this.editLoadFailed.set(true);
        }
        this.isLoadingMeal.set(false);
      },
      error: () => {
        this.editLoadFailed.set(true);
        this.isLoadingMeal.set(false);
      },
    });
  }

  private hydrateFromMeal(meal: PlannedMeal): void {
    if (meal.plannedDate && isValidDateString(meal.plannedDate)) {
      this.selectedDate.set(parseLocalDate(meal.plannedDate));
    }
    if (meal.mealType && this.mealTypes.includes(meal.mealType)) {
      this.selectedMealType.set(meal.mealType);
    }
    this.cookedTouched.set(true);
    this.alreadyCooked.set(Boolean(meal.cooked));

    if (meal.diningOrder) {
      this.sourceMode.set('dining');
      const order = meal.diningOrder;
      const input: DiningOrderInput = {
        restaurantId: order.restaurantId,
        restaurantName: order.restaurantName,
        orderType: order.orderType,
        items: order.items.map((item) => ({
          ...(item.dishId ? { dishId: item.dishId } : {}),
          name: item.name,
          unitPriceCents: item.unitPriceCents,
          quantity: item.quantity,
        })),
        charges: order.charges.map((charge) => ({
          kind: charge.kind,
          label: charge.label ?? null,
          amountCents: charge.amountCents,
          ratePercent: charge.ratePercent ?? null,
        })),
        ...(order.isTotalManual ? { totalCents: order.totalCents } : {}),
        receiptPhotoId: order.receiptPhotoId,
        source: order.source,
        notes: order.notes,
      };
      this.diningOrderInitial.set(input);
      this.diningOrderDraft.set(input);
      this.diningTotalCents.set(order.totalCents);
      this.diningValid.set(order.restaurantName.trim().length > 0);
    } else if (meal.recipeId) {
      this.sourceMode.set('recipe');
      this.pendingRecipeId = meal.recipeId;
      this.servings.set(meal.servings ?? 2);
      this.applyPendingRecipeSelection();
    }
  }

  loadRecipes(): void {
    this.isLoading.set(true);
    this.loadFailed.set(false);
    this.recipeService.getRecipes().subscribe({
      next: (recipes) => {
        this.availableRecipes.set(recipes);
        this.isLoading.set(false);
        this.applyPendingRecipeSelection();
      },
      error: () => {
        this.availableRecipes.set([]);
        this.selectedRecipe.set(null);
        this.loadFailed.set(true);
        this.isLoading.set(false);
      },
    });
  }

  private applyPendingRecipeSelection(): void {
    if (!this.pendingRecipeId) return;
    const match = this.availableRecipes().find((r) => r.id === this.pendingRecipeId);
    if (match) {
      const preservedServings = this.isEditMode() ? this.servings() : null;
      this.selectRecipe(match);
      if (preservedServings !== null) {
        this.servings.set(preservedServings);
      }
      this.pendingRecipeId = null;
    }
  }

  filteredRecipes(): Recipe[] {
    const q = this.searchQuery().toLowerCase().trim();
    if (!q) return this.availableRecipes();
    return this.availableRecipes().filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q)),
    );
  }

  setDate(date: Date | null): void {
    if (!date || Number.isNaN(date.getTime()) || !this.canEdit()) return;
    this.selectedDate.set(date);
    if (!this.cookedTouched()) {
      this.alreadyCooked.set(toDateString(date) < this.todayDate);
    }
  }

  setDateFromString(dateStr: string): void {
    if (!isValidDateString(dateStr)) return;
    this.setDate(parseLocalDate(dateStr));
  }

  onCookedChange(value: boolean): void {
    if (!this.canEdit()) return;
    this.cookedTouched.set(true);
    this.alreadyCooked.set(value);
  }

  selectMealType(type: MealType | undefined): void {
    if (type && this.canEdit()) this.selectedMealType.set(type);
  }

  selectSourceMode(mode: 'recipe' | 'dining' | undefined): void {
    if (mode && this.canEdit()) this.sourceMode.set(mode);
  }

  selectRecipe(recipe: Recipe): void {
    if (!this.canEdit()) return;
    this.selectedRecipe.set(recipe);
    this.servings.set(recipe.servings && recipe.servings > 0 ? recipe.servings : 2);
  }

  onDiningOrderChange(order: DiningOrderInput): void {
    this.diningOrderDraft.set(order);
  }

  onDiningTotalCentsChange(totalCents: number): void {
    this.diningTotalCents.set(totalCents);
  }

  onDiningValidityChange(valid: boolean): void {
    this.diningValid.set(valid);
  }

  saveMealPlan(): void {
    if (!this.canEdit() || this.isSaving()) return;
    this.saveAttempted.set(true);

    if (this.sourceMode() === 'dining') {
      const payload = this.diningOrderForm()?.getOrderInput() ?? this.diningOrderDraft();
      if (!payload || !this.diningValid()) return;
      this.isSaving.set(true);
      this.saveFailed.set(false);

      const editId = this.editMealId();
      if (editId) {
        this.mealPlannerService
          .updateMealPlan(editId, {
            plannedDate: this.selectedDateStr(),
            mealType: this.selectedMealType(),
            cooked: this.alreadyCooked(),
            recipeId: null,
            recipeName: payload.restaurantName,
            diningOrder: payload,
          })
          .subscribe({
            next: () => {
              this.isSaving.set(false);
              this.goBack();
            },
            error: () => {
              this.isSaving.set(false);
              this.saveFailed.set(true);
            },
          });
      } else {
        this.mealPlannerService
          .addDiningMealPlan(this.selectedDateStr(), this.selectedMealType(), payload, {
            cooked: this.alreadyCooked(),
          })
          .subscribe({
            next: () => {
              this.isSaving.set(false);
              this.goBack();
            },
            error: () => {
              this.isSaving.set(false);
              this.saveFailed.set(true);
            },
          });
      }
      return;
    }

    const recipe = this.selectedRecipe();
    if (!recipe || this.loadFailed()) return;

    const recipeToSave: Recipe = {
      ...recipe,
      servings: Math.max(1, this.servings() ?? 1),
    };

    this.isSaving.set(true);
    this.saveFailed.set(false);

    const editId = this.editMealId();
    if (editId) {
      this.mealPlannerService
        .updateMealPlan(editId, {
          plannedDate: this.selectedDateStr(),
          mealType: this.selectedMealType(),
          recipeId: recipeToSave.id,
          recipeName: recipeToSave.name,
          servings: recipeToSave.servings,
          cooked: this.alreadyCooked(),
          diningOrder: null,
        })
        .subscribe({
          next: () => {
            this.isSaving.set(false);
            this.goBack();
          },
          error: () => {
            this.isSaving.set(false);
            this.saveFailed.set(true);
          },
        });
      return;
    }

    this.mealPlannerService.addMealPlan(
      this.selectedDateStr(),
      this.selectedMealType(),
      recipeToSave,
      {
        cooked: this.alreadyCooked(),
        onSuccess: () => {
          this.isSaving.set(false);
          this.goBack();
        },
        onError: () => {
          this.isSaving.set(false);
          this.saveFailed.set(true);
        },
      },
    );
  }

  goBack(): void {
    this.router.navigate(['/meal-planner']);
  }
}
