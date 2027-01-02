import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import {
  MealPlanShoppingDiffItem,
  MealPlanSyncShoppingListItem,
} from '@models/meal-plan-sync.model';
import { ShoppingItem } from '@models/shopping-list.model';
import { Store } from '@models/store.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { MealPlannerService } from '@services/meal-planner.service';
import { ShoppingListOfflineService } from '@services/shopping-list-offline.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import { MenuItem } from 'primeng/api';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { MenuModule } from 'primeng/menu';
import { SelectModule } from 'primeng/select';
import { catchError, of } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';

import {
  AlertComponent,
  BadgeComponent,
  CardSurfaceDirective,
  ConfirmDialogService,
  EmptyStateComponent,
  SkeletonComponent,
  SpinnerComponent,
} from '@ui';
import {
  disclosureMotion,
  fadeInOut,
  rowSlideCollapse,
} from '@utility/animationUtility/animations';

const ALL_STORES = 'all';
const NO_STORE = '__no_store__';

interface StoreOption {
  value: string;
  label: string;
}

export interface StoreGroup {
  key: string;
  storeId: string | null;
  name: string | null;
  items: ShoppingItem[];
}

export interface QuickAddSuggestion {
  key: string;
  kind: 'ingredient' | 'ingredientItem';
  name: string;
  meta: string | null;
  ingredientId?: string;
  category: string;
  unit: string;
}

const MAX_QUICK_ADD_RESULTS = 6;

const storeKey = (item: ShoppingItem): string => item.storeName?.trim() || NO_STORE;

const compareByName = (a: ShoppingItem, b: ShoppingItem): number => a.name.localeCompare(b.name);

@Component({
  selector: 'pantry-shopping-list',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    TranslocoModule,
    CheckboxModule,
    DialogModule,
    InputTextModule,
    MenuModule,
    SelectModule,
    AlertComponent,
    BadgeComponent,
    CardSurfaceDirective,
    EmptyStateComponent,
    SkeletonComponent,
    SpinnerComponent,
  ],
  templateUrl: './shopping-list.component.html',
  styleUrl: './shopping-list.component.scss',
  animations: [disclosureMotion, rowSlideCollapse, fadeInOut],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShoppingListComponent {
  private readonly router = inject(Router);
  readonly shoppingListService = inject(ShoppingListService);
  readonly mealPlannerService = inject(MealPlannerService);
  readonly offlineService = inject(ShoppingListOfflineService);
  private readonly storeService = inject(StoreService);
  private readonly ingredientService = inject(IngredientService);
  private readonly itemService = inject(ItemService);
  private readonly toastService = inject(ToastService);
  private readonly authService = inject(AuthService);
  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);

  readonly allStores = ALL_STORES;
  readonly storeFilter = signal<string>(ALL_STORES);
  readonly quickAddName = signal<string>('');
  readonly quickAddDropdownOpen = signal(false);
  readonly activeQuickAddIndex = signal(-1);
  readonly editingQuantityItemId = signal<string | null>(null);
  readonly editingQuantityValue = signal<string>('');
  readonly mealPlanDialogStyle = {
    width: 'min(34rem, calc(100vw - 2rem))',
    maxHeight: 'calc(100dvh - 2rem)',
  };
  readonly mealPlanDialogVisible = signal(false);
  readonly mealPlanDiffLoading = signal(false);
  readonly mealPlanDiffError = signal<string | null>(null);
  readonly mealPlanSyncing = signal(false);
  readonly mealPlanDiffItems = signal<MealPlanShoppingDiffItem[]>([]);
  readonly selectedMealPlanItemKeys = signal<Set<string>>(new Set());
  readonly cartExpanded = signal(true);
  readonly cartDockPinned = signal(false);
  readonly menuOpen = signal(false);

  private readonly storesList = signal<Store[]>([]);
  private readonly ingredientsList = signal<Ingredient[]>([]);
  private readonly ingredientItemsList = signal<IngredientItem[]>([]);

  private readonly cartSection = viewChild<ElementRef<HTMLElement>>('cartSection');
  private readonly cartToggle = viewChild<ElementRef<HTMLButtonElement>>('cartToggle');
  private readonly cartDockSentinel = viewChild<ElementRef<HTMLElement>>('cartDockSentinel');

  readonly moreActions = computed<MenuItem[]>(() => {
    this.lang();
    return [
      {
        label: this.transloco.translate('shoppingList.actions.manageStores'),
        icon: 'pi pi-map-marker',
        command: () => this.goToStoreManagement(),
      },
      {
        label: this.transloco.translate('shoppingList.actions.syncMealPlan'),
        icon: 'pi pi-calendar',
        command: () => this.autoFillFromMealPlanner(),
      },
    ];
  });

  readonly storeOptions = computed<StoreOption[]>(() => {
    this.lang();
    const items = this.shoppingListService.items();
    const names = [
      ...new Set(
        items.map((item) => item.storeName?.trim()).filter((name): name is string => !!name),
      ),
    ].sort((a, b) => a.localeCompare(b));
    const options: StoreOption[] = [
      { value: ALL_STORES, label: this.transloco.translate('shoppingList.store.all') },
      ...names.map((name) => ({ value: name, label: name })),
    ];
    if (items.some((item) => storeKey(item) === NO_STORE)) {
      options.push({ value: NO_STORE, label: this.transloco.translate('shoppingList.store.none') });
    }
    return options;
  });

  readonly selectedStoreName = computed(() => {
    const filter = this.storeFilter();
    return this.storeOptions().find((option) => option.value === filter)?.label ?? '';
  });

  private readonly itemsInFilter = computed(() => {
    const filter = this.storeFilter();
    const items = this.shoppingListService.items();
    return filter === ALL_STORES ? items : items.filter((item) => storeKey(item) === filter);
  });

  readonly toBuyGroups = computed<StoreGroup[]>(() => {
    const storesByName = new Map(
      this.storesList().map((store) => [store.name.trim().toLocaleLowerCase(), store.id]),
    );
    const groups = new Map<string, StoreGroup>();

    for (const item of this.itemsInFilter().filter((i) => !i.checked)) {
      const key = storeKey(item);
      let group = groups.get(key);
      if (!group) {
        const resolvedStoreId =
          key === NO_STORE
            ? null
            : (item.storeId ?? storesByName.get(key.toLocaleLowerCase()) ?? null);
        group = {
          key,
          storeId: resolvedStoreId,
          name: key === NO_STORE ? null : key,
          items: [],
        };
        groups.set(key, group);
      } else if (!group.storeId && item.storeId) {
        group.storeId = item.storeId;
      }
      group.items.push(item);
    }

    return [...groups.values()]
      .map((group) => ({
        ...group,
        items: [...group.items].sort(compareByName),
      }))
      .sort((a, b) => {
        if (a.name === null) return 1;
        if (b.name === null) return -1;
        return a.name.localeCompare(b.name);
      });
  });

  readonly toBuyCount = computed(() => this.itemsInFilter().filter((item) => !item.checked).length);

  readonly cartItems = computed(() =>
    this.itemsInFilter()
      .filter((item) => item.checked)
      .sort(compareByName),
  );

  readonly allMealPlanItemsSelected = computed(() => {
    const items = this.mealPlanDiffItems();
    const selected = this.selectedMealPlanItemKeys();
    return items.length > 0 && items.every((item) => selected.has(this.mealPlanItemKey(item)));
  });

  readonly selectedMealPlanCount = computed(() => {
    const selected = this.selectedMealPlanItemKeys();
    return this.mealPlanDiffItems().filter((item) => selected.has(this.mealPlanItemKey(item)))
      .length;
  });

  readonly quickAddResults = computed<QuickAddSuggestion[]>(() => {
    const query = this.quickAddName().trim().toLocaleLowerCase();
    if (!query) return [];

    const ingredients = this.ingredientsList();
    const ingredientById = new Map(ingredients.map((ing) => [ing.id, ing]));

    const ranked: { score: number; suggestion: QuickAddSuggestion }[] = [];

    const rankName = (name: string): number => {
      const normalized = name.trim().toLocaleLowerCase();
      if (!normalized) return -1;
      if (normalized === query) return 0;
      if (normalized.startsWith(query)) return 1;
      const wordMatch = normalized.split(/\s+/).some((word) => word.startsWith(query));
      if (wordMatch) return 2;
      if (normalized.includes(query)) return 3;
      return -1;
    };

    for (const ingredient of ingredients) {
      const score = rankName(ingredient.name);
      if (score === -1) continue;
      ranked.push({
        score: score * 2,
        suggestion: {
          key: `ingredient:${ingredient.id}`,
          kind: 'ingredient',
          name: ingredient.name,
          meta: ingredient.ingredientGroup?.name?.trim() || null,
          ingredientId: ingredient.id,
          category: ingredient.ingredientGroup?.name?.trim() || 'General',
          unit: ingredient.defaultUnit?.shortName || ingredient.defaultUnit?.name || 'pc',
        },
      });
    }

    for (const item of this.ingredientItemsList()) {
      const score = rankName(item.name);
      if (score === -1) continue;
      const linkedIngredient = item.ingredientId
        ? ingredientById.get(item.ingredientId)
        : undefined;
      const unitLabel = item.unit?.shortName || item.unit?.name || 'pc';
      const metaParts: string[] = [];
      if (item.location?.name?.trim()) metaParts.push(item.location.name.trim());
      if (Number.isFinite(item.quantity)) metaParts.push(`${item.quantity} ${unitLabel}`);
      ranked.push({
        score: score * 2 + 1,
        suggestion: {
          key: `item:${item.id}`,
          kind: 'ingredientItem',
          name: item.name,
          meta: metaParts.length > 0 ? metaParts.join(' · ') : null,
          ingredientId: item.ingredientId,
          category: linkedIngredient?.ingredientGroup?.name?.trim() || 'General',
          unit: unitLabel,
        },
      });
    }

    ranked.sort((a, b) => a.score - b.score || a.suggestion.name.localeCompare(b.suggestion.name));
    return ranked.slice(0, MAX_QUICK_ADD_RESULTS).map((entry) => entry.suggestion);
  });

  constructor() {
    effect(() => {
      const filter = this.storeFilter();
      if (!this.storeOptions().some((option) => option.value === filter)) {
        this.storeFilter.set(ALL_STORES);
      }
    });

    effect((onCleanup) => {
      const sentinel = this.cartDockSentinel()?.nativeElement;
      if (!sentinel || typeof IntersectionObserver === 'undefined') {
        this.cartDockPinned.set(false);
        return;
      }
      const observer = new IntersectionObserver(
        ([entry]) => this.cartDockPinned.set(!entry.isIntersecting),
        { threshold: 1 },
      );
      observer.observe(sentinel);
      onCleanup(() => observer.disconnect());
    });

    // Reset cached store and catalog metadata when kitchen changes
    effect(() => {
      this.authService.activeKitchen();
      this.loadStores();
      this.loadQuickAddCatalog();
    });

    // Live household sync via authenticated SSE while page is mounted and online
    effect((onCleanup) => {
      const kitchen = this.authService.activeKitchen();
      const online = this.offlineService.isOnline();
      if (!kitchen || !online) return;
      const disconnect = this.shoppingListService.connectStream?.();
      onCleanup(() => disconnect?.());
    });
  }

  private loadStores(): void {
    if (typeof this.storeService?.getStores !== 'function') return;
    this.storeService
      .getStores()
      .pipe(catchError(() => of([] as Store[])))
      .subscribe((stores) => {
        this.storesList.set(stores);
      });
  }

  private loadQuickAddCatalog(): void {
    if (typeof this.ingredientService?.getIngredients === 'function') {
      this.ingredientService
        .getIngredients()
        .pipe(catchError(() => of([] as Ingredient[])))
        .subscribe((ingredients) => {
          this.ingredientsList.set(ingredients);
        });
    }
    if (typeof this.itemService?.getIngredientItems === 'function') {
      this.itemService
        .getIngredientItems()
        .pipe(catchError(() => of([] as IngredientItem[])))
        .subscribe((items) => {
          this.ingredientItemsList.set(items);
        });
    }
  }

  goToAddItemPage(): void {
    this.router.navigate(['/shopping-list/new']);
  }

  goToStoreManagement(): void {
    this.router.navigate(['/shopping-list/stores']);
  }

  autoFillFromMealPlanner(): void {
    if (
      typeof this.mealPlannerService?.meals !== 'function' ||
      typeof this.mealPlannerService?.getShoppingDiff !== 'function'
    ) {
      this.mealPlannerService.addAllMissingToShoppingList();
      return;
    }

    const today = this.mealPlannerService.todayDate();
    const upcoming = this.mealPlannerService
      .meals()
      .filter((m) => !m.cooked && m.plannedDate >= today)
      .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate));

    if (upcoming.length === 0) {
      this.toastService.showInfo(this.transloco.translate('mealPlanner.toast.allPlannedStocked'));
      return;
    }

    const startDate = upcoming[0].plannedDate;
    const endDate = upcoming[upcoming.length - 1].plannedDate;

    this.mealPlanDialogVisible.set(true);
    this.mealPlanDiffLoading.set(true);
    this.mealPlanDiffError.set(null);
    this.mealPlanDiffItems.set([]);
    this.selectedMealPlanItemKeys.set(new Set());

    this.mealPlannerService.getShoppingDiff(startDate, endDate, false).subscribe({
      next: (diff) => {
        const missing = (diff.items || []).filter((item) => item.missingQuantity > 0);
        this.mealPlanDiffItems.set(missing);
        this.selectedMealPlanItemKeys.set(
          new Set(missing.map((item) => this.mealPlanItemKey(item))),
        );
        this.mealPlanDiffLoading.set(false);
      },
      error: () => {
        this.mealPlanDiffLoading.set(false);
        this.mealPlanDiffError.set(this.transloco.translate('shoppingList.mealPlanSync.loadError'));
      },
    });
  }

  mealPlanItemKey(item: MealPlanShoppingDiffItem): string {
    return `${item.ingredientId}:${item.unitId ?? item.unitName ?? ''}`;
  }

  isMealPlanItemSelected(item: MealPlanShoppingDiffItem): boolean {
    return this.selectedMealPlanItemKeys().has(this.mealPlanItemKey(item));
  }

  toggleMealPlanItem(item: MealPlanShoppingDiffItem, checked: boolean): void {
    const key = this.mealPlanItemKey(item);
    this.selectedMealPlanItemKeys.update((curr) => {
      const next = new Set(curr);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }

  toggleAllMealPlanItems(checked: boolean): void {
    if (checked) {
      this.selectedMealPlanItemKeys.set(
        new Set(this.mealPlanDiffItems().map((item) => this.mealPlanItemKey(item))),
      );
    } else {
      this.selectedMealPlanItemKeys.set(new Set());
    }
  }

  closeMealPlanDialog(): void {
    if (this.mealPlanSyncing()) return;
    this.mealPlanDialogVisible.set(false);
  }

  confirmMealPlanSync(): void {
    if (this.mealPlanSyncing()) return;
    const selectedKeys = this.selectedMealPlanItemKeys();
    const itemsToSync: MealPlanSyncShoppingListItem[] = this.mealPlanDiffItems()
      .filter((item) => selectedKeys.has(this.mealPlanItemKey(item)))
      .map((item) => ({
        ingredientId: item.ingredientId,
        name: item.ingredientName,
        quantity: item.missingQuantity,
        unit: item.unitShortName || item.unitName || 'pc',
        category: item.ingredientGroupName || 'General',
        storeId: item.suggestedStoreId,
      }));

    if (itemsToSync.length === 0) return;

    this.mealPlanSyncing.set(true);
    this.mealPlannerService.syncToShoppingList(itemsToSync).subscribe({
      next: (res) => {
        this.mealPlanSyncing.set(false);
        this.mealPlanDialogVisible.set(false);
        const count = res.addedCount + res.mergedCount;
        this.toastService.showSuccess(
          this.transloco.translate('mealPlanner.toast.addedItems', { count }),
        );
      },
      error: () => {
        this.mealPlanSyncing.set(false);
        this.toastService.showError(
          this.transloco.translate('mealPlanner.toast.syncFailed') ||
            'Failed to sync meal plan to shopping list.',
        );
      },
    });
  }

  onQuickAddInput(value: string): void {
    this.quickAddName.set(value);
    this.activeQuickAddIndex.set(-1);
    this.quickAddDropdownOpen.set(value.trim().length > 0);
  }

  onQuickAddFocus(): void {
    if (this.quickAddName().trim().length > 0) {
      this.quickAddDropdownOpen.set(true);
    }
  }

  onQuickAddBlur(): void {
    this.quickAddDropdownOpen.set(false);
    this.activeQuickAddIndex.set(-1);
  }

  onQuickAddKeydown(event: KeyboardEvent): void {
    const results = this.quickAddResults();
    if (event.key === 'Escape') {
      this.quickAddDropdownOpen.set(false);
      this.activeQuickAddIndex.set(-1);
      return;
    }
    if (!this.quickAddDropdownOpen() || results.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeQuickAddIndex.update((index) => (index + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeQuickAddIndex.update((index) => (index <= 0 ? results.length - 1 : index - 1));
    } else if (event.key === 'Enter') {
      const index = this.activeQuickAddIndex();
      if (index >= 0 && index < results.length) {
        event.preventDefault();
        this.selectQuickAddSuggestion(results[index]);
      }
    }
  }

  selectQuickAddSuggestion(suggestion: QuickAddSuggestion): void {
    const { storeName, storeId } = this.getActiveStoreTarget();
    this.shoppingListService.addItem({
      ingredientId: suggestion.ingredientId,
      name: suggestion.name,
      quantity: 1,
      unit: suggestion.unit,
      category: suggestion.category,
      storeName,
      storeId,
      source: 'manual',
    });
    this.quickAddName.set('');
    this.quickAddDropdownOpen.set(false);
    this.activeQuickAddIndex.set(-1);
  }

  goToCreateIngredient(): void {
    const name = this.quickAddName().trim();
    this.quickAddDropdownOpen.set(false);
    this.activeQuickAddIndex.set(-1);
    this.router.navigate(['/inventory/ingredients/new'], {
      queryParams: name ? { name } : undefined,
    });
  }

  goToCreateIngredientItem(): void {
    const name = this.quickAddName().trim();
    this.quickAddDropdownOpen.set(false);
    this.activeQuickAddIndex.set(-1);
    this.router.navigate(['/inventory/items/new'], {
      queryParams: name ? { name } : undefined,
    });
  }

  submitQuickAdd(): void {
    const trimmed = this.quickAddName().trim();
    if (!trimmed) return;

    const results = this.quickAddResults();
    if (results.length === 0) {
      this.quickAddDropdownOpen.set(true);
      this.activeQuickAddIndex.set(-1);
      return;
    }

    const activeIndex = this.activeQuickAddIndex();
    const target =
      activeIndex >= 0 && activeIndex < results.length ? results[activeIndex] : results[0];
    this.selectQuickAddSuggestion(target);
  }

  private getActiveStoreTarget(): { storeName: string; storeId?: string } {
    const filter = this.storeFilter();
    const matchedStore =
      filter !== ALL_STORES && filter !== NO_STORE
        ? this.storesList().find((s) => s.name.trim() === filter)
        : undefined;
    return {
      storeName: filter !== ALL_STORES && filter !== NO_STORE ? filter : '',
      storeId: matchedStore?.id,
    };
  }

  adjustQuantity(event: Event, item: ShoppingItem, delta: number): void {
    event.preventDefault();
    event.stopPropagation();
    const nextQty = Math.max(1, Number((item.quantity + delta).toFixed(2)));
    if (nextQty === item.quantity) return;
    this.shoppingListService.updateItemQuantity(item.id, nextQty);
  }

  startEditQuantity(event: Event, item: ShoppingItem): void {
    event.preventDefault();
    event.stopPropagation();
    const formatted = String(Number(item.quantity.toFixed(2)));
    this.editingQuantityItemId.set(item.id);
    this.editingQuantityValue.set(formatted);
    setTimeout(() => {
      const el = document.querySelector(
        `input[data-qty-input-id="${item.id}"]`,
      ) as HTMLInputElement | null;
      if (!el) return;
      el.value = formatted;
      el.focus();
      el.select();
    }, 0);
  }

  onEditQuantityInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    if (!target) return;
    this.editingQuantityValue.set(target.value);
  }

  onEditQuantityFocus(event: FocusEvent): void {
    const target = event.target as HTMLInputElement | null;
    target?.select();
  }

  commitEditQuantity(item: ShoppingItem): void {
    if (this.editingQuantityItemId() !== item.id) return;
    const raw = String(this.editingQuantityValue() ?? '').trim();
    const parsed = Number(raw);
    this.editingQuantityItemId.set(null);
    this.editingQuantityValue.set('');

    if (!raw || !Number.isFinite(parsed) || parsed <= 0) return;
    const nextQty = Number(parsed.toFixed(2));
    if (nextQty <= 0 || nextQty === item.quantity) return;
    this.shoppingListService.updateItemQuantity(item.id, nextQty);
  }

  cancelEditQuantity(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.editingQuantityItemId.set(null);
    this.editingQuantityValue.set('');
  }

  onEditQuantityKeydown(event: KeyboardEvent, item: ShoppingItem): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.commitEditQuantity(item);
    } else if (event.key === 'Escape') {
      this.cancelEditQuantity(event);
    }
  }

  removeRowItem(event: Event, item: ShoppingItem): void {
    event.preventDefault();
    event.stopPropagation();
    this.shoppingListService.removeItem(item.id);
  }

  toggleItem(id: string): void {
    const existing = this.shoppingListService.items().find((i) => i.id === id);
    const willCheck = existing ? !existing.checked : false;
    this.shoppingListService.toggleItem(id);

    if (existing && willCheck) {
      this.toastService.show({
        type: 'info',
        message: this.transloco.translate('shoppingList.toast.checkedOff', { name: existing.name }),
        duration: 5000,
        action: {
          label: this.transloco.translate('shoppingList.toast.undo'),
          onClick: () => this.shoppingListService.toggleItem(id),
        },
      });
    }
  }

  toggleCart(): void {
    this.cartExpanded.update((open) => !open);
  }

  focusCartSection(): void {
    this.cartExpanded.set(true);
    const section = this.cartSection()?.nativeElement;
    if (section && typeof section.scrollIntoView === 'function') {
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      section.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    }
    this.cartToggle()?.nativeElement.focus({ preventScroll: true });
  }

  async clearCart(): Promise<void> {
    const items = this.cartItems();
    if (items.length === 0) return;

    const title =
      items.length === 1
        ? this.transloco.translate('shoppingList.cart.clearTitleOne')
        : this.transloco.translate('shoppingList.cart.clearTitle', { count: items.length });

    const confirmed = await this.confirmDialog.confirm({
      title,
      message: this.transloco.translate('shoppingList.cart.clearMessage'),
      acceptLabel: this.transloco.translate('shoppingList.cart.clearConfirm'),
      rejectLabel: this.transloco.translate('shoppingList.cart.clearCancel'),
      destructive: true,
    });

    if (!confirmed) return;

    if (this.storeFilter() === ALL_STORES) {
      this.shoppingListService.clearChecked();
      return;
    }
    this.shoppingListService.clearCartItems(items.map((item) => item.id));
  }

  goToRestock(): void {
    if (this.storeFilter() === ALL_STORES) {
      this.router.navigate(['/shopping-list/restock']);
      return;
    }
    const ids = this.cartItems().map((item) => item.id);
    this.router.navigate(['/shopping-list/restock'], { queryParams: { ids: ids.join(',') } });
  }
}
