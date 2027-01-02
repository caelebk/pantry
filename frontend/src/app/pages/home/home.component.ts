import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DeliveryProviderDTO } from '@models/delivery-provider.model';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { Location } from '@models/location.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { MealPlannerService } from '@services/meal-planner.service';
import { RecipeService } from '@services/recipe.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  CardSurfaceDirective,
  ConfirmDialogService,
  EmptyStateComponent,
  SkeletonComponent,
} from '@ui';
import { formatCents } from '@utility/dining';
import { isExpired, isExpiringSoon } from '@utility/itemUtility/ItemUtility';
import {
  addDays,
  formatShortDate,
  getMondayOfWeek,
  toDateString,
} from '@utility/meal-planner-dates';
import { CookableRecipesContainerComponent } from './home-components/cookable-recipes-container/cookable-recipes-container.component';
import { ItemsContainerComponent } from './home-components/items-container/items-container.component';
import { LocationOverviewContainerComponent } from './home-components/location-overview-container/location-overview-container.component';
import { LowStockContainerComponent } from './home-components/low-stock-container/low-stock-container.component';
import { ShoppingOverviewContainerComponent } from './home-components/shopping-overview-container/shopping-overview-container.component';
import { TodayMealsContainerComponent } from './home-components/today-meals-container/today-meals-container.component';

import { ChangeDetectionStrategy, DestroyRef, effect } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'pantry-home',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    TranslocoModule,
    SkeletonComponent,
    EmptyStateComponent,
    AlertComponent,
    CardSurfaceDirective,
    ItemsContainerComponent,
    LocationOverviewContainerComponent,
    CookableRecipesContainerComponent,
    LowStockContainerComponent,
    TodayMealsContainerComponent,
    ShoppingOverviewContainerComponent,
  ],
  templateUrl: './home.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent {
  private readonly itemService = inject(ItemService);
  private readonly ingredientService = inject(IngredientService);
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly mealPlannerService = inject(MealPlannerService);
  private readonly recipeService = inject(RecipeService);
  private readonly deliveryProviderService = inject(DeliveryProviderService);
  private readonly locationService = inject(LocationService);
  private readonly unitService = inject(UnitService);
  private readonly toastService = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly transloco = inject(TranslocoService);

  items = signal<Item[]>([]);
  recipes = signal<Recipe[]>([]);
  allRecipes = signal<Recipe[]>([]);
  units = signal<Unit[]>([]);
  locations = signal<Location[]>([]);
  expiredItems = signal<Item[]>([]);
  soonToExpireItems = signal<Item[]>([]);
  lowStockIngredients = signal<LowStockIngredientDTO[]>([]);
  addingLowStockId = signal<string | null>(null);
  deliveryProviders = signal<DeliveryProviderDTO[]>([]);

  expiredSubscriptions = computed(() =>
    this.deliveryProviders().filter((p) => p.hasSubscription && p.subscriptionStatus === 'expired'),
  );
  expiringSubscriptions = computed(() =>
    this.deliveryProviders().filter(
      (p) => p.hasSubscription && p.subscriptionStatus === 'expiring',
    ),
  );
  subscriptionAlerts = computed(() => [
    ...this.expiredSubscriptions(),
    ...this.expiringSubscriptions(),
  ]);
  hasExpiredSubscription = computed(() => this.expiredSubscriptions().length > 0);
  subscriptionAlertTitle = computed(() => {
    const count = this.subscriptionAlerts().length;
    const hasExpired = this.hasExpiredSubscription();
    if (count === 1) {
      return this.transloco.translate(
        hasExpired
          ? 'home.subscriptions.singleExpiredTitle'
          : 'home.subscriptions.singleExpiringTitle',
      );
    }
    return this.transloco.translate(
      hasExpired
        ? 'home.subscriptions.multiAttentionTitle'
        : 'home.subscriptions.multiExpiringTitle',
      { count },
    );
  });

  totalItemsCount = computed(() => this.items().length);
  expiredItemsCount = computed(() => this.expiredItems().length);
  expiringSoonItemsCount = computed(() => this.soonToExpireItems().length);
  canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  shoppingItems = computed(() => this.shoppingListService.items?.() ?? []);
  uncheckedShoppingItems = computed(() => this.shoppingItems().filter((i) => !i.checked));
  checkedShoppingItems = computed(() => this.shoppingItems().filter((i) => i.checked));
  shoppingStoreCount = computed(
    () =>
      new Set(
        this.uncheckedShoppingItems()
          .map((i) => i.storeName?.trim())
          .filter((name): name is string => Boolean(name)),
      ).size,
  );

  plannedMeals = computed(() => this.mealPlannerService.meals?.() ?? []);
  todayDateStr = computed(() => this.mealPlannerService.todayDate?.() ?? toDateString(new Date()));
  todayMeals = computed(() =>
    this.plannedMeals().filter((m) => m.plannedDate === this.todayDateStr()),
  );
  weekMealsCount = computed(() => {
    const start = getMondayOfWeek(this.todayDateStr());
    const end = addDays(start, 6);
    return this.plannedMeals().filter((m) => m.plannedDate >= start && m.plannedDate <= end).length;
  });
  todayMissingCountByMealId = computed<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const meal of this.todayMeals()) {
      if (meal.diningOrder || !meal.recipeId) continue;
      const computedMissing = this.mealPlannerService.missingFor?.(meal);
      if (computedMissing !== null && computedMissing !== undefined) {
        map[meal.id] = computedMissing.length;
      } else if (meal.missingIngredients?.length) {
        map[meal.id] = meal.missingIngredients.length;
      }
    }
    return map;
  });

  currentMonthPrefix = computed(() => this.todayDateStr().slice(0, 7));
  currentMonthLabel = computed(() => {
    const [year, month] = this.todayDateStr().split('-').map(Number);
    return new Date(year, (month || 1) - 1, 1).toLocaleDateString(undefined, { month: 'short' });
  });
  monthlyDiningOrders = computed(() =>
    this.plannedMeals().filter(
      (m) => Boolean(m.diningOrder) && m.plannedDate.startsWith(this.currentMonthPrefix()),
    ),
  );
  monthlyDiningSpendFormatted = computed(() => {
    const orders = this.monthlyDiningOrders();
    if (orders.length === 0) return '—';
    const totalCents = orders.reduce((sum, m) => sum + (m.diningOrder?.totalCents ?? 0), 0);
    return formatCents(totalCents);
  });

  kitchenName = computed(
    () => this.authService.activeKitchen()?.name || this.transloco.translate('home.myKitchen'),
  );

  currentDateString = computed(() => {
    const options: Intl.DateTimeFormatOptions = {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    };
    return new Date().toLocaleDateString(undefined, options);
  });

  isLoading = signal(true);
  loadFailed = signal(false);

  constructor() {
    effect(() => {
      const activeKitchen = this.authService.activeKitchen();
      if (activeKitchen) {
        this.fetchData();
      }
    });
  }

  fetchData(): void {
    this.isLoading.set(true);
    this.loadFailed.set(false);
    forkJoin({
      items: this.itemService.getItems(),
      recipes: this.recipeService.getAvailableRecipes(),
      allRecipes: this.recipeService.getRecipes().pipe(catchError(() => of([]))),
      units: this.unitService.getUnits().pipe(catchError(() => of([]))),
      locations: this.locationService.getLocations(),
      lowStock: this.ingredientService.getLowStockIngredients().pipe(catchError(() => of([]))),
      deliveryProviders: this.deliveryProviderService.list(false).pipe(catchError(() => of([]))),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ items, recipes, allRecipes, units, locations, lowStock, deliveryProviders }) => {
          this.items.set(items);
          this.expiredItems.set(items.filter((item) => isExpired(item)));
          this.soonToExpireItems.set(items.filter((item) => isExpiringSoon(item)));
          this.recipes.set(recipes);
          this.allRecipes.set(allRecipes);
          this.units.set(units);
          this.locations.set(locations);
          this.lowStockIngredients.set(lowStock);
          this.deliveryProviders.set(deliveryProviders);
          this.isLoading.set(false);
        },
        error: (err) => {
          console.error('Failed to load home data:', err);
          this.loadFailed.set(true);
          this.isLoading.set(false);
        },
      });
  }

  onAddLowStockToShoppingList(item: LowStockIngredientDTO): void {
    if (item.alreadyOnShoppingList || this.addingLowStockId() === item.ingredientId) return;
    const roundedDeficit = Math.round(item.deficitQuantity * 1000) / 1000;
    this.addingLowStockId.set(item.ingredientId);

    this.shoppingListService
      .createItem({
        ingredientId: item.ingredientId,
        name: item.ingredientName,
        category: item.ingredientGroupName || 'General',
        quantity: roundedDeficit > 0 ? roundedDeficit : 1,
        unit: item.parLevelUnitShortName || item.parLevelUnitName || 'pcs',
        source: 'low_stock',
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.addingLowStockId.set(null);
          this.lowStockIngredients.update((curr) =>
            curr.map((entry) =>
              entry.ingredientId === item.ingredientId
                ? { ...entry, alreadyOnShoppingList: true }
                : entry,
            ),
          );
          this.shoppingListService.loadItemsFromBackend();
          this.toastService.showSuccess(
            this.transloco.translate('HOME.LOW_STOCK.ADDED_TOAST_MESSAGE', {
              name: item.ingredientName,
            }),
            this.transloco.translate('HOME.LOW_STOCK.ADDED_TOAST_TITLE'),
          );
        },
        error: (err) => {
          this.addingLowStockId.set(null);
          if (err?.status === 409) {
            this.lowStockIngredients.update((curr) =>
              curr.map((entry) =>
                entry.ingredientId === item.ingredientId
                  ? { ...entry, alreadyOnShoppingList: true }
                  : entry,
              ),
            );
            this.toastService.showInfo(
              this.transloco.translate('HOME.LOW_STOCK.ALREADY_ON_LIST_MESSAGE', {
                name: item.ingredientName,
              }),
            );
            return;
          }
          console.error('Failed to add low-stock staple to shopping list:', err);
          this.toastService.showError(
            this.transloco.translate('HOME.LOW_STOCK.ADD_FAILED_MESSAGE', {
              name: item.ingredientName,
            }),
          );
        },
      });
  }

  async onRemoveItem(item: Item): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('home.removeConfirm.title'),
      message: this.transloco.translate('home.removeConfirm.message', { name: item.name }),
      acceptLabel: this.transloco.translate('home.removeConfirm.accept'),
      destructive: true,
    });
    if (!confirmed) return;
    this.itemService
      .removeItem(item)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.toastService.showSuccess(
            this.transloco.translate('home.toasts.removedMessage', { name: item.name }),
            this.transloco.translate('home.toasts.removedTitle'),
          );
          this.fetchData();
        },
        error: (err) => {
          console.error('Failed to remove item:', err);
          this.toastService.showError(
            this.transloco.translate('home.toasts.removeFailed'),
            this.transloco.translate('home.toasts.errorTitle'),
          );
        },
      });
  }

  subscriptionAlertDetail(provider: DeliveryProviderDTO): string {
    const name = provider.subscriptionName
      ? `${provider.subscriptionName} (${provider.name})`
      : provider.name;
    const date = provider.subscriptionExpiresOn
      ? formatShortDate(provider.subscriptionExpiresOn)
      : '';
    if (provider.subscriptionStatus === 'expired') {
      return date
        ? this.transloco.translate('home.subscriptions.expiredOn', { name, date })
        : this.transloco.translate('home.subscriptions.expiredNoDate', { name });
    }
    return date
      ? this.transloco.translate('home.subscriptions.expiresOn', { name, date })
      : this.transloco.translate('home.subscriptions.expiringSoon', { name });
  }

  onNavigateToAddItem(): void {
    this.router.navigate(['/inventory/items/new']);
  }

  onNavigateToAddRecipe(): void {
    this.router.navigate(['/recipes/new']);
  }

  onNavigateToRecipes(): void {
    this.router.navigate(['/recipes']);
  }

  onNavigateToInventory(): void {
    this.router.navigate(['/inventory/items']);
  }
}
