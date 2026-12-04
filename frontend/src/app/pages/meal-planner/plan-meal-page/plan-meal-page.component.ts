import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DayOfWeek, MealType } from '@models/meal-planner.model';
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
  private readonly destroyRef = inject(DestroyRef);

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

  private readonly transloco = inject(TranslocoService);
  // Re-emits once the active language's translations are loaded, so computed labels refresh.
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

  selectedDate = signal<Date>(parseLocalDate(this.todayDate));
  readonly selectedDateStr = computed(() => toDateString(this.selectedDate()));
  selectedMealType = signal<MealType>('Dinner');
  alreadyCooked = signal<boolean>(false);
  private readonly cookedTouched = signal<boolean>(false);
  private pendingRecipeId: string | null = null;

  selectedRecipe = signal<Recipe | null>(null);
  searchQuery = signal<string>('');
  servings = signal<number | null>(2);

  availableRecipes = signal<Recipe[]>([]);
  isLoading = signal<boolean>(false);
  loadFailed = signal<boolean>(false);
  isSaving = signal<boolean>(false);
  saveFailed = signal<boolean>(false);

  ngOnInit(): void {
    // Read query params if provided (e.g. ?date=2026-12-03&type=Lunch&recipeId=r1)
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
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
    });

    this.loadRecipes();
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
      this.selectRecipe(match);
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
    if (!date || Number.isNaN(date.getTime())) return;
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
    this.cookedTouched.set(true);
    this.alreadyCooked.set(value);
  }

  selectMealType(type: MealType | undefined): void {
    if (type) this.selectedMealType.set(type);
  }

  selectRecipe(recipe: Recipe): void {
    this.selectedRecipe.set(recipe);
    this.servings.set(recipe.servings && recipe.servings > 0 ? recipe.servings : 2);
  }

  saveMealPlan(): void {
    const recipe = this.selectedRecipe();
    if (!recipe || this.loadFailed() || this.isSaving()) return;

    // Create recipe copy with updated servings if modified
    const recipeToSave: Recipe = {
      ...recipe,
      servings: Math.max(1, this.servings() ?? 1),
    };

    this.isSaving.set(true);
    this.saveFailed.set(false);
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
