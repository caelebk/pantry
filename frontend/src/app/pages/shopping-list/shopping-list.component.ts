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
import { ShoppingItem } from '@models/shopping-list.model';
import { Store } from '@models/store.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { ShoppingListOfflineService } from '@services/shopping-list-offline.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import { MenuItem } from 'primeng/api';
import { CheckboxModule } from 'primeng/checkbox';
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
} from '@ui';
import {
  disclosureMotion,
  fadeInOut,
  rowSlideCollapse,
} from '@utility/animationUtility/animations';

const ALL_STORES = 'all';
const NO_STORE = '__no_store__';
const UNGROUPED = '__ungrouped__';

interface StoreOption {
  value: string;
  label: string;
}

export interface AisleSection {
  key: string;
  groupId: string | null;
  name: string | null;
  items: ShoppingItem[];
}

export interface StoreGroup {
  key: string;
  storeId: string | null;
  name: string | null;
  items: ShoppingItem[];
  aisleSections: AisleSection[];
}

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
    InputTextModule,
    MenuModule,
    SelectModule,
    AlertComponent,
    BadgeComponent,
    CardSurfaceDirective,
    EmptyStateComponent,
    SkeletonComponent,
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
  readonly cartExpanded = signal(true);
  readonly cartDockPinned = signal(false);
  readonly menuOpen = signal(false);

  private readonly storesList = signal<Store[]>([]);
  private readonly storeGroupOrders = signal<Record<string, string[]>>({});
  private readonly requestedOrderStoreIds = new Set<string>();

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
        icon: 'pi pi-sync',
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
    const orders = this.storeGroupOrders();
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
          aisleSections: [],
        };
        groups.set(key, group);
      } else if (!group.storeId && item.storeId) {
        group.storeId = item.storeId;
      }
      group.items.push(item);
    }

    return [...groups.values()]
      .map((group) => {
        const savedOrder = group.storeId ? (orders[group.storeId] ?? []) : [];
        if (savedOrder.length > 0) {
          const aisleSections = this.buildAisleSections(group.items, savedOrder);
          return {
            ...group,
            aisleSections,
            items: aisleSections.flatMap((section) => section.items),
          };
        }
        return {
          ...group,
          aisleSections: [],
          items: [...group.items].sort(compareByName),
        };
      })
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

    // Reset cached store metadata when kitchen changes and load active kitchen stores
    effect(() => {
      this.authService.activeKitchen();
      this.requestedOrderStoreIds.clear();
      this.storeGroupOrders.set({});
      this.loadStores();
    });

    // Fetch saved aisle order lazily for stores present on the shopping list
    effect(() => {
      const storeIds = new Set<string>();
      const storesByName = new Map(
        this.storesList().map((store) => [store.name.trim().toLocaleLowerCase(), store.id]),
      );
      for (const item of this.shoppingListService.items()) {
        if (item.storeId) {
          storeIds.add(item.storeId);
        } else if (item.storeName?.trim()) {
          const matchedId = storesByName.get(item.storeName.trim().toLocaleLowerCase());
          if (matchedId) storeIds.add(matchedId);
        }
      }
      for (const storeId of storeIds) {
        this.ensureStoreGroupOrderLoaded(storeId);
      }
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

  private ensureStoreGroupOrderLoaded(storeId: string): void {
    if (
      !storeId ||
      this.requestedOrderStoreIds.has(storeId) ||
      typeof this.storeService?.getGroupOrder !== 'function'
    ) {
      return;
    }
    this.requestedOrderStoreIds.add(storeId);
    this.storeService
      .getGroupOrder(storeId)
      .pipe(catchError(() => of([] as string[])))
      .subscribe((order) => {
        this.storeGroupOrders.update((curr) => ({ ...curr, [storeId]: order }));
      });
  }

  private buildAisleSections(items: ShoppingItem[], savedOrder: string[]): AisleSection[] {
    const sections = new Map<string, AisleSection>();

    for (const item of items) {
      const groupId = item.ingredientGroupId ? String(item.ingredientGroupId) : null;
      const groupName = item.ingredientGroupName?.trim() || null;
      const key = groupId ? `id:${groupId}` : groupName ? `name:${groupName}` : UNGROUPED;

      let section = sections.get(key);
      if (!section) {
        section = { key, groupId, name: groupName, items: [] };
        sections.set(key, section);
      }
      section.items.push(item);
    }

    const orderIndex = new Map<string, number>();
    savedOrder.forEach((id, index) => {
      orderIndex.set(String(id), index);
    });

    return [...sections.values()]
      .map((section) => ({
        ...section,
        items: [...section.items].sort(compareByName),
      }))
      .sort((a, b) => {
        const aIdx = a.groupId !== null ? orderIndex.get(a.groupId) : undefined;
        const bIdx = b.groupId !== null ? orderIndex.get(b.groupId) : undefined;

        if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
        if (aIdx !== undefined) return -1;
        if (bIdx !== undefined) return 1;

        if (a.name === null && b.name === null) return 0;
        if (a.name === null) return 1;
        if (b.name === null) return -1;
        return a.name.localeCompare(b.name);
      });
  }

  goToAddItemPage(): void {
    this.router.navigate(['/shopping-list/new']);
  }

  goToStoreManagement(): void {
    this.router.navigate(['/shopping-list/stores']);
  }

  autoFillFromMealPlanner(): void {
    this.mealPlannerService.addAllMissingToShoppingList();
  }

  submitQuickAdd(): void {
    const trimmed = this.quickAddName().trim();
    if (!trimmed) return;

    const filter = this.storeFilter();
    const matchedStore =
      filter !== ALL_STORES && filter !== NO_STORE
        ? this.storesList().find((s) => s.name.trim() === filter)
        : undefined;

    this.shoppingListService.addItem({
      name: trimmed,
      quantity: 1,
      unit: 'pc',
      category: 'General',
      storeName: filter !== ALL_STORES && filter !== NO_STORE ? filter : '',
      storeId: matchedStore?.id,
      source: 'manual',
    });
    this.quickAddName.set('');
  }

  adjustQuantity(event: Event, item: ShoppingItem, delta: number): void {
    event.preventDefault();
    event.stopPropagation();
    const nextQty = Math.max(1, Number((item.quantity + delta).toFixed(3)));
    if (nextQty === item.quantity) return;
    this.shoppingListService.updateItemQuantity(item.id, nextQty);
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
