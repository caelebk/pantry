import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { Location } from '@models/location.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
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
import { isExpired, isExpiringSoon } from '@utility/itemUtility/ItemUtility';
import { CookableRecipesContainerComponent } from './home-components/cookable-recipes-container/cookable-recipes-container.component';
import { ItemsContainerComponent } from './home-components/items-container/items-container.component';
import { LocationOverviewContainerComponent } from './home-components/location-overview-container/location-overview-container.component';
import { LowStockContainerComponent } from './home-components/low-stock-container/low-stock-container.component';

import { ChangeDetectionStrategy, DestroyRef, effect } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'pantry-home',
  standalone: true,
  imports: [
    CommonModule,
    TranslocoModule,
    SkeletonComponent,
    EmptyStateComponent,
    AlertComponent,
    CardSurfaceDirective,
    ItemsContainerComponent,
    LocationOverviewContainerComponent,
    CookableRecipesContainerComponent,
    LowStockContainerComponent,
  ],
  templateUrl: './home.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent {
  private readonly itemService = inject(ItemService);
  private readonly ingredientService = inject(IngredientService);
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly recipeService = inject(RecipeService);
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

  totalItemsCount = computed(() => this.items().length);
  expiredItemsCount = computed(() => this.expiredItems().length);
  expiringSoonItemsCount = computed(() => this.soonToExpireItems().length);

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
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ items, recipes, allRecipes, units, locations, lowStock }) => {
          this.items.set(items);
          this.expiredItems.set(items.filter((item) => isExpired(item)));
          this.soonToExpireItems.set(items.filter((item) => isExpiringSoon(item)));
          this.recipes.set(recipes);
          this.allRecipes.set(allRecipes);
          this.units.set(units);
          this.locations.set(locations);
          this.lowStockIngredients.set(lowStock);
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
