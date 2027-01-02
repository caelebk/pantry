import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { DiningOrderInput } from '@models/dining.model';
import { ApiResponse } from '@models/http.model';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import {
  MealPlanShoppingDiffResponse,
  MealPlanSyncShoppingListItem,
  MealPlanSyncShoppingListResponse,
} from '@models/meal-plan-sync.model';
import { DayOfWeek, MealType, PlannedMeal } from '@models/meal-planner.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import {
  addDays,
  formatShortDate,
  getDateForDayInWeek,
  getDayOfWeekFromDate,
  getMondayOfWeek,
  isValidDateString,
  toDateString,
} from '@utility/meal-planner-dates';
import { recipeTotalTime } from '@utility/recipe-metadata';
import { buildAvailableBaseMap, recipeShortages } from '@utility/recipe-stock';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';
import { IngredientService } from './inventory/ingredient.service';
import { ItemService } from './inventory/item.service';
import { UnitService } from './inventory/unit.service';
import { RecipeService } from './recipe.service';
import { ShoppingListService } from './shopping-list.service';
import { ToastService } from './toast.service';

export interface UpdateMealPlanDTO {
  day?: DayOfWeek;
  plannedDate?: string;
  mealType?: MealType;
  recipeId?: string | null;
  recipeName?: string;
  diningOrder?: DiningOrderInput | null;
  prepTimeMinutes?: number | null;
  calories?: number | null;
  servings?: number | null;
  cooked?: boolean;
  cookedAt?: string | null;
  missingIngredients?: string[];
  tags?: string[];
}

@Injectable({
  providedIn: 'root',
})
export class MealPlannerService {
  private readonly http = inject(HttpClient);
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService);
  private readonly ingredientService = inject(IngredientService, { optional: true });
  private readonly recipeService = inject(RecipeService);
  private readonly itemService = inject(ItemService);
  private readonly unitService = inject(UnitService);
  private readonly apiUrl = '/api/v1/meal-plans';

  readonly days: DayOfWeek[] = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ];

  /** Current local YYYY-MM-DD date. Writable so tests can override the clock cleanly. */
  readonly todayDate = signal<string>(toDateString(new Date()));

  private readonly mealsSignal = signal<PlannedMeal[]>([]);
  readonly meals = this.mealsSignal.asReadonly();
  readonly isLoading = signal(false);
  readonly hasLoaded = signal(false);

  /** Past or cooked meals sorted newest-first for the meal history log. */
  readonly pastMeals = computed(() => {
    const today = this.todayDate();
    return this.mealsSignal()
      .filter((meal) => meal.cooked || meal.plannedDate < today)
      .slice()
      .sort((a, b) => {
        const dateCmp = b.plannedDate.localeCompare(a.plannedDate);
        if (dateCmp !== 0) return dateCmp;
        const aTime = a.cookedAt || a.createdAt || '';
        const bTime = b.cookedAt || b.createdAt || '';
        return bTime.localeCompare(aTime);
      });
  });

  private readonly stockSignal = signal<{
    recipes: Recipe[];
    items: IngredientItem[];
    units: Unit[];
    ingredients: Ingredient[];
  } | null>(null);
  readonly stockFailed = signal(false);
  /** Sorted missing recipe ids that already triggered a stock reload, to avoid reload loops. */
  private reloadedForMissingKey = '';

  getRecipeById(id: string): Recipe | undefined {
    return this.stockSignal()?.recipes.find((r) => r.id === id);
  }

  /**
   * Missing ingredients per planned meal id, computed from the recipe and current stock.
   * `null` until recipes and stock are loaded; a meal is absent when its recipe is unknown.
   */
  readonly missingByMealId = computed(() => {
    const stock = this.stockSignal();
    if (!stock) return null;
    const unitMap = new Map(stock.units.map((u) => [u.id, u]));
    const ingredientMap = new Map(stock.ingredients.map((i) => [i.id, i]));
    const recipeMap = new Map(stock.recipes.map((r) => [r.id, r]));
    const availableBaseMap = buildAvailableBaseMap(stock.items);

    const result = new Map<string, { ingredientId: string; name: string }[]>();
    for (const meal of this.mealsSignal()) {
      const recipe = recipeMap.get(meal.recipeId);
      if (!recipe) continue;
      const scale = (meal.servings || 1) / (recipe.servings || 1);
      const scaledIngredients = (recipe.ingredients || []).map((ing) => ({
        ...ing,
        quantity: ing.quantity * scale,
      }));
      const missing = recipeShortages(
        scaledIngredients,
        stock.items,
        unitMap,
        ingredientMap,
        availableBaseMap,
      ).map(({ ingredientId, name }) => ({ ingredientId, name }));
      result.set(meal.id, missing);
    }
    return result;
  });

  constructor() {
    effect(() => {
      const activeKitchen = this.authService.activeKitchen();
      if (activeKitchen) {
        this.loadMealsFromBackend();
        this.loadStock();
      } else {
        this.mealsSignal.set([]);
        this.stockSignal.set(null);
        this.hasLoaded.set(false);
        this.reloadedForMissingKey = '';
      }
    });

    // A planned meal whose recipe is not in the loaded stock means the recipes are stale.
    // Reload once per set of missing recipe ids.
    effect(() => {
      const stock = this.stockSignal();
      const meals = this.mealsSignal();
      if (!stock) return;
      const known = new Set(stock.recipes.map((r) => r.id));
      const key = [
        ...new Set(meals.map((m) => m.recipeId).filter((id) => Boolean(id) && !known.has(id))),
      ]
        .sort()
        .join(',');
      if (key === this.reloadedForMissingKey) return;
      this.reloadedForMissingKey = key;
      if (key) untracked(() => this.loadStock());
    });
  }

  /** Loads recipes and current stock used to compute missing ingredients. */
  public loadStock(): void {
    this.stockFailed.set(false);
    forkJoin({
      recipes: this.recipeService.getRecipes(),
      items: this.itemService.getItems(),
      units: this.unitService.getUnits(),
      ingredients: this.ingredientService?.getIngredients() ?? of([] as Ingredient[]),
    }).subscribe({
      next: (stock) => this.stockSignal.set(stock),
      error: (err) => {
        console.error('Failed to load stock for meal planner:', err);
        this.stockSignal.set(null);
        this.stockFailed.set(true);
      },
    });
  }

  /** Missing ingredient names for a meal, or `null` when they cannot be determined. */
  missingFor(meal: PlannedMeal): string[] | null {
    const missing = this.missingByMealId()?.get(meal.id);
    return missing ? missing.map((m) => m.name) : null;
  }

  /** Unique missing ingredients across upcoming/today meals that are not cooked yet. */
  uniqueMissingIngredients(): { ingredientId: string; name: string }[] {
    const today = this.todayDate();
    const byId = new Map<string, { ingredientId: string; name: string }>();
    for (const meal of this.mealsSignal()) {
      if (meal.cooked || meal.plannedDate < today) continue;
      for (const ing of this.missingByMealId()?.get(meal.id) ?? []) {
        byId.set(ing.ingredientId, ing);
      }
    }
    return [...byId.values()];
  }

  public loadMealsFromBackend(): void {
    this.isLoading.set(true);
    this.http
      .get<ApiResponse<PlannedMeal[]>>(this.apiUrl)
      .pipe(mapResponseData<PlannedMeal[]>())
      .subscribe({
        next: (data) => {
          this.mealsSignal.set((data || []).map((meal) => this.normalizeMeal(meal)));
          this.isLoading.set(false);
          this.hasLoaded.set(true);
        },
        error: (err) => {
          console.error('Failed to load meal plans from backend:', err);
          this.isLoading.set(false);
          this.hasLoaded.set(true);
        },
      });
  }

  getMealsForDay(day: DayOfWeek): PlannedMeal[] {
    return this.mealsSignal().filter((m) => m.day === day);
  }

  getMealsForDate(dateStr: string): PlannedMeal[] {
    return this.mealsSignal().filter((m) => m.plannedDate === dateStr);
  }

  getMealsForWeek(weekStartDate: string): PlannedMeal[] {
    const weekEnd = addDays(weekStartDate, 6);
    return this.mealsSignal().filter(
      (m) => m.plannedDate >= weekStartDate && m.plannedDate <= weekEnd,
    );
  }

  addMealPlan(
    dateOrDay: string,
    mealType: MealType,
    recipe: Recipe,
    options?: { cooked?: boolean; onSuccess?: () => void; onError?: () => void },
  ): void {
    const plannedDate = isValidDateString(dateOrDay)
      ? dateOrDay
      : getDateForDayInWeek(dateOrDay as DayOfWeek, getMondayOfWeek(this.todayDate()));
    const day = getDayOfWeekFromDate(plannedDate);
    const cooked = Boolean(options?.cooked);

    const newMealPayload = {
      day,
      plannedDate,
      mealType,
      recipeId: recipe.id,
      recipeName: recipe.name || 'Custom Meal',
      ...(recipeTotalTime(recipe) != null ? { prepTimeMinutes: recipeTotalTime(recipe) } : {}),
      ...(recipe.servings != null ? { servings: recipe.servings } : {}),
      cooked,
      missingIngredients: [],
      tags: recipe.difficulty ? [recipe.difficulty] : ['Custom'],
    };

    this.http
      .post<ApiResponse<PlannedMeal>>(this.apiUrl, newMealPayload)
      .pipe(mapResponseData<PlannedMeal>())
      .subscribe({
        next: (created) => {
          const normalized = this.normalizeMeal(created, plannedDate);
          this.mealsSignal.update((curr) => [...curr, normalized]);
          const dateLabel = formatShortDate(normalized.plannedDate);
          this.toastService.showSuccess(
            this.transloco.translate(
              cooked ? 'mealPlanner.toast.logged' : 'mealPlanner.toast.planned',
              {
                name: normalized.recipeName,
                day: dateLabel,
                mealType,
              },
            ),
            this.transloco.translate('mealPlanner.toast.title'),
          );
          options?.onSuccess?.();
        },
        error: (err) => {
          console.error('Failed to add meal plan:', err);
          this.toastService.showError(this.transloco.translate('mealPlanner.toast.saveFailed'));
          options?.onError?.();
        },
      });
  }

  getMealPlan(id: string): Observable<PlannedMeal> {
    return this.http.get<ApiResponse<PlannedMeal>>(`${this.apiUrl}/${id}`).pipe(
      mapResponseData<PlannedMeal>(),
      tap((meal) => {
        const normalized = this.normalizeMeal(meal);
        this.mealsSignal.update((curr) =>
          curr.some((m) => m.id === normalized.id)
            ? curr.map((m) => (m.id === normalized.id ? normalized : m))
            : curr,
        );
      }),
    );
  }

  addDiningMealPlan(
    dateOrDay: string,
    mealType: MealType,
    input: DiningOrderInput,
    options?: { cooked?: boolean },
  ): Observable<PlannedMeal> {
    const trimmedRestaurant = input.restaurantName.trim();
    const plannedDate = isValidDateString(dateOrDay)
      ? dateOrDay
      : getDateForDayInWeek(dateOrDay as DayOfWeek, getMondayOfWeek(this.todayDate()));
    const day = getDayOfWeekFromDate(plannedDate);
    const cooked = Boolean(options?.cooked);

    const newMealPayload = {
      day,
      plannedDate,
      mealType,
      recipeName: trimmedRestaurant,
      diningOrder: {
        ...input,
        restaurantName: trimmedRestaurant,
      },
      cooked,
      missingIngredients: [],
      tags: [],
    };

    return this.http.post<ApiResponse<PlannedMeal>>(this.apiUrl, newMealPayload).pipe(
      mapResponseData<PlannedMeal>(),
      tap((created) => {
        const normalized = this.normalizeMeal(created, plannedDate);
        this.mealsSignal.update((curr) => [...curr, normalized]);
        const dateLabel = formatShortDate(normalized.plannedDate);
        this.toastService.showSuccess(
          this.transloco.translate(
            cooked ? 'mealPlanner.toast.logged' : 'mealPlanner.toast.planned',
            {
              name: normalized.diningOrder?.restaurantName || normalized.recipeName,
              day: dateLabel,
              mealType,
            },
          ),
          this.transloco.translate('mealPlanner.toast.title'),
        );
      }),
    );
  }

  updateMealPlan(id: string, patch: UpdateMealPlanDTO): Observable<PlannedMeal> {
    const existing = this.mealsSignal().find((m) => m.id === id);
    return this.http.put<ApiResponse<PlannedMeal>>(`${this.apiUrl}/${id}`, patch).pipe(
      mapResponseData<PlannedMeal>(),
      tap((updated) => {
        const normalized = this.normalizeMeal(updated, patch.plannedDate ?? existing?.plannedDate);
        this.mealsSignal.update((curr) =>
          curr.some((m) => m.id === id)
            ? curr.map((m) => (m.id === id ? normalized : m))
            : [...curr, normalized],
        );
      }),
    );
  }

  removeMealPlan(id: string): void {
    const meal = this.mealsSignal().find((m) => m.id === id);
    this.http
      .delete<ApiResponse<unknown>>(`${this.apiUrl}/${id}`)
      .pipe(mapResponseData<unknown>())
      .subscribe({
        next: () => {
          this.mealsSignal.update((curr) => curr.filter((m) => m.id !== id));
          if (meal) {
            this.toastService.showInfo(
              this.transloco.translate('mealPlanner.toast.removed', { name: meal.recipeName }),
            );
          }
        },
        error: (err) => {
          console.error('Failed to remove meal plan:', err);
          this.toastService.showError(this.transloco.translate('mealPlanner.toast.removeFailed'));
        },
      });
  }

  toggleCooked(id: string): void {
    const meal = this.mealsSignal().find((m) => m.id === id);
    if (!meal) return;

    const nextCooked = !meal.cooked;
    this.http
      .put<ApiResponse<PlannedMeal>>(`${this.apiUrl}/${id}`, { cooked: nextCooked })
      .pipe(mapResponseData<PlannedMeal>())
      .subscribe({
        next: (updated) => {
          const normalized = this.normalizeMeal(updated, meal.plannedDate);
          this.mealsSignal.update((curr) => curr.map((m) => (m.id === id ? normalized : m)));
          if (nextCooked) {
            this.toastService.showSuccess(
              this.transloco.translate('mealPlanner.toast.cooked', { name: meal.recipeName }),
              this.transloco.translate('mealPlanner.toast.cookedTitle'),
            );
          }
        },
        error: (err) => {
          console.error('Failed to toggle cooked state:', err);
          this.toastService.showError(this.transloco.translate('mealPlanner.toast.updateFailed'));
        },
      });
  }

  addMissingToShoppingList(meal: PlannedMeal): void {
    const missing = this.missingFor(meal);
    if (missing === null) {
      this.toastService.showError(this.transloco.translate('mealPlanner.toast.stockCheckFailed'));
      return;
    }
    if (missing.length === 0) {
      this.toastService.showInfo(this.transloco.translate('mealPlanner.toast.allInStock'));
      return;
    }

    const itemsToAdd = missing.map((ing) => ({
      name: ing,
      category: 'General',
      quantity: 1,
      unit: 'pc',
      source: 'recipe_plan' as const,
      recipeName: meal.recipeName,
    }));

    this.addResolvedItems(itemsToAdd);
  }

  addAllMissingToShoppingList(): void {
    const today = this.todayDate();
    const upcoming = this.mealsSignal()
      .filter((m) => !m.cooked && m.plannedDate >= today)
      .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate));

    if (upcoming.length === 0) {
      this.toastService.showInfo(this.transloco.translate('mealPlanner.toast.allPlannedStocked'));
      return;
    }

    const startDate = upcoming[0].plannedDate;
    const endDate = upcoming[upcoming.length - 1].plannedDate;

    this.getShoppingDiff(startDate, endDate, false).subscribe({
      next: (diff) => {
        const itemsToSync: MealPlanSyncShoppingListItem[] = diff.items
          .filter((item) => item.missingQuantity > 0)
          .map((item) => ({
            ingredientId: item.ingredientId,
            name: item.ingredientName,
            quantity: item.missingQuantity,
            unit: item.unitShortName || item.unitName || 'pc',
            category: item.ingredientGroupName || 'General',
            storeId: item.suggestedStoreId,
          }));

        if (itemsToSync.length === 0) {
          this.toastService.showInfo(
            this.transloco.translate('mealPlanner.toast.allPlannedStocked'),
          );
          return;
        }

        this.syncToShoppingList(itemsToSync).subscribe({
          next: (res) => {
            const count = res.addedCount + res.mergedCount;
            this.toastService.showSuccess(
              this.transloco.translate('mealPlanner.toast.addedItems', { count }),
            );
          },
          error: (err) => {
            console.error('Failed to sync meal plan items to shopping list:', err);
            this.toastService.showError(
              this.transloco.translate('mealPlanner.toast.syncFailed') ||
                'Failed to sync meal plan to shopping list.',
            );
          },
        });
      },
      error: (err) => {
        console.error('Failed to compute meal plan shopping diff:', err);
        this.toastService.showError(
          this.transloco.translate('mealPlanner.toast.syncFailed') ||
            'Failed to sync meal plan to shopping list.',
        );
      },
    });
  }

  getShoppingDiff(
    startDate: string,
    endDate: string,
    includeCooked = false,
  ): Observable<MealPlanShoppingDiffResponse> {
    return this.http
      .post<ApiResponse<MealPlanShoppingDiffResponse>>(`${this.apiUrl}/shopping-diff`, {
        startDate,
        endDate,
        includeCooked,
      })
      .pipe(mapResponseData<MealPlanShoppingDiffResponse>());
  }

  syncToShoppingList(
    items: MealPlanSyncShoppingListItem[],
  ): Observable<MealPlanSyncShoppingListResponse> {
    return this.http
      .post<ApiResponse<MealPlanSyncShoppingListResponse>>(`${this.apiUrl}/sync-shopping-list`, {
        items,
      })
      .pipe(
        mapResponseData<MealPlanSyncShoppingListResponse>(),
        tap(() => {
          this.shoppingListService.loadItemsFromBackend?.();
        }),
      );
  }

  private normalizeMeal(meal: PlannedMeal, fallbackDate?: string): PlannedMeal {
    const plannedDate =
      meal.plannedDate && isValidDateString(meal.plannedDate)
        ? meal.plannedDate
        : fallbackDate ||
          getDateForDayInWeek(meal.day || 'Monday', getMondayOfWeek(this.todayDate()));
    return {
      ...meal,
      plannedDate,
      day: getDayOfWeekFromDate(plannedDate),
    };
  }

  private addResolvedItems(
    items: {
      name: string;
      category: string;
      quantity: number;
      unit: string;
      source: 'recipe_plan';
      recipeName: string;
    }[],
  ): void {
    if (!this.ingredientService) {
      this.shoppingListService.addMultipleItems(items);
      return;
    }
    this.ingredientService
      .getIngredients()
      .pipe(catchError(() => of([] as Ingredient[])))
      .subscribe((ingredients) => {
        const existingIngredientIds = new Set(
          this.shoppingListService
            .items()
            .map((item) => item.ingredientId)
            .filter(Boolean),
        );
        const existingNames = new Set(
          this.shoppingListService.items().map((item) => item.name.toLocaleLowerCase()),
        );
        const seen = new Set<string>();
        const resolved = items
          .map((item) => ({
            ...item,
            ingredientId: ingredients.find(
              (ingredient) => ingredient.name.toLocaleLowerCase() === item.name.toLocaleLowerCase(),
            )?.id,
          }))
          .filter((item) => {
            const key = item.ingredientId || item.name.toLocaleLowerCase();
            if (
              seen.has(key) ||
              (item.ingredientId && existingIngredientIds.has(item.ingredientId)) ||
              existingNames.has(item.name.toLocaleLowerCase())
            ) {
              return false;
            }
            seen.add(key);
            return true;
          });

        if (resolved.length === 0) {
          this.toastService.showInfo(this.transloco.translate('mealPlanner.toast.alreadyOnList'));
          return;
        }
        this.shoppingListService.addMultipleItems(resolved);
      });
  }
}
