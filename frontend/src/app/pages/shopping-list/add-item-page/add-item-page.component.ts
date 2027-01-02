import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import { ShoppingItem } from '@models/shopping-list.model';
import { Store } from '@models/store.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  ConfirmDialogService,
  FormFieldComponent,
  SpinnerComponent,
  TooltipComponent,
} from '@ui';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { catchError, forkJoin, of, tap } from 'rxjs';

export interface CatalogOption {
  key: string;
  kind: 'ingredient' | 'ingredientItem';
  name: string;
  ingredientId?: string;
  category: string;
  unit: string;
  meta: string;
}

@Component({
  selector: 'pantry-add-shopping-item-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    InputTextModule,
    SelectModule,
    InputNumberModule,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    FormFieldComponent,
    SpinnerComponent,
    TooltipComponent,
  ],
  templateUrl: './add-item-page.component.html',
  styleUrl: './add-item-page.component.scss',
})
export class AddShoppingItemPageComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly route = inject(ActivatedRoute);
  readonly shoppingListService = inject(ShoppingListService);
  private readonly ingredientService = inject(IngredientService);
  private readonly itemService = inject(ItemService);
  private readonly storeService = inject(StoreService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toastService = inject(ToastService);

  readonly ingredients = signal<Ingredient[]>([]);
  readonly ingredientItems = signal<IngredientItem[]>([]);
  readonly stores = signal<Store[]>([]);
  readonly selectedIngredient = signal<Ingredient | null>(null);
  readonly selectedCatalogOption = signal<CatalogOption | null>(null);
  readonly selectedStore = signal<Store | null>(null);

  readonly catalogOptions = computed<CatalogOption[]>(() => {
    const ingredients = this.ingredients();
    const ingredientById = new Map(ingredients.map((ing) => [ing.id, ing]));

    const ingredientOptions: CatalogOption[] = ingredients.map((ing) => {
      const category =
        ing.ingredientGroup?.ingredientCategoryName || ing.ingredientGroup?.name || 'General';
      const unit = ing.defaultUnit?.shortName || ing.defaultUnit?.name || 'pcs';
      return {
        key: `ingredient:${ing.id}`,
        kind: 'ingredient',
        name: ing.name,
        ingredientId: ing.id,
        category,
        unit,
        meta: `${category} · ${unit}`,
      };
    });

    const itemOptions: CatalogOption[] = this.ingredientItems().map((item) => {
      const linked = item.ingredientId ? ingredientById.get(item.ingredientId) : undefined;
      const category =
        linked?.ingredientGroup?.ingredientCategoryName ||
        linked?.ingredientGroup?.name ||
        'General';
      const unit = item.unit?.shortName || item.unit?.name || 'pcs';
      const locationName = item.location?.name?.trim();
      const meta = locationName ? `${locationName} · ${unit}` : `${category} · ${unit}`;
      return {
        key: `item:${item.id}`,
        kind: 'ingredientItem',
        name: item.name,
        ingredientId: item.ingredientId,
        category,
        unit,
        meta,
      };
    });

    return [...ingredientOptions, ...itemOptions].sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly editingId = signal<string | null>(null);
  readonly name = signal('');
  readonly quantity = signal<number | null>(1);
  readonly estimatedPrice = signal<number | null>(null);
  readonly storeName = signal('');
  readonly storeId = signal<string | undefined>(undefined);
  readonly error = signal<string | null>(null);
  readonly isSaving = signal(false);
  readonly isDeleting = signal(false);
  readonly duplicateItem = signal<ShoppingItem | null>(null);

  ngOnInit(): void {
    const ingredients$ = this.ingredientService
      .getIngredients()
      .pipe(tap((items) => this.ingredients.set(items)));
    const ingredientItems$ =
      typeof this.itemService?.getIngredientItems === 'function'
        ? this.itemService.getIngredientItems().pipe(
            catchError(() => of([] as IngredientItem[])),
            tap((items) => this.ingredientItems.set(items)),
          )
        : of([] as IngredientItem[]);
    const stores$ = this.storeService
      .getStores()
      .pipe(tap((stores) => this.stores.set(stores.filter((store) => !store.archived))));

    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.editingId.set(id);
      // Populate only once the item and the option lists have all arrived.
      forkJoin({
        item: this.shoppingListService.getItem(id),
        ingredients: ingredients$,
        ingredientItems: ingredientItems$,
        stores: stores$,
      }).subscribe({
        next: ({ item }) => this.populate(item),
        error: () => this.error.set(this.transloco.translate('shoppingList.form.errors.loadItem')),
      });
    } else {
      ingredients$.subscribe();
      ingredientItems$.subscribe();
      stores$.subscribe();
    }
  }

  selectCatalogOption(option: CatalogOption | null): void {
    this.selectedCatalogOption.set(option);
    if (!option) {
      this.selectedIngredient.set(null);
      return;
    }
    this.name.set(option.name);
    const linked = option.ingredientId
      ? (this.ingredients().find((candidate) => candidate.id === option.ingredientId) ?? null)
      : null;
    this.selectedIngredient.set(linked);
  }

  selectIngredient(ingredient: Ingredient | null): void {
    this.selectedIngredient.set(ingredient);
    if (ingredient) {
      this.name.set(ingredient.name);
      const match = this.catalogOptions().find((opt) => opt.key === `ingredient:${ingredient.id}`);
      this.selectedCatalogOption.set(
        match ?? {
          key: `ingredient:${ingredient.id}`,
          kind: 'ingredient',
          name: ingredient.name,
          ingredientId: ingredient.id,
          category:
            ingredient.ingredientGroup?.ingredientCategoryName ||
            ingredient.ingredientGroup?.name ||
            'General',
          unit: ingredient.defaultUnit?.shortName || ingredient.defaultUnit?.name || 'pcs',
          meta: '',
        },
      );
    } else {
      this.selectedCatalogOption.set(null);
    }
  }

  populate(item: ShoppingItem): void {
    this.name.set(item.name);
    this.quantity.set(item.quantity);
    this.estimatedPrice.set(item.estimatedPrice ?? null);
    this.storeName.set(item.storeName || '');
    this.storeId.set(item.storeId);
    const options = this.catalogOptions();
    const matchedOption =
      options.find(
        (opt) =>
          opt.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase() &&
          (!item.ingredientId || opt.ingredientId === item.ingredientId),
      ) ??
      (item.ingredientId
        ? options.find((opt) => opt.key === `ingredient:${item.ingredientId}`)
        : undefined);
    if (matchedOption) {
      this.selectedCatalogOption.set(matchedOption);
    }
    const ingredient = this.ingredients().find((candidate) => candidate.id === item.ingredientId);
    if (ingredient) this.selectedIngredient.set(ingredient);
    const store = this.stores().find((s) => s.id === item.storeId || s.name === item.storeName);
    if (store) this.selectedStore.set(store);
  }

  onStoreSelect(store: Store | null): void {
    this.selectedStore.set(store);
    this.storeName.set(store?.name || '');
    this.storeId.set(store?.id);
  }

  saveItem(): void {
    const selected = this.selectedCatalogOption();
    const ingredient = this.selectedIngredient();
    if (!selected && !ingredient) {
      this.error.set(this.transloco.translate('shoppingList.form.errors.selectIngredient'));
      return;
    }
    const quantity = this.quantity();
    if (quantity === null || !(quantity > 0)) {
      this.error.set(this.transloco.translate('shoppingList.form.errors.quantityPositive'));
      return;
    }
    this.error.set(null);
    this.duplicateItem.set(null);
    this.isSaving.set(true);

    const store = this.selectedStore();
    const dto = {
      ingredientId: selected?.ingredientId ?? ingredient?.id,
      name: selected?.name ?? ingredient!.name,
      category:
        selected?.category ??
        ingredient?.ingredientGroup?.ingredientCategoryName ??
        ingredient?.ingredientGroup?.name ??
        'General',
      quantity,
      unit: selected?.unit ?? ingredient?.defaultUnit?.shortName ?? 'pcs',
      estimatedPrice: this.estimatedPrice() ?? 0,
      storeName: store?.name || '',
      storeId: store?.id,
      source: 'manual' as const,
    };

    const request = this.editingId()
      ? this.shoppingListService.updateItem(this.editingId()!, dto)
      : this.shoppingListService.createItem(dto);
    request.subscribe({
      next: () => {
        this.isSaving.set(false);
        this.router.navigate(['/shopping-list']);
      },
      error: (err) => {
        this.isSaving.set(false);
        if (err?.status === 409) {
          const targetIngredientId = selected?.ingredientId ?? ingredient?.id;
          const existing = targetIngredientId
            ? this.shoppingListService
                .getItems()
                .find((item) => item.ingredientId === targetIngredientId)
            : undefined;
          this.duplicateItem.set(existing || null);
          this.error.set(this.transloco.translate('shoppingList.form.errors.duplicate'));
        } else this.error.set(this.transloco.translate('shoppingList.form.errors.save'));
      },
    });
  }

  openDuplicate(): void {
    const item = this.duplicateItem();
    if (item) this.router.navigate(['/shopping-list', item.id, 'edit']);
  }

  increaseDuplicateQuantity(): void {
    const item = this.duplicateItem();
    if (!item) return;
    this.shoppingListService
      .updateItem(item.id, { quantity: item.quantity + (this.quantity() ?? 0) })
      .subscribe({
        next: () => this.router.navigate(['/shopping-list']),
        error: () =>
          this.error.set(this.transloco.translate('shoppingList.form.errors.updateExisting')),
      });
  }

  async deleteItem(): Promise<void> {
    const id = this.editingId();
    if (!id || this.isDeleting()) return;

    const itemName = this.name().trim() || this.selectedIngredient()?.name || '';
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('shoppingList.form.deleteConfirmTitle'),
      message: this.transloco.translate('shoppingList.form.deleteConfirmMessage', {
        name: itemName,
      }),
      acceptLabel: this.transloco.translate('shoppingList.actions.delete'),
      destructive: true,
    });
    if (!confirmed) return;

    this.isDeleting.set(true);
    this.shoppingListService.removeItem$(id).subscribe({
      next: () => {
        this.isDeleting.set(false);
        this.router.navigate(['/shopping-list']);
      },
      error: () => {
        this.isDeleting.set(false);
        this.toastService.showError(
          this.transloco.translate('shoppingList.toast.deleteFailed') || 'Failed to remove item.',
        );
      },
    });
  }

  goBack(): void {
    this.router.navigate(['/shopping-list']);
  }
}
