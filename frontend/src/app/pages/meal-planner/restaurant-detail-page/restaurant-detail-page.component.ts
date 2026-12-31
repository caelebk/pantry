import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { OrderType } from '@models/dining.model';
import {
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
} from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  ConfirmDialogService,
  DialogComponent,
  EmptyStateComponent,
  FormFieldComponent,
  MenuButtonComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '@ui';
import { formatCents, fromCents, ORDER_TYPE_ICON, toCents } from '@utility/dining';
import { formatShortDate } from '@utility/meal-planner-dates';
import { MenuItem } from 'primeng/api';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { forkJoin } from 'rxjs';
import { APP_CURRENCY } from '../../../core/config/currency';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'pantry-restaurant-detail-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    InputNumberModule,
    InputTextModule,
    TranslocoPipe,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    DialogComponent,
    EmptyStateComponent,
    FormFieldComponent,
    MenuButtonComponent,
    PageHeaderComponent,
    SkeletonComponent,
  ],
  templateUrl: './restaurant-detail-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestaurantDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(RestaurantService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService, { optional: true });

  readonly APP_CURRENCY = APP_CURRENCY;
  readonly orderTypes: readonly OrderType[] = ['restaurant', 'takeout', 'delivery'];

  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  readonly restaurantId = signal<string>('');
  readonly restaurant = signal<RestaurantDTO | null>(null);
  readonly dishes = signal<RestaurantDishDTO[]>([]);
  readonly orders = signal<RestaurantOrderSummaryDTO[]>([]);
  readonly draftPrices = signal<Record<string, Partial<Record<OrderType, number | null>>>>({});

  readonly isLoading = signal<boolean>(true);
  readonly notFound = signal<boolean>(false);

  // Rename restaurant dialog
  readonly renameDialogVisible = signal<boolean>(false);
  readonly renameValue = signal<string>('');
  readonly renameError = signal<string>('');
  readonly isRenaming = signal<boolean>(false);

  // Add dish dialog
  readonly addDishDialogVisible = signal<boolean>(false);
  readonly newDishName = signal<string>('');
  readonly addDishError = signal<string>('');
  readonly isAddingDish = signal<boolean>(false);

  // Rename dish dialog
  readonly renameDishDialogVisible = signal<boolean>(false);
  readonly editingDish = signal<RestaurantDishDTO | null>(null);
  readonly renameDishValue = signal<string>('');
  readonly renameDishError = signal<string>('');
  readonly isRenamingDish = signal<boolean>(false);

  readonly restaurantMenuItems = computed<MenuItem[]>(() => {
    const rest = this.restaurant();
    if (!rest) return [];
    if (rest.archived) {
      return [
        {
          label: this.transloco.translate('dining.restaurants.detail.restore'),
          icon: 'pi pi-undo',
          command: () => this.restoreRestaurant(),
        },
      ];
    }
    return [
      {
        label: this.transloco.translate('dining.restaurants.detail.archive'),
        icon: 'pi pi-inbox',
        command: () => {
          void this.confirmArchive();
        },
      },
    ];
  });

  readonly orderMeta = computed<string>(() => {
    const rest = this.restaurant();
    if (!rest) return '';
    const orders = this.transloco.translate(
      rest.orderCount === 1
        ? 'dining.restaurants.orderCountOne'
        : 'dining.restaurants.orderCountOther',
      { count: rest.orderCount },
    );
    if (rest.lastOrderedOn) {
      return this.transloco.translate('dining.restaurants.metaOrdersWithDate', {
        orders,
        date: formatShortDate(rest.lastOrderedOn),
      });
    }
    return this.transloco.translate('dining.restaurants.metaOrdersNoDate', { orders });
  });

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const id = params.get('id') || '';
      if (!id) {
        this.notFound.set(true);
        this.isLoading.set(false);
        return;
      }
      this.restaurantId.set(id);
      this.loadAll(id);
    });
  }

  loadAll(id: string): void {
    this.isLoading.set(true);
    this.notFound.set(false);
    forkJoin({
      restaurant: this.service.getById(id),
      dishes: this.service.listDishes(id),
      orders: this.service.listOrders(id, 10),
    }).subscribe({
      next: ({ restaurant, dishes, orders }) => {
        this.restaurant.set(restaurant);
        this.dishes.set(dishes);
        this.orders.set(orders);
        this.seedDraftPrices(dishes);
        this.isLoading.set(false);
      },
      error: () => {
        this.restaurant.set(null);
        this.notFound.set(true);
        this.isLoading.set(false);
      },
    });
  }

  private seedDraftPrices(dishes: RestaurantDishDTO[]): void {
    const next: Record<string, Partial<Record<OrderType, number | null>>> = {};
    for (const dish of dishes) {
      next[dish.id] = {
        restaurant: dish.prices.restaurant != null ? fromCents(dish.prices.restaurant) : null,
        takeout: dish.prices.takeout != null ? fromCents(dish.prices.takeout) : null,
        delivery: dish.prices.delivery != null ? fromCents(dish.prices.delivery) : null,
      };
    }
    this.draftPrices.set(next);
  }

  draftPrice(dishId: string, orderType: OrderType): number | null {
    return this.draftPrices()[dishId]?.[orderType] ?? null;
  }

  setDraftPrice(dishId: string, orderType: OrderType, value: number | null): void {
    this.draftPrices.update((curr) => ({
      ...curr,
      [dishId]: {
        ...(curr[dishId] ?? {}),
        [orderType]: value,
      },
    }));
  }

  commitDishPrice(dish: RestaurantDishDTO, orderType: OrderType): void {
    const draft = this.draftPrice(dish.id, orderType);
    if (draft == null || !Number.isFinite(draft) || draft < 0) {
      // Restore previously saved price if cleared or invalid
      this.setDraftPrice(
        dish.id,
        orderType,
        dish.prices[orderType] != null ? fromCents(dish.prices[orderType]) : null,
      );
      return;
    }
    const cents = toCents(draft);
    if (dish.prices[orderType] === cents) return;

    this.service
      .updateDish(this.restaurantId(), dish.id, { prices: { [orderType]: cents } })
      .subscribe({
        next: (updated) => {
          this.dishes.update((curr) => curr.map((d) => (d.id === updated.id ? updated : d)));
          this.setDraftPrice(
            updated.id,
            orderType,
            updated.prices[orderType] != null ? fromCents(updated.prices[orderType]) : null,
          );
        },
        error: () => {
          this.setDraftPrice(
            dish.id,
            orderType,
            dish.prices[orderType] != null ? fromCents(dish.prices[orderType]) : null,
          );
          this.toast.showError(this.transloco.translate('dining.restaurants.errors.dishUpdate'));
        },
      });
  }

  dishMenuItems(dish: RestaurantDishDTO): MenuItem[] {
    return [
      {
        label: this.transloco.translate('dining.restaurants.detail.dishes.rename'),
        icon: 'pi pi-pencil',
        command: () => this.openRenameDishDialog(dish),
      },
      {
        label: this.transloco.translate('dining.restaurants.detail.dishes.archive'),
        icon: 'pi pi-inbox',
        command: () => {
          void this.confirmArchiveDish(dish);
        },
      },
    ];
  }

  openRenameDialog(): void {
    const rest = this.restaurant();
    if (!rest) return;
    this.renameValue.set(rest.name);
    this.renameError.set('');
    this.renameDialogVisible.set(true);
  }

  saveRename(): void {
    const name = this.renameValue().trim();
    const id = this.restaurantId();
    if (!name || !id || this.isRenaming()) return;

    this.isRenaming.set(true);
    this.renameError.set('');
    this.service.update(id, { name }).subscribe({
      next: (updated) => {
        this.restaurant.set(updated);
        this.isRenaming.set(false);
        this.renameDialogVisible.set(false);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.renamed', { name: updated.name }),
        );
      },
      error: () => {
        this.isRenaming.set(false);
        this.renameError.set(this.transloco.translate('dining.restaurants.errors.rename'));
      },
    });
  }

  async confirmArchive(): Promise<void> {
    const rest = this.restaurant();
    if (!rest) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.restaurants.detail.archiveConfirm.title', {
        name: rest.name,
      }),
      message: this.transloco.translate('dining.restaurants.detail.archiveConfirm.message'),
      acceptLabel: this.transloco.translate('dining.restaurants.detail.archiveConfirm.accept'),
      rejectLabel: this.transloco.translate('dining.restaurants.detail.archiveConfirm.cancel'),
      destructive: true,
    });
    if (!confirmed) return;

    this.service.deleteOrArchive(rest.id).subscribe({
      next: (result) => {
        if (result.deleted) {
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.toasts.deleted', { name: rest.name }),
          );
          this.router.navigate(['/meal-planner/restaurants']);
          return;
        }
        this.restaurant.set({ ...rest, archived: true });
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.archived', { name: rest.name }),
        );
      },
      error: () => {
        this.toast.showError(this.transloco.translate('dining.restaurants.errors.archive'));
      },
    });
  }

  restoreRestaurant(): void {
    const rest = this.restaurant();
    if (!rest) return;
    this.service.restore(rest.id).subscribe({
      next: (updated) => {
        this.restaurant.set(updated);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.restored', { name: updated.name }),
        );
      },
      error: () => {
        this.toast.showError(this.transloco.translate('dining.restaurants.errors.restore'));
      },
    });
  }

  openAddDishDialog(): void {
    this.newDishName.set('');
    this.addDishError.set('');
    this.addDishDialogVisible.set(true);
  }

  createDish(): void {
    const name = this.newDishName().trim();
    const id = this.restaurantId();
    if (!name || !id || this.isAddingDish()) return;

    this.isAddingDish.set(true);
    this.addDishError.set('');
    this.service.createDish(id, { name }).subscribe({
      next: (created) => {
        this.dishes.update((curr) => [...curr, created]);
        this.draftPrices.update((curr) => ({
          ...curr,
          [created.id]: { restaurant: null, takeout: null, delivery: null },
        }));
        this.newDishName.set('');
        this.isAddingDish.set(false);
        this.addDishDialogVisible.set(false);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.dishAdded', { name: created.name }),
        );
      },
      error: () => {
        this.isAddingDish.set(false);
        this.addDishError.set(this.transloco.translate('dining.restaurants.errors.dishCreate'));
      },
    });
  }

  openRenameDishDialog(dish: RestaurantDishDTO): void {
    this.editingDish.set(dish);
    this.renameDishValue.set(dish.name);
    this.renameDishError.set('');
    this.renameDishDialogVisible.set(true);
  }

  saveRenameDish(): void {
    const dish = this.editingDish();
    const name = this.renameDishValue().trim();
    if (!dish || !name || this.isRenamingDish()) return;

    this.isRenamingDish.set(true);
    this.renameDishError.set('');
    this.service.updateDish(this.restaurantId(), dish.id, { name }).subscribe({
      next: (updated) => {
        this.dishes.update((curr) => curr.map((d) => (d.id === updated.id ? updated : d)));
        this.isRenamingDish.set(false);
        this.renameDishDialogVisible.set(false);
        this.editingDish.set(null);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.dishUpdated', { name: updated.name }),
        );
      },
      error: () => {
        this.isRenamingDish.set(false);
        this.renameDishError.set(this.transloco.translate('dining.restaurants.errors.dishUpdate'));
      },
    });
  }

  async confirmArchiveDish(dish: RestaurantDishDTO): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.restaurants.detail.dishes.archiveConfirm.title', {
        name: dish.name,
      }),
      message: this.transloco.translate('dining.restaurants.detail.dishes.archiveConfirm.message'),
      acceptLabel: this.transloco.translate(
        'dining.restaurants.detail.dishes.archiveConfirm.accept',
      ),
      rejectLabel: this.transloco.translate(
        'dining.restaurants.detail.dishes.archiveConfirm.cancel',
      ),
      destructive: true,
    });
    if (!confirmed) return;

    this.service.deleteOrArchiveDish(this.restaurantId(), dish.id).subscribe({
      next: (result) => {
        this.dishes.update((curr) => curr.filter((d) => d.id !== dish.id));
        this.toast.showSuccess(
          this.transloco.translate(
            result.deleted
              ? 'dining.restaurants.toasts.dishDeleted'
              : 'dining.restaurants.toasts.dishArchived',
            { name: dish.name },
          ),
        );
      },
      error: () => {
        this.toast.showError(this.transloco.translate('dining.restaurants.errors.dishArchive'));
      },
    });
  }

  orderTypeIcon(orderType: OrderType): string {
    return ORDER_TYPE_ICON[orderType];
  }

  formatDate(dateStr: string): string {
    return formatShortDate(dateStr);
  }

  formatOrderTotal(order: RestaurantOrderSummaryDTO): string {
    return formatCents(order.totalCents, order.currency);
  }

  formatPrice(cents: number | undefined): string {
    if (cents == null) {
      return this.transloco.translate('dining.restaurants.detail.dishes.unknownPrice');
    }
    return formatCents(cents);
  }
}
